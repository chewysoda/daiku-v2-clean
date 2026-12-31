/**
 * Hybrid retrieval for a research request: your own approved material first, offline, and only if you ask and
 * approve it, the free scholarly indexes (and a web search that opens in Explore).
 *
 * Approved material is: Library items that are credited (a source or "yours"), claims, notes, and decisions marked
 * approved. Proposals still waiting on a board, and proposed or superseded decisions, are never searched, so an AI's
 * words don't come back as your evidence. Local search is plain keyword ranking (BM25 over passages split at
 * headings), so it needs no network and no model.
 *
 * Nothing leaves the computer from here. `disclosures()` lists exactly what a search would send, and the caller
 * only runs `searchExternal()` after the person has seen that and clicked. Your constraints, notes and library text
 * are never part of an external request: only the question (and, from round 2, a few words from titles already found).
 */
import { Asset, Claim, ProjectData, RecordRow } from "../data/types";
import { passageAnchor, viaText } from "./conversion";
import { Paper, paperCredit, SCHOLAR_SOURCES, ScholarSource, searchSource, SourceResult } from "./scholar";
import { isCredited, tokens } from "./search";

export { SCHOLAR_SOURCES };
export type { ScholarSource };

export interface Corpus {
  assets: Asset[];
  claims: Claim[];
  records: RecordRow[];
}

export interface ResearchRequest {
  question: string;
  /** Rounds: 1 is the question alone; each further round widens it with words from what was found. */
  depth: 1 | 2 | 3;
  /** Results kept per source (the local library counts as one source). */
  breadth: number;
  /** Scholarly indexes allowed. Empty means none. */
  scholar: ScholarSource[];
  /** Whether to offer an Explore web search link. */
  web: boolean;
  /** Only keep scholar results whose link is on one of these hosts. Empty means any. */
  domains: string[];
  /** Free lines the person wants kept in view with the results. Never sent anywhere. */
  constraints: string[];
  /** Drop results that can't be cited. */
  citationRequired: boolean;
}

export const DEFAULT_REQUEST: ResearchRequest = { question: "", depth: 1, breadth: 5, scholar: [], web: false, domains: [], constraints: [], citationRequired: true };

// ── Indexing ─────────────────────────────────────────────────────────────────────────────────────

export type LocalKind = "source" | "claim" | "note" | "decision";

interface Chunk {
  key: string;
  kind: LocalKind;
  id: string;
  title: string;
  credit: string;
  citation: string;
  text: string;
  /** Offset of the chunk's first character in the item's Markdown, for the anchor. */
  offset: number;
  source: string;
  constraint: boolean;
  to: string;
  terms: string[];
}

const STOP = new Set("a an and are as at be by can do does for from how i in is it its of on or should that the their then there these this to us was we what when where which who why will with you your".split(" "));
/** Crude suffix stripping, so store, stored and storage meet (but not read and reading, which mean different things in a question). */
export function stem(word: string): string {
  let w = word;
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith("age")) w = w.slice(0, -3);
  else if (w.length > 5 && w.endsWith("ed")) w = w.slice(0, -2);
  if (w.length > 3 && w.endsWith("e")) w = w.slice(0, -1);
  return w;
}

export const terms = (text: string): string[] =>
  tokens(text)
    .filter((t) => !STOP.has(t) && t.length > 1)
    .map(stem);

const MAX_CHUNK = 600;

/** Splits Markdown at headings, and long sections at paragraph breaks, keeping each piece's offset. */
export function splitPassages(markdown: string): { offset: number; text: string }[] {
  const out: { offset: number; text: string }[] = [];
  const parts: { start: number; end: number }[] = [];
  const re = /^#{1,6}[ \t]+.*$/gm;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown))) {
    parts.push({ start: last, end: m.index });
    last = m.index + m[0].length;
  }
  parts.push({ start: last, end: markdown.length });
  for (const p of parts) {
    const body = markdown.slice(p.start, p.end);
    let at = 0;
    for (const para of body.split(/\n{2,}/)) {
      const idx = body.indexOf(para, at);
      at = idx + para.length;
      const text = para.trim();
      if (!text) continue;
      const lead = para.length - para.trimStart().length;
      const prev = out[out.length - 1];
      const startsHere = p.start + idx + lead;
      // Paragraphs of one section join up to the size limit, so a short list isn't ten tiny passages.
      if (prev && prev.offset >= p.start && prev.text.length + text.length < MAX_CHUNK) prev.text += `\n\n${text}`;
      else out.push({ offset: startsHere, text });
    }
  }
  return out.flatMap((c) => (c.text.length <= MAX_CHUNK * 2 ? [c] : c.text.match(/[\s\S]{1,1000}/g)!.map((t, i) => ({ offset: c.offset + i * 1000, text: t }))));
}

