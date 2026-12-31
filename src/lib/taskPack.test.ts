import { describe, expect, it } from "vitest";
import type { BuildDecisionData, RecordRow } from "../data/types";
import { dependencyCandidates, essentialGaps, inclusionReason, replacementOf, shareOf, sizeLabel } from "./taskPack";

const plan = { pinned: ["a"], priority: { b: "must", c: "high" } as Record<string, "must" | "high"> };
const dec = (id: string, o: Partial<BuildDecisionData> = {}): RecordRow<"build_decision"> => ({
  id,
  type: "build_decision",
  parent_id: null,
  created_at: "",
  updated_at: "",
  is_sample: false,
  data: { project: "", title: id, statement: "", why: "", status: "approved", basis: "preference", essential: false, evidence_ids: [], claim_ids: [], lab_decision_id: null, superseded_by: null, depends_on: [], ...o },
});

describe("inclusionReason", () => {
  it("explains each place", () => {
    expect(inclusionReason({ place: "out", reason: "Over budget" })).toBe("Over budget");
    expect(inclusionReason({ place: "out", reason: "" })).toBe("Left out");
    expect(inclusionReason({ place: "pinned", reason: "" }, plan, "a")).toBe("Pinned by you");
    expect(inclusionReason({ place: "pinned", reason: "" }, plan, "b")).toBe("Priority must");
    expect(inclusionReason({ place: "included", reason: "" }, plan, "c")).toBe("Included, high priority");
    expect(inclusionReason({ place: "included", reason: "" })).toBe("Included, nothing changed");
  });
});

describe("sizes", () => {
  it("gives a share and an estimate label", () => {
    expect(shareOf(25, 100)).toBe(25);
    expect(shareOf(5, 0)).toBe(0);
    expect(sizeLabel(120, 1000)).toBe("~120 tokens · 12%");
  });
});

describe("essentialGaps", () => {
  it("lists hard constraints still only proposed", () => {
    const list = [dec("a", { essential: true, status: "proposed" }), dec("b", { essential: true }), dec("c", { status: "proposed" })];
    expect(essentialGaps(list).map((d) => d.id)).toEqual(["a"]);
  });
});

describe("dependencyCandidates", () => {
  it("takes must lines without checks, plus constraints, once each", () => {
    expect(dependencyCandidates({ must: "Typed ports => refused\nSave", constraints: "- Offline\nSave" })).toEqual(["Typed ports", "Save", "Offline"]);
  });
});

describe("replacementOf", () => {
  it("follows the chain and survives a loop", () => {
    const a = dec("a", { status: "superseded", superseded_by: "b" });
    const b = dec("b", { status: "superseded", superseded_by: "c" });
    const c = dec("c");
    expect(replacementOf(a.data, [a, b, c])?.id).toBe("c");
    const x = dec("x", { superseded_by: "y" });
    const y = dec("y", { superseded_by: "x" });
    expect(replacementOf(x.data, [x, y])).not.toBeUndefined();
  });
});
