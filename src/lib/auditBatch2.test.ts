// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { strToU8, zipSync } from "fflate";
import { MemoryRepo } from "../data/repo";
import { useStore } from "../data/store";
import { RequirementData } from "../data/types";
import { newAsset } from "../features/library/importing";
import { formatReference, parseBibtex, referenceFrom } from "./citations";
import { packFiles, promptParts } from "./claudePack";
import { taskPrint } from "./continuity";
import { bomMass, evaluate, meets, nextCode, requirementValue, runCalc } from "./engineering";
import { pptxToMarkdown, toMarkdown, xlsxToMarkdown } from "./markItDown";
import { fingerprint, itemText } from "./packBudget";
import { EMPTY_PLAN, listPackItems } from "./packPlan";
import { expansionTerms } from "./retrieval";
import { bibEntry } from "./studio";

const calc = (formula: string, unit: string, inputs: { name: string; expr: string }[] = []) => ({ code: "C1", title: "t", inputs, formula, unit, basis: "" });
const part = (over: object) => ({ concept_id: "k", name: "p", material: "", qty: "1", mass_kg: null, calc_id: null, basis: "", cost: "", ...over });
const req = (over: Partial<RequirementData>): RequirementData => ({ code: "R1", text: "", priority: "must", why: "", op: "<=", min: null, max: null, unit: "", source: "manual", verified_by: "", values: {}, ...over });

describe("engineering numbers", () => {
  it("doesn't call a division by zero a result, so it can't pass a requirement", () => {
    expect(runCalc(calc("1 / 0", "")).ok).toBe(false);
    expect(runCalc(calc("sqrt(0 - 4)", "")).ok).toBe(false);
  });

  it("reads words that happen to be JavaScript built-ins as unknown names", () => {
    expect(() => evaluate("constructor")).toThrow(/Unknown name/);
  });

  it("divides by units left to right", () => {
    expect(runCalc(calc("F / mm / mm", "MPa", [{ name: "F", expr: "10 N" }]))).toEqual({ ok: true, value: expect.closeTo(10, 9) });
    expect(runCalc(calc("100 kg / 5 kg/m^3", "m^3"))).toEqual({ ok: true, value: expect.closeTo(20, 9) });
  });

  it("rolls a calculated mass up in kg whatever unit it was worked out in", () => {
    const calcs = [{ id: "c", data: calc("250 g", "g") }];
    expect(bomMass([part({ calc_id: "c" })], calcs)).toBeCloseTo(0.25, 9);
    expect(bomMass([part({ calc_id: "c" })], [{ id: "c", data: calc("5 mm", "mm") }])).toBeNull();
  });

  it("checks a mass limit in the limit's own unit", () => {
    const lab = { parts: [part({ mass_kg: 0.5 })], calcs: [], runs: [] };
    const limit = req({ source: "bom_mass", max: 400, unit: "g" });
    const { value } = requirementValue(limit, "k", lab);
    expect(value).toBeCloseTo(500, 9);
    expect(meets(limit, value)).toBe("fail");
  });

  it("gives a new row a code nobody has, even after one was deleted", () => {
    expect(nextCode("R", ["R2", "R3"])).toBe("R4");
    expect(nextCode("C", [])).toBe("C1");
  });
});