export const assetCitation = (a: Pick<Asset, "title" | "credit" | "via" | "source_url">) =>
  [a.title, a.credit && a.credit !== "yours" ? `© ${a.credit}` : "yours", viaText(a.via) ? `via ${viaText(a.via).split("\n")[0]}` : "", a.source_url ?? ""].filter(Boolean).join(" · ");

/** The approved material as passages, ready to rank. */
export function indexCorpus(c: Corpus): Chunk[] {
  const chunks: Chunk[] = [];
  const push = (base: Omit<Chunk, "key" | "terms" | "text" | "offset">, text: string, offset: number, n: number) =>
    chunks.push({ ...base, key: `${base.kind}:${base.id}#${n}`, text, offset, terms: terms(`${base.title} ${text}`) });
  for (const a of c.assets) {
    if (!isCredited(a)) continue;
    const base = { kind: "source" as const, id: a.id, title: a.title || "Untitled", credit: a.credit === "yours" ? "yours" : `© ${a.credit}`, citation: assetCitation(a), source: a.notes, constraint: false, to: `/library?q=${encodeURIComponent(a.title)}` };
    const extra = [a.tags.split(/\s+/).filter((t) => !/^(topic|notopic|conversion-|markdown$|converted$)/.test(t)).join(" ")].filter(Boolean);
    const passages = splitPassages(a.notes);
    if (!passages.length) push(base, extra.join(" ") || a.title, 0, 0);
    passages.forEach((p, i) => push(base, p.text, p.offset, i));
    if (passages.length && extra[0]) push(base, extra[0], 0, passages.length);
  }
  for (const k of c.claims) push({ kind: "claim", id: k.id, title: "Claim", credit: "your claim", citation: "Your claim", source: k.text, constraint: false, to: k.board_id ? `/board/${k.board_id}` : "/explore/claims" }, k.text, 0, 0);
  for (const r of c.records) {
    if (r.type === "note") {
      const n = (r as RecordRow<"note">).data;
      const base = { kind: "note" as const, id: r.id, title: n.title || "Note", credit: "your note", citation: `Your note “${n.title || "untitled"}”`, source: n.body, constraint: false, to: `/notes?note=${r.id}` };
      const passages = splitPassages(n.body);
      if (!passages.length) push(base, n.title, 0, 0);
      passages.forEach((p, i) => push(base, p.text, p.offset, i));
    } else if (r.type === "build_decision") {
      const d = (r as RecordRow<"build_decision">).data;
      if (d.status !== "approved") continue;
      const text = [d.statement, d.why].filter(Boolean).join("\n\n");
      push({ kind: "decision", id: r.id, title: d.title || "Decision", credit: "approved decision", citation: `Approved decision “${d.title}”`, source: text, constraint: d.essential, to: "/pack" }, text, 0, 0);
    }
  }
  return chunks;
}

// ── Ranking ──────────────────────────────────────────────────────────────────────────────────────

export interface LocalResult {
  key: string;
  kind: LocalKind;
  id: string;
  title: string;
  credit: string;
  citation: string;
  /** About 240 characters from the item itself. */
  snippet: string;
  /** "Page 3", "## Heading" for converted documents; null when the text has no headings. */
  anchor: string | null;
  score: number;
  /** An approved essential decision: shown whenever it touches the question. */
  constraint: boolean;
  to: string;
  /** Rough size of the snippet in model tokens. */
  tokens: number;
}

export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

function snippetFrom(text: string, words: Set<string>, size = 240): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= size) return flat;
  const lower = flat.toLowerCase();
  let at = -1;
  for (const w of words) {
    const i = lower.indexOf(w);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  const start = Math.max(0, Math.min(at < 0 ? 0 : at - 60, flat.length - size));
  return `${start > 0 ? "…" : ""}${flat.slice(start, start + size)}${start + size < flat.length ? "…" : ""}`;
}

