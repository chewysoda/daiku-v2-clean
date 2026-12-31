import { describe, expect, it } from "vitest";
import type { BuildDecisionData, BuildTaskData, HandoffExportData, RecordRow } from "../data/types";
import {
  affectedBy,
  baselineOf,
  buildOrder,
  changesMarkdown,
  chooseMode,
  decisionChanges,
  decisionSnapshot,
  decisionsMarkdown,
  deliveredAfterEdit,
  exportRecord,
  itemChanges,
  newConversation,
  supersede,
  unconfirmedOf,
} from "./continuity";

let clock = 0;
const at = () => new Date(Date.UTC(2026, 10, 1, 0, 0, clock++)).toISOString();
const row = <T extends RecordRow["type"]>(type: T, id: string, data: RecordRow<T>["data"]): RecordRow<T> => ({ id, type, parent_id: null, data, created_at: at(), updated_at: at(), is_sample: false });

const decision = (title: string, over: Partial<BuildDecisionData> = {}): BuildDecisionData => ({
  project: "p1",
  title,
  statement: `${title}.`,
  why: "",
  status: "approved",
  basis: "preference",
  essential: false,
  evidence_ids: [],
  claim_ids: [],
  lab_decision_id: null,
  superseded_by: null,
  depends_on: [],
  ...over,
});
const task = (title: string, over: Partial<BuildTaskData> = {}): BuildTaskData => ({
  project: "p1",
  pack: "pk",
  title,
  goal: `Do ${title}`,
  flow: "",
  status: "todo",
  order: 0,
  prerequisites: [],
  decision_ids: [],
  source_ids: [],
  repo_paths: [],
  pass: "",
  exclusions: "",
  questions: "",
  ...over,
});
const exp = (conv: string | null, over: Partial<HandoffExportData> = {}): HandoffExportData =>
  exportRecord({ project: "p1", pack: "pk", conversation_id: conv, task_id: null, mode: "full", method: "clipboard", edited: false, prints: {}, decisions: {}, task_print: "", tokens_estimate: 10, ...over });

describe("baselines", () => {
  it("an export alone doesn't become the baseline until it's marked shared", () => {
    const c = row("conversation", "c1", newConversation("p1", "pk", "A"));
    const e1 = row("handoff_export", "e1", exp("c1"));
    expect(baselineOf([c, e1], c)).toBeNull();
    expect(unconfirmedOf([c, e1], c).map((e) => e.id)).toEqual(["e1"]);
    const shared = { ...e1, data: { ...e1.data, status: "shared" as const } };
    expect(baselineOf([c, shared], c)?.id).toBe("e1");
  });

  it("an explicitly picked baseline wins over a later shared one", () => {
    const c = row("conversation", "c1", newConversation("p1", "pk", "A"));
    const e1 = row("handoff_export", "e1", exp("c1"));
    const e2 = row("handoff_export", "e2", { ...exp("c1"), status: "shared" });
    expect(baselineOf([c, e1, e2], c)?.id).toBe("e2");
    const picked = { ...c, data: { ...c.data, baseline_export_id: "e1" } };
    expect(baselineOf([picked, e1, e2], picked)?.id).toBe("e1");
  });

  it("ignores exports from another conversation, project or pack", () => {
    const c = row("conversation", "c1", newConversation("p1", "pk", "A"));
    const other = row("handoff_export", "x1", { ...exp("c2"), status: "shared" });
    const wrongPack = row("handoff_export", "x2", { ...exp("c1", { pack: "other" }), status: "shared" });
    const legacy = row("handoff_export", "x3", { ...exp(null), status: "shared" });
    expect(baselineOf([c, other, wrongPack, legacy], c)).toBeNull();
  });

  it("new conversation and missing baseline give a full handoff; continue with a baseline gives changes", () => {
    const c = row("conversation", "c1", newConversation("p1", "pk", "A"));
    const e = row("handoff_export", "e1", { ...exp("c1"), status: "shared" });
    expect(chooseMode(null, null, false).mode).toBe("full");
    expect(chooseMode(c, null, false).mode).toBe("full");
    expect(chooseMode(c, e, false).mode).toBe("changes");
    expect(chooseMode(c, e, true).mode).toBe("full");
  });
});

describe("edited text", () => {
  it("counts only items whose blocks survive unchanged", () => {
    const blocks = { a: ["<file path=\"a.md\">\nalpha\n</file>"], b: ["<file path=\"b.md\">\nbeta\n</file>"] };
    const prints = { a: "pa", b: "pb" };
    const edited = "<file path=\"a.md\">\r\nalpha\r\n</file>\n\nI cut b.";
    expect(deliveredAfterEdit(blocks, prints, edited)).toEqual({ a: "pa" });
    expect(deliveredAfterEdit(blocks, prints, "<file path=\"b.md\">\nbeta changed\n</file>")).toEqual({});
  });
});

describe("items", () => {
  it("sorts added, changed, removed and unchanged", () => {
    expect(itemChanges({ a: "1", b: "2", c: "3" }, { a: "1", b: "x", d: "4" })).toEqual({ added: ["c"], changed: ["b"], removed: ["d"], unchanged: ["a"] });
    expect(itemChanges({ a: "1" }, null).added).toEqual(["a"]);
  });
});