describe("citations", () => {
  it("keeps a BibTeX author with a middle initial as one person", () => {
    const two = referenceFrom({ id: "a", title: "T", credit: "Smith, John A.; Lee, Sam", tags: "2020", source_url: null });
    expect(two.authors.map((a) => a.family)).toEqual(["Smith", "Lee"]);
    const one = referenceFrom({ id: "a", title: "T", credit: "Smith, John A.", tags: "2020", source_url: null });
    expect(one.authors).toEqual([{ family: "Smith", given: "John A." }]);
    expect(referenceFrom({ id: "a", title: "T", credit: "Rin Kato, Sam Lee", tags: "", source_url: null }).authors.map((a) => a.family)).toEqual(["Kato", "Lee"]);
    expect(formatReference(two, "apa")).toContain("Smith, J. A. & Lee, S.");
  });

  it("keeps accents from BibTeX", () => {
    const [b] = parseBibtex(String.raw`@article{k, title={{\"U}ber Str{\"o}me}, author={Garc{\'\i}a, Jos{\'e} and Dvo{\v{r}}{\'a}k, Anton{\'i}n and Fran{\c c}ois, A}, year={2019}}`);
    expect(b.title).toBe("Über Ströme");
    expect(b.credit).toBe("García, José; Dvořák, Antonín; François, A");
  });

  it("writes BibTeX authors and year as fields other tools can read", () => {
    const e = bibEntry({ id: "x", title: "T", credit: "Rin Kato, Sam Lee, 2020", source_url: null, captured_at: "2026-01-01", kind: "pdf" });
    expect(e).toContain("author = {Kato, Rin and Lee, Sam}");
    expect(e).toContain("year = {2020}");
    expect(bibEntry({ id: "x", title: "T", credit: "yours", source_url: null, captured_at: "2026-01-01", kind: "pdf" })).not.toContain("author");
  });
});

describe("reading documents", () => {
  const rel = (id: string, target: string, type = "x") => `<Relationship Id="${id}" Type="http://x/${type}" Target="${target}"/>`;
  const slide = (t: string) => strToU8(`<sld xmlns:a="a"><a:p><a:r><a:t>${t}</a:t></a:r></a:p></sld>`);

  it("puts slides in the order they're shown, with their own notes", () => {
    const md = pptxToMarkdown(
      zipSync({
        "ppt/presentation.xml": strToU8(`<p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst><p:sldId id="1" r:id="rId2"/><p:sldId id="2" r:id="rId1"/></p:sldIdLst></p:presentation>`),
        "ppt/_rels/presentation.xml.rels": strToU8(`<Relationships>${rel("rId1", "slides/slide1.xml")}${rel("rId2", "slides/slide2.xml")}</Relationships>`),
        "ppt/slides/slide1.xml": slide("Closing"),
        "ppt/slides/slide2.xml": slide("Opening"),
        "ppt/slides/_rels/slide2.xml.rels": strToU8(`<Relationships>${rel("rId1", "../notesSlides/notesSlide1.xml", "notesSlide")}</Relationships>`),
        "ppt/notesSlides/notesSlide1.xml": slide("Say hello"),
      }),
    );
    expect(md.indexOf("Opening")).toBeLessThan(md.indexOf("Closing"));
    expect(md.indexOf("Say hello")).toBeGreaterThan(md.indexOf("Opening"));
    expect(md.indexOf("Say hello")).toBeLessThan(md.indexOf("Closing"));
  });

  it("reads spreadsheet cells that carry no address", () => {
    const md = xlsxToMarkdown(
      zipSync({
        "xl/workbook.xml": strToU8(`<workbook><sheets><sheet name="S"/></sheets></workbook>`),
        "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData><row><c><v>1</v></c><c><v>2</v></c><c><v>3</v></c></row></sheetData></worksheet>`),
      }),
    );
    expect(md).toContain("| 1 | 2 | 3 |");
  });

  it("reads UTF-16 text, which Windows tools still write", async () => {
    const text = "Größe\n1";
    const bytes = new Uint8Array(2 + text.length * 2);
    bytes.set([0xff, 0xfe]);
    [...text].forEach((c, i) => new DataView(bytes.buffer).setUint16(2 + i * 2, c.charCodeAt(0), true));
    expect((await toMarkdown("a.txt", bytes)).markdown).toBe(text);
  });
});

it("doesn't widen a search with bare numbers", () => {
  expect(expansionTerms("battery", [{ title: "20210 lithium", snippet: "" }])).toEqual(["lithium"]);
});

it("notices when a task's open questions change", () => {
  const t = { project: "", title: "T", goal: "", flow: "", pass: "", exclusions: "", questions: "", prerequisites: [], decision_ids: [], source_ids: [], repo_paths: [], order: 0, status: "todo" } as never as Parameters<typeof taskPrint>[0];
  expect(taskPrint({ ...t!, questions: "Which board?" })).not.toBe(taskPrint(t));
});

