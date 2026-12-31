/**
 * The build plan: decisions the agent must follow, tasks to hand over one at a time, the impact of a change,
 * and what goes with a chosen task. Everything is the person's own writing; sizes are estimates.
 */
import { RepoContextCard } from "./RepoContext";
import { useState } from "react";
import { selectRecords, useStore } from "../../data/store";
import type { BuildDecisionData, BuildTaskData, DecisionBasis, RecordRow } from "../../data/types";
import { ConfirmDialog, Pill, toast } from "../../design/primitives";
import { lines } from "../../lib/appSpec";
import { affectedBy, blockedBy, buildOrder, supersede } from "../../lib/continuity";
import { decisionLogs } from "../../lib/decisionRecord";
import { parsePlan, PRIORITIES, Priority, setIncluded, setPinned, setPriority } from "../../lib/packPlan";
import { parseShelf } from "../../lib/packs";
import { dependencyCandidates, essentialGaps, inclusionReason, replacementOf, sizeLabel } from "../../lib/taskPack";
import { latestHandback, prepareHandoff } from "./conversationHandoff";
import { formatTokens, updatePlan, usePack } from "./usePack";

type Decision = RecordRow<"build_decision">;
type Task = RecordRow<"build_task">;

const BASIS: Record<DecisionBasis, string> = { evidence: "Evidence", assumption: "Assumption", preference: "Your choice" };
const STATUS_LABEL: Record<BuildTaskData["status"], string> = { todo: "To do", in_progress: "In progress", done: "Done", failed: "Failed" };
const joinLines = (a: string[]) => a.join("\n");
const splitLines = (t: string) =>
  t
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

