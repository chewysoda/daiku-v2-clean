import { describe, expect, it } from "vitest";
import type { BuildTaskData, HandbackData, RecordRow } from "../data/types";
import { failedChecks, latestHandbackFor, latestHandbackIn, parseCheckLine, parseHandback, statusAfter, successorOf, verifyAgainst } from "./handback";

const FORMAT = `## Handback
### Changed files
- src/a.ts
- \`src/b.ts\`
### Decisions made
- Used zustand: already in the app
### Checks
- [pass] unit tests: 12 passed
- [fail] login flow: button does nothing
### Remaining failures
- login button
### Next task
Build the settings page
`;

const task = (id: string, title: string, project = "p"): RecordRow<"build_task"> => ({
  id,
  type: "build_task",
  parent_id: null,
  created_at: "",
  updated_at: "",
  is_sample: false,
  data: { project, pack: "", title, goal: "", flow: "", status: "todo", order: 0, prerequisites: [], decision_ids: [], source_ids: [], repo_paths: [], pass: "", exclusions: "", questions: "" } as BuildTaskData,
});
const back = (id: string, at: string, over: Partial<HandbackData> = {}): RecordRow<"handback"> => ({
  id,
  type: "handback",
  parent_id: null,
  created_at: at,
  updated_at: at,
  is_sample: false,
  data: { project: "p", task_id: "t1", conversation_id: null, raw: "", changed_files: [], decisions: [], checks: [], remaining: [], next: "", ...over },
});

describe("parseHandback", () => {
  it("reads the asked-for format", () => {
    const h = parseHandback(FORMAT);
    expect(h.changed_files).toEqual(["src/a.ts", "src/b.ts"]);
    expect(h.decisions).toEqual(["Used zustand: already in the app"]);
    expect(h.checks.map((c) => [c.name, c.result, c.detail])).toEqual([
      ["unit tests", "pass", "12 passed"],
      ["login flow", "fail", "button does nothing"],
    ]);
    expect(h.remaining).toEqual(["login button"]);
    expect(h.next).toBe("Build the settings page");
    expect(h.checks.every((c) => c.verified === "agent")).toBe(true);
  });

  it("tolerates odd headings, check styles and a fenced block", () => {
    const h = parseHandback(
      "```\n**Changed files:**\n* a.ts\n## decisions MADE\n1. chose X\n**Checks**\n- [x] lint\n- [ ] e2e: not run\nPASS: build\n- FAIL: types - 3 errors\n✅ docs\n- ❌ perf: slow\n- looked fine\n## Remaining\n- none\n```",
    );
    expect(h.changed_files).toEqual(["a.ts"]);
    expect(h.decisions).toEqual(["chose X"]);
    expect(h.checks.map((c) => [c.name, c.result])).toEqual([
      ["lint", "pass"],
      ["e2e", "unknown"],
      ["build", "pass"],
      ["types", "fail"],
      ["docs", "pass"],
      ["perf", "fail"],
      ["looked fine", "unknown"],
    ]);
    expect(h.checks[3].detail).toBe("3 errors");
    expect(h.remaining).toEqual([]);
  });

  it("copes with missing sections and empty input", () => {
    expect(parseHandback("### Next task\nDo the thing")).toEqual({ changed_files: [], decisions: [], checks: [], remaining: [], next: "Do the thing" });
    expect(parseHandback("")).toEqual({ changed_files: [], decisions: [], checks: [], remaining: [], next: "" });
    expect(parseHandback("just some prose about Checks").checks).toEqual([]);
  });

  it("reads a JSON variant", () => {
    const h = parseHandback(
      JSON.stringify({ changed_files: ["x.ts"], decisions: ["d"], checks: [{ name: "tests", result: "passed" }, { name: "e2e", result: "failed", detail: "timeout" }, { name: "odd", result: "maybe" }, "[pass] str"], remaining_failures: ["e2e"], next_task: "Ship" }),
    );
    expect(h.changed_files).toEqual(["x.ts"]);
    expect(h.checks.map((c) => c.result)).toEqual(["pass", "fail", "unknown", "pass"]);
    expect(h.checks[1].detail).toBe("timeout");
    expect(h.remaining).toEqual(["e2e"]);
    expect(h.next).toBe("Ship");
  });

  it("treats broken JSON as text", () => {
    expect(parseHandback("{ not json").checks).toEqual([]);
  });
});

describe("parseCheckLine", () => {
  it("never claims a result that isn't stated", () => {
    expect(parseCheckLine("- it works")?.result).toBe("unknown");
    expect(parseCheckLine("   ")).toBeNull();
  });
});

describe("verifyAgainst", () => {
  const checks = parseHandback(FORMAT).checks.concat(parseCheckLine("- [ ] manual")!);
  it("leaves reported checks as agent and unstated ones unverified", () => {
    expect(verifyAgainst(checks).map((c) => c.verified)).toEqual(["agent", "agent", "unverified"]);
  });
  it("upgrades only checks Daiku itself confirmed", () => {
    expect(verifyAgainst(checks, { confirmed: ["unit tests", "manual"] }).map((c) => c.verified)).toEqual(["daiku", "agent", "unverified"]);
  });
});

describe("task status and selection", () => {
  it("fails on any failure, and is done only when confirmed and all pass", () => {
    const h = parseHandback(FORMAT);
    expect(statusAfter(h.checks, true)).toBe("failed");
    const ok = h.checks.filter((c) => c.result === "pass");
    expect(statusAfter(ok, false)).toBeNull();
    expect(statusAfter(ok, true)).toBe("done");
    expect(statusAfter([], true)).toBeNull();
    expect(statusAfter([{ name: "a", result: "unknown", detail: "", verified: "unverified" }], true)).toBeNull();
  });
  it("finds the latest handback", () => {
    const rs = [back("a", "2026-01-01"), back("b", "2026-02-01"), back("c", "2026-03-01", { task_id: "t2" }), back("d", "2026-04-01", { project: "other", task_id: "t9" })];
    expect(latestHandbackFor(rs, "t1")?.id).toBe("b");
    expect(latestHandbackIn(rs, "p")?.id).toBe("c");
    expect(latestHandbackIn(rs, null)?.id).toBe("d");
    expect(latestHandbackIn([], "p")).toBeNull();
    expect(failedChecks(back("x", "", { checks: [{ name: "n", result: "fail", detail: "", verified: "agent" }] }).data)).toHaveLength(1);
  });
  it("matches a named successor, not the same task or an ambiguous one", () => {
    const tasks = [task("t1", "Login"), task("t2", "Settings page"), task("t3", "Settings page"), task("t4", "Billing"), task("t5", "Billing", "elsewhere")];
    const h = (next: string) => back("h", "", { next }).data;
    expect(successorOf(tasks, h("Build the Billing screen"))?.id).toBe("t4");
    expect(successorOf(tasks, h("Settings page"))).toBeNull();
    expect(successorOf(tasks, h("Login again"))).toBeNull();
    expect(successorOf(tasks, h(""))).toBeNull();
  });
});
