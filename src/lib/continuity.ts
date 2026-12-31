/**
 * Which conversation has what. A named pack can go to several agent conversations, and each one has its own
 * baseline: the export the person says that conversation actually received. Everything here is pure, so the
 * rules can be tested without the app.
 *
 * The rules:
 * - Copying or saving proves only that an export left Daiku ("exported"). It becomes a conversation's
 *   baseline only when the person marks it shared, or picks it as the baseline.
 * - A cancelled, failed or draft export is never recorded, so it can't move a baseline.
 * - When the person edits the outgoing text, only the items whose blocks survive intact count as delivered.
 * - A conversation belongs to one project and one pack. A baseline from anywhere else is ignored.
 * - History from before conversations existed belongs to none, so it can only start a fresh handoff.
 */
import type {
  BuildDecisionData,
  BuildTaskData,
  ConversationData,
  ExportedDecision,
  HandoffExportData,
  RecordRow,
} from "../data/types";
import { fingerprint } from "./packBudget";

type Row<T extends RecordRow["type"]> = RecordRow<T>;

export const conversationsFor = (records: RecordRow[], project: string, pack: string) =>
  (records.filter((r) => r.type === "conversation") as Row<"conversation">[]).filter((c) => c.data.project === project && c.data.pack === pack);

export const exportsOf = (records: RecordRow[], conversationId: string) =>
  (records.filter((r) => r.type === "handoff_export") as Row<"handoff_export">[])
    .filter((e) => e.data.conversation_id === conversationId)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

/** The export a conversation is known to have, or null when it has none yet. */
export function baselineOf(records: RecordRow[], conversation: Row<"conversation">): Row<"handoff_export"> | null {
  const own = exportsOf(records, conversation.id).filter((e) => e.data.project === conversation.data.project && e.data.pack === conversation.data.pack);
  const picked = conversation.data.baseline_export_id ? own.find((e) => e.id === conversation.data.baseline_export_id) : undefined;
  if (picked) return picked;
  const shared = own.filter((e) => e.data.status === "shared");
  return shared.length ? shared[shared.length - 1] : null;
}

/** Exports made but not yet confirmed as received: shown so the person can mark one shared. */
export const unconfirmedOf = (records: RecordRow[], conversation: Row<"conversation">) => {
  const base = baselineOf(records, conversation);
  return exportsOf(records, conversation.id).filter((e) => e.data.status === "exported" && (!base || e.created_at > base.created_at));
};

// ── Decisions ────────────────────────────────────────────────────────────────────────────────────

export const decisionPrint = (d: BuildDecisionData) => fingerprint(JSON.stringify([d.title, d.statement, d.status, d.essential, d.basis]));

/** What an export says about each decision it carried. Only approved ones are instructions; the rest are context. */
export function decisionSnapshot(decisions: Row<"build_decision">[]): Record<string, ExportedDecision> {
  return Object.fromEntries(decisions.filter((d) => d.data.status === "approved").map((d) => [d.id, { status: d.data.status, print: decisionPrint(d.data), title: d.data.title, statement: d.data.statement }]));
}

export interface DecisionChanges {
  added: Row<"build_decision">[];
  changed: Row<"build_decision">[];
  /** Approved in the baseline, and not any more: superseded, put back to proposed, or deleted. */
  withdrawn: { id: string; title: string; statement: string; replacement: Row<"build_decision"> | null; reason: "superseded" | "reopened" | "deleted" }[];
}

export function decisionChanges(now: Row<"build_decision">[], baseline: Record<string, ExportedDecision> | null): DecisionChanges {
  const base = baseline ?? {};
  const byId = new Map(now.map((d) => [d.id, d]));
  const approved = now.filter((d) => d.data.status === "approved");
  const added = approved.filter((d) => !base[d.id]);
  const changed = approved.filter((d) => base[d.id] && base[d.id].print !== decisionPrint(d.data));
  const withdrawn: DecisionChanges["withdrawn"] = [];
  for (const [id, was] of Object.entries(base)) {
    if (was.status !== "approved") continue;
    const d = byId.get(id);
    if (d?.data.status === "approved") continue;
    const replacement = d?.data.superseded_by ? (byId.get(d.data.superseded_by) ?? null) : null;
    withdrawn.push({ id, title: was.title, statement: was.statement, replacement, reason: !d ? "deleted" : d.data.status === "superseded" ? "superseded" : "reopened" });
  }
  return { added, changed, withdrawn };
}