describe("packs", () => {
  const setUp = async () => {
    const repo = new MemoryRepo();
    for (const id of ["seeded", "seeded_v2", "seeded_v3", "seeded_v4", "seeded_v5", "seeded_v6"]) await repo.put("settings", { id, value: "1" });
    await useStore.getState().init(repo);
    return useStore.getState();
  };

  it("sees new evidence on a score, and a changed palette, as changes", async () => {
    const s = await setUp();
    const d = s.createDecision("D", null);
    s.addConcept(d.id, "One");
    s.addCriterion(d.id, "Cost");
    const get = useStore.getState;
    s.setScore(get().concepts[0].id, get().criteria[0].id, 4);
    const [a, b] = ["A", "B"].map((title) => newAsset({ kind: "link", title, credit: "X" }));
    s.putAsset(a);
    s.putAsset(b);
    s.linkEvidence(a.id, "score", get().scores[0].id);
    const board = s.createBoard("B");
    const palette = { id: "i", board_id: board.id, kind: "palette", x: 0, y: 0, w: 1, h: 1, rotation: 0, z: 0, asset_id: null, data: { colors: ["#fff"] }, updated_at: "" } as never;
    s.putItems([palette]);
    const print = (type: string) => fingerprint(itemText(get(), listPackItems(get()).find((i) => i.type === type)!));
    const before = [print("decision"), print("board")];
    s.linkEvidence(b.id, "score", get().scores[0].id);
    s.putItems([{ ...(palette as object), data: { colors: ["#000"] } } as never]);
    expect(print("decision")).not.toBe(before[0]);
    expect(print("board")).not.toBe(before[1]);
  });

  it("calls a claim with only evidence against it unsupported, everywhere", async () => {
    const s = await setUp();
    const claim = s.addClaim("Oak is cheap", null);
    const a = newAsset({ kind: "link", title: "Prices", credit: "X" });
    s.putAsset(a);
    s.linkEvidence(a.id, "claim", claim.id, "against");
    const { files } = await packFiles(useStore.getState(), { brief: "b", includeFiles: false, includeSamples: false, plan: EMPTY_PLAN });
    const text = (p: string) => new TextDecoder().decode(files[p]);
    expect(text("CLAUDE.md").split("At a glance")[1]).toContain("Oak is cheap");
    expect(text("Claims/Oak is cheap.md")).toContain('evidence_state: "contradicted"');
  });

  it("points to settled decisions, and sends no spec nobody wrote", async () => {
    const s = await setUp();
    s.addRecord("note", null, { title: "N", body: "x" });
    const { text } = await promptParts(useStore.getState(), { brief: "b", includeSamples: false, plan: EMPTY_PLAN, extra: { "DECISIONS.md": "# Decisions\n\n- **A**: do it" } });
    expect(text).toContain("| `DECISIONS.md` |");
    expect(text).not.toContain("Not decided");
    expect(text).not.toContain("none");
    expect(text).not.toContain("| `project.json` |");
    const spec = await promptParts(useStore.getState(), { brief: "b", includeSamples: false, plan: { ...EMPTY_PLAN, app: { ...EMPTY_PLAN.app, must: "Works offline" } } });
    expect(spec.text).toContain('<file path="app/SPEC.md">');
  });

  it("counts a document's full text against the budget", async () => {
    const s = await setUp();
    const long = "word ".repeat(8000);
    s.putAsset(newAsset({ kind: "file", title: "Long report", credit: "X", file_path: "r.txt" }));
    vi.stubGlobal("fetch", async () => new Response(long));
    const { files } = await packFiles(useStore.getState(), { brief: "b", includeFiles: false, includeSamples: false, plan: { ...EMPTY_PLAN, budget: 3000 } });
    vi.unstubAllGlobals();
    const size = Object.entries(files).filter(([p]) => p.endsWith(".md")).reduce((n, [, b]) => n + b.length, 0) / 4;
    expect(size).toBeLessThan(3500);
    expect(new TextDecoder().decode(files["CLAUDE.md"])).toContain("Held back to fit the budget");
  });
});
