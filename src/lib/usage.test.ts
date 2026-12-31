import { describe, expect, it } from "vitest";
import type { UsageEntryData } from "../data/types";
import { normalize, parseUsageFile, taskSummary } from "./usage";

const entry = (o: Partial<UsageEntryData> = {}): UsageEntryData => ({
  project: "p", task_id: "t", run_id: "r1", model: "m", stage: "implementation", provider: "anthropic",
  input: 100, output: 50, cache_read: null, cache_write: null, reasoning: null, cost: null, currency: "",
  kind: "measured", source: "manual", retry: false, outcome: "unknown", note: "", ...o,
});

describe("normalize", () => {
  it("anthropic: cache is separate, reasoning is not added", () => {
    const u = normalize(entry({ input: 100, output: 50, cache_read: 1000, cache_write: 200, reasoning: 30 }));
    expect(u.total).toBe(1350);
    expect(u.fresh_input).toBe(100);
  });
  it("openai: cached is inside input, reasoning inside output", () => {
    const u = normalize(entry({ provider: "openai", input: 1000, output: 500, cache_read: 800, reasoning: 300 }));
    expect(u.total).toBe(1500);
    expect(u.fresh_input).toBe(200);
  });
  it("other: reasoning only added when the note says it is separate", () => {
    expect(normalize(entry({ provider: "other", reasoning: 20 })).total).toBe(150);
    expect(normalize(entry({ provider: "other", reasoning: 20, note: "reasoning reported separately" })).total).toBe(170);
  });
  it("unknown input or output is not known and adds nothing", () => {
    const u = normalize(entry({ output: null }));
    expect(u.known).toBe(false);
    expect(u.total).toBe(0);
  });
});

describe("taskSummary", () => {
  it("keeps estimated apart, unknown out of totals, and reports coverage", () => {
    const s = taskSummary(
      [entry(), entry({ input: null }), entry({ kind: "estimated", input: 1000, output: 0 }), entry({ task_id: "other" })],
      "t",
    );
    expect(s.measured).toBe(150);
    expect(s.estimated).toBe(1000);
    expect(s.known).toBe(2);
    expect(s.all).toBe(3);
    expect(s.coverage).toBeCloseTo(2 / 3);
  });
  it("splits by stage, counts runs, retries and outcome", () => {
    const s = taskSummary(
      [
        entry({ run_id: "a", stage: "preparation", outcome: "rejected" }),
        entry({ run_id: "b", stage: "correction", outcome: "rejected" }),
        entry({ run_id: "c", stage: "correction", outcome: "accepted" }),
      ],
      "t",
    );
    expect(s.runs).toBe(3);
    expect(s.retries).toBe(1);
    expect(s.byStage.preparation).toBe(150);
    expect(s.byStage.correction).toBe(300);
    expect(s.outcome).toBe("accepted");
  });
  it("outcome is rejected only if every known run is rejected, else unknown", () => {
    expect(taskSummary([entry({ outcome: "rejected" })], "t").outcome).toBe("rejected");
    expect(taskSummary([entry({ outcome: "rejected" }), entry({ run_id: "b" })], "t").outcome).toBe("rejected");
    expect(taskSummary([entry()], "t").outcome).toBe("unknown");
  });
  it("counts flagged retries and sums cost per currency, null cost unknown", () => {
    const s = taskSummary([entry({ retry: true, cost: 1.5, currency: "usd" }), entry({ cost: 2, currency: "USD" }), entry({ cost: 3, currency: "EUR" }), entry()], "t");
    expect(s.retries).toBe(1);
    expect(s.cost.USD.total).toBe(3.5);
    expect(s.cost.EUR.total).toBe(3);
    expect(s.costUnknown).toBe(1);
  });
});

describe("parseUsageFile", () => {
  it("reads an Anthropic usage object and array", () => {
    const one = parseUsageFile(JSON.stringify({ model: "claude-x", usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 3, cache_creation_input_tokens: 2 } }), "a.json");
    expect(one.entries).toHaveLength(1);
    expect(one.entries[0]).toMatchObject({ provider: "anthropic", input: 10, output: 5, cache_read: 3, cache_write: 2, kind: "measured", source: "file", model: "claude-x" });
    const many = parseUsageFile(JSON.stringify([{ input_tokens: 1, output_tokens: 2 }, { input_tokens: 3, output_tokens: 4 }, { hello: 1 }]), "a.json");
    expect(many.entries).toHaveLength(2);
    expect(many.skipped).toEqual([{ line: 3, reason: expect.any(String) }]);
  });
  it("reads OpenAI usage and does not double count cached or reasoning", () => {
    const r = parseUsageFile(
      JSON.stringify({ model: "gpt-5", usage: { prompt_tokens: 1000, completion_tokens: 400, prompt_tokens_details: { cached_tokens: 600 }, completion_tokens_details: { reasoning_tokens: 250 } } }),
      "o.json",
    );
    const e = r.entries[0];
    expect(e).toMatchObject({ provider: "openai", input: 1000, output: 400, cache_read: 600, reasoning: 250 });
    expect(normalize(e).total).toBe(1400);
    expect(normalize(e).fresh_input).toBe(400);
  });
  it("reads JSONL including Claude Code transcript lines, skipping repeats and junk", () => {
    const line = (id: string) => JSON.stringify({ type: "assistant", message: { id, model: "claude-opus", usage: { input_tokens: 5, output_tokens: 6 } } });
    const text = [line("m1"), line("m1"), "garbage", JSON.stringify({ prompt_tokens: 2, completion_tokens: 3 }), ""].join("\n");
    const r = parseUsageFile(text, "t.jsonl");
    expect(r.entries).toHaveLength(2);
    expect(r.entries[0].model).toBe("claude-opus");
    expect(r.skipped.map((s) => s.line)).toEqual([2, 3]);
  });
  it("reads CSV, leaving blanks unknown", () => {
    const csv = 'model,stage,input,output,cache_read,cost,currency,run_id,retry,outcome\nclaude-sonnet,correction,"1,200",300,,0.5,usd,r9,yes,accepted\ngpt-5,bogus,10,,,,,,,\n,,,,,,,,,\n';
    const r = parseUsageFile(csv, "u.csv");
    expect(r.entries).toHaveLength(2);
    expect(r.entries[0]).toMatchObject({ provider: "anthropic", stage: "correction", input: 1200, output: 300, cache_read: null, cost: 0.5, currency: "USD", run_id: "r9", retry: true, outcome: "accepted" });
    expect(r.entries[1]).toMatchObject({ provider: "openai", stage: "other", output: null });
    expect(normalize(r.entries[1]).known).toBe(false);
    expect(r.skipped).toHaveLength(0);
  });
  it("reports an unusable CSV header and an empty file", () => {
    expect(parseUsageFile("a,b\n1,2", "x.csv").entries).toHaveLength(0);
    expect(parseUsageFile("  ", "x.json").skipped).toHaveLength(1);
  });
});