/** Supersedes one decision with another: the old one stops being an instruction, the new one is approved. */
export const supersede = (replacementId: string): Partial<BuildDecisionData> => ({ status: "superseded", superseded_by: replacementId });

// ── Items ────────────────────────────────────────────────────────────────────────────────────────

export interface ItemChanges {
  added: string[];
  changed: string[];
  removed: string[];
  unchanged: string[];
}

export function itemChanges(now: Record<string, string>, baseline: Record<string, string> | null): ItemChanges {
  const base = baseline ?? {};
  const out: ItemChanges = { added: [], changed: [], removed: [], unchanged: [] };
  for (const [id, print] of Object.entries(now)) {
    if (!(id in base)) out.added.push(id);
    else if (base[id] !== print) out.changed.push(id);
    else out.unchanged.push(id);
  }
  for (const id of Object.keys(base)) if (!(id in now)) out.removed.push(id);
  return out;
}

/**
 * What actually went when the person edited the text: an item counts only when every one of its file blocks
 * is still there, unchanged. Anything cut or rewritten isn't recorded as delivered.
 */
export function deliveredAfterEdit(blocks: Record<string, string[]>, prints: Record<string, string>, editedText: string): Record<string, string> {
  const norm = (t: string) => t.replace(/\r\n/g, "\n").trim();
  const text = norm(editedText);
  return Object.fromEntries(Object.entries(prints).filter(([id]) => (blocks[id] ?? []).length > 0 && blocks[id].every((b) => text.includes(norm(b)))));
}

// ── Choosing the handoff ────────────────────────────────────────────────────────────────────────

export type HandoffMode = "full" | "changes";

/**
 * New conversation: always full. Continue: changes against the baseline, or full when there is no baseline
 * (nothing confirmed yet), or when the person asks for a full refresh.
 */
export function chooseMode(conversation: Row<"conversation"> | null, baseline: Row<"handoff_export"> | null, refresh: boolean): { mode: HandoffMode; why: string } {
  if (!conversation) return { mode: "full", why: "A new conversation gets a self-contained brief." };
  if (refresh) return { mode: "full", why: "Full refresh, for a chat that has lost its context." };
  if (!baseline) return { mode: "full", why: `Nothing is confirmed as received in “${conversation.data.name}” yet, so it gets everything.` };
  return { mode: "changes", why: `Only what changed since the export of ${baseline.created_at.slice(0, 16).replace("T", " ")} that “${conversation.data.name}” has.` };
}

export const taskPrint = (t: BuildTaskData | null | undefined) => (t ? fingerprint(JSON.stringify([t.title, t.goal, t.flow, t.pass, t.exclusions, t.prerequisites, t.decision_ids, t.repo_paths, ...(t.questions.trim() ? [t.questions] : [])])) : "");

const bullet = (l: string) => `- ${l}`;
const linesOf = (t: string) =>
  t
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);

/** A decision as the agent reads it, with what it rests on said plainly. */
export function decisionLine(d: BuildDecisionData, sourceTitle: (id: string) => string | undefined = () => undefined): string {
  const basis =
    d.basis === "preference"
      ? "the person's choice"
      : d.basis === "assumption"
        ? "an assumption, not yet backed by evidence"
        : `evidence${d.evidence_ids.length ? `: ${d.evidence_ids.map((id) => sourceTitle(id) ?? "a source").join("; ")}` : ", but no source is linked yet"}`;
  return `- **${d.title}**${d.essential ? " (hard constraint)" : ""}: ${d.statement.trim() || d.title}\n  - Rests on ${basis}.${d.why.trim() ? ` Why: ${d.why.trim()}` : ""}`;
}

