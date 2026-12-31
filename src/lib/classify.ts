/**
 * Suggested topic labels for library items. Rules come first (words from your own tags and project names), and an
 * optional local model can add up to three more from a fixed list. Nothing here sends anything off the computer.
 *
 * Labels live in the asset's tags (space separated), so no schema change:
 *   `topic:power`        a label you made or confirmed (by: "you"), never changed by rules or the model
 *   `topic:power~rule`   suggested by a rule
 *   `topic:power~model`  suggested by the local model
 *   `notopic:power`      you removed it, so rules and the model must not bring it back
 * What kind of thing an item is (object type) comes from its file kind and isn't stored: see `objectTypeOf`.
 */
import { Asset } from "../data/types";
import { askModel } from "./localModel";
import { tokens } from "./search";

export type LabelOrigin = "rule" | "model" | "you";
export interface Label {
  topic: string;
  by: LabelOrigin;
}

export const MAX_MODEL_LABELS = 3;
/** Always on offer to the model, beside the person's own topics. */
export const DEFAULT_TOPICS = ["power", "wireless", "sensors", "storage", "firmware", "enclosure", "safety", "cost", "regulation", "user research"];

const SYSTEM_TAGS = /^(markdown|converted|reuse|snip|topic:.*|notopic:.*|conversion-.*|lang:.*|kind:.*|stack:.*)$/i;
const slug = (s: string) => s.toLowerCase().trim().replace(/\s+/g, "-").replace(/[^\p{L}\p{N}-]/gu, "").replace(/^-+|-+$/g, "");
const tagList = (tags: string) => tags.split(/\s+/).filter(Boolean);

export function parseLabels(tags: string): Label[] {
  const out: Label[] = [];
  for (const t of tagList(tags)) {
    const m = /^topic:([^~\s]+)(?:~(rule|model))?$/i.exec(t);
    if (m) out.push({ topic: m[1].toLowerCase(), by: (m[2]?.toLowerCase() as LabelOrigin | undefined) ?? "you" });
  }
  return out;
}

export const rejectedTopics = (tags: string): Set<string> =>
  new Set(tagList(tags).flatMap((t) => (/^notopic:/i.test(t) ? [t.slice(8).toLowerCase()] : [])));

const encode = (l: Label) => `topic:${slug(l.topic)}${l.by === "you" ? "" : `~${l.by}`}`;

function writeLabels(tags: string, labels: Label[], rejected: Set<string>): string {
  const rest = tagList(tags).filter((t) => !/^(topic|notopic):/i.test(t));
  return [...rest, ...labels.map(encode), ...[...rejected].map((r) => `notopic:${r}`)].join(" ");
}

/** You add or confirm a label: it becomes yours and can't be overwritten. */
export function addLabel(tags: string, topic: string): string {
  const t = slug(topic);
  if (!t) return tags;
  const rejected = rejectedTopics(tags);
  rejected.delete(t);
  return writeLabels(tags, [...parseLabels(tags).filter((l) => l.topic !== t), { topic: t, by: "you" }], rejected);
}

/** You remove a label: it stays removed. */
export function removeLabel(tags: string, topic: string): string {
  const t = slug(topic);
  return writeLabels(tags, parseLabels(tags).filter((l) => l.topic !== t), new Set([...rejectedTopics(tags), t]));
}

/** Adds suggestions that aren't already there. Yours stay yours; removed ones stay removed; others aren't changed. */
export function applySuggestions(tags: string, suggestions: Label[]): string {
  const have = parseLabels(tags);
  const rejected = rejectedTopics(tags);
  const added = suggestions
    .filter((s) => s.by !== "you")
    .map((s) => ({ ...s, topic: slug(s.topic) }))
    .filter((s) => s.topic && !rejected.has(s.topic) && !have.some((l) => l.topic === s.topic));
  const unique = added.filter((s, i) => added.findIndex((x) => x.topic === s.topic) === i);
  return writeLabels(tags, [...have, ...unique], rejected);
}

// ── Rules ────────────────────────────────────────────────────────────────────────────────────────

export type TopicMap = Record<string, string[]>;

