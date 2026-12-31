import { describe, expect, it } from "vitest";
import { relevantPaths, repoMarkdown, words } from "./repoContext";

const files = ["src/notes/tags.ts", "src/notes/store.ts", "src/cli/search.ts", "src/cli/index.ts", "README.md", "test/tags.test.ts"].map((path) => ({ path }));

describe("relevantPaths", () => {
  it("ranks by shared words, filename weighted, and drops non-matches", () => {
    const r = relevantPaths(files, "Add tagging and a search-by-tag command", 10);
    expect(r.map((x) => x.path)).toEqual(["src/cli/search.ts", "src/notes/tags.ts", "test/tags.test.ts"]);
    expect(r.every((x) => x.score > 0)).toBe(true);
  });
  it("respects the limit and handles empty input", () => {
    expect(relevantPaths(files, "tags search", 1)).toHaveLength(1);
    expect(relevantPaths(files, "", 5)).toEqual([]);
    expect(relevantPaths(files, "the and for", 5)).toEqual([]);
  });
  it("splits camelCase and drops filler", () => {
    expect(words("handleUserTags for the page")).toEqual(["handle", "tag"]);
  });
});

describe("repoMarkdown", () => {
  const info = { revision: "abc123", branch: "main", conventions: { package_scripts: ["build", "test"], has_readme: true, has_tests: true, languages: [{ ext: "ts", files: 9 }] } };
  it("states the revision, conventions, paths, and that excerpts leave the machine", () => {
    const md = repoMarkdown(info, [{ path: "src/a.ts", text: "line1\nline2\n" }]);
    expect(md).toContain("leave this machine");
    expect(md).toContain("Revision: abc123");
    expect(md).toContain("Branch: main");
    expect(md).toContain("build, test");
    expect(md).toContain("- src/a.ts");
    expect(md).toContain("### src/a.ts (2 lines)");
    expect(md).toContain("```\nline1\nline2\n```");
  });
  it("uses a longer fence when the excerpt has backticks, and copes with no git or excerpts", () => {
    const md = repoMarkdown({ ...info, revision: null, branch: null }, [{ path: "x.md", text: "```js\n1\n```" }]);
    expect(md).toContain("````\n```js");
    expect(md).toContain("none found");
    expect(repoMarkdown(info, [])).toContain("none selected");
  });
});
