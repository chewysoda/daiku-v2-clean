/** Scenarios C and D at the store level: what is recorded, and what each conversation is told. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRepo } from "../../data/repo";
import { selectRecords, useStore } from "../../data/store";
import { BuildDecisionData } from "../../data/types";

const save = vi.fn();
const copy = vi.fn();
vi.mock("../../lib/saveFile", async (orig) => ({ ...(await orig<object>()), saveBytes: (...a: unknown[]) => save(...a) }));
vi.mock("../../lib/platform", async (orig) => ({ ...(await orig<object>()), copyText: (...a: unknown[]) => copy(...a) }));

import { copyHandoff, createConversation, exportData, markShared, prepareHandoff, saveHandoff, setBaseline } from "./conversationHandoff";

const decision = (title: string, over: Partial<BuildDecisionData> = {}): BuildDecisionData => ({
  project: "",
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
const exportsNow = () => selectRecords(useStore.getState().records, "handoff_export");

describe("conversation handoffs", () => {
  beforeEach(async () => {
    save.mockReset();
    copy.mockReset();
    await useStore.getState().init(new MemoryRepo());
    useStore.getState().addRecord("note", null, { title: "Storage notes", body: "IndexedDB is fine for 50 MB." });
  });

  it("C: a cancelled save and a failed copy record nothing; a copy that works records exactly one export", async () => {
    const s = useStore.getState();
    const p = await prepareHandoff(s, { conversationId: null, taskId: null });
    save.mockResolvedValue(null);
    expect((await saveHandoff(p, "x.zip")).status).toBe("cancelled");
    copy.mockResolvedValue(false);
    expect((await copyHandoff(p)).status).toBe("failed");
    expect(exportsNow()).toHaveLength(0);
    copy.mockResolvedValue(true);
    expect((await copyHandoff(p)).status).toBe("done");
    expect(exportsNow()).toHaveLength(1);
    expect(exportsNow()[0].data.status).toBe("exported");
  });

  it("D: B gets the constraint; A gets the change; then A sees the withdrawal", async () => {
    const s = useStore.getState();
    const offline = s.addRecord("build_decision", null, decision("Store data offline", { essential: true, statement: "Keep everything in local storage; no cloud sync." }));
    const task = s.addRecord("build_task", null, {
      project: "", pack: "", title: "CSV export", goal: "Let people export their entries as CSV.", flow: "Open Settings\nPress Export", status: "todo", order: 0,
      prerequisites: [], decision_ids: [offline.id], source_ids: [], repo_paths: ["src/export.ts"], pass: "A CSV downloads\nNo network request is made", exclusions: "", questions: "",
    });
    const a = createConversation("A", task.id);

    // A: first handoff is full, and carries the constraint.
    copy.mockResolvedValue(true);
    let p = await prepareHandoff(useStore.getState(), { conversationId: a.id, taskId: task.id });
    expect(p.mode).toBe("full");
    expect(p.text).toContain("Keep everything in local storage");
    expect(p.text).toContain("No network request is made");
    const first = await copyHandoff(p);
    // Exported but not confirmed: continuing A would still send everything.
    expect((await prepareHandoff(useStore.getState(), { conversationId: a.id, taskId: task.id })).mode).toBe("full");
    markShared(first.exportId!);

    // B: a new conversation gets the full brief with the approved constraint.
    const b = createConversation("B", task.id);
    const pb = await prepareHandoff(useStore.getState(), { conversationId: b.id, taskId: task.id });
    expect(pb.mode).toBe("full");
    expect(pb.text).toContain("Store data offline");

    // A new decision: continuing A sends only the change, with the goal and the hard constraint restated.
    useStore.getState().addRecord("build_decision", null, decision("Comma separated, UTF-8"));
    p = await prepareHandoff(useStore.getState(), { conversationId: a.id, taskId: task.id });
    expect(p.mode).toBe("changes");
    expect(p.text).toContain("Comma separated, UTF-8");
    expect(p.text).toContain("Let people export their entries as CSV.");
    expect(p.text).toContain("Keep everything in local storage");
    expect(p.text).not.toContain("Storage notes");
    const second = await copyHandoff(p);
    markShared(second.exportId!);

    // Supersede the offline decision. A, on its baseline, is told it's withdrawn.
    const sync = useStore.getState().addRecord("build_decision", null, decision("Sync to the user's own folder", { essential: true }));
    useStore.getState().updateRecord<"build_decision">(offline.id, { status: "superseded", superseded_by: sync.id });
    p = await prepareHandoff(useStore.getState(), { conversationId: a.id, taskId: task.id });
    expect(p.text).toContain("Withdrawn: stop following these");
    expect(p.text).toContain("~~Store data offline");
    expect(p.text).toContain("Sync to the user's own folder");

    // A full refresh for a chat that lost its context drops the withdrawn decision entirely.
    const refresh = await prepareHandoff(useStore.getState(), { conversationId: a.id, taskId: task.id, refresh: true });
    expect(refresh.mode).toBe("full");
    expect(refresh.text).not.toContain("Keep everything in local storage");
  });

  it("an explicitly picked baseline is used even before it's marked shared", async () => {
    copy.mockResolvedValue(true);
    const a = createConversation("A", null);
    const r = await copyHandoff(await prepareHandoff(useStore.getState(), { conversationId: a.id, taskId: null }));
    setBaseline(a.id, r.exportId!);
    expect((await prepareHandoff(useStore.getState(), { conversationId: a.id, taskId: null })).mode).toBe("changes");
  });

  it("edited text records only the items whose blocks survived", async () => {
    useStore.getState().addRecord("build_decision", null, decision("Offline"));
    const a = createConversation("A", null);
    const p = await prepareHandoff(useStore.getState(), { conversationId: a.id, taskId: null });
    const noteId = Object.entries(p.itemPaths).find(([, path]) => path.includes("Storage notes"))![0];
    expect(p.prints[noteId]).toBeTruthy();
    // The person cut the note and the decisions out before sending.
    const edited = Object.entries(p.blocks)
      .filter(([path]) => !path.includes("Storage notes") && path !== "DECISIONS.md")
      .map(([, b]) => b)
      .join("\n\n");
    const data = exportData(p, "clipboard", edited);
    expect(data.edited).toBe(true);
    expect(data.prints[noteId]).toBeUndefined();
    expect(data.decisions).toEqual({});
    // Unedited, everything counts.
    expect(exportData(p, "clipboard").prints[noteId]).toBe(p.prints[noteId]);
  });
});

describe("a budget on a continuing conversation", () => {
  it("never calls something withdrawn because it didn't fit, and doesn't record it as delivered", async () => {
    await useStore.getState().init(new MemoryRepo());
    copy.mockReset().mockResolvedValue(true);
    const s = useStore.getState();
    s.setSetting("pack_plan", JSON.stringify({ budget: 6000 }));
    s.addRecord("note", null, { title: "Kept note", body: "word ".repeat(1500) });
    const c = createConversation("Chat", null);
    const first = await copyHandoff(await prepareHandoff(useStore.getState(), { conversationId: c.id, taskId: null }));
    markShared((first as { exportId: string }).exportId);
    const kept = selectRecords(useStore.getState().records, "note").find((n) => n.data.title === "Kept note")!;
    useStore.getState().updateRecord<"note">(kept.id, { body: "word ".repeat(1500) + "changed" });
    const huge = s.addRecord("note", null, { title: "Huge note", body: "word ".repeat(9000) });
    const p = await prepareHandoff(useStore.getState(), { conversationId: c.id, taskId: null });
    expect(p.mode).toBe("changes");
    expect(p.text).not.toContain("No longer part of this work");
    expect(p.text).toContain("Held back to fit the budget");
    expect(p.prints[huge.id]).toBeUndefined();
    expect(p.tokens).toBeLessThan(6000);
  });
});