/** Topics and the words that point to them, from the tags people put on their own items and from project names. */
export function buildTopicMap(assets: Pick<Asset, "tags">[], projectNames: string[]): TopicMap {
  const map: TopicMap = {};
  const add = (topic: string, words: string[]) => {
    const t = slug(topic);
    if (!t || t.length < 3) return;
    map[t] = [...new Set([...(map[t] ?? []), ...words.map((w) => w.toLowerCase()).filter((w) => w.length >= 3)])];
  };
  for (const a of assets) {
    for (const tag of tagList(a.tags)) {
      if (SYSTEM_TAGS.test(tag) || /^\d{4}$/.test(tag)) continue;
      add(tag, [tag]);
    }
  }
  for (const name of projectNames) add(name, tokens(name).filter((w) => w.length >= 4));
  return map;
}

/** Labels from words in the title, the first part of the text and the tags. At most five, best matches first. */
export function ruleLabels(asset: Pick<Asset, "title" | "notes" | "tags">, map: TopicMap): Label[] {
  const have = new Set(tagList(asset.tags).map((t) => slug(t)));
  const body = new Set(tokens(`${asset.title} ${asset.notes.slice(0, 4000)}`));
  const scored = Object.entries(map)
    .filter(([topic]) => !have.has(topic))
    .map(([topic, words]) => ({ topic, hits: words.filter((w) => body.has(w) || tokens(w).every((p) => body.has(p))).length }))
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits || a.topic.localeCompare(b.topic))
    .slice(0, 5);
  return scored.map((x) => ({ topic: x.topic, by: "rule" as const }));
}

const EXT_TYPE: Record<string, string> = { docx: "document", doc: "document", odt: "document", rtf: "document", pdf: "paper or report", xlsx: "spreadsheet", xls: "spreadsheet", csv: "data table", tsv: "data table", pptx: "slides", ppt: "slides", md: "note", txt: "note", html: "web page", json: "data", epub: "book", msg: "email" };
const KIND_TYPE: Record<string, string> = { image: "picture", video: "video", pdf: "paper or report", link: "web page", quote: "quote", code: "code", "3d": "3D model", file: "file" };

/** What kind of thing it is, from the file kind (and the extension for files). */
export function objectTypeOf(asset: Pick<Asset, "kind" | "file_path" | "title" | "via">): string {
  if (asset.kind === "file") {
    const ext = /\.([a-z0-9]+)$/i.exec(asset.file_path ?? "")?.[1]?.toLowerCase() ?? /\.([a-z0-9]+)\b/i.exec(asset.via ?? "")?.[1]?.toLowerCase() ?? "";
    return EXT_TYPE[ext] ?? "file";
  }
  return KIND_TYPE[asset.kind] ?? "file";
}

// ── Local model ──────────────────────────────────────────────────────────────────────────────────

/** The model's answer if, and only if, it is `{"topics": [...]}` with every item on the list. Otherwise null. */
export function parseModelTopics(reply: string, allowed: string[]): string[] | null {
  let json: unknown;
  try {
    json = JSON.parse(reply);
  } catch {
    return null;
  }
  const list = (json as { topics?: unknown } | null)?.topics;
  if (!Array.isArray(list) || list.some((x) => typeof x !== "string")) return null;
  const byLower = new Map(allowed.map((a) => [a.toLowerCase(), a]));
  const picked: string[] = [];
  for (const raw of list as string[]) {
    const hit = byLower.get(raw.trim().toLowerCase());
    if (!hit) return null;
    if (!picked.includes(hit)) picked.push(hit);
  }
  return picked.slice(0, MAX_MODEL_LABELS);
}

export const modelVocabulary = (map: TopicMap) => [...new Set([...Object.keys(map), ...DEFAULT_TOPICS])].slice(0, 40);

/** Asks the local model for up to three topics from `vocabulary`. Throws if Ollama is off or its answer isn't in the format. */
export async function suggestWithModel(
  asset: Pick<Asset, "title" | "notes">,
  vocabulary: string[],
  model: string,
  ask: typeof askModel = askModel,
): Promise<Label[]> {
  const schema = { type: "object", properties: { topics: { type: "array", items: { type: "string", enum: vocabulary }, maxItems: MAX_MODEL_LABELS } }, required: ["topics"] };
  const system = `You label documents. Reply with JSON only: {"topics": [...]} holding at most ${MAX_MODEL_LABELS} topics, each copied exactly from this list: ${vocabulary.join(", ")}. If none fit, reply {"topics": []}.`;
  const reply = await ask(model, system, `Title: ${asset.title}\n\n${asset.notes.slice(0, 1500)}`, schema);
  const topics = parseModelTopics(reply, vocabulary);
  if (!topics) throw new Error("The model's answer wasn't in the expected format, so no labels were added.");
  return topics.map((topic) => ({ topic, by: "model" as const }));
}
