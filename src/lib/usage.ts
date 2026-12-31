/**
 * Usage ledger arithmetic. Pure. Measured and estimated entries are never summed together, a missing
 * count is unknown (never 0), and cost is kept apart from tokens, per currency.
 */
import type { UsageEntryData, UsageProvider, UsageStage } from "../data/types";

export interface NormalizedUsage {
  fresh_input: number;
  cache_read: number;
  cache_write: number;
  output: number;
  total: number;
  /** False when input or output is unknown. Such an entry contributes nothing to a measured total. */
  known: boolean;
}

const n = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/**
 * Provider semantics, so overlapping categories are not counted twice.
 * - anthropic: input excludes cache; cache_read and cache_write are separate; output already includes
 *   extended-thinking tokens, so reasoning is informational and not added.
 * - openai: input (prompt_tokens) includes cached tokens (cache_read = cached_tokens), so fresh input is
 *   input - cache_read; output (completion_tokens) includes reasoning tokens. Total = input + output.
 * - other: input and output are taken as disjoint from the cache counts, and reasoning as already inside
 *   output, unless the entry note says the reasoning is reported separately (it then is added).
 * A null cache count is treated as 0 in a total once input and output are known; only the two main
 * counts decide whether an entry is known.
 */
export function normalize(e: UsageEntryData): NormalizedUsage {
  if (e.input == null || e.output == null) return { fresh_input: 0, cache_read: 0, cache_write: 0, output: 0, total: 0, known: false };
  const cache_read = n(e.cache_read);
  const cache_write = n(e.cache_write);
  if (e.provider === "openai") {
    const fresh_input = Math.max(0, e.input - cache_read);
    return { fresh_input, cache_read, cache_write: 0, output: e.output, total: e.input + e.output, known: true };
  }
  if (e.provider === "anthropic") {
    return { fresh_input: e.input, cache_read, cache_write, output: e.output, total: e.input + cache_read + cache_write + e.output, known: true };
  }
  const separate = /reasoning[^.\n]*(separate|excluded|not included|on top)/i.test(e.note ?? "");
  const output = e.output + (separate ? n(e.reasoning) : 0);
  return { fresh_input: e.input, cache_read, cache_write, output, total: e.input + cache_read + cache_write + output, known: true };
}

export const STAGES: UsageStage[] = ["preparation", "implementation", "correction", "review", "other"];

export interface CostLine {
  total: number;
  /** Entries in this currency with a cost. */
  entries: number;
}
export interface TaskSummary {
  measured: number;
  estimated: number;
  byStage: Record<UsageStage, number>;
  runs: number;
  retries: number;
  outcome: "accepted" | "rejected" | "unknown";
  known: number;
  all: number;
  /** known / all, or null with no entries. */
  coverage: number | null;
  cost: Record<string, CostLine>;
  costUnknown: number;
}

type RunOutcome = UsageEntryData["outcome"];

function runOutcome(es: UsageEntryData[]): RunOutcome {
  if (es.some((e) => e.outcome === "accepted")) return "accepted";
  if (es.some((e) => e.outcome === "rejected")) return "rejected";
  return "unknown";
}

export function taskSummary(entries: UsageEntryData[], taskId: string | null): TaskSummary {
  const mine = entries.filter((e) => e.task_id === taskId);
  const byStage = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<UsageStage, number>;
  let measured = 0;
  let estimated = 0;
  let known = 0;
  const cost: Record<string, CostLine> = {};
  let costUnknown = 0;
  for (const e of mine) {
    const u = normalize(e);
    if (u.known) {
      known++;
      if (e.kind === "estimated") estimated += u.total;
      else {
        measured += u.total;
        byStage[e.stage] = (byStage[e.stage] ?? 0) + u.total;
      }
    }
    if (e.cost == null || !Number.isFinite(e.cost)) costUnknown++;
    else {
      const cur = (e.currency || "unspecified").toUpperCase();
      const line = (cost[cur] ??= { total: 0, entries: 0 });
      line.total += e.cost;
      line.entries++;
    }
  }
  const runs = new Map<string, UsageEntryData[]>();
  for (const e of mine) {
    const list = runs.get(e.run_id);
    if (list) list.push(e);
    else runs.set(e.run_id, [e]);
  }
  const retried = new Set<string>();
  let index = 0;
  const outcomes: RunOutcome[] = [];
  for (const [id, es] of runs) {
    const o = runOutcome(es);
    outcomes.push(o);
    if (es.some((e) => e.retry) || (index > 0 && o !== "accepted")) retried.add(id);
    index++;
  }
  const decided = outcomes.filter((o) => o !== "unknown");
  const outcome = outcomes.includes("accepted") ? "accepted" : decided.length > 0 && decided.every((o) => o === "rejected") ? "rejected" : "unknown";
  return {
    measured,
    estimated,
    byStage,
    runs: runs.size,
    retries: retried.size,
    outcome,
    known,
    all: mine.length,
    coverage: mine.length ? known / mine.length : null,
    cost,
    costUnknown,
  };
}

