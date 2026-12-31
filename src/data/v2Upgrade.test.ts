/**
 * Scenario F: a real v2 database, opened by v2.1. Needs a dump of a disposable copy (never the live file),
 * made with the script in V2_1_PLAN.md, at the path in DAIKU_V2_DUMP. Skipped otherwise, since the data is private.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MemoryRepo } from "./repo";
import { selectRecords, useStore } from "./store";
import { TABLES } from "./types";
import { parseShelf } from "../lib/packs";
import { parsePlan } from "../lib/packPlan";
import { packSummary } from "../lib/claudePack";
import { createConversation, prepareHandoff } from "../features/pack/conversationHandoff";

const path = process.env.DAIKU_V2_DUMP;

describe.skipIf(!path)("a v2 project opened in v2.1", () => {
  it("keeps sources, boards, decisions, packs and settings, and the v2.1 features work on it", async () => {
    const raw = readFileSync(path!, "utf8");
    const dump = JSON.parse(raw) as Record<string, [string, Record<string, unknown>][]>;
    const storage = { getItem: () => raw, setItem: () => undefined } as unknown as Storage;
    await useStore.getState().init(new MemoryRepo(storage));
    const s = useStore.getState();

    // Nothing the person had is lost or rewritten on open.
    for (const t of TABLES) {
      if (t === "settings" || t === "workflow_log") continue;
      const before = new Set(dump[t].map(([id]) => id));
      const after = new Set((s[t] as { id: string }[]).map((r) => r.id));
      for (const id of before) expect(after.has(id), `${t} ${id}`).toBe(true);
    }
    const setting = (id: string) => dump.settings.find(([k]) => k === id)?.[1].value as string | undefined;
    for (const key of ["packs", "pack_plan", "claude_brief", "project_current", "library_dir", "theme"] as const) {
      if (setting(key) !== undefined) expect(s.config[key], key).toBe(setting(key));
    }
    const titles = (rows: [string, Record<string, unknown>][], f: string) => rows.map(([, r]) => r[f]).sort();
    expect(s.boards.map((b) => b.name).sort()).toEqual(titles(dump.boards, "name"));
    expect(s.decisions.map((d) => d.title).sort()).toEqual(titles(dump.decisions, "title"));

    // The shelf reads as before, and the current pack still builds.
    const shelf = parseShelf(s.config.packs);
    expect(shelf.list.length).toBeGreaterThan(0);
    const plan = parsePlan(s.config.pack_plan);
    const summary = await packSummary(s, { brief: s.config.claude_brief, includeFiles: false, includeSamples: plan.includeSamples, plan });
    expect(summary.tokens).toBeGreaterThan(0);

    // Old history belongs to no conversation, so a conversation starts with a full handoff.
    expect(selectRecords(s.records, "handoff_export")).toHaveLength(0);
    const a = createConversation("First chat", null);
    const prepared = await prepareHandoff(useStore.getState(), { conversationId: a.id, taskId: null });
    expect(prepared.mode).toBe("full");
    expect(prepared.text).toContain("CLAUDE.md");
    console.log(`v2 upgrade: ${s.assets.length} sources, ${s.boards.length} boards, ${s.decisions.length} decisions, ${shelf.list.length} packs, pack ~${summary.tokens} tokens, handoff ~${prepared.tokens} tokens`);
  });
});
