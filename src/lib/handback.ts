/**
 * Reading what an agent hands back (the format asked for in HANDBACK_ASK). Everything here is pure.
 * What the agent says is a report, not proof: every parsed check is marked "agent" (or "unverified" when it
 * states no result), and only Daiku's own evidence can upgrade one to "daiku".
 */
import type { BuildTaskData, CheckResult, HandbackCheck, HandbackData, RecordRow } from "../data/types";

export type ParsedHandback = Omit<HandbackData, "project" | "task_id" | "conversation_id" | "raw">;

export const VERIFIED_LABEL: Record<HandbackCheck["verified"], string> = {
  agent: "Agent reported",
  daiku: "Verified by Daiku",
  unverified: "Unverified",
};

type Section = "files" | "decisions" | "checks" | "remaining" | "next";

const SECTION_NAMES: [RegExp, Section][] = [
  [/^changed files?$/, "files"],
  [/^files? changed$/, "files"],
  [/^decisions?( made)?$/, "decisions"],
  [/^checks?( run)?$/, "checks"],
  [/^remaining( failures?| issues?)?$/, "remaining"],
  [/^next( task| steps?)?$/, "next"],
];

/** The section a heading line opens, or null when the line isn't one of the known headings. */
function headingOf(line: string): Section | null {
  // A bare word with no marker is too easy to hit by accident: require a #, bold marker or trailing colon.
  if (!/^\s{0,3}#{1,6}\s|\*\*|__|:\s*$/.test(line)) return null;
  const m = line.match(/^\s{0,3}(?:#{1,6}\s*)?(?:\*\*|__)?\s*([A-Za-z ]+?)\s*:?\s*(?:\*\*|__)?\s*:?\s*$/);
  if (!m) return null;
  const name = m[1].toLowerCase().trim();
  return SECTION_NAMES.find(([re]) => re.test(name))?.[1] ?? null;
}

const stripBullet = (l: string) => l.replace(/^\s*(?:[-*+•]|\d+[.)])\s+/, "").trim();
const clean = (s: string) => s.replace(/^`+|`+$/g, "").trim();

const resultOf = (word: string): CheckResult => {
  const w = word.toLowerCase().trim();
  if (["pass", "passed", "ok", "x", "true", "yes", "success"].includes(w)) return "pass";
  if (["fail", "failed", "failing", "false", "no", "error"].includes(w)) return "fail";
  return "unknown";
};

function splitNameDetail(rest: string): { name: string; detail: string } {
  const text = rest.trim();
  const m = text.match(/:\s|\s[-–—]\s/);
  if (!m || m.index === undefined) return { name: clean(text.replace(/:$/, "")), detail: "" };
  return { name: clean(text.slice(0, m.index)), detail: text.slice(m.index + m[0].length).trim() };
}

/** One line of the Checks section. Anything without a recognisable result is "unknown". */
export function parseCheckLine(line: string): HandbackCheck | null {
  const text = stripBullet(line);
  if (!text) return null;
  let result: CheckResult = "unknown";
  let rest = text;
  let m: RegExpMatchArray | null;
  if ((m = text.match(/^\[\s*([A-Za-z]*)\s*\]\s*(.*)$/))) {
    result = m[1] === "" ? "unknown" : resultOf(m[1]);
    rest = m[2];
  } else if ((m = text.match(/^(?:\*\*)?(PASS(?:ED)?|FAIL(?:ED)?)(?:\*\*)?\s*[:\-–—]\s*(.*)$/i))) {
    result = resultOf(m[1]);
    rest = m[2];
  } else if ((m = text.match(/^(✅|❌|✔️?|✖️?)\s*(.*)$/u))) {
    result = m[1].startsWith("✅") || m[1].startsWith("✔") ? "pass" : "fail";
    rest = m[2];
  }
  const { name, detail } = splitNameDetail(rest);
  if (!name && !detail) return null;
  return { name: name || detail, detail: name ? detail : "", result, verified: "agent" };
}

const asList = (v: unknown): string[] =>
  Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : typeof v === "string" && v.trim() ? v.split(/\r?\n/).map(stripBullet).filter(Boolean) : [];

function fromJson(text: string): ParsedHandback | null {
  const body = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  if (!body.startsWith("{")) return null;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(body) as Record<string, unknown>;
  } catch {
    return null;
  }
  const checks: HandbackCheck[] = (Array.isArray(o.checks) ? (o.checks as unknown[]) : [])
    .map((c): HandbackCheck | null => {
      if (typeof c === "string") return parseCheckLine(c);
      if (!c || typeof c !== "object") return null;
      const r = c as Record<string, unknown>;
      const name = String(r.name ?? r.check ?? "").trim();
      if (!name) return null;
      return { name, result: resultOf(String(r.result ?? r.status ?? r.passed ?? "")), detail: String(r.detail ?? r.details ?? r.message ?? "").trim(), verified: "agent" };
    })
    .filter((c): c is HandbackCheck => !!c);
  return {
    changed_files: asList(o.changed_files ?? o.files),
    decisions: asList(o.decisions ?? o.decisions_made),
    checks,
    remaining: asList(o.remaining ?? o.remaining_failures),
    next: asList(o.next ?? o.next_task).join("\n"),
  };
}

export function parseHandback(text: string): ParsedHandback {
  const json = fromJson(text);
  if (json) return json;
  const out: ParsedHandback = { changed_files: [], decisions: [], checks: [], remaining: [], next: "" };
  let section: Section | null = null;
  const next: string[] = [];
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    // Fence lines (the agent may paste inside a code block) carry no content.
    if (/^\s*```/.test(line)) continue;
    const h = headingOf(line);
    if (h) {
      section = h;
      continue;
    }
    if (!section || !line.trim()) continue;
    // Any other heading ends the section's content.
    if (/^\s{0,3}#{1,6}\s/.test(line)) {
      section = null;
      continue;
    }
    const item = clean(stripBullet(line));
    if (!item || /^(none|n\/a|nothing|-)\.?$/i.test(item)) continue;
    if (section === "files") out.changed_files.push(item);
    else if (section === "decisions") out.decisions.push(item);
    else if (section === "remaining") out.remaining.push(item);
    else if (section === "next") next.push(item);
    else {
      const c = parseCheckLine(line);
      if (c) out.checks.push(c);
    }
  }
  out.next = next.join("\n");
  return out;
}

/** What Daiku itself knows. Nothing a handback names can be re-run here yet, so this is empty by default. */
export interface Evidence {
  /** Names of checks Daiku ran or observed itself. */
  confirmed?: string[];
}

/**
 * Only Daiku's own evidence makes a check "daiku". A stated result stays "agent"; no stated result is "unverified".
 * Seeing that a changed file exists is not a check result, so it upgrades nothing.
 */
export function verifyAgainst(checks: HandbackCheck[], evidence: Evidence = {}): HandbackCheck[] {
  const own = new Set((evidence.confirmed ?? []).map((n) => n.toLowerCase()));
  return checks.map((c) => {
    if (c.result === "unknown") return { ...c, verified: "unverified" as const };
    if (own.has(c.name.toLowerCase())) return { ...c, verified: "daiku" as const };
    return { ...c, verified: "agent" as const };
  });
}

// ── Selection helpers ────────────────────────────────────────────────────────────────────────────

type Row<T extends RecordRow["type"]> = RecordRow<T>;
const handbacks = (records: RecordRow[]) => records.filter((r) => r.type === "handback") as Row<"handback">[];

export const failedChecks = (h: HandbackData) => h.checks.filter((c) => c.result === "fail");

/** The status a saved handback implies for its task: failed when any check failed; done only when asked and all pass. */
export const statusAfter = (checks: HandbackCheck[], markDone: boolean): BuildTaskData["status"] | null =>
  checks.some((c) => c.result === "fail") ? "failed" : markDone && checks.length > 0 && checks.every((c) => c.result === "pass") ? "done" : null;

export function latestHandbackFor(records: RecordRow[], taskId: string | null): Row<"handback"> | null {
  return handbacks(records).filter((h) => h.data.task_id === taskId).sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
}

/** The most recent handback, in the project when one is given (handbacks of all work always count). */
export function latestHandbackIn(records: RecordRow[], project: string | null): Row<"handback"> | null {
  return handbacks(records).filter((h) => !project || !h.data.project || h.data.project === project).sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The task a handback's "next" names, when exactly one best match exists among the project's other tasks. */
export function successorOf(tasks: Row<"build_task">[], h: HandbackData): Row<"build_task"> | null {
  const text = norm(h.next);
  if (!text) return null;
  const hits = tasks.filter((t) => t.id !== h.task_id && (!h.project || t.data.project === h.project) && norm(t.data.title) && (text.includes(norm(t.data.title)) || norm(t.data.title).includes(text)));
  hits.sort((a, b) => b.data.title.length - a.data.title.length);
  if (hits.length > 1 && hits[0].data.title.length === hits[1].data.title.length) return null;
  return hits[0] ?? null;
}