describe("scenario D: two conversations, then a superseded decision", () => {
  it("A sees the change and then the withdrawal; B starts with the approved constraints", () => {
    const offline = row("build_decision", "d1", decision("Store data offline", { essential: true, statement: "Keep everything in local SQLite; no cloud sync." }));
    const a = row("conversation", "cA", newConversation("p1", "pk", "A"));

    // A receives a full export, and the person marks it shared.
    const e1 = row("handoff_export", "e1", { ...exp("cA", { decisions: decisionSnapshot([offline]), prints: { s1: "p" } }), status: "shared" });
    let records: RecordRow[] = [offline, a, e1];
    expect(baselineOf(records, a)?.id).toBe("e1");

    // B is new: a full brief carrying the approved constraint.
    const b = row("conversation", "cB", newConversation("p1", "pk", "B"));
    records = [...records, b];
    expect(chooseMode(b, baselineOf(records, b), false).mode).toBe("full");
    const brief = decisionsMarkdown([offline.data]);
    expect(brief).toContain("Store data offline");
    expect(brief).toContain("hard constraint");

    // A new decision is approved. Continuing A carries only that, plus the hard constraint restated.
    const export1 = row("build_decision", "d2", decision("Export as CSV"));
    let now = [offline, export1];
    let dc = decisionChanges(now, baselineOf([...records, export1], a)!.data.decisions);
    expect(dc.added.map((d) => d.id)).toEqual(["d2"]);
    expect(dc.withdrawn).toEqual([]);
    let md = changesMarkdown({ conversation: "A", since: e1.created_at, task: task("CSV export"), taskChanged: false, essentials: [offline.data], decisions: dc, items: itemChanges({ s1: "p" }, { s1: "p" }), titleOf: (id) => id });
    expect(md).toContain("Export as CSV");
    expect(md).toContain("Hard constraints");
    expect(md).toContain("Keep everything in local SQLite");
    expect(md).toContain("Still the goal");

    // The offline decision is superseded. A, still on its old baseline, is told it's withdrawn.
    const sync = row("build_decision", "d3", decision("Sync to the user's own folder", { essential: true }));
    const superseded = { ...offline, data: { ...offline.data, ...supersede("d3") } };
    now = [superseded, export1, sync];
    dc = decisionChanges(now, e1.data.decisions);
    expect(dc.withdrawn.map((w) => [w.id, w.reason, w.replacement?.id])).toEqual([["d1", "superseded", "d3"]]);
    md = changesMarkdown({ conversation: "A", since: e1.created_at, task: null, taskChanged: false, essentials: [sync.data], decisions: dc, items: itemChanges({}, {}), titleOf: (id) => id });
    expect(md).toContain("Withdrawn: stop following these");
    expect(md).toContain("~~Store data offline");
    expect(md).toContain("Superseded by “Sync to the user's own folder”");
  });

  it("a decision put back to proposed or deleted is withdrawn too", () => {
    const d = row("build_decision", "d1", decision("X"));
    const snap = decisionSnapshot([d]);
    expect(decisionChanges([{ ...d, data: { ...d.data, status: "proposed" } }], snap).withdrawn[0].reason).toBe("reopened");
    expect(decisionChanges([], snap).withdrawn[0].reason).toBe("deleted");
    // Proposed decisions never go out as instructions, so they're never "withdrawn".
    expect(decisionSnapshot([{ ...d, data: { ...d.data, status: "proposed" } }])).toEqual({});
  });
});

describe("decisions markdown", () => {
  it("separates evidence, choices and assumptions, and keeps proposals apart", () => {
    const md = decisionsMarkdown(
      [decision("E", { basis: "evidence", evidence_ids: ["s1"] }), decision("P"), decision("A", { basis: "assumption" }), decision("Q", { status: "proposed" }), decision("Old", { status: "superseded" })],
      (id) => (id === "s1" ? "Datasheet" : undefined),
    );
    expect(md.indexOf("Backed by evidence")).toBeLessThan(md.indexOf("The person's choices"));
    expect(md).toContain("evidence: Datasheet");
    expect(md).toContain("Assumptions");
    expect(md).toContain("Proposed, not decided");
    expect(md).not.toContain("Old");
  });
});

describe("impact and order", () => {
  it("finds decisions and tasks touched by a requirement, including dependent tasks", () => {
    const d = row("build_decision", "d1", decision("Offline", { depends_on: ["Works without internet"] }));
    const t1 = row("build_task", "t1", task("Storage", { decision_ids: ["d1"] }));
    const t2 = row("build_task", "t2", task("Export", { prerequisites: ["t1"] }));
    const t3 = row("build_task", "t3", task("Theme"));
    const hit = affectedBy({ requirement: "works without internet" }, [d], [t1, t2, t3]);
    expect(hit.decisions.map((x) => x.id)).toEqual(["d1"]);
    expect(hit.tasks.map((x) => x.id)).toEqual(["t1", "t2"]);
  });

  it("orders by prerequisites and reports a cycle", () => {
    const t1 = row("build_task", "t1", task("B", { order: 0, prerequisites: ["t2"] }));
    const t2 = row("build_task", "t2", task("A", { order: 1 }));
    expect(buildOrder([t1, t2]).order.map((t) => t.id)).toEqual(["t2", "t1"]);
    const c1 = row("build_task", "c1", task("x", { prerequisites: ["c2"] }));
    const c2 = row("build_task", "c2", task("y", { prerequisites: ["c1"] }));
    expect(buildOrder([c1, c2]).cycle.length).toBeGreaterThan(0);
  });
});