/** BM25 over passages; each item keeps its best passage. A passage needs at least one question word; `cutoff` then drops the weak ones. */
function rank(chunks: Chunk[], query: string): LocalResult[] {
  const q = [...new Set(terms(query))];
  if (!q.length || !chunks.length) return [];
  const avg = chunks.reduce((n, c) => n + c.terms.length, 0) / chunks.length || 1;
  const df = new Map<string, number>();
  for (const c of chunks) for (const t of new Set(c.terms)) df.set(t, (df.get(t) ?? 0) + 1);
  const best = new Map<string, { chunk: Chunk; score: number; matched: number }>();
  for (const c of chunks) {
    const tf = new Map<string, number>();
    for (const t of c.terms) tf.set(t, (tf.get(t) ?? 0) + 1);
    let score = 0;
    let matched = 0;
    for (const t of q) {
      const f = tf.get(t);
      if (!f) continue;
      matched++;
      const idf = Math.log(1 + (chunks.length - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5));
      score += (idf * (f * 2.2)) / (f + 1.2 * (0.25 + 0.75 * (c.terms.length / avg)));
    }
    if (!matched) continue;
    // Words of the question found in the title are worth more.
    const title = new Set(terms(c.title));
    score += q.filter((t) => title.has(t)).length * 0.5;
    const key = `${c.kind}:${c.id}`;
    const cur = best.get(key);
    if (!cur || score > cur.score) best.set(key, { chunk: c, score, matched });
  }
  const words = new Set(q);
  return [...best.values()].map(({ chunk: c, score, matched }) => {
    const snippet = snippetFrom(c.text, words);
    return { r: { key: c.key, kind: c.kind, id: c.id, title: c.title, credit: c.credit, citation: c.citation, snippet, anchor: c.kind === "source" || c.kind === "note" ? passageAnchor(c.source, c.offset) : null, score, constraint: c.constraint, to: c.to, tokens: estimateTokens(snippet) } as LocalResult, ok: matched >= (c.constraint ? Math.min(2, q.length) : 1) };
  }).filter((x) => x.ok).map((x) => x.r).sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
}

/** Keeps results scoring at least this share of the best one, so one stray word doesn't pull in a page of noise. */
export const RELATIVE_CUTOFF = 0.35;
function cutoff(list: LocalResult[]): LocalResult[] {
  const top = Math.max(0, ...list.filter((r) => !r.constraint).map((r) => r.score));
  return list.filter((r) => r.constraint || r.score >= top * RELATIVE_CUTOFF);
}

/** Up to three words from the best results that aren't in the question yet, to widen the next round. */
export function expansionTerms(question: string, results: Pick<LocalResult, "title" | "snippet">[], n = 3): string[] {
  const have = new Set(terms(question));
  const count = new Map<string, { word: string; n: number }>();
  for (const r of results.slice(0, 3)) {
    const seen = new Set<string>();
    // The words as written, never their stems, since these are what gets searched.
    for (const word of tokens(`${r.title} ${r.snippet}`)) {
      const key = stem(word);
      if (seen.has(key) || have.has(key) || STOP.has(word) || word.length < 4 || /^\d+$/.test(word)) continue;
      seen.add(key);
      count.set(key, { word, n: (count.get(key)?.n ?? 0) + 1 });
    }
  }
  return [...count.values()].sort((x, y) => y.n - x.n || x.word.localeCompare(y.word)).slice(0, n).map((x) => x.word);
}

export interface LocalRun {
  results: LocalResult[];
  /** Approved essential decisions that touch the question, before the others. */
  constraints: LocalResult[];
  /** The text searched in each round. */
  queries: string[];
}

/** Searches approved material offline. `depth` rounds, each widened with words from the best results so far. */
export function retrieveLocal(corpus: Corpus, req: Pick<ResearchRequest, "question" | "depth" | "breadth" | "citationRequired">): LocalRun {
  const chunks = indexCorpus(corpus);
  const merged = new Map<string, LocalResult>();
  const queries: string[] = [];
  let query = req.question.trim();
  for (let round = 1; round <= req.depth && query; round++) {
    queries.push(query);
    const found = rank(chunks, query);
    for (const r of found) {
      const score = r.score * (round === 1 ? 1 : 0.7);
      const k = `${r.kind}:${r.id}`;
      const cur = merged.get(k);
      if (!cur || score > cur.score) merged.set(k, { ...r, score });
    }
    const extra = expansionTerms(req.question, [...merged.values()].sort((a, b) => b.score - a.score));
    const next = extra.length ? `${req.question.trim()} ${extra.join(" ")}` : "";
    if (!next || queries.includes(next)) break;
    query = next;
  }
  const all = cutoff([...merged.values()].sort((a, b) => b.score - a.score)).sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  const constraints = all.filter((r) => r.constraint);
  const results = all.filter((r) => !r.constraint).slice(0, Math.max(1, req.breadth));
  return { results, constraints, queries };
}

// ── External search: disclosure first ───────────────────────────────────────────────────────────

