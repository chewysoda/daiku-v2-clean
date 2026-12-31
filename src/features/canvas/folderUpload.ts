import { Asset } from "../../data/types";
import { useStore } from "../../data/store";
import { toast } from "../../design/primitives";
import { ConvertDeps, convertForLibrary, formatConversionVia, withConversionTag } from "../../lib/conversion";
import { MARKDOWN_EXTENSIONS, MARKITDOWN_EXTENSIONS, toMarkdown } from "../../lib/markItDown";
import { isTauri, native } from "../../lib/platform";
import { newAsset, titleFromName } from "../library/importing";

/** The tag on assets made by the upload tool, so the Library and packs can tell them apart. */
export const MARKDOWN_TAG = "markdown";

export const FOLDER_SIZE = { w: 150, h: 140 };

/** Opens the system file picker. A plain file input, so it works in the desktop app and in a browser alike. */
export function pickFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = [...MARKDOWN_EXTENSIONS, ...MARKITDOWN_EXTENSIONS].map((e) => `.${e}`).join(",");
    input.addEventListener("change", () => resolve(Array.from(input.files ?? [])));
    input.addEventListener("cancel", () => resolve([]));
    input.click();
  });
}

/**
 * Reads each file as Markdown and saves it to the Library, credited to you like any import. The original file is
 * kept beside it (desktop) and the asset records where it is, what read it and how well (see conversion.ts).
 * A file that can't be read still becomes an asset, with its original and a "not converted" badge.
 */
export async function uploadAsMarkdown(files: File[]): Promise<Asset[]> {
  const created: Asset[] = [];
  const failed: string[] = [];
  let hint: string | null = null;
  // Asked once per upload; only used for formats the built-in reader can't handle.
  let version: Promise<string | null> | null = null;
  const deps: ConvertDeps = {
    builtIn: toMarkdown,
    storeOriginal: async (bytes, ext) => (isTauri ? (await native.storeFile(bytes, ext)).file_path : null),
    markitdownVersion: () => (version ??= isTauri ? native.markitdownAvailable().catch(() => null) : Promise.resolve(null)),
    markitdownConvert: (path) => native.markitdownConvert(path),
    now: () => new Date().toISOString(),
  };
  for (const file of files) {
    try {
      const out = await convertForLibrary(file.name, new Uint8Array(await file.arrayBuffer()), deps);
      hint ??= out.hint;
      const asset = newAsset({
        kind: "file",
        title: titleFromName(file.name),
        notes: out.markdown,
        file_path: out.record.original_path,
        credit: "yours",
        via: formatConversionVia(`${file.name} (${out.format}, as Markdown)`, out.record),
        tags: withConversionTag(MARKDOWN_TAG, out.record.status),
      });
      useStore.getState().putAsset(asset);
      created.push(asset);
      if (out.record.status === "failed" || out.record.status === "unsupported") failed.push(file.name);
    } catch (e) {
      console.warn(`Couldn't read ${file.name}:`, e);
      failed.push(file.name);
    }
  }
  if (failed.length) toast(`Couldn't read ${failed.join(", ")} as Markdown. Where it could, the original file was kept.${hint ? ` ${hint}` : ""}`, "error");
  else if (hint) toast(hint, "info");
  return created;
}

/** A name for a new folder: the file's own name for one file, otherwise the day it was uploaded. */
export function folderName(assets: Asset[], when = new Date()): string {
  if (assets.length === 1) return assets[0].title;
  return `Upload ${when.toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
}

/** The folder's files as one Markdown document, each under its own heading. */
export function folderMarkdown(name: string, assets: Asset[]): string {
  return [`# ${name}`, ...assets.map((a) => `## ${a.title}\n\n${a.notes.trim() || "(empty)"}`)].join("\n\n");
}
