import { describe, expect, it } from "vitest";
import { askAbout, EMPTY_SPEC, specGapList, specGaps, specMarkdown, vagueWords } from "./appSpec";

describe("handing a gap to the AI", () => {
  it("offers it only where the AI can reasonably propose an answer", () => {
    const gaps = specGapList(EMPTY_SPEC);
    expect(gaps.find((g) => g.field === "platform")?.ask).toBeTruthy();
    expect(gaps.find((g) => g.field === "pitch")?.ask).toBeUndefined();
    expect(gaps.find((g) => g.field === "audience")?.ask).toBeUndefined();
  });

  it("turns the gap into an open question, once, and stops counting it", () => {
    const gap = specGapList(EMPTY_SPEC).find((g) => g.field === "screens")!;
    const once = askAbout(EMPTY_SPEC, gap);
    const twice = askAbout(once, gap);
    expect(twice.questions).toBe(once.questions);
    expect(once.questions).toContain("Which screens");
    expect(specGaps(once)).not.toContain("Screens");
    expect(specGaps(once)).toContain("Where it runs");
    expect(specMarkdown(once, [])).toContain("## Open questions (ask, don't decide)");
  });

  it("leaves a spec alone when the gap is the person's to answer", () => {
    const gap = specGapList(EMPTY_SPEC).find((g) => g.field === "problem")!;
    expect(askAbout(EMPTY_SPEC, gap)).toBe(EMPTY_SPEC);
  });
});

describe("words to pin down", () => {
  it("finds words each reader takes differently, once per field", () => {
    const v = vagueWords({ ...EMPTY_SPEC, pitch: "A fast, simple and fast app", done: "It feels fast" });
    expect(v.map((x) => `${x.field}:${x.word}`)).toEqual(["pitch:fast", "pitch:simple", "done:fast"]);
  });

  it("reads the must-haves without their checks", () => {
    expect(vagueWords({ ...EMPTY_SPEC, must: "Export a file => opens in under 2 seconds, fast" })).toEqual([]);
    expect(vagueWords({ ...EMPTY_SPEC, must: "Fast search => results in 200 ms" })[0].word).toBe("fast");
  });

  it("doesn't flag words inside other words", () => {
    expect(vagueWords({ ...EMPTY_SPEC, pitch: "Breakfast planner for somebody's sleepless nights" })).toEqual([]);
  });

  it("asks the AI to check what they mean, and says nothing when there are none", () => {
    expect(specMarkdown({ ...EMPTY_SPEC, experience: "Clean and modern" }, [])).toContain('- "clean" in How it should feel');
    expect(specMarkdown(EMPTY_SPEC, [])).not.toContain("Words to pin down");
  });
});
