import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRepo } from "./repo";
import { nextConceptLabel, useStore } from "./store";
import { BoardItem, TableName, Tables } from "./types";

/** A repo that can be told to fail, and counts its writes. */
class FlakyRepo extends MemoryRepo {
  failing = 0;
  writes = 0;
  tables: TableName[] = [];
  async putMany<T extends TableName>(table: T, rows: Tables[T][]) {
    this.writes++;
    this.tables.push(table);
    if (this.failing > 0) {
      this.failing--;
      throw new Error("database is locked");
    }
    return super.putMany(table, rows);
  }
}

async function start() {
  const repo = new FlakyRepo();
  // Marked as already seeded, so the store starts empty rather than with the samples.
  for (const id of ["seeded", "seeded_v2", "seeded_v3"]) await repo.put("settings", { id, value: "1" });
  await useStore.getState().init(repo);
  repo.writes = 0;
  return repo;
}

const item = (id: string, board_id: string, x = 0): BoardItem =>
  ({ id, board_id, kind: "sticky", x, y: 0, w: 10, h: 10, rotation: 0, z: 0, asset_id: null, data: {}, updated_at: "" }) as unknown as BoardItem;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("saving", () => {
  it("writes a whole canvas change in one go", async () => {
    const repo = await start();
    const board = useStore.getState().createBoard("Study");
    await useStore.getState().flush();
    repo.tables = [];
    useStore.getState().putItems([item("i1", board.id), item("i2", board.id), item("i3", board.id)]);
    await useStore.getState().flush();
    expect(repo.tables.filter((t) => t === "board_items")).toHaveLength(1);
    expect((await repo.all("board_items")).map((i) => i.id).sort()).toEqual(["i1", "i2", "i3"]);
  });

  it("retries a failed save with what's current, not the stale version", async () => {
    const repo = await start();
    const board = useStore.getState().createBoard("Study");
    await useStore.getState().flush();
    repo.failing = 1;
    useStore.getState().putItems([item("i1", board.id, 1)]);
    await useStore.getState().flush();
    expect(useStore.getState().saveError).toContain("locked");

    useStore.getState().putItems([item("i1", board.id, 2)]);
    await useStore.getState().flush();
    // Still flagged: the earlier failure hasn't been put right yet.
    expect(useStore.getState().saveError).toContain("locked");

    await useStore.getState().retrySaves();
    expect(useStore.getState().saveError).toBeNull();
    expect((await repo.all("board_items")).find((i) => i.id === "i1")?.x).toBe(2);
  });

  it("retries once by itself, then waits to be asked", async () => {
    const repo = await start();
    repo.failing = 5;
    useStore.getState().setSetting("name", "Ada");
    await useStore.getState().flush();
    await vi.advanceTimersByTimeAsync(2500);
    await useStore.getState().flush();
    const after = repo.writes;
    await vi.advanceTimersByTimeAsync(10000);
    expect(repo.writes).toBe(after);
    expect(useStore.getState().saveError).not.toBeNull();

    repo.failing = 0;
    await useStore.getState().retrySaves();
    expect(useStore.getState().saveError).toBeNull();
    expect((await repo.all("settings")).find((s) => s.id === "name")?.value).toBe("Ada");
  });
});

describe("deleting a board", () => {
  it("takes the evidence for its claims with it", async () => {
    await start();
    const s = useStore.getState();
    const board = s.createBoard("Study");
    s.putAsset({ id: "a1", kind: "link", title: "Source", file_path: null, preview: null, source_url: null, credit: null, via: null, captured_at: "", provenance: "unknown", palette_lab: [], width: null, height: null, tags: "", notes: "", is_sample: false });
    const kept = s.addClaim("Elsewhere", null);
    const gone = s.addClaim("On the board", board.id);
    s.linkEvidence("a1", "claim", kept.id);
    s.linkEvidence("a1", "claim", gone.id);

    useStore.getState().deleteBoard(board.id);
    expect(useStore.getState().evidence_links.map((e) => e.target_id)).toEqual([kept.id]);
  });
});

describe("deleting a decision", () => {
  it("takes its records with it and leaves no ids behind in projects", async () => {
    await start();
    const s = useStore.getState();
    const board = s.createBoard("Study");
    const decision = s.createDecision("Which base?", board.id);
    const other = s.createDecision("Other", null);
    const req = s.addRecord("requirement", decision.id, {} as never);
    const kept = s.addRecord("requirement", other.id, {} as never);
    const project = s.addRecord("project", null, { name: "P", working: true, board_ids: [board.id], decision_ids: [decision.id, other.id], asset_ids: [], record_ids: [] });

    useStore.getState().deleteDecision(decision.id);
    const ids = useStore.getState().records.map((r) => r.id);
    expect(ids).not.toContain(req.id);
    expect(ids).toContain(kept.id);
    const after = () => useStore.getState().records.find((r) => r.id === project.id)!.data as { board_ids: string[]; decision_ids: string[] };
    expect(after().decision_ids).toEqual([other.id]);

    useStore.getState().deleteBoard(board.id);
    expect(after().board_ids).toEqual([]);
  });
});

