import { describe, expect, it, vi } from "vitest";

// Files are stored by content, so a file and its copy land on the same path.
vi.mock("../../lib/platform", () => ({
  isTauri: false,
  mediaUrl: () => null,
  needsPreview: () => false,
  native: { importFile: vi.fn(async () => ({ file_path: "library/ab12.png" })) },
}));

import { MemoryRepo } from "../../data/repo";
import { useStore } from "../../data/store";
import { importPaths } from "./importing";

describe("importing", () => {
  it("makes one asset from two identical files dropped together", async () => {
    const repo = new MemoryRepo();
    for (const id of ["seeded", "seeded_v2", "seeded_v3"]) await repo.put("settings", { id, value: "1" });
    await useStore.getState().init(repo);
    const before = useStore.getState().assets.length;

    const created = await importPaths(["C:/pics/a.png", "C:/pics/a - Copy.png"]);
    expect(created).toHaveLength(1);
    expect(useStore.getState().assets.filter((a) => a.file_path === "library/ab12.png")).toHaveLength(1);
    expect(useStore.getState().assets.length).toBe(before + 1);
  });
});
