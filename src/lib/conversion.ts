/**
 * Where an imported document came from, and how well it was turned into Markdown.
 *
 * Storage (no schema change): the asset's `via` holds the human text on its first line, and a second line
 * `conversion:{json}` holds the record below. `viaText()` gives the human part back for display. The asset also
 * gets a tag (`converted`, `conversion-partial`, `conversion-failed` or `conversion-unsupported`) so it can be
 * filtered like any tag. The original file is kept in the library folder and its path is `asset.file_path`.
 *
 * Passages taken from converted text point back to where they came from with `passageAnchor`: "Page 3",
 * "Slide 2" or the nearest "## Heading". Pack source excerpts (src/features/pack/conversationHandoff.ts, the
 * `Source excerpts for this task` block) should cite `${asset.title}, ${passageAnchor(asset.notes, offset)}`.
 */
import { Converted, isBuiltInSupported, MARKITDOWN_EXTENSIONS } from "./markItDown";

export type ConversionStatus = "converted" | "partial" | "failed" | "unsupported";
export type Converter = "built-in" | "markitdown";

export interface ConversionRecord {
  /** Where the original is kept in the library, or null when it wasn't kept (browser preview). */
  original_path: string | null;
  original_name: string;
  converter: Converter;
  status: ConversionStatus;
  /** ISO date and time of the conversion. */
  at: string;
  format?: string;
  /** Plain words about what happened, shown beside the badge. */
  note?: string;
}

export const INSTALL_HINT = "Install with `pip install 'markitdown[all]'` to read more formats.";
const LINE = "conversion:";
const STATUSES: ConversionStatus[] = ["converted", "partial", "failed", "unsupported"];

/** `via` with the record appended on its own line. */
export const formatConversionVia = (human: string, record: ConversionRecord) => `${human.replace(/\n/g, " ")}\n${LINE}${JSON.stringify(record)}`;

/** The record in `via`, or null when there isn't one or it can't be read. */
export function parseConversion(via: string | null | undefined): ConversionRecord | null {
  const line = (via ?? "").split("\n").find((l) => l.startsWith(LINE));
  if (!line) return null;
  try {
    const r = JSON.parse(line.slice(LINE.length)) as Partial<ConversionRecord>;
    if (!r || typeof r.original_name !== "string" || typeof r.at !== "string") return null;
    if (!STATUSES.includes(r.status as ConversionStatus)) return null;
    if (r.converter !== "built-in" && r.converter !== "markitdown") return null;
    return {
      original_path: typeof r.original_path === "string" ? r.original_path : null,
      original_name: r.original_name,
      converter: r.converter,
      status: r.status as ConversionStatus,
      at: r.at,
      ...(r.format ? { format: String(r.format) } : {}),
      ...(r.note ? { note: String(r.note) } : {}),
    };
  } catch {
    return null;
  }
}

/** `via` without the conversion line: what to show a person. */
export const viaText = (via: string | null | undefined): string =>
  (via ?? "").split("\n").filter((l) => !l.startsWith(LINE)).join("\n").trim();

export const conversionTag = (s: ConversionStatus) => (s === "converted" ? "converted" : `conversion-${s}`);

/** Tags for an asset: the status tag added to what's there, replacing an older status tag. */
export function withConversionTag(tags: string, status: ConversionStatus): string {
  const keep = tags.split(/\s+/).filter((t) => t && t !== "converted" && !t.startsWith("conversion-"));
  return [...keep, conversionTag(status)].join(" ");
}

export const STATUS_LABEL: Record<ConversionStatus, string> = {
  converted: "converted",
  partial: "partly converted",
  failed: "not converted",
  unsupported: "format not supported",
};