describe("concept labels", () => {
  it("reuses the first free letter and goes past Z", () => {
    expect(nextConceptLabel([])).toBe("A");
    expect(nextConceptLabel(["A", "C"])).toBe("B");
    const all = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i));
    expect(nextConceptLabel(all)).toBe("AA");
    expect(nextConceptLabel([...all, "AA"])).toBe("AB");
  });
});

describe("first launch", () => {
  it("starts with the ESP32 example and nothing else", async () => {
    vi.useRealTimers();
    await useStore.getState().init(new MemoryRepo());
    const s = useStore.getState();
    expect(s.boards.map((b) => b.id).sort()).toEqual(["b-esp32", "b-esp32-case"]);
    expect(s.decisions.map((d) => d.id).sort()).toEqual(["d-esp32", "d-esp32-case"]);
    expect(s.records.filter((r) => r.type === "project").map((r) => r.id)).toEqual(["pr-esp32"]);
    expect(s.assets.every((a) => a.id.startsWith("esp-"))).toBe(true);
    expect(s.config.claude_brief).toContain("ESP32");
  });
});

describe("upgrading from the older samples", () => {
  // What an older install has: the retired samples, the first ESP32 example, and some work of the person's own.
  const older = async () => {
    vi.useRealTimers();
    const repo = new MemoryRepo();
    for (const id of ["seeded", "seeded_v2", "seeded_v3", "seeded_v4", "seeded_v5"]) await repo.put("settings", { id, value: "1" });
    const sample = { is_sample: true, created_at: "2026-01-01T00:00:00Z" };
    await repo.put("boards", { id: "b-furniture", name: "Furniture Study", version: 1, share: {}, updated_at: "2026-01-01T00:00:00Z", ...sample });
    await repo.put("board_items", { id: "i-mine-on-old", board_id: "b-furniture", kind: "sticky", x: 0, y: 0, w: 10, h: 10, rotation: 0, z: 1, asset_id: null, data: { text: "mine" }, updated_at: "" });
    await repo.put("assets", { id: "a-oak", kind: "image", title: "Rift oak", file_path: null, preview: "oak", source_url: null, credit: null, via: null, captured_at: "", provenance: "human", palette_lab: [], width: 1, height: 1, tags: "", notes: "", is_sample: true });
    await repo.put("decisions", { id: "d-chair", board_id: "b-furniture", title: "Which chair base?", ...sample });
    await repo.put("concepts", { id: "k-a", decision_id: "d-chair", label: "A", name: "Oak", asset_id: null, flag: "", sort: 0 });
    await repo.put("scores", { id: "s-a", concept_id: "k-a", criterion_id: "q", value: 3, is_assumption: true });
    await repo.put("records", { id: "r-R1", type: "requirement", parent_id: "d-chair", data: {} as never, updated_at: "", ...sample });
    await repo.put("records", { id: "note-agents", type: "note", parent_id: null, data: { title: "Agent research file", body: "" }, updated_at: "", ...sample });
    // The first ESP32 example, before it grew, and the person's own board.
    await repo.put("boards", { id: "b-esp32", name: "ESP32 Node Programmer", version: 1, share: {}, updated_at: "2026-01-01T00:00:00Z", ...sample });
    await repo.put("records", { id: "pr-esp32", type: "project", parent_id: null, data: { name: "ESP32 Node Programmer", working: true, board_ids: ["b-esp32", "b-mine"], decision_ids: [], asset_ids: [], record_ids: [] }, updated_at: "", ...sample });
    await repo.put("boards", { id: "b-mine", name: "My board", version: 1, share: {}, updated_at: "2026-01-02T00:00:00Z", is_sample: false, created_at: "" });
    await useStore.getState().init(repo);
    return useStore.getState();
  };

  it("removes the older samples and everything inside their boards and decisions", async () => {
    const s = await older();
    expect(s.boards.map((b) => b.id)).not.toContain("b-furniture");
    expect(s.board_items.map((i) => i.id)).not.toContain("i-mine-on-old");
    expect(s.assets.map((a) => a.id)).not.toContain("a-oak");
    expect(s.decisions.map((d) => d.id)).not.toContain("d-chair");
    expect(s.concepts.map((c) => c.id)).not.toContain("k-a");
    expect(s.scores.map((x) => x.id)).not.toContain("s-a");
    expect(s.records.map((r) => r.id)).not.toContain("r-R1");
    expect(s.records.map((r) => r.id)).not.toContain("note-agents");
  });

  it("keeps the person's own work, and gives the ESP32 example its new parts", async () => {
    const s = await older();
    expect(s.boards.map((b) => b.id)).toContain("b-mine");
    expect(s.boards.map((b) => b.id)).toContain("b-esp32-case");
    expect(s.assets.map((a) => a.id)).toContain("esp-img-die");
    const project = s.records.find((r) => r.id === "pr-esp32")!.data as { board_ids: string[]; record_ids: string[] };
    expect(project.board_ids).toEqual(expect.arrayContaining(["b-esp32", "b-mine", "b-esp32-case"]));
    expect(project.record_ids).toContain("draft-esp32");
  });

  it("adds nothing back for someone who removed the example", async () => {
    vi.useRealTimers();
    const repo = new MemoryRepo();
    for (const id of ["seeded", "seeded_v2", "seeded_v3", "seeded_v4", "seeded_v5"]) await repo.put("settings", { id, value: "1" });
    await useStore.getState().init(repo);
    const s = useStore.getState();
    expect(s.boards).toEqual([]);
    expect(s.assets).toEqual([]);
  });
});