export interface Disclosure {
  target: string;
  /** Exactly the words that would leave the computer. */
  query: string;
  line: string;
}

/** Hosts from a free-text list ("arxiv.org, https://www.ti.com/x"), lower-cased and without "www.". */
export function parseDomains(text: string): string[] {
  const out = text
    .split(/[\s,;]+/)
    .map((d) => d.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0])
    .filter((d) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d));
  return [...new Set(out)];
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** Whether a link is on one of the allowed hosts (or a subdomain of one). No list means anything goes. */
export const hostAllowed = (url: string, domains: string[]) => !domains.length || domains.some((d) => hostOf(url) === d || hostOf(url).endsWith(`.${d}`));

/** The words a web search link carries: the question, narrowed with `site:` for allowed domains. */
export const webQuery = (question: string, domains: string[]) => [question.trim(), domains.length ? domains.map((d) => `site:${d}`).join(" OR ") : ""].filter(Boolean).join(" ");

/** What a round would send, one line per place. `query` is the text searched in that round. */
export function disclosures(req: Pick<ResearchRequest, "scholar" | "web" | "domains">, query: string): Disclosure[] {
  const q = query.trim();
  if (!q) return [];
  const lines: Disclosure[] = req.scholar.map((s) => ({ target: s, query: q, line: `Will send to ${s}: query text '${q}'` }));
  if (req.web) {
    const w = webQuery(q, req.domains);
    lines.push({ target: "web", query: w, line: `Will open in the Explore browser, with your search engine: query text '${w}'` });
  }
  return lines;
}

/** The next round's text: the question plus up to three words from titles found so far. Null when nothing is new. */
export function nextExternalQuery(question: string, titles: string[], used: string[]): string | null {
  const extra = expansionTerms(question, titles.map((t) => ({ title: t, snippet: "" })));
  const next = extra.length ? `${question.trim()} ${extra.join(" ")}` : null;
  return next && !used.includes(next) ? next : null;
}

export interface ExternalRun {
  papers: (Paper & { citation: string })[];
  errors: { source: ScholarSource; error: string }[];
}

export const paperCitation = (p: Paper) => [paperCredit(p), p.title, p.venue].filter(Boolean).join(" · ");

/**
 * One round at the scholarly indexes. Call only after the person approved `disclosures()` for this exact query.
 * Keeps `breadth` per source, only allowed hosts, and with `citationRequired` only papers that name an author or year.
 */
export async function searchExternal(
  req: Pick<ResearchRequest, "scholar" | "breadth" | "domains" | "citationRequired">,
  query: string,
  search: typeof searchSource = searchSource,
): Promise<ExternalRun> {
  const results: SourceResult[] = await Promise.all(req.scholar.map((s) => search(s, query, { since: null, openAccessOnly: false })));
  const seen = new Set<string>();
  const papers: ExternalRun["papers"] = [];
  for (const r of results) {
    const kept = r.papers
      .filter((p) => hostAllowed(p.url, req.domains) && (!req.citationRequired || p.authors.length > 0 || p.year !== null))
      .slice(0, Math.max(1, req.breadth));
    for (const p of kept) {
      const key = p.title.toLowerCase().replace(/\W+/g, "");
      if (seen.has(key)) continue;
      seen.add(key);
      papers.push({ ...p, citation: paperCitation(p) });
    }
  }
  return { papers, errors: results.filter((r) => r.error).map((r) => ({ source: r.source, error: r.error! })) };
}

// ── Adding to a project ─────────────────────────────────────────────────────────────────────────

/** Fields for a Library item from a paper, the same as Explore's "Add to Library". */
export const paperAssetFields = (p: Paper) => ({
  kind: "pdf" as const,
  title: p.title,
  source_url: p.url,
  credit: paperCredit(p),
  via: p.source,
  tags: [p.venue, p.year].filter(Boolean).join(" "),
  provenance: "unknown" as const,
});

/** The project's lists with one more thing in them. Claims join through their board. Nothing else changes. */
export function withInProject(data: ProjectData, hit: { kind: LocalKind | "paper"; id: string; board_id?: string | null }): Partial<ProjectData> | null {
  const add = (list: string[], id: string) => (list.includes(id) ? null : [...list, id]);
  if (hit.kind === "source" || hit.kind === "paper") {
    const next = add(data.asset_ids, hit.id);
    return next && { asset_ids: next };
  }
  if (hit.kind === "claim") {
    const next = hit.board_id ? add(data.board_ids, hit.board_id) : null;
    return next && { board_ids: next };
  }
  const next = add(data.record_ids, hit.id);
  return next && { record_ids: next };
}