/** A short list of checkboxes, for picking several records. */
function MultiPick({ label, options, value, onChange }: { label: string; options: { id: string; title: string }[]; value: string[]; onChange: (ids: string[]) => void }) {
  return (
    <fieldset className="wide bp-pick">
      <legend className="ho-label">{label}</legend>
      {options.length === 0 ? (
        <span className="cap">None to pick from yet.</span>
      ) : (
        <div className="bp-pickbox">
          {options.map((o) => (
            <label key={o.id} className="bp-check">
              <input type="checkbox" checked={value.includes(o.id)} onChange={(e) => onChange(e.target.checked ? [...value, o.id] : value.filter((x) => x !== o.id))} /> {o.title || "Untitled"}
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

// ── Impact ──────────────────────────────────────────────────────────────────────────────────────

type Target = { decisionId?: string; requirement?: string } | null;

function ImpactList({ target, decisions, tasks }: { target: NonNullable<Target>; decisions: Decision[]; tasks: Task[] }) {
  const hit = affectedBy(target, decisions, tasks);
  if (!hit.decisions.length && !hit.tasks.length) return <p className="cap bp-none">Nothing else depends on this.</p>;
  return (
    <ul className="bp-list" aria-label="Review these">
      {hit.decisions.map((d) => (
        <li key={d.id} className="bp-ctx">
          Decision: {d.data.title || "Untitled"} <span className="cap">({d.data.status})</span>
        </li>
      ))}
      {hit.tasks.map((t) => (
        <li key={t.id} className="bp-ctx">
          Task: {t.data.title || "Untitled"} <span className="cap">({STATUS_LABEL[t.data.status]})</span>
        </li>
      ))}
    </ul>
  );
}

function ImpactPanel({ decisions, tasks, brief, target, setTarget }: { decisions: Decision[]; tasks: Task[]; brief: string[]; target: Target; setTarget: (t: Target) => void }) {
  const value = target?.decisionId ? `d:${target.decisionId}` : target?.requirement ? `l:${target.requirement}` : "";
  return (
    <section className="card ho-card bp-sec" aria-label="Check impact">
      <div className="ho-card-head">
        <h2 className="ho-h2">Check impact</h2>
        <span className="cap">Pick a decision or a brief line to see what to review if it changes.</span>
      </div>
      <select
        className="field"
        aria-label="Check impact of"
        value={value}
        onChange={(e) => {
          const v = e.target.value;
          setTarget(v.startsWith("d:") ? { decisionId: v.slice(2) } : v.startsWith("l:") ? { requirement: v.slice(2) } : null);
        }}
      >
        <option value="">Choose…</option>
        {decisions.length > 0 && (
          <optgroup label="Decisions">
            {decisions.map((d) => (
              <option key={d.id} value={`d:${d.id}`}>
                {d.data.title || "Untitled"}
              </option>
            ))}
          </optgroup>
        )}
        {brief.length > 0 && (
          <optgroup label="Brief lines">
            {brief.map((l) => (
              <option key={l} value={`l:${l}`}>
                {l}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      {target && (
        <div className="bp-notice soft" role="status">
          <b>Review these</b>
          <ImpactList target={target} decisions={decisions} tasks={tasks} />
        </div>
      )}
    </section>
  );
}

// ── Decisions ───────────────────────────────────────────────────────────────────────────────────

const blankDecision = (project: string): BuildDecisionData => ({ project, title: "", statement: "", why: "", status: "proposed", basis: "preference", essential: false, evidence_ids: [], claim_ids: [], lab_decision_id: null, superseded_by: null, depends_on: [] });

function DecisionForm({ initial, existing, decisions, tasks, suggestions, onSave, onCancel }: { initial: BuildDecisionData; existing: Decision | null; decisions: Decision[]; tasks: Task[]; suggestions: string[]; onSave: (d: BuildDecisionData) => void; onCancel: () => void }) {
  const assets = useStore((s) => s.assets);
  const labs = useStore((s) => s.decisions);
  const records = useStore((s) => s.records);
  const [d, setD] = useState(initial);
  const [dep, setDep] = useState(joinLines(initial.depends_on));
  const set = <K extends keyof BuildDecisionData>(k: K, v: BuildDecisionData[K]) => setD((x) => ({ ...x, [k]: v }));
  const log = d.lab_decision_id ? decisionLogs({ records }, d.lab_decision_id).slice(-1)[0] : undefined;
  const depLines = splitLines(dep);
  const offered = suggestions.filter((s) => !depLines.includes(s)).slice(0, 8);
  return (
    <div className="bp-form" role="group" aria-label={existing ? "Edit decision" : "New decision"}>
      <label className="wide">
        <span className="ho-label">Title</span>
        <input className="field" aria-label="Decision title" value={d.title} onChange={(e) => set("title", e.target.value)} />
      </label>
      <label className="wide">
        <span className="ho-label">Instruction (as the AI should read it)</span>
        <textarea className="field" rows={2} aria-label="Decision statement" value={d.statement} onChange={(e) => set("statement", e.target.value)} />
      </label>
      <label className="wide">
        <span className="ho-label">Why</span>
        <textarea className="field" rows={2} aria-label="Why" value={d.why} onChange={(e) => set("why", e.target.value)} />
      </label>
      <label>
        <span className="ho-label">What it rests on</span>
        <select className="field" aria-label="Basis" value={d.basis} onChange={(e) => set("basis", e.target.value as DecisionBasis)}>
          <option value="evidence">Evidence</option>
          <option value="assumption">Assumption</option>
          <option value="preference">Your choice</option>
        </select>
      </label>
      <label className="bp-check">
        <input type="checkbox" checked={d.essential} onChange={(e) => set("essential", e.target.checked)} /> Hard constraint (restated in every handoff)
      </label>
      <MultiPick label="Sources behind it (optional)" options={assets.map((a) => ({ id: a.id, title: a.title }))} value={d.evidence_ids} onChange={(ids) => set("evidence_ids", ids)} />
      {d.basis === "evidence" && d.evidence_ids.length === 0 && (
        <div className="wide bp-notice soft" role="status">
          No source linked. Evidence needs one, or call it your choice.
        </div>
      )}
      <label className="wide">
        <span className="ho-label">Lab decision it came from (optional)</span>
        <select className="field" aria-label="Lab decision" value={d.lab_decision_id ?? ""} onChange={(e) => set("lab_decision_id", e.target.value || null)}>
          <option value="">None</option>
          {labs.map((l) => (
            <option key={l.id} value={l.id}>
              {l.title}
            </option>
          ))}
        </select>
      </label>
      {log && (
        <div className="wide bp-ctx">
          Lab reason: {log.reason.trim() || "none written"}{" "}
          {log.reason.trim() && (
            <button type="button" className="ho-text-btn" onClick={() => set("why", log.reason)}>
              Use this reason
            </button>
          )}
        </div>
      )}
      <label className="wide">
        <span className="ho-label">Depends on (one per line)</span>
        <textarea
          className="field"
          rows={2}
          aria-label="Depends on"
          value={dep}
          onChange={(e) => {
            setDep(e.target.value);
            set("depends_on", splitLines(e.target.value));
          }}
        />
      </label>
      {offered.length > 0 && (
        <span className="wide pack-starters" role="group" aria-label="Brief lines to depend on">
          <span className="cap">From the brief</span>
          {offered.map((s) => (
            <button
              key={s}
              type="button"
              className="ho-chip"
              onClick={() => {
                const next = joinLines([...depLines, s]);
                setDep(next);
                set("depends_on", splitLines(next));
              }}
            >
              {s}
            </button>
          ))}
        </span>
      )}
      {existing && (
        <div className="wide bp-notice soft" role="status">
          <b>Review these if you change this</b>
          <ImpactList target={{ decisionId: existing.id }} decisions={decisions} tasks={tasks} />
        </div>
      )}
      <div className="wide bp-actions">
        <Pill ink onClick={() => (d.title.trim() ? onSave({ ...d, title: d.title.trim() }) : toast("Give it a title first.", "error"))}>
          Save decision
        </Pill>
        <Pill onClick={onCancel}>Cancel</Pill>
      </div>
    </div>
  );
}

function DecisionsPanel({ project, decisions, tasks, suggestions, setTarget }: { project: string; decisions: Decision[]; tasks: Task[]; suggestions: string[]; setTarget: (t: Target) => void }) {
  const addRecord = useStore((s) => s.addRecord);
  const updateRecord = useStore((s) => s.updateRecord);
  const deleteRecord = useStore((s) => s.deleteRecord);
  const assets = useStore((s) => s.assets);
  const [editing, setEditing] = useState<string | null>(null);
  const [replacing, setReplacing] = useState<string | null>(null);
  const [pick, setPick] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [removing, setRemoving] = useState<Decision | null>(null);
  const live = decisions.filter((d) => d.data.status !== "superseded");
  const old = decisions.filter((d) => d.data.status === "superseded");
  const sourceName = (id: string) => assets.find((a) => a.id === id)?.title ?? "A source that's gone";

  const save = (existing: Decision | null, data: BuildDecisionData) => {
    if (existing) {
      const changed = existing.data.statement !== data.statement || existing.data.status !== data.status;
      updateRecord<"build_decision">(existing.id, data);
      if (changed) setTarget({ decisionId: existing.id });
    } else addRecord("build_decision", null, data);
    setEditing(null);
  };
  const approve = (d: Decision) => {
    updateRecord<"build_decision">(d.id, { status: "approved" });
    setTarget({ decisionId: d.id });
  };
  const doSupersede = (was: Decision) => {
    let replacement = pick;
    if (!replacement) {
      if (!newTitle.trim()) {
        toast("Pick a decision or name a new one.", "error");
        return;
      }
      replacement = addRecord("build_decision", null, { ...was.data, title: newTitle.trim(), status: "approved", superseded_by: null }).id;
    } else updateRecord<"build_decision">(replacement, { status: "approved" });
    updateRecord<"build_decision">(was.id, supersede(replacement));
    setTarget({ decisionId: was.id });
    setReplacing(null);
    setPick("");
    setNewTitle("");
  };

  const card = (d: Decision) => (
    <li key={d.id} className="bp-item">
      <div className="bp-line">
        <b>{d.data.title || "Untitled"}</b>
        <span className={`bp-badge ${d.data.basis === "assumption" ? "guess" : ""}`}>{BASIS[d.data.basis]}</span>
        {d.data.essential && <span className="bp-badge hard">Hard constraint</span>}
        <span className="bp-badge">{d.data.status === "proposed" ? "Proposed" : "Approved"}</span>
        {d.data.basis === "evidence" && d.data.evidence_ids.length === 0 && <span className="bp-badge guess">No source linked</span>}
      </div>
      {d.data.statement.trim() && <span className="small">{d.data.statement}</span>}
      {d.data.why.trim() && <span className="cap">Why: {d.data.why}</span>}
      {d.data.evidence_ids.length > 0 && <span className="cap">Sources: {d.data.evidence_ids.map(sourceName).join(", ")}</span>}
      <div className="bp-actions">
        {d.data.status === "proposed" && (
          <button type="button" className="ho-text-btn" onClick={() => approve(d)}>
            Approve
          </button>
        )}
        {d.data.status === "approved" && (
          <button type="button" className="ho-text-btn" onClick={() => setReplacing(replacing === d.id ? null : d.id)}>
            Supersede…
          </button>
        )}
        <button type="button" className="ho-text-btn" onClick={() => setEditing(d.id)}>
          Edit
        </button>
        <button type="button" className="ho-text-btn" onClick={() => setTarget({ decisionId: d.id })}>
          Check impact
        </button>
        <button type="button" className="ho-text-btn" onClick={() => setRemoving(d)}>
          Delete
        </button>
      </div>
      {replacing === d.id && (
        <div className="bp-form" role="group" aria-label="Replace this decision">
          <label>
            <span className="ho-label">Replace with</span>
            <select className="field" aria-label="Replacement decision" value={pick} onChange={(e) => setPick(e.target.value)}>
              <option value="">A new decision…</option>
              {live
                .filter((x) => x.id !== d.id)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.data.title}
                  </option>
                ))}
            </select>
          </label>
          {!pick && (
            <label>
              <span className="ho-label">New decision's title</span>
              <input className="field" aria-label="New decision title" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} />
            </label>
          )}
          <div className="wide bp-actions">
            <Pill ink onClick={() => doSupersede(d)}>
              Replace it
            </Pill>
            <Pill onClick={() => setReplacing(null)}>Cancel</Pill>
          </div>
        </div>
      )}
    </li>
  );

  return (
    <section className="card ho-card bp-sec" aria-label="Decisions">
      <div className="ho-card-head">
        <h2 className="ho-h2">Decisions</h2>
        <span className="cap">Approved decisions are instructions to the AI. Proposed ones are only suggestions.</span>
        <button type="button" className="ho-text-btn" onClick={() => setEditing("new")}>
          Add a decision
        </button>
      </div>
      {editing === "new" && <DecisionForm initial={blankDecision(project)} existing={null} decisions={decisions} tasks={tasks} suggestions={suggestions} onSave={(d) => save(null, d)} onCancel={() => setEditing(null)} />}
      {live.length === 0 && editing !== "new" && <p className="cap bp-none">No decisions yet. Write down what the AI must follow.</p>}
      <ul className="bp-list">
        {live.map((d) =>
          editing === d.id ? (
            <li key={d.id}>
              <DecisionForm initial={d.data} existing={d} decisions={decisions} tasks={tasks} suggestions={suggestions} onSave={(data) => save(d, data)} onCancel={() => setEditing(null)} />
            </li>
          ) : (
            card(d)
          ),
        )}
      </ul>
      {old.length > 0 && (
        <details className="bp-old">
          <summary>Superseded ({old.length})</summary>
          <ul className="bp-list">
            {old.map((d) => (
              <li key={d.id} className="bp-item">
                <b>{d.data.title || "Untitled"}</b>
                <span className="cap">replaced by {replacementOf(d.data, decisions)?.data.title ?? "a decision that's gone"}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {removing && (
        <ConfirmDialog
          title="Delete this decision?"
          body={`“${removing.data.title || "Untitled"}” stops going to the AI. Tasks that listed it just lose it.`}
          action="Delete"
          onClose={() => setRemoving(null)}
          onConfirm={() => {
            deleteRecord(removing.id);
            setRemoving(null);
          }}
        />
      )}
    </section>
  );
}

// ── Tasks ───────────────────────────────────────────────────────────────────────────────────────

const blankTask = (project: string, pack: string, order: number): BuildTaskData => ({ project, pack, title: "", goal: "", flow: "", status: "todo", order, prerequisites: [], decision_ids: [], source_ids: [], repo_paths: [], pass: "", exclusions: "", questions: "" });

/** A prerequisite with its status and what its last handback said. */
function prereqLine(t: Task) {
  const back = latestHandback(useStore.getState(), t.id);
  const failed = back?.data.checks.filter((c) => c.result === "fail").length ?? 0;
  return { title: t.data.title || "Untitled", status: STATUS_LABEL[t.data.status], failed, next: back?.data.next.trim() ?? "", has: !!back };
}

function TaskForm({ initial, id, tasks, decisions, onSave, onCancel }: { initial: BuildTaskData; id: string | null; tasks: Task[]; decisions: Decision[]; onSave: (d: BuildTaskData) => void; onCancel: () => void }) {
  const assets = useStore((s) => s.assets);
  const [t, setT] = useState(initial);
  const [paths, setPaths] = useState(joinLines(initial.repo_paths));
  const set = <K extends keyof BuildTaskData>(k: K, v: BuildTaskData[K]) => setT((x) => ({ ...x, [k]: v }));
  const area = (k: "goal" | "flow" | "pass" | "exclusions" | "questions", label: string, rows = 2) => (
    <label className="wide">
      <span className="ho-label">{label}</span>
      <textarea className="field" rows={rows} aria-label={label} value={t[k]} onChange={(e) => set(k, e.target.value)} />
    </label>
  );
  return (
    <div className="bp-form" role="group" aria-label={id ? "Edit task" : "New task"}>
      <label className="wide">
        <span className="ho-label">Title</span>
        <input className="field" aria-label="Task title" value={t.title} onChange={(e) => set("title", e.target.value)} />
      </label>
      {area("goal", "Goal")}
      {area("flow", "User flow (one step per line)", 3)}
      {area("pass", "Pass conditions (one per line)", 3)}
      {area("exclusions", "Not part of this task")}
      {area("questions", "Open questions")}
      <MultiPick label="Needs these tasks done first" options={tasks.filter((x) => x.id !== id).map((x) => ({ id: x.id, title: x.data.title }))} value={t.prerequisites} onChange={(v) => set("prerequisites", v)} />
      <MultiPick label="Approved decisions that apply" options={decisions.filter((d) => d.data.status === "approved").map((d) => ({ id: d.id, title: d.data.title }))} value={t.decision_ids} onChange={(v) => set("decision_ids", v)} />
      <MultiPick label="Sources whose excerpts go with it" options={assets.map((a) => ({ id: a.id, title: a.title }))} value={t.source_ids} onChange={(v) => set("source_ids", v)} />
      <label className="wide">
        <span className="ho-label">Repository paths (one per line)</span>
        <textarea
          className="field"
          rows={2}
          aria-label="Repository paths"
          value={paths}
          onChange={(e) => {
            setPaths(e.target.value);
            set("repo_paths", splitLines(e.target.value));
          }}
        />
      </label>
      {t.project ? (
        <div className="wide">
          <RepoContextCard
            projectId={t.project}
            taskText={[t.title, t.goal, t.pass].join(" ")}
            selected={t.repo_paths}
            onSelect={(v) => {
              setPaths(joinLines(v));
              set("repo_paths", v);
            }}
          />
        </div>
      ) : (
        <p className="cap wide">Pick a project for this pack to link a local repository.</p>
      )}
      <label>
        <span className="ho-label">Status</span>
        <select className="field" aria-label="Task status" value={t.status} onChange={(e) => set("status", e.target.value as BuildTaskData["status"])}>
          {(Object.keys(STATUS_LABEL) as BuildTaskData["status"][]).map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      </label>
      <div className="wide bp-actions">
        <Pill ink onClick={() => (t.title.trim() ? onSave({ ...t, title: t.title.trim() }) : toast("Give it a title first.", "error"))}>
          Save task
        </Pill>
        <Pill onClick={onCancel}>Cancel</Pill>
      </div>
    </div>
  );
}

function TasksPanel({ project, pack, tasks, decisions, selected, setSelected }: { project: string; pack: string; tasks: Task[]; decisions: Decision[]; selected: string | null; setSelected: (id: string | null) => void }) {
  const addRecord = useStore((s) => s.addRecord);
  const updateRecord = useStore((s) => s.updateRecord);
  const deleteRecord = useStore((s) => s.deleteRecord);
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Task | null>(null);
  const { order, cycle } = buildOrder(tasks);
  const titleOf = (id: string) => tasks.find((t) => t.id === id)?.data.title || "a task that's gone";
  return (
    <section className="card ho-card bp-sec" aria-label="Tasks">
      <div className="ho-card-head">
        <h2 className="ho-h2">Tasks</h2>
        <span className="cap">In the order they can be built.</span>
        <button type="button" className="ho-text-btn" onClick={() => setEditing("new")}>
          Add a task
        </button>
      </div>
      {cycle.length > 0 && (
        <div className="bp-notice" role="alert">
          These tasks wait on each other in a loop: {cycle.map(titleOf).join(" → ")}. Remove one prerequisite.
        </div>
      )}
      {editing === "new" && (
        <TaskForm
          initial={blankTask(project, pack, tasks.reduce((m, t) => Math.max(m, t.data.order), 0) + 1)}
          id={null}
          tasks={tasks}
          decisions={decisions}
          onSave={(d) => {
            const row = addRecord("build_task", null, d);
            setEditing(null);
            setSelected(row.id);
          }}
          onCancel={() => setEditing(null)}
        />
      )}
      {order.length === 0 && editing !== "new" && <p className="cap bp-none">No tasks yet. Split the work into pieces you can check one by one.</p>}
      <ul className="bp-list">
        {order.map((t) => {
          if (editing === t.id)
            return (
              <li key={t.id}>
                <TaskForm
                  initial={t.data}
                  id={t.id}
                  tasks={tasks}
                  decisions={decisions}
                  onSave={(d) => {
                    updateRecord<"build_task">(t.id, d);
                    setEditing(null);
                  }}
                  onCancel={() => setEditing(null)}
                />
              </li>
            );
          const blockers = blockedBy(t, tasks);
          return (
            <li key={t.id} className={`bp-item ${selected === t.id ? "sel" : ""}`}>
              <div className="bp-line">
                <b>{t.data.title || "Untitled"}</b>
                <span className="bp-badge">{STATUS_LABEL[t.data.status]}</span>
              </div>
              {t.data.goal.trim() && <span className="small">{t.data.goal}</span>}
              {blockers.length > 0 && <span className="cap">Blocked by {blockers.map((b) => b.data.title || "Untitled").join(", ")}</span>}
              {t.data.prerequisites.map((id) => {
                const p = tasks.find((x) => x.id === id);
                if (!p) return null;
                const l = prereqLine(p);
                return (
                  <span key={id} className="cap">
                    {l.title}: {l.status}
                    {l.has ? (l.failed ? `, ${l.failed} check${l.failed === 1 ? "" : "s"} failed in the last handback` : ", last handback passed its checks") : ", no handback yet"}
                    {l.next ? `. Next: ${l.next}` : ""}
                  </span>
                );
              })}
              <div className="bp-actions">
                <button type="button" className="ho-text-btn" aria-pressed={selected === t.id} onClick={() => setSelected(selected === t.id ? null : t.id)}>
                  {selected === t.id ? "Close what goes with it" : "What goes with it"}
                </button>
                <button type="button" className="ho-text-btn" onClick={() => setEditing(t.id)}>
                  Edit
                </button>
                <button type="button" className="ho-text-btn" onClick={() => setRemoving(t)}>
                  Delete
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {removing && (
        <ConfirmDialog
          title="Delete this task?"
          body={`“${removing.data.title || "Untitled"}” is removed. Its handbacks stay.`}
          action="Delete"
          onClose={() => setRemoving(null)}
          onConfirm={() => {
            deleteRecord(removing.id);
            if (selected === removing.id) setSelected(null);
            setRemoving(null);
          }}
        />
      )}
    </section>
  );
}

// ── What goes with a task ───────────────────────────────────────────────────────────────────────

function TaskPack({ task, tasks, decisions }: { task: Task; tasks: Task[]; decisions: Decision[] }) {
  const assets = useStore((s) => s.assets);
  const { plan, rows, summary } = usePack();
  const [text, setText] = useState<{ text: string; tokens: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const total = rows.reduce((n, r) => n + r.tokens, 0);
  const own = task.data.decision_ids.map((id) => decisions.find((d) => d.id === id)).filter((d): d is Decision => !!d);
  const gaps = essentialGaps(decisions);
  const budgetConflict = !!summary?.shaped.budget?.conflict;
  const preview = async () => {
    setBusy(true);
    try {
      const prepared = await prepareHandoff(useStore.getState(), { conversationId: null, taskId: task.id });
      setText({ text: prepared.text, tokens: prepared.tokens });
    } catch {
      toast("Couldn't prepare the text.", "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card ho-card bp-sec" aria-label="What goes with this task">
      <div className="ho-card-head">
        <h2 className="ho-h2">What goes with this task</h2>
        <span className="cap">{task.data.title || "Untitled"}. All sizes are estimates.</span>
      </div>
      {(budgetConflict || gaps.length > 0) && (
        <div className="bp-notice" role="alert">
          <b>Check before you export</b>
          <ul>
            {budgetConflict && <li>Pinned items alone are over the token budget. Something has to give.</li>}
            {gaps.map((d) => (
              <li key={d.id}>Hard constraint “{d.data.title || "Untitled"}” isn't approved, so the AI won't be told to follow it.</li>
            ))}
          </ul>
        </div>
      )}
      <div className="bp-block">
        <h3 className="ho-h3">Done before this</h3>
        {task.data.prerequisites.length === 0 ? (
          <span className="cap">Nothing.</span>
        ) : (
          <ul className="bp-list">
            {task.data.prerequisites.map((id) => {
              const p = tasks.find((t) => t.id === id);
              if (!p) return null;
              const l = prereqLine(p);
              return (
                <li key={id} className="small">
                  {l.title}: {l.status}
                  {l.has && l.failed ? `, ${l.failed} failed` : ""}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="bp-block">
        <h3 className="ho-h3">Decisions</h3>
        {own.length === 0 ? (
          <span className="cap">None chosen for this task. Approved hard constraints still go.</span>
        ) : (
          <ul className="bp-list">
            {own.map((d) => (
              <li key={d.id} className="small">
                {d.data.title} {d.data.status !== "approved" && <span className="bp-badge guess">{d.data.status === "proposed" ? "Not approved, won't go as an instruction" : "Superseded"}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="bp-block">
        <h3 className="ho-h3">Source excerpts</h3>
        {task.data.source_ids.length === 0 ? (
          <span className="cap">None.</span>
        ) : (
          <ul className="bp-list">
            {task.data.source_ids.map((id) => {
              const a = assets.find((x) => x.id === id);
              return a ? (
                <li key={id} className="small">
                  {a.title} <span className="cap">{a.credit ?? "no source yet"}</span>
                  {a.notes.trim() && <div className="cap">{a.notes.trim().slice(0, 200)}</div>}
                </li>
              ) : null;
            })}
          </ul>
        )}
      </div>
      <div className="bp-block">
        <h3 className="ho-h3">Repository references</h3>
        {task.data.repo_paths.length === 0 ? <span className="cap">None.</span> : <span className="small mono">{task.data.repo_paths.join(", ")}</span>}
      </div>
      <div className="bp-block">
        <h3 className="ho-h3">Pass conditions</h3>
        {lines(task.data.pass).length === 0 ? (
          <span className="cap">None written. The AI is told to say how it would show the work, and wait.</span>
        ) : (
          <ul className="bp-list">
            {lines(task.data.pass).map((l) => (
              <li key={l} className="small">
                {l}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="bp-block">
        <h3 className="ho-h3">Pack contents</h3>
        {rows.length === 0 && <span className="cap">Nothing in the pack yet.</span>}
        <ul className="bp-list">
          {rows.map((r) => {
            const id = r.item.id;
            const out = plan.excluded.includes(id);
            const pinned = plan.pinned.includes(id);
            return (
              <li key={id} className={`bp-item ${r.place}`}>
                <div className="bp-line">
                  <b>{r.item.title || "Untitled"}</b>
                  <span className="bp-badge">{inclusionReason(r, plan, id)}</span>
                  <span className="cap bp-sizes">{sizeLabel(r.tokens, total, formatTokens)} (estimate)</span>
                </div>
                <div className="bp-actions">
                  {!out && (
                    <button type="button" className="ho-text-btn" aria-pressed={pinned} aria-label={`${pinned ? "Unpin" : "Pin"} ${r.item.title}`} onClick={() => updatePlan((p) => setPinned(p, id, !pinned))}>
                      {pinned ? "Unpin" : "Pin"}
                    </button>
                  )}
                  <button type="button" className="ho-text-btn" aria-label={`${out ? "Include" : "Leave out"} ${r.item.title}`} onClick={() => updatePlan((p) => setPinned(setIncluded(p, [id], out), id, false))}>
                    {out ? "Put back" : "Leave out"}
                  </button>
                  {!out && (
                    <select className="field" aria-label={`Priority of ${r.item.title}`} value={plan.priority[id] ?? "normal"} onChange={(e) => updatePlan((p) => setPriority(p, id, e.target.value as Priority))}>
                      {PRIORITIES.map((w) => (
                        <option key={w} value={w}>
                          {w[0].toUpperCase() + w.slice(1)}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="bp-block">
        <div className="bp-actions">
          <Pill onClick={() => void preview()} disabled={busy}>
            Preview outgoing text
          </Pill>
          {text && <span className="cap">~{formatTokens(text.tokens)} tokens (estimate)</span>}
        </div>
        {text && <textarea className="field bp-text" readOnly aria-label="Outgoing text" value={text.text} />}
      </div>
    </section>
  );
}

// ── The view ────────────────────────────────────────────────────────────────────────────────────

export function BuildPlanView() {
  const records = useStore((s) => s.records);
  const config = useStore((s) => s.config);
  const plan = parsePlan(config.pack_plan);
  const project = plan.project ?? "";
  const pack = parseShelf(config.packs).current;
  const inProject = <T extends { data: { project: string } }>(rows: T[]) => rows.filter((r) => !project || r.data.project === project || r.data.project === "");
  const decisions = inProject(selectRecords(records, "build_decision"));
  const tasks = inProject(selectRecords(records, "build_task"));
  const candidates = dependencyCandidates(plan.app);
  const [target, setTarget] = useState<Target>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [seen, setSeen] = useState(candidates);
  // A brief line that was edited or removed: show what depended on it (adjusting state while rendering).
  if (seen.join("\n") !== candidates.join("\n")) {
    setSeen(candidates);
    const gone = seen.find((l) => !candidates.includes(l) && decisions.some((d) => d.data.depends_on.some((x) => x.trim().toLowerCase() === l.toLowerCase())));
    if (gone) setTarget({ requirement: gone });
  }
  const task = tasks.find((t) => t.id === selected) ?? null;
  return (
    <div className="bp" aria-label="Build plan">
      <DecisionsPanel project={project} decisions={decisions} tasks={tasks} suggestions={candidates} setTarget={setTarget} />
      <ImpactPanel decisions={decisions} tasks={tasks} brief={candidates} target={target} setTarget={setTarget} />
      <TasksPanel project={project} pack={pack} tasks={tasks} decisions={decisions} selected={selected} setSelected={setSelected} />
      {task && <TaskPack key={task.id} task={task} tasks={tasks} decisions={decisions} />}
    </div>
  );
}