/** A scan or a layout-only file gives little text for its size; that is "partial", not a success. */
export function judgeMarkdown(markdown: string, bytes: number): ConversionStatus {
  const text = markdown
    .replace(/^#{1,6}\s+(Page|Slide)\s+\d+.*$/gim, "")
    .replace(/\(no text on this page[^)]*\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "failed";
  if (bytes > 30_000 && text.length < 40) return "partial";
  if (/\(no text on this page/i.test(markdown)) return "partial";
  return "converted";
}

/**
 * Where an offset in converted Markdown sits: "Page 3", "Slide 2", or the nearest heading as written ("## Wiring").
 * Headings inside code fences don't count. Null when the offset is above every heading.
 */
export function passageAnchor(markdown: string, offset: number): string | null {
  const upTo = markdown.slice(0, Math.max(0, offset));
  let fence = "";
  let found: string | null = null;
  for (const line of upTo.split("\n")) {
    const f = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (f) {
      if (!fence) fence = f;
      else if (f[0] === fence[0] && f.length >= fence.length) fence = "";
      continue;
    }
    if (fence) continue;
    const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!h) continue;
    const unit = /^(Page|Slide)\s+(\d+)\b/i.exec(h[2]);
    found = unit ? `${unit[1][0].toUpperCase()}${unit[1].slice(1).toLowerCase()} ${unit[2]}` : `${h[1]} ${h[2]}`;
  }
  return found;
}

/** The anchor for the first place `passage` appears in `markdown`, or null. */
export function anchorOfPassage(markdown: string, passage: string): string | null {
  const at = markdown.indexOf(passage.trim());
  return at < 0 ? null : passageAnchor(markdown, at);
}

// ── Converting an upload ─────────────────────────────────────────────────────────────────────────

export interface ConvertDeps {
  builtIn: (name: string, bytes: Uint8Array) => Promise<Converted>;
  /** Keeps the original in the library folder. Null where that isn't possible (browser preview). */
  storeOriginal: (bytes: Uint8Array, ext: string) => Promise<string | null>;
  /** MarkItDown's version when installed, else null. */
  markitdownVersion: () => Promise<string | null>;
  markitdownConvert: (path: string) => Promise<string>;
  now: () => string;
}

export interface ConvertOutcome {
  markdown: string;
  format: string;
  record: ConversionRecord;
  /** Said once to the person when MarkItDown would have helped. */
  hint: string | null;
}

const extOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? "";

/**
 * Keeps the original, reads it with the built-in converter, and falls back to MarkItDown only when it is installed
 * and the built-in one has no reader for the format or found no text. Never throws: a file that can't be read still
 * comes back with status "failed" or "unsupported", so it can be kept with its original.
 */
export async function convertForLibrary(name: string, bytes: Uint8Array, deps: ConvertDeps): Promise<ConvertOutcome> {
  const ext = extOf(name);
  let path: string | null = null;
  let storeError = "";
  try {
    path = await deps.storeOriginal(bytes, ext);
    if (path === null) storeError = "The original wasn't kept (browser preview).";
  } catch (e) {
    storeError = `The original couldn't be kept: ${e instanceof Error ? e.message : String(e)}`;
  }
  const supported = isBuiltInSupported(name);
  let markdown = "";
  let format = ext ? ext.toUpperCase() : "file";
  let error = "";
  if (supported) {
    try {
      const r = await deps.builtIn(name, bytes);
      markdown = r.markdown;
      format = r.format;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
  let converter: Converter = "built-in";
  let hint: string | null = null;
  let tried = false;
  if (!supported || !markdown.trim()) {
    const version = await deps.markitdownVersion().catch(() => null);
    if (version && path) {
      tried = true;
      try {
        const out = await deps.markitdownConvert(path);
        if (out.trim()) {
          markdown = out.trim();
          converter = "markitdown";
          format = `${ext.toUpperCase()}, by MarkItDown`;
          error = "";
        }
      } catch (e) {
        error = error || (e instanceof Error ? e.message : String(e));
      }
    } else if (!version && (!supported || MARKITDOWN_EXTENSIONS.includes(ext))) {
      hint = INSTALL_HINT;
    }
  }
  let status: ConversionStatus;
  if (markdown.trim()) status = judgeMarkdown(markdown, bytes.length);
  else status = supported || tried ? "failed" : "unsupported";
  const notes = [
    status === "unsupported" ? `.${ext || "?"} files can't be read as Markdown here.` : "",
    status === "failed" ? error || "No text was found in it." : "",
    status === "partial" ? "Little text was found; it may be a scan or mostly images." : "",
    storeError,
  ].filter(Boolean);
  const record: ConversionRecord = {
    original_path: path,
    original_name: name,
    converter,
    status,
    at: deps.now(),
    format,
    ...(notes.length ? { note: notes.join(" ") } : {}),
  };
  return { markdown, format, record, hint };
}
