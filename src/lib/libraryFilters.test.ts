import { describe, expect, it } from "vitest";
import { hasActiveFilters, parseKind, withoutFilterParams } from "./libraryFilters";

const kinds = ["image", "pdf", "code"] as const;
const none = { kind: "all", humanOnly: false, creditedOnly: false, colour: null, scopeNarrowed: false };

describe("parseKind", () => {
  it("accepts a known kind and falls back to all", () => {
    expect(parseKind("pdf", kinds)).toBe("pdf");
    expect(parseKind("bogus", kinds)).toBe("all");
    expect(parseKind(null, kinds)).toBe("all");
  });
});

describe("hasActiveFilters", () => {
  it("is false with nothing set", () => expect(hasActiveFilters(none)).toBe(false));
  it.each([
    { kind: "pdf" },
    { humanOnly: true },
    { creditedOnly: true },
    { colour: "#fff" },
    { scopeNarrowed: true },
  ])("is true for %o", (patch) => expect(hasActiveFilters({ ...none, ...patch })).toBe(true));
});

describe("withoutFilterParams", () => {
  it("keeps q and other params, drops the filters", () => {
    const p = new URLSearchParams(withoutFilterParams("?q=pins&kind=pdf&human=1&credited=1&colour=%23fff&read=a1"));
    expect([...p.keys()].sort()).toEqual(["q", "read"]);
    expect(p.get("q")).toBe("pins");
  });
  it("is empty when only filters were set", () => expect(withoutFilterParams("?kind=pdf")).toBe(""));
});