describe("restoring a backup", () => {
  it("puts everything back when the restore fails partway", async () => {
    const repo = await start();
    const board = useStore.getState().createBoard("Mine");
    useStore.getState().putItems([item("a", board.id)]);
    await useStore.getState().flush();
    // The backup's boards go in, then its items fail: by then every table has been cleared.
    const original = repo.putMany.bind(repo);
    let calls = 0;
    repo.putMany = async (table, rows) => {
      if (++calls === 2) throw new Error("NOT NULL constraint failed");
      return original(table, rows);
    };
    const theirs = { ...board, id: "theirs", name: "Theirs" };
    await expect(useStore.getState().replaceAll({ boards: [theirs], board_items: [item("b", "theirs")] }, [])).rejects.toThrow(/Nothing was replaced/);
    expect((await repo.all("boards")).map((b) => b.name)).toEqual(["Mine"]);
    expect((await repo.all("board_items")).map((i) => i.id)).toEqual(["a"]);
    expect(useStore.getState().boards.map((b) => b.name)).toEqual(["Mine"]);
    expect(useStore.getState().pendingWrites).toBe(0);
  });
});

describe("the workflow log", () => {
  it("never quotes an interview note or names a participant", async () => {
    await start();
    const who = useStore.getState().addRecord("participant", null, { code: "PRIVATECODE", context: "", consent: false } as never);
    useStore.getState().addRecord("interview_note", null, { participant_id: who.id, theme_id: null, text: "PRIVATEQUOTE" } as never);
    const log = useStore.getState().workflow_log.map((e) => e.summary).join(" | ");
    expect(log).toContain("Added interview note");
    expect(log).not.toMatch(/PRIVATE/);
  });
});

describe("deleting a source", () => {
  it("turns the scores it alone backed into guesses, and takes its highlights and project entry with it", async () => {
    await start();
    const s = useStore.getState();
    const d = s.createDecision("D", null);
    s.addConcept(d.id, "One");
    s.addCriterion(d.id, "Cost");
    const get = useStore.getState;
    s.setScore(get().concepts[0].id, get().criteria[0].id, 4);
    s.putAsset({ id: "a1", title: "Paper" } as unknown as Tables["assets"]);
    s.linkEvidence("a1", "score", get().scores[0].id);
    expect(get().scores[0].is_assumption).toBe(false);
    s.addRecord("highlight", "a1", { asset_id: "a1", page: 1, kind: "supports", text: "x", rects: [], claim_id: null });
    const project = s.addRecord("project", null, { name: "P", working: true, board_ids: [], decision_ids: [], asset_ids: ["a1", "a2"], record_ids: [] });
    s.deleteAsset("a1");
    expect(get().scores[0].is_assumption).toBe(true);
    expect(get().records.filter((r) => r.type === "highlight")).toHaveLength(0);
    expect((get().records.find((r) => r.id === project.id)!.data as { asset_ids: string[] }).asset_ids).toEqual(["a2"]);
  });

  it("deletes many rows in one write", async () => {
    const repo = await start();
    const board = useStore.getState().createBoard("Study");
    const ids = Array.from({ length: 200 }, (_, i) => `i${i}`);
    useStore.getState().putItems(ids.map((id) => item(id, board.id)));
    await useStore.getState().flush();
    const del = vi.spyOn(repo, "delMany");
    useStore.getState().deleteItems(ids);
    await useStore.getState().flush();
    expect(del).toHaveBeenCalledTimes(1);
    expect(await repo.all("board_items")).toHaveLength(0);
  });
});
