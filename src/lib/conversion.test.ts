import { describe, expect, it } from "vitest";
import { anchorOfPassage, convertForLibrary, ConvertDeps, formatConversionVia, INSTALL_HINT, judgeMarkdown, parseConversion, passageAnchor, viaText, withConversionTag } from "./conversion";

const rec = { original_path: "C:\\lib\\assets\\ab.docx", original_name: "spec.docx", converter: "built-in" as const, status: "converted" as const, at: "2026-11-29T10:00:00.000Z", format: "Word" };

describe("conversion record in via", () => {
  it("round-trips and keeps the human text apart", () => {
    const via = formatConversionVia("spec.docx (Word, as Markdown)", rec);
    expect(parseConversion(via)).toEqual(rec);
    expect(viaText(via)).toBe("spec.docx (Word, as Markdown)");
  });
  it("ignores missing, broken or invalid records", () => {
    expect(parseConversion(null)).toBeNull();
    expect(parseConversion("example.com")).toBeNull();
    expect(parseConversion("x\nconversion:{nope")).toBeNull();
    expect(parseConversion(`x\nconversion:${JSON.stringify({ ...rec, status: "great" })}`)).toBeNull();
    expect(viaText("example.com")).toBe("example.com");
  });
  it("replaces an older status tag", () => {
    expect(withConversionTag("markdown conversion-failed", "converted")).toBe("markdown converted");
    expect(withConversionTag("a", "unsupported")).toBe("a conversion-unsupported");
  });
});

describe("judging output", () => {
  it("separates empty, sparse and good text", () => {
    expect(judgeMarkdown("", 100)).toBe("failed");
    expect(judgeMarkdown("## Page 1\n\n(no text on this page: it may be a scan)", 90_000)).toBe("failed");
    expect(judgeMarkdown("## Page 1\n\nhello\n\n## Page 2\n\n(no text on this page: it may be a scan)", 90_000)).toBe("partial");
    expect(judgeMarkdown("tiny", 90_000)).toBe("partial");
    expect(judgeMarkdown("A real paragraph about wiring the board.", 90_000)).toBe("converted");
  });
});

describe("passageAnchor", () => {
  const md = "# Title\n\nintro\n\n## Page 1\n\nalpha\n\n## Page 3\n\nbeta gamma\n\n```\n## not a heading\n```\n\n## Wiring notes\n\ndelta";
  it("names the page, slide or heading", () => {
    expect(passageAnchor(md, md.indexOf("alpha"))).toBe("Page 1");
    expect(passageAnchor(md, md.indexOf("beta"))).toBe("Page 3");
    expect(passageAnchor(md, md.indexOf("delta"))).toBe("## Wiring notes");
    expect(passageAnchor("## Slide 2: Pins\n\nx", 20)).toBe("Slide 2");
  });
  it("skips fenced headings, and is null above every heading", () => {
    expect(passageAnchor(md, md.indexOf("## not a heading") + 20)).toBe("Page 3");
    expect(passageAnchor("no headings here", 5)).toBeNull();
    expect(anchorOfPassage(md, "beta gamma")).toBe("Page 3");
    expect(anchorOfPassage(md, "absent")).toBeNull();
  });
});

const deps = (over: Partial<ConvertDeps> = {}): ConvertDeps => ({
  builtIn: async () => ({ markdown: "# Hello\n\nA real paragraph.", format: "Word" }),
  storeOriginal: async () => "C:\\lib\\assets\\x.docx",
  markitdownVersion: async () => null,
  markitdownConvert: async () => "",
  now: () => "2026-11-29T10:00:00.000Z",
  ...over,
});
const bytes = new Uint8Array(10);

describe("convertForLibrary", () => {
  it("converts with the built-in reader and keeps the original path", async () => {
    const o = await convertForLibrary("spec.docx", bytes, deps());
    expect(o.record).toMatchObject({ status: "converted", converter: "built-in", original_path: "C:\\lib\\assets\\x.docx", original_name: "spec.docx" });
    expect(o.hint).toBeNull();
  });
  it("notes when the original was not kept (browser preview)", async () => {
    const o = await convertForLibrary("spec.docx", bytes, deps({ storeOriginal: async () => null }));
    expect(o.record.original_path).toBeNull();
    expect(o.record.note).toMatch(/browser preview/);
  });
  it("marks an unsupported format and gives the install hint when MarkItDown is absent", async () => {
    const o = await convertForLibrary("book.epub", bytes, deps());
    expect(o.record.status).toBe("unsupported");
    expect(o.markdown).toBe("");
    expect(o.hint).toBe(INSTALL_HINT);
  });
  it("uses MarkItDown for unsupported formats when it is installed", async () => {
    const o = await convertForLibrary("book.epub", bytes, deps({ markitdownVersion: async () => "markitdown 0.1", markitdownConvert: async () => "# Book\n\nText of the book here." }));
    expect(o.record).toMatchObject({ status: "converted", converter: "markitdown" });
    expect(o.hint).toBeNull();
  });
  it("does not call MarkItDown when the built-in result is fine", async () => {
    let called = false;
    await convertForLibrary("spec.docx", bytes, deps({ markitdownVersion: async () => { called = true; return "v"; } }));
    expect(called).toBe(false);
  });
  it("falls back to MarkItDown when the built-in result is empty, and fails plainly if both are", async () => {
    const empty = { builtIn: async () => ({ markdown: "  ", format: "PDF" }) };
    const ok = await convertForLibrary("scan.pdf", bytes, deps({ ...empty, markitdownVersion: async () => "v", markitdownConvert: async () => "Recovered text from scan." }));
    expect(ok.record.converter).toBe("markitdown");
    const bad = await convertForLibrary("scan.pdf", bytes, deps({ ...empty, markitdownVersion: async () => "v", markitdownConvert: async () => { throw new Error("boom"); } }));
    expect(bad.record.status).toBe("failed");
    expect(bad.record.note).toMatch(/boom/);
  });
  it("a built-in error still yields a failed record with the original", async () => {
    const o = await convertForLibrary("bad.docx", bytes, deps({ builtIn: async () => { throw new Error("corrupt"); } }));
    expect(o.record).toMatchObject({ status: "failed", original_path: "C:\\lib\\assets\\x.docx" });
    expect(o.record.note).toMatch(/corrupt/);
  });
  it("survives a storage failure", async () => {
    const o = await convertForLibrary("a.md", bytes, deps({ storeOriginal: async () => { throw new Error("disk full"); } }));
    expect(o.record.original_path).toBeNull();
    expect(o.record.note).toMatch(/disk full/);
  });
});