// ── Reading usage files ──────────────────────────────────────────────────────────────────────────

export interface ParsedUsage {
  entries: UsageEntryData[];
  skipped: { line: number; reason: string }[];
}

const blank = (): UsageEntryData => ({
  project: "",
  task_id: null,
  run_id: "",
  model: "",
  stage: "other",
  provider: "other",
  input: null,
  output: null,
  cache_read: null,
  cache_write: null,
  reasoning: null,
  cost: null,
  currency: "",
  kind: "measured",
  source: "file",
  retry: false,
  outcome: "unknown",
  note: "",
});

const num = (v: unknown): number | null => {
  if (typeof v === "string" && v.trim() !== "") v = Number(v.replace(/[,_\s]/g, ""));
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
};
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function inferProvider(model: string): UsageProvider {
  if (/claude|anthropic/i.test(model)) return "anthropic";
  if (/gpt|openai|^o\d|\bo\d-/i.test(model)) return "openai";
  return "other";
}

/** One usage object, from either provider, or null when it has no token counts at all. */
function fromUsage(u: Record<string, unknown>, model: string): UsageEntryData | null {
  const e = blank();
  e.model = model;
  const openaiChat = "prompt_tokens" in u || "completion_tokens" in u;
  const openaiResp = isObj(u.input_tokens_details) || isObj(u.output_tokens_details);
  if (openaiChat || openaiResp) {
    e.provider = "openai";
    e.input = num(openaiChat ? u.prompt_tokens : u.input_tokens);
    e.output = num(openaiChat ? u.completion_tokens : u.output_tokens);
    const pd = openaiChat ? u.prompt_tokens_details : u.input_tokens_details;
    const cd = openaiChat ? u.completion_tokens_details : u.output_tokens_details;
    e.cache_read = isObj(pd) ? num(pd.cached_tokens) : null;
    e.reasoning = isObj(cd) ? num(cd.reasoning_tokens) : null;
  } else if ("input_tokens" in u || "output_tokens" in u) {
    e.provider = "anthropic";
    e.input = num(u.input_tokens);
    e.output = num(u.output_tokens);
    e.cache_read = num(u.cache_read_input_tokens);
    e.cache_write = num(u.cache_creation_input_tokens);
  } else return null;
  if (typeof u.model === "string" && !e.model) e.model = u.model;
  return e;
}

function fromAny(o: unknown, seen: Set<string>): UsageEntryData | string {
  if (!isObj(o)) return "not an object";
  const message = isObj(o.message) ? o.message : null;
  const holder = message && isObj(message.usage) ? message : isObj(o.usage) ? o : null;
  const usage = holder ? (holder.usage as Record<string, unknown>) : o;
  const model = typeof holder?.model === "string" ? holder.model : typeof o.model === "string" ? o.model : "";
  const id = holder && typeof holder.id === "string" ? holder.id : "";
  if (id && seen.has(id)) return "duplicate message id (transcripts repeat a message's usage)";
  const e = fromUsage(usage, model);
  if (!e) return "no usage object with token counts";
  if (e.input == null && e.output == null) return "usage object has no readable token counts";
  if (id) seen.add(id);
  return e;
}

