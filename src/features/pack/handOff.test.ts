import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRepo } from "../../data/repo";
import { useStore } from "../../data/store";

const save = vi.fn();
const copy = vi.fn();
vi.mock("../../lib/saveFile", () => ({ saveBytes: (...a: unknown[]) => save(...a) }));
vi.mock("../../lib/platform", async (orig) => ({ ...(await orig<object>()), copyText: (...a: unknown[]) => copy(...a) }));

import { copyPack, parseSends, savePack } from "./handOff";

const options = { brief: "go", includeSamples: false };

describe("hand-off results", () => {
  beforeEach(async () => {
    save.mockReset();
    copy.mockReset();
    await useStore.getState().init(new MemoryRepo());
  });

  it("records nothing when the save is cancelled", async () => {
    save.mockResolvedValue(null);
    const before = useStore.getState().config;
    const r = await savePack({ ...options, includeFiles: false }, "x.zip");
    expect(r.status).toBe("cancelled");
    const after = useStore.getState().config;
    expect(after.pack_sends).toBe(before.pack_sends);
    expect(after.pack_sent).toBe(before.pack_sent);
  });

  it("records nothing when the clipboard fails", async () => {
    copy.mockResolvedValue(false);
    const before = useStore.getState().config;
    const r = await copyPack(options);
    expect(r.status).toBe("failed");
    expect(useStore.getState().config.pack_sends).toBe(before.pack_sends);
    expect(useStore.getState().config.pack_sent).toBe(before.pack_sent);
  });

  it("records exactly one send when the copy works", async () => {
    copy.mockResolvedValue(true);
    const r = await copyPack(options);
    expect(r.status).toBe("done");
    expect(parseSends(useStore.getState().config.pack_sends)).toHaveLength(1);
  });
});
