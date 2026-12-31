import { describe, expect, it, vi } from "vitest";
import { Corpus, disclosures, hostAllowed, nextExternalQuery, paperCitation, parseDomains, retrieveLocal, searchExternal, splitPassages, stem, webQuery, withInProject } from "./retrieval";

const asset = (id: string, title: string, credit: string | null, notes: string) => ({ id, kind: "file", title, credit, via: null, source_url: null, tags: "", notes }) as never;
const corpus: Corpus = {
  assets: [
    asset("a1", "Spec", "yours", "# Spec\n\n## Page 1\n\nIntro text.\n\n## Page 2\n\nThe servo needs a separate 5 V supply."),
    asset("a2", "Uncredited", null, "The servo needs a very special supply."),
  ],
  claims: [],
  records: [
    { id: "d1", type: "build_decision", data: { title: "No cloud", statement: "Work offline.", why: "", status: "proposed", essential: true } },
  ] as never[],
};

describe("local retrieval (offline)", () => {
  it("searches only approved material and anchors the passage", () => {
    const run = retrieveLocal(corpus, { question: "servo supply", depth: 1, breadth: 5, citationRequired: true });
    expect(run.results.map((r) => r.id)).toEqual(["a1"]);
    expect(run.results[0].anchor).toBe("Page 2");
    expect(run.results[0].citation).toMatch(/^Spec · yours/);
    expect(run.constraints).toEqual([]);
  });
  it("makes no network calls", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    retrieveLocal(corpus, { question: "servo supply", depth: 3, breadth: 5, citationRequired: true });
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
  it("returns nothing for an empty or unmatched question", () => {
    expect(retrieveLocal(corpus, { question: "  ", depth: 2, breadth: 5, citationRequired: true }).results).toEqual([]);
    expect(retrieveLocal(corpus, { question: "zebra", depth: 1, breadth: 5, citationRequired: true }).results).toEqual([]);
  });
  it("depth adds rounds that widen the question with words from what was found", () => {
    const one = retrieveLocal(corpus, { question: "servo", depth: 1, breadth: 5, citationRequired: true });
    const three = retrieveLocal(corpus, { question: "servo", depth: 3, breadth: 5, citationRequired: true });
    expect(one.queries).toHaveLength(1);
    expect(three.queries.length).toBeGreaterThan(1);
    expect(three.queries[1].startsWith("servo ")).toBe(true);
  });
  it("breadth caps the results", () => {
    const many: Corpus = { ...corpus, assets: Array.from({ length: 9 }, (_, i) => asset(`x${i}`, `Servo ${i}`, "yours", "servo notes")) };
    expect(retrieveLocal(many, { question: "servo", depth: 1, breadth: 3, citationRequired: true }).results).toHaveLength(3);
  });
});

describe("text helpers", () => {
  it("stems plurals and -age/-ed so store, stored and storage meet", () => {
    expect(stem("storage")).toBe(stem("store"));
    expect(stem("stored")).toBe(stem("store"));
    expect(stem("readings")).toBe("reading");
    expect(stem("read")).toBe("read");
  });
  it("splits at headings and keeps offsets", () => {
    const md = "## A\n\nfirst\n\n## B\n\nsecond";
    const parts = splitPassages(md);
    expect(parts.map((p) => p.text)).toEqual(["first", "second"]);
    expect(md.slice(parts[1].offset, parts[1].offset + 6)).toBe("second");
  });
});

describe("what would be sent", () => {
  it("names each place and the exact text", () => {
    const lines = disclosures({ scholar: ["OpenAlex", "arXiv"], web: true, domains: ["ti.com"] }, "esp32 deep sleep current");
    expect(lines.map((l) => l.line)).toEqual([
      "Will send to OpenAlex: query text 'esp32 deep sleep current'",
      "Will send to arXiv: query text 'esp32 deep sleep current'",
      "Will open in the Explore browser, with your search engine: query text 'esp32 deep sleep current site:ti.com'",
    ]);
  });
  it("sends nothing when no source is allowed or the question is empty", () => {
    expect(disclosures({ scholar: [], web: false, domains: [] }, "x")).toEqual([]);
    expect(disclosures({ scholar: ["OpenAlex"], web: false, domains: [] }, "  ")).toEqual([]);
  });
  it("the next round is the question plus a few words from titles found, once", () => {
    const next = nextExternalQuery("deep sleep", ["Ultra low power deep sleep on microcontrollers", "Low power design for wearables"], ["deep sleep"]);
    expect(next).toBe("deep sleep power design microcontrollers");
    expect(nextExternalQuery("deep sleep", ["Ultra low power deep sleep on microcontrollers", "Low power design for wearables"], [next!])).toBeNull();
  });
  it("builds a web query with site filters", () => {
    expect(webQuery("a b", ["x.com", "y.org"])).toBe("a b site:x.com OR site:y.org");
  });
});

describe("domains", () => {
  it("parses hosts from free text", () => {
    expect(parseDomains("https://www.TI.com/product, arxiv.org; nonsense")).toEqual(["ti.com", "arxiv.org"]);
  });
  it("allows the host and its subdomains only", () => {
    expect(hostAllowed("https://e.ti.com/x", ["ti.com"])).toBe(true);
    expect(hostAllowed("https://nti.com/x", ["ti.com"])).toBe(false);
    expect(hostAllowed("https://anything.org", [])).toBe(true);
  });
});

describe("external search with an injected index", () => {
  const paper = (title: string, url: string, authors: string[] = ["A. Author"], year: number | null = 2022) => ({ key: title, title, authors, year, venue: "J", citedBy: null, url, openAccess: true, source: "OpenAlex" as const });
  const search = async (source: string) => ({
    source: source as "OpenAlex",
    papers: [paper("On ti", "https://ti.com/a"), paper("Elsewhere", "https://other.org/b"), paper("Anonymous", "https://ti.com/c", [], null), paper("On ti", "https://ti.com/a")],
    error: null,
  });
  it("filters by domain, requires a citation, dedupes and caps per source", async () => {
    const run = await searchExternal({ scholar: ["OpenAlex"], breadth: 5, domains: ["ti.com"], citationRequired: true }, "q", search);
    expect(run.papers.map((p) => p.title)).toEqual(["On ti"]);
    expect(run.papers[0].citation).toBe(paperCitation(run.papers[0]));
    const loose = await searchExternal({ scholar: ["OpenAlex"], breadth: 1, domains: [], citationRequired: false }, "q", search);
    expect(loose.papers).toHaveLength(1);
  });
  it("reports a failing index without losing the others", async () => {
    const mixed = async (s: string) => (s === "arXiv" ? { source: "arXiv" as const, papers: [], error: "offline" } : search(s));
    const run = await searchExternal({ scholar: ["OpenAlex", "arXiv"], breadth: 5, domains: [], citationRequired: false }, "q", mixed as never);
    expect(run.errors).toEqual([{ source: "arXiv", error: "offline" }]);
    expect(run.papers.length).toBeGreaterThan(0);
  });
});

describe("adding to a project", () => {
  const data = { name: "p", working: true, board_ids: ["b1"], decision_ids: [], asset_ids: ["a1"], record_ids: [] };
  it("adds sources to asset_ids, notes and decisions to record_ids, claims through their board", () => {
    expect(withInProject(data, { kind: "source", id: "a2" })).toEqual({ asset_ids: ["a1", "a2"] });
    expect(withInProject(data, { kind: "paper", id: "a3" })).toEqual({ asset_ids: ["a1", "a3"] });
    expect(withInProject(data, { kind: "note", id: "n1" })).toEqual({ record_ids: ["n1"] });
    expect(withInProject(data, { kind: "decision", id: "d1" })).toEqual({ record_ids: ["d1"] });
    expect(withInProject(data, { kind: "claim", id: "c1", board_id: "b2" })).toEqual({ board_ids: ["b1", "b2"] });
  });
  it("does nothing when it is already there or a claim has no board", () => {
    expect(withInProject(data, { kind: "source", id: "a1" })).toBeNull();
    expect(withInProject(data, { kind: "claim", id: "c1", board_id: "b1" })).toBeNull();
    expect(withInProject(data, { kind: "claim", id: "c1", board_id: null })).toBeNull();
  });
});