/** The decisions block of a self-contained brief: approved ones as instructions, split by what they rest on, then open ones. */
export function decisionsMarkdown(decisions: BuildDecisionData[], sourceTitle?: (id: string) => string | undefined): string {
  const approved = decisions.filter((d) => d.status === "approved");
  const proposed = decisions.filter((d) => d.status === "proposed");
  if (!approved.length && !proposed.length) return "";
  const part = (title: string, list: BuildDecisionData[]) => (list.length ? `### ${title}\n\n${list.map((d) => decisionLine(d, sourceTitle)).join("\n")}\n\n` : "");
  return `## Decisions\n\nApproved decisions are instructions. Follow them, and ask before going against one.\n\n${part("Backed by evidence", approved.filter((d) => d.basis === "evidence"))}${part("The person's choices", approved.filter((d) => d.basis === "preference"))}${part("Assumptions (unproven, say if one matters)", approved.filter((d) => d.basis === "assumption"))}${
    proposed.length ? `### Proposed, not decided\n\nNot instructions yet. Don't build on these without asking.\n\n${proposed.map((d) => `- ${d.title}: ${d.statement.trim() || d.title}`).join("\n")}\n\n` : ""
  }`;
}

export function taskMarkdown(task: BuildTaskData, prerequisites: { title: string; status: string; result: string }[] = []): string {
  const pass = linesOf(task.pass);
  const flow = linesOf(task.flow);
  return `## Current task: ${task.title || "Untitled task"}

${task.goal.trim() || "_No goal written. Ask what this task is for._"}
${flow.length ? `\n### Intended user flow\n\n${flow.map((l, n) => `${n + 1}. ${l}`).join("\n")}\n` : ""}
### Pass conditions

${pass.length ? pass.map((l) => `- [ ] ${l}`).join("\n") : "_None written. Say how you'd show it works, and wait for an OK._"}
${linesOf(task.exclusions).length ? `\n### Not part of this task\n\n${linesOf(task.exclusions).map(bullet).join("\n")}\n` : ""}${linesOf(task.questions).length ? `\n### Open questions (ask, don't decide)\n\n${linesOf(task.questions).map(bullet).join("\n")}\n` : ""}${
    prerequisites.length ? `\n### Done before this\n\n${prerequisites.map((p) => `- ${p.title}: ${p.status}${p.result ? ` (${p.result})` : ""}`).join("\n")}\n` : ""
  }${task.repo_paths.length ? `\n### Where in the repository\n\n${task.repo_paths.map((p) => `- \`${p}\``).join("\n")}\n` : ""}`;
}

/**
 * A change-only handoff for a conversation that already has a baseline. It still restates the goal and the
 * hard constraints, so it reads on its own, and it names every withdrawn instruction.
 */
export function changesMarkdown(args: {
  conversation: string;
  since: string;
  task: BuildTaskData | null;
  taskChanged: boolean;
  essentials: BuildDecisionData[];
  decisions: DecisionChanges;
  items: ItemChanges;
  titleOf: (id: string) => string;
  sourceTitle?: (id: string) => string | undefined;
  /** New or changed, but too big for the pack's budget this time. */
  held?: string[];
}): string {
  const { decisions: dc, items } = args;
  const parts: string[] = [];
  parts.push(`# Update for “${args.conversation}”\n\nThis carries only what changed since the handoff of ${args.since.slice(0, 16).replace("T", " ")} that this conversation already has. Everything else from that handoff still holds, except what is withdrawn below. If you've lost track of the earlier handoff, say so and ask for a full refresh.`);
  if (args.task) parts.push(`## Still the goal\n\n**${args.task.title || "Current task"}**: ${args.task.goal.trim() || "_No goal written._"}${args.taskChanged ? "\n\nThe task itself changed. Its current version follows." : ""}`);
  if (args.task && args.taskChanged) parts.push(taskMarkdown(args.task).trim());
  if (args.essentials.length) parts.push(`## Hard constraints (unchanged unless listed below)\n\n${args.essentials.map((d) => `- **${d.title}**: ${d.statement.trim() || d.title}`).join("\n")}`);
  if (dc.withdrawn.length)
    parts.push(
      `## Withdrawn: stop following these\n\nThese were instructions in the earlier handoff. They no longer apply.\n\n${dc.withdrawn
        .map((w) => `- ~~${w.title}: ${w.statement || w.title}~~ ${w.reason === "superseded" ? `Superseded${w.replacement ? ` by “${w.replacement.data.title}”` : ""}.` : w.reason === "reopened" ? "Reopened: undecided again, so ask." : "Removed."}`)
        .join("\n")}`,
    );
  if (dc.added.length) parts.push(`## New decisions\n\n${dc.added.map((d) => decisionLine(d.data, args.sourceTitle)).join("\n")}`);
  if (dc.changed.length) parts.push(`## Changed decisions (these replace the earlier wording)\n\n${dc.changed.map((d) => decisionLine(d.data, args.sourceTitle)).join("\n")}`);
  const list = (ids: string[]) => ids.map((id) => `- ${args.titleOf(id)}`).join("\n");
  if (items.added.length) parts.push(`## New material\n\n${list(items.added)}`);
  if (items.changed.length) parts.push(`## Changed material\n\n${list(items.changed)}`);
  if (args.held?.length) parts.push(`## Held back to fit the budget\n\nThese are new or changed but not included. Ask for any you need:\n\n${list(args.held)}`);
  if (items.removed.length) parts.push(`## No longer part of this work\n\nDon't rely on these any more:\n\n${list(items.removed)}`);
  const nothing = !dc.withdrawn.length && !dc.added.length && !dc.changed.length && !items.added.length && !items.changed.length && !items.removed.length && !args.held?.length && !args.taskChanged;
  if (nothing) parts.push("## Nothing else changed\n\nCarry on from the earlier handoff.");
  return `${parts.join("\n\n")}\n`;
}

