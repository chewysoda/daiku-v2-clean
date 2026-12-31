import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { useStore } from "../../data/store";
import { Pill, toast } from "../../design/primitives";
import { projectsIn } from "../../lib/projects";
import {
  disclosures,
  ExternalRun,
  LocalRun,
  nextExternalQuery,
  paperAssetFields,
  parseDomains,
  ResearchRequest,
  retrieveLocal,
  SCHOLAR_SOURCES,
  ScholarSource,
  searchExternal,
  webQuery,
  withInProject,
} from "../../lib/retrieval";
import { newAsset } from "../library/importing";
import "./retrieval.css";

/**
 * A research request, answered from your own approved material first (offline), then, only if you allow a source
 * and approve what would be sent, from the free scholarly indexes. Nothing enters a project until you add it.
 */
export function RetrievalPanel() {
  const navigate = useNavigate();
  const assets = useStore((s) => s.assets);
  const claims = useStore((s) => s.claims);
  const records = useStore((s) => s.records);
  const putAsset = useStore((s) => s.putAsset);
  const updateRecord = useStore((s) => s.updateRecord);
  const projects = useMemo(() => projectsIn({ records }), [records]);
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [depth, setDepth] = useState<1 | 2 | 3>(1);
  const [breadth, setBreadth] = useState(5);
  const [scholar, setScholar] = useState<ScholarSource[]>([]);
  const [web, setWeb] = useState(false);
  const [domainText, setDomainText] = useState("");
  const [constraintText, setConstraintText] = useState("");
  const [citationRequired, setCitationRequired] = useState(true);
  const [projectId, setProjectId] = useState("");
  const [local, setLocal] = useState<LocalRun | null>(null);
  const [external, setExternal] = useState<ExternalRun | null>(null);
  const [queries, setQueries] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const domains = useMemo(() => parseDomains(domainText), [domainText]);
  const constraints = useMemo(() => constraintText.split("\n").map((l) => l.trim()).filter(Boolean), [constraintText]);
  const request: ResearchRequest = { question, depth, breadth, scholar, web, domains, constraints, citationRequired };
  const project = projects.find((p) => p.id === (projectId || projects[0]?.id));

  // What the next external round would send. Round 1 is the question; later rounds add words from titles found.
  const round = queries.length + 1;
  const nextQuery = !question.trim() ? null : round === 1 ? question.trim() : round <= depth ? nextExternalQuery(question, external?.papers.map((p) => p.title) ?? [], queries) : null;
  const lines = nextQuery ? disclosures({ scholar, web: false, domains }, nextQuery) : [];
  const webLine = nextQuery && web && round === 1 ? disclosures({ scholar: [], web: true, domains }, nextQuery) : [];

  const runLocal = () => {
    setLocal(retrieveLocal({ assets, claims, records }, request));
    setExternal(null);
    setQueries([]);
  };

  const send = async () => {
    if (!nextQuery || !scholar.length) return;
    setBusy(true);
    try {
      const run = await searchExternal(request, nextQuery);
      setExternal((cur) => ({ papers: [...(cur?.papers ?? []), ...run.papers.filter((p) => !cur?.papers.some((x) => x.key === p.key))], errors: run.errors }));
      setQueries((q) => [...q, nextQuery]);
    } finally {
      setBusy(false);
    }
  };

  const join = (hit: Parameters<typeof withInProject>[1]) => {
    if (!project) return toast("Make a project first (Library, Manage projects).", "info");
    const patch = withInProject(project.data, hit);
    if (!patch) return toast("It's already in that project, or a claim with no board can't be added.", "info");
    updateRecord<"project">(project.id, patch);
    toast(`Added to ${project.data.name}`);
  };

  const addPaper = (p: ExternalRun["papers"][number]) => {
    const existing = assets.find((a) => a.source_url === p.url);
    const asset = existing ?? newAsset(paperAssetFields(p));
    if (!existing) putAsset(asset);
    join({ kind: "paper", id: asset.id });
  };

  if (!open)
    return (
      <div className="research-req closed">
        <button type="button" className="link-btn" aria-expanded="false" onClick={() => setOpen(true)}>
          Research request: your own material first, offline
        </button>
      </div>
    );

  return (
    <section className="research-req" aria-label="Research request">
      <div className="research-head">
        <h2 className="fr">Research request</h2>
        <button type="button" className="link-btn" aria-expanded="true" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
      <label className="lbl">
        <span className="cap">question</span>
        <input className="field" value={question} placeholder="how long does an ESP32 last on a battery in deep sleep?" onChange={(e) => setQuestion(e.target.value)} />
      </label>
      <div className="research-row">
        <label className="check">
          Depth
          <select className="field since" value={depth} onChange={(e) => setDepth(Number(e.target.value) as 1 | 2 | 3)}>
            <option value={1}>1 round</option>
            <option value={2}>2 rounds</option>
            <option value={3}>3 rounds</option>
          </select>
        </label>
        <label className="check">
          Breadth
          <select className="field since" value={breadth} onChange={(e) => setBreadth(Number(e.target.value))}>
            {[3, 5, 8, 12].map((n) => (
              <option key={n} value={n}>
                {n} per source
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={citationRequired} onChange={(e) => setCitationRequired(e.target.checked)} />
          Citation required
        </label>
      </div>
      <div className="research-row" role="group" aria-label="Sources">
        <span className="cap">sources</span>
        <span className="tag">your library (always, offline)</span>
        {SCHOLAR_SOURCES.map((s) => (
          <button key={s} type="button" className={`chip-toggle ${scholar.includes(s) ? "on" : ""}`} aria-pressed={scholar.includes(s)} onClick={() => setScholar((c) => (c.includes(s) ? c.filter((x) => x !== s) : [...c, s]))}>
            {s}
          </button>
        ))}
        <label className="check">
          <input type="checkbox" checked={web} onChange={(e) => setWeb(e.target.checked)} />
          Web (opens in Explore)
        </label>
      </div>
      <div className="research-row">
        <label className="lbl research-grow">
          <span className="cap">only these sites (web and papers), separated by commas</span>
          <input className="field" value={domainText} placeholder="ti.com, arxiv.org" onChange={(e) => setDomainText(e.target.value)} />
        </label>
      </div>
      <label className="lbl">
        <span className="cap">constraints, one per line (shown with the results, never sent anywhere)</span>
        <textarea className="field" rows={2} value={constraintText} placeholder="works with no internet" onChange={(e) => setConstraintText(e.target.value)} />
      </label>
      <div className="research-row">
        <Pill ink disabled={!question.trim()} onClick={runLocal}>
          Search my material
        </Pill>
        <span className="cap">Offline. Looks only at credited items, claims, notes and approved decisions.</span>
      </div>

      {local && (
        <div className="research-results" aria-label="Results from your material">
          {constraints.length > 0 && (
            <ul className="research-constraints" aria-label="Your constraints">
              {constraints.map((c) => (
                <li key={c} className="tag">
                  {c}
                </li>
              ))}
            </ul>
          )}
          {local.queries.length > 1 && <p className="cap">Rounds searched: {local.queries.map((q) => `“${q}”`).join(", then ")}</p>}
          {!local.results.length && !local.constraints.length && <p className="cap">Nothing in your approved material matches. You can ask a source below.</p>}
          {[...local.constraints, ...local.results].map((r) => (
            <article className="paper" key={r.key}>
              <div className="paper-text">
                <h3>
                  {r.title}
                  {r.constraint && <span className="tag research-tag">approved constraint</span>}
                </h3>
                <span className="research-snippet">{r.snippet}</span>
                <span className="cap">
                  {r.citation}
                  {r.anchor ? ` · ${r.anchor}` : ""}
                </span>
              </div>
              <div className="paper-actions">
                <Pill className="small" onClick={() => navigate(r.to)}>
                  Open
                </Pill>
                <Pill className="small" ink onClick={() => join({ kind: r.kind, id: r.id, board_id: claims.find((c) => c.id === r.id)?.board_id ?? null })}>
                  Add to project
                </Pill>
              </div>
            </article>
          ))}
        </div>
      )}

      {local && (scholar.length > 0 || web) && (
        <div className="research-send" aria-label="What would be sent">
          {nextQuery ? (
            <>
              <p className="cap">
                {round === 1 ? "Nothing has left this computer. Searching these would send:" : `Round ${round} would send:`}
              </p>
              <ul>
                {[...lines, ...webLine].map((d) => (
                  <li key={d.target}>{d.line}</li>
                ))}
              </ul>
              <div className="research-row">
                {scholar.length > 0 && (
                  <Pill ink disabled={busy} onClick={() => void send()}>
                    {busy ? "Searching…" : round === 1 ? "Send these searches" : `Send round ${round}`}
                  </Pill>
                )}
                {webLine.length > 0 && (
                  <Pill onClick={() => navigate(`/explore?web=${encodeURIComponent(webQuery(nextQuery, domains))}`)}>Open the web search in Explore</Pill>
                )}
              </div>
            </>
          ) : (
            queries.length > 0 && <p className="cap">No more rounds: {queries.length >= depth ? "that was the depth you asked for." : "nothing new to widen the question with."}</p>
          )}
        </div>
      )}

      {external && (
        <div className="research-results" aria-label="Results from scholarly indexes">
          {external.errors.map((e) => (
            <p key={e.source} className="cap guess" role="status">
              {e.source}: {e.error}
            </p>
          ))}
          {!external.papers.length && !external.errors.length && <p className="cap">No papers matched{domains.length ? " on those sites" : ""}.</p>}
          {external.papers.map((p) => (
            <article className="paper" key={p.key}>
              <div className="paper-text">
                <h3>{p.title}</h3>
                <span className="cap">{p.citation}</span>
                <span className="paper-tags">
                  <span className="tag">{p.source}</span>
                  <span className="tag">{new URL(p.url, "https://x.invalid").hostname.replace(/^www\./, "")}</span>
                </span>
              </div>
              <div className="paper-actions">
                <Pill className="small" ink onClick={() => addPaper(p)}>
                  Add to project
                </Pill>
              </div>
            </article>
          ))}
        </div>
      )}

      {projects.length > 0 && (
        <label className="check research-project">
          Add to project
          <select className="field" value={project?.id ?? ""} onChange={(e) => setProjectId(e.target.value)}>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.data.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </section>
  );
}
