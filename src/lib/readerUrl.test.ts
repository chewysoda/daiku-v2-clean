import { describe, expect, it } from "vitest";
import { closedReaderHref, readerHref, withReadParam, withoutReadParam } from "./readerUrl";

const full = "?q=pins&colour=%23ff0000&human=1&credited=1&kind=pdf&x=a%20b";

describe("withReadParam", () => {
  it("adds read and keeps every other param", () => {
    const p = new URLSearchParams(withReadParam(full, "a1"));
    expect(p.get("read")).toBe("a1");
    expect(p.get("q")).toBe("pins");
    expect(p.get("colour")).toBe("#ff0000");
    expect(p.get("human")).toBe("1");
    expect(p.get("credited")).toBe("1");
    expect(p.get("kind")).toBe("pdf");
    expect(p.get("x")).toBe("a b");
  });
  it("replaces an existing read", () => {
    const p = new URLSearchParams(withReadParam("?read=old&q=z", "new"));
    expect(p.getAll("read")).toEqual(["new"]);
    expect(p.get("q")).toBe("z");
  });
  it("works from an empty search and escapes ids", () => {
    expect(withReadParam("", "a b")).toBe("?read=a+b");
  });
});

describe("withoutReadParam", () => {
  it("removes only read", () => {
    const p = new URLSearchParams(withoutReadParam(`${full}&read=a1`));
    expect(p.has("read")).toBe(false);
    expect(p.get("q")).toBe("pins");
    expect(p.get("kind")).toBe("pdf");
  });
  it("is empty when nothing else is left", () => {
    expect(withoutReadParam("?read=a1")).toBe("");
    expect(withoutReadParam("")).toBe("");
  });
});

describe("hrefs", () => {
  it("round-trips", () => {
    const open = readerHref("/library", "?q=pins", "a1");
    expect(open).toBe("/library?q=pins&read=a1");
    expect(closedReaderHref("/library", "?q=pins&read=a1")).toBe("/library?q=pins");
    expect(closedReaderHref("/board", "?read=a1")).toBe("/board");
  });
});