// ── Impact of a change ──────────────────────────────────────────────────────────────────────────

/**
 * What to review when a requirement or decision changes: decisions that depend on it, tasks that use any of
 * those, and tasks that build on an affected task.
 */
export function affectedBy(changed: { decisionId?: string; requirement?: string }, decisions: Row<"build_decision">[], tasks: Row<"build_task">[]) {
  const key = changed.requirement?.trim().toLowerCase();
  const hitDecisions = decisions.filter((d) => d.id === changed.decisionId || (key && d.data.depends_on.some((x) => x.trim().toLowerCase() === key)));
  const ids = new Set(hitDecisions.map((d) => d.id));
  const hitTasks = new Set(tasks.filter((t) => t.data.decision_ids.some((id) => ids.has(id)) || (key && linesOf(t.data.pass).some((l) => l.toLowerCase().includes(key)))).map((t) => t.id));
  // Tasks that build on an affected task are affected too.
  for (let grew = true; grew; ) {
    grew = false;
    for (const t of tasks) {
      if (hitTasks.has(t.id) || !t.data.prerequisites.some((p) => hitTasks.has(p))) continue;
      hitTasks.add(t.id);
      grew = true;
    }
  }
  return { decisions: hitDecisions, tasks: tasks.filter((t) => hitTasks.has(t.id)) };
}

// ── Build order ─────────────────────────────────────────────────────────────────────────────────

/** Tasks in an order that respects prerequisites, then the person's own order. A cycle is reported, not hidden. */
export function buildOrder(tasks: Row<"build_task">[]): { order: Row<"build_task">[]; cycle: string[] } {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const ranked = [...tasks].sort((a, b) => a.data.order - b.data.order || a.created_at.localeCompare(b.created_at));
  const out: Row<"build_task">[] = [];
  const state = new Map<string, "visiting" | "done">();
  const cycle: string[] = [];
  const visit = (t: Row<"build_task">, path: string[]) => {
    if (state.get(t.id) === "done") return;
    if (state.get(t.id) === "visiting") {
      if (!cycle.length) cycle.push(...path.slice(path.indexOf(t.id)), t.id);
      return;
    }
    state.set(t.id, "visiting");
    for (const p of t.data.prerequisites) {
      const pre = byId.get(p);
      if (pre) visit(pre, [...path, t.id]);
    }
    state.set(t.id, "done");
    out.push(t);
  };
  for (const t of ranked) visit(t, []);
  return { order: out, cycle };
}

/** A task can start once every prerequisite is done. */
export const blockedBy = (task: Row<"build_task">, tasks: Row<"build_task">[]) => task.data.prerequisites.map((id) => tasks.find((t) => t.id === id)).filter((t): t is Row<"build_task"> => !!t && t.data.status !== "done");

export const newConversation = (project: string, pack: string, name: string, taskId: string | null = null): ConversationData => ({ project, pack, name: name.trim() || "Conversation", task_id: taskId, baseline_export_id: null });

export const exportRecord = (fields: Omit<HandoffExportData, "status">): HandoffExportData => ({ ...fields, status: "exported" });
