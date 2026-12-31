import { describe, expect, it } from "vitest";
import { BatchTask, batchComplete, batchCounts, batchStatus, emptyBatch, forgetFailed, quoteKey, runBatch } from "./captureBatch";

/** A task that counts how many times it really ran. */
function task(key: string, calls: Record<string, number>, outcome: () => { id: string; existing: boolean } | Error): BatchTask {
  return {
    key,
    label: key,
    run: async () => {
      calls[key] = (calls[key] ?? 0) + 1;
      const o = outcome();
      if (o instanceof Error) throw o;
      return o;
    },
  };
}

describe("runBatch", () => {
  it("a partial failure then a retry saves each item exactly once", async () => {
    const calls: Record<string, number> = {};
    let flaky = true;
    const make = () => [
      task(quoteKey("hello"), calls, () => ({ id: "q", existing: false })),
      task("snip", calls, () => ({ id: "s", existing: false })),
      task("a.png", calls, () => ({ id: "a", existing: false })),
      task("b.png", calls, () => (flaky ? new Error("HTTP 403") : { id: "b", existing: false })),
    ];
    const first = await runBatch(make(), emptyBatch);
    expect(batchCounts(first)).toEqual({ added: 3, existing: 0, failed: 1 });
    expect(first.failed["b.png"].error).toBe("HTTP 403");
    flaky = false;
    const second = await runBatch(make(), first);
    expect(batchCounts(second)).toEqual({ added: 4, existing: 0, failed: 0 });
    expect(calls).toEqual({ [quoteKey("hello")]: 1, snip: 1, "a.png": 1, "b.png": 2 });
  });

  it("counts items already in the Library separately", async () => {
    const calls: Record<string, number> = {};
    const state = await runBatch(
      [task("a", calls, () => ({ id: "x", existing: true })), task("b", calls, () => ({ id: "y", existing: false })), task("c", calls, () => new Error("nope"))],
      emptyBatch,
    );
    expect(batchCounts(state)).toEqual({ added: 1, existing: 1, failed: 1 });
    expect(batchStatus(batchCounts(state))).toBe("Saved 1 new · 1 already in Library · 1 failed");
  });

  it("does not save a quote again once it succeeded", async () => {
    const calls: Record<string, number> = {};
    const q = () => task(quoteKey(" text "), calls, () => ({ id: "q", existing: false }));
    const first = await runBatch([q(), task("bad", calls, () => new Error("x"))], emptyBatch);
    await runBatch([q(), task("bad", calls, () => new Error("x"))], first);
    expect(calls[quoteKey("text")]).toBe(1);
  });

  it("keeps the message of a thrown string", async () => {
    const state = await runBatch([{ key: "k", label: "host", run: () => Promise.reject("boom") }], emptyBatch);
    expect(state.failed.k).toEqual({ label: "host", error: "boom" });
  });
});

describe("status and completion", () => {
  it("formats the status line", () => {
    expect(batchStatus({ added: 3, existing: 1, failed: 2 })).toBe("Saved 3 new · 1 already in Library · 2 failed");
    expect(batchStatus({ added: 2, existing: 0, failed: 0 })).toBe("Saved 2 new");
    expect(batchStatus({ added: 0, existing: 2, failed: 0 })).toBe("Nothing new saved · 2 already in Library");
  });

  it("is complete only when every wanted item is saved and nothing failed", () => {
    const state = { saved: { a: { id: "1", existing: false }, b: { id: "2", existing: true } }, failed: {} };
    expect(batchComplete(state, ["a", "b"])).toBe(true);
    expect(batchComplete(state, ["a", "b", "c"])).toBe(false);
    expect(batchComplete({ ...state, failed: { c: { label: "c", error: "x" } } }, ["a", "b"])).toBe(false);
    expect(batchComplete(emptyBatch, [])).toBe(false);
  });

  it("forgets failures for items no longer wanted", () => {
    const state = { saved: {}, failed: { a: { label: "a", error: "x" }, b: { label: "b", error: "y" } } };
    expect(Object.keys(forgetFailed(state, ["a"]).failed)).toEqual(["a"]);
    expect(forgetFailed(state, ["a", "b"])).toBe(state);
  });
});