function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const ALIASES: Record<string, string[]> = {
  model: ["model"],
  stage: ["stage"],
  provider: ["provider"],
  input: ["input", "input_tokens", "prompt_tokens"],
  output: ["output", "output_tokens", "completion_tokens"],
  cache_read: ["cache_read", "cache_read_tokens", "cache_read_input_tokens", "cached_tokens"],
  cache_write: ["cache_write", "cache_write_tokens", "cache_creation_input_tokens"],
  reasoning: ["reasoning", "reasoning_tokens"],
  cost: ["cost", "cost_usd"],
  currency: ["currency"],
  run_id: ["run_id", "run"],
  retry: ["retry"],
  outcome: ["outcome"],
  note: ["note"],
};

const BOM = String.fromCharCode(0xfeff);
const stripBom = (s: string) => (s.startsWith(BOM) ? s.slice(1) : s);
const truthy = (s: string) => /^(1|true|yes|y)$/i.test(s.trim());

function fromCsv(text: string): ParsedUsage {
  const rows = csvRows(stripBom(text));
  const out: ParsedUsage = { entries: [], skipped: [] };
  const head = (rows[0] ?? []).map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, "_"));
  const col: Record<string, number> = {};
  for (const [key, names] of Object.entries(ALIASES)) {
    const i = head.findIndex((h) => names.includes(h));
    if (i >= 0) col[key] = i;
  }
  if (!("input" in col) && !("output" in col) && !("cost" in col)) {
    out.skipped.push({ line: 1, reason: "header has none of input, output or cost" });
    return out;
  }
  const cell = (r: string[], k: string) => (k in col ? (r[col[k]] ?? "").trim() : "");
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (r.every((c) => c.trim() === "")) continue;
    const e = blank();
    e.model = cell(r, "model");
    const p = cell(r, "provider").toLowerCase();
    e.provider = p === "anthropic" || p === "openai" || p === "other" ? p : inferProvider(e.model);
    const st = cell(r, "stage").toLowerCase();
    e.stage = (STAGES as string[]).includes(st) ? (st as UsageStage) : "other";
    for (const k of ["input", "output", "cache_read", "cache_write", "reasoning", "cost"] as const) e[k] = num(cell(r, k));
    e.currency = cell(r, "currency").toUpperCase();
    e.run_id = cell(r, "run_id");
    e.retry = truthy(cell(r, "retry"));
    const o = cell(r, "outcome").toLowerCase();
    e.outcome = o === "accepted" || o === "rejected" ? o : "unknown";
    e.note = cell(r, "note");
    if ([e.input, e.output, e.cache_read, e.cache_write, e.reasoning, e.cost].every((v) => v == null)) {
      out.skipped.push({ line: i + 1, reason: "no numeric values" });
      continue;
    }
    out.entries.push(e);
  }
  return out;
}

/**
 * Reads a usage file: a JSON array or object of Anthropic or OpenAI `usage` objects, JSONL of either
 * (including Claude Code transcript lines holding message.usage), or CSV. Entries come back as measured,
 * source "file", with project, task and run left for the caller to set.
 */
export function parseUsageFile(text: string, fileName: string): ParsedUsage {
  const out: ParsedUsage = { entries: [], skipped: [] };
  const body = stripBom(text).trim();
  if (!body) {
    out.skipped.push({ line: 1, reason: "the file is empty" });
    return out;
  }
  if (/\.csv$/i.test(fileName) || (!/^[[{]/.test(body) && body.split(/\r?\n/)[0].includes(","))) return fromCsv(body);
  const seen = new Set<string>();
  const take = (o: unknown, line: number) => {
    const r = fromAny(o, seen);
    if (typeof r === "string") out.skipped.push({ line, reason: r });
    else out.entries.push(r);
  };
  let whole: unknown;
  let parsed = false as boolean;
  try {
    whole = JSON.parse(body);
    parsed = true;
  } catch {
    /* not one JSON value: read it line by line */
  }
  if (parsed) {
    if (Array.isArray(whole)) whole.forEach((o, i) => take(o, i + 1));
    else take(whole, 1);
    return out;
  }
  body.split(/\r?\n/).forEach((l, i) => {
    if (!l.trim()) return;
    try {
      take(JSON.parse(l), i + 1);
    } catch {
      out.skipped.push({ line: i + 1, reason: "not valid JSON" });
    }
  });
  return out;
}
