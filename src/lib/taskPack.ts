/**
 * Pure rules for the task-specific pack view: why a row is in or out, how big it is, and which hard
 * constraints would be missing from an export. Sizes are estimates throughout.
 */
import type { BuildDecisionData, RecordRow } from "../data/types";
import { lines, parseMust, type AppSpec } from "./appSpec";
import type { PackPlan } from "./packPlan";

interface RowLike {
  place: "pinned" | "included" | "out";
  reason: string;
}

/** Why a pack row is in or out, in a few plain words. */
export function inclusionReason(row: RowLike, plan?: Pick<PackPlan, "pinned" | "priority"> & { excluded?: string[] }, id?: string): string {
  if (row.place === "out") return row.reason || "Left out";
  if (row.place === "pinned") {
    if (plan && id && plan.priority[id] === "must" && !plan.pinned.includes(id)) return "Priority must";
    return "Pinned by you";
  }
  if (plan && id && plan.priority[id] === "high") return "Included, high priority";
  return "Included, nothing changed";
}

export const shareOf = (tokens: number, total: number) => (total > 0 ? Math.round((tokens / total) * 100) : 0);

/** "~120 tokens · 12%" */
export const sizeLabel = (tokens: number, total: number, format: (n: number) => string = (n) => String(n)) => `~${format(tokens)} tokens · ${shareOf(tokens, total)}%`;

/** Hard constraints that would not go out as instructions: written but still only proposed. */
export function essentialGaps(decisions: RecordRow<"build_decision">[]): RecordRow<"build_decision">[] {
  return decisions.filter((d) => d.data.essential && d.data.status === "proposed");
}

/** Brief lines a decision could depend on: must-haves (without their checks) and constraints. */
export function dependencyCandidates(spec: Pick<AppSpec, "must" | "constraints">): string[] {
  return [...new Set([...lines(spec.must).map((l) => parseMust(l).text), ...lines(spec.constraints)].filter(Boolean))];
}

/** The id of a decision's replacement chain end: follows superseded_by, stopping on a loop. */
export function replacementOf(d: BuildDecisionData, all: RecordRow<"build_decision">[]): RecordRow<"build_decision"> | null {
  const seen = new Set<string>();
  let cur: BuildDecisionData | undefined = d;
  let found: RecordRow<"build_decision"> | null = null;
  while (cur?.superseded_by && !seen.has(cur.superseded_by)) {
    seen.add(cur.superseded_by);
    found = all.find((x) => x.id === cur!.superseded_by) ?? null;
    cur = found?.data;
  }
  return found;
}
