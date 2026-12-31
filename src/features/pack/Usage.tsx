/**
 * Usage ledger. Daiku counts what is recorded here: token counts a provider reported (measured), kept
 * apart from anything worked out (estimated), with cost in its own column per currency. A count that
 * was not recorded is unknown, never 0, and each task says how many of its entries have counts.
 */
import { useMemo, useRef, useState } from "react";
import { selectRecords, useStore } from "../../data/store";
import { UsageEntryData, UsageProvider, UsageStage, uid } from "../../data/types";
import { Pill, toast } from "../../design/primitives";
import { parsePlan } from "../../lib/packPlan";
import { normalize, ParsedUsage, parseUsageFile, STAGES, taskSummary } from "../../lib/usage";

const fmt = (n: number) => n.toLocaleString("en-US");
const toNum = (s: string): number | null => {
  const v = s.trim() === "" ? NaN : Number(s);
  return Number.isFinite(v) && v >= 0 ? v : null;
};
const costText = (cost: Record<string, { total: number }>) => {
  const parts = Object.entries(cost).map(([cur, l]) => `${l.total.toFixed(2)} ${cur}`);
  return parts.length ? parts.join(", ") : "not recorded";
};

interface Form {
  task: string;
  run: string;
  model: string;
  stage: UsageStage;
  provider: UsageProvider;
  input: string;
  output: string;
  cache_read: string;
  cache_write: string;
  reasoning: string;
  cost: string;
  currency: string;
  retry: boolean;
  outcome: UsageEntryData["outcome"];
  note: string;
}
type NumberField = "input" | "output" | "cache_read" | "cache_write" | "reasoning" | "cost";
const emptyForm = (task: string): Form => ({
  task,
  run: uid().slice(0, 8),
  model: "",
  stage: "implementation",
  provider: "anthropic",
  input: "",
  output: "",
  cache_read: "",
  cache_write: "",
  reasoning: "",
  cost: "",
  currency: "USD",
  retry: false,
  outcome: "unknown",
  note: "",
});

export function UsageView() {
  const records = useStore((s) => s.records);
  const planJson = useStore((s) => s.config.pack_plan);
  const addRecord = useStore((s) => s.addRecord);
  const deleteRecord = useStore((s) => s.deleteRecord);
  const project = useMemo(() => parsePlan(planJson).project ?? "", [planJson]);
  const tasks = useMemo(
    () => selectRecords(records, "build_task").filter((t) => t.data.project === project).sort((a, b) => a.data.order - b.data.order),
    [records, project],
  );
  const rows = useMemo(() => selectRecords(records, "usage_entry").filter((r) => r.data.project === project), [records, project]);
  const entries = useMemo(() => rows.map((r) => r.data), [rows]);
  const exports = useMemo(() => selectRecords(records, "handoff_export").filter((r) => r.data.project === project), [records, project]);

  const [form, setForm] = useState<Form>(() => emptyForm(""));
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const fileInput = useRef<HTMLInputElement>(null);
  const [imported, setImported] = useState<{ name: string; result: ParsedUsage } | null>(null);
  const [importTask, setImportTask] = useState("");
  const [importRun, setImportRun] = useState(() => uid().slice(0, 8));
  const [importStage, setImportStage] = useState<UsageStage>("implementation");

  const taskTitle = (id: string | null) => (id ? (tasks.find((t) => t.id === id)?.data.title ?? "(deleted task)") : "No task");
  const groups: { id: string | null; title: string }[] = [
    ...tasks.map((t) => ({ id: t.id as string | null, title: t.data.title })),
    ...(entries.some((e) => e.task_id === null) ? [{ id: null, title: "No task" }] : []),
  ];
  const summaries = groups.map((g) => ({ ...g, s: taskSummary(entries, g.id) }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const entry: UsageEntryData = {
      project,
      task_id: form.task || null,
      run_id: form.run.trim() || uid().slice(0, 8),
      model: form.model.trim(),
      stage: form.stage,
      provider: form.provider,
      input: toNum(form.input),
      output: toNum(form.output),
      cache_read: toNum(form.cache_read),
      cache_write: toNum(form.cache_write),
      reasoning: toNum(form.reasoning),
      cost: toNum(form.cost),
      currency: form.currency.trim().toUpperCase(),
      kind: "measured",
      source: "manual",
      retry: form.retry,
      outcome: form.outcome,
      note: form.note.trim(),
    };
    addRecord("usage_entry", null, entry);
    setForm({ ...emptyForm(form.task), model: form.model, provider: form.provider, stage: form.stage });
    toast("Usage entry recorded.");
  };

  const pick = async (file: File | undefined) => {
    if (!file) return;
    try {
      setImported({ name: file.name, result: parseUsageFile(await file.text(), file.name) });
      setImportRun(uid().slice(0, 8));
    } catch (e) {
      toast(String(e), "error");
    }
    if (fileInput.current) fileInput.current.value = "";
  };
  const commit = () => {
    if (!imported) return;
    for (const e of imported.result.entries) {
      addRecord("usage_entry", null, {
        ...e,
        project,
        task_id: importTask || null,
        run_id: e.run_id || importRun,
        stage: e.stage === "other" ? importStage : e.stage,
        note: e.note || `Imported from ${imported.name}`,
      });
    }
    toast(`${imported.result.entries.length} entries imported.`);
    setImported(null);
  };

  const num = (label: string, key: NumberField) => (
    <label className="cap">
      {label}
      <input className="field" inputMode="decimal" value={form[key]} onChange={(e) => set(key, e.target.value)} placeholder="unknown" />
    </label>
  );
  const taskSelect = (value: string, onChange: (v: string) => void) => (
    <label className="cap">
      Task
      <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">No task</option>
        {tasks.map((t) => (
          <option key={t.id} value={t.id}>
            {t.data.title}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <section className="card ho-card" aria-label="Usage">
      <h2 className="ho-h2">Usage</h2>
      <p className="small">Daiku counts what you record here. Pack sizes are estimates; savings are only claimed from measured runs.</p>

      <table className="ho-table">
        <thead>
          <tr>
            <th>Task</th>
            <th>Observed tokens (measured)</th>
            <th>Estimated</th>
            <th>Retries</th>
            <th>Runs</th>
            <th>Outcome</th>
            <th>Coverage</th>
            <th>Cost (apart from tokens)</th>
          </tr>
        </thead>
        <tbody>
          {summaries.length === 0 && (
            <tr>
              <td colSpan={8} className="cap">
                No tasks yet, and no usage recorded for this project.
              </td>
            </tr>
          )}
          {summaries.map(({ id, title, s }) => (
            <tr key={id ?? "none"}>
              <td>{title}</td>
              <td>{s.known ? fmt(s.measured) : "unknown"}</td>
              <td>{s.estimated ? `${fmt(s.estimated)} (estimate)` : "none"}</td>
              <td>{s.retries}</td>
              <td>{s.runs}</td>
              <td>{s.outcome}</td>
              <td>
                {s.coverage === null ? "no entries" : `${s.known} of ${s.all} entries have token counts`}
                {s.coverage !== null && s.coverage < 1 && <span className="pill small"> partial</span>}
              </td>
              <td>
                {costText(s.cost)}
                {s.costUnknown > 0 && s.all > 0 ? ` (${s.costUnknown} without cost)` : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {summaries.some(({ s }) => s.known > 0) && (
        <p className="cap">
          By stage (measured):{" "}
          {summaries.map(({ title, s }) => `${title}: ${STAGES.filter((st) => s.byStage[st]).map((st) => `${st} ${fmt(s.byStage[st])}`).join(", ") || "none"}`).join("; ")}
        </p>
      )}

      <h3 className="ho-h2">Handoff size (estimate)</h3>
      <p className="cap">What Daiku worked out for its own exports. These are not observed usage and are never added to it.</p>
      {exports.length === 0 ? (
        <p className="cap">No exports yet.</p>
      ) : (
        <ul className="ho-list">
          {exports.map((x) => (
            <li key={x.id}>
              {taskTitle(x.data.task_id)}: about {fmt(x.data.tokens_estimate)} tokens ({x.data.mode}, {x.data.method}) <span className="cap">{x.created_at.slice(0, 10)}</span>
            </li>
          ))}
        </ul>
      )}

      <h3 className="ho-h2">Record usage</h3>
      <form onSubmit={submit}>
        <div className="ho-inline">
          {taskSelect(form.task, (v) => set("task", v))}
          <label className="cap">
            Run id
            <input className="field" value={form.run} onChange={(e) => set("run", e.target.value)} />
          </label>
          <label className="cap">
            Model
            <input className="field" value={form.model} onChange={(e) => set("model", e.target.value)} />
          </label>
          <label className="cap">
            Stage
            <select className="field" value={form.stage} onChange={(e) => set("stage", e.target.value as UsageStage)}>
              {STAGES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="cap">
            Provider
            <select className="field" value={form.provider} onChange={(e) => set("provider", e.target.value as UsageProvider)}>
              <option>anthropic</option>
              <option>openai</option>
              <option>other</option>
            </select>
          </label>
        </div>
        <div className="ho-inline">
          {num("Input tokens", "input")}
          {num("Output tokens", "output")}
          {num("Cache read", "cache_read")}
          {num("Cache write", "cache_write")}
          {num("Reasoning (informational)", "reasoning")}
          {num("Cost", "cost")}
          <label className="cap">
            Currency
            <input className="field" value={form.currency} onChange={(e) => set("currency", e.target.value)} />
          </label>
        </div>
        <div className="ho-inline">
          <label className="cap">
            <input type="checkbox" checked={form.retry} onChange={(e) => set("retry", e.target.checked)} /> Retry
          </label>
          <label className="cap">
            Outcome
            <select className="field" value={form.outcome} onChange={(e) => set("outcome", e.target.value as Form["outcome"])}>
              <option>unknown</option>
              <option>accepted</option>
              <option>rejected</option>
            </select>
          </label>
          <label className="cap">
            Note
            <input className="field" value={form.note} onChange={(e) => set("note", e.target.value)} />
          </label>
          <Pill type="submit" className="small ink">
            Record
          </Pill>
        </div>
        <p className="cap">Leave a field empty when you do not know it. Empty stays unknown; it is not counted as 0.</p>
      </form>

      <h3 className="ho-h2">Import usage file</h3>
      <input ref={fileInput} type="file" hidden accept=".json,.jsonl,.csv,.txt" onChange={(e) => pick(e.target.files?.[0])} />
      <Pill className="small" onClick={() => fileInput.current?.click()}>
        Import usage file…
      </Pill>
      {imported && (
        <div>
          <p className="small">
            {imported.name}: {imported.result.entries.length} entries found, {imported.result.skipped.length} lines skipped.
          </p>
          {imported.result.skipped.slice(0, 5).map((k) => (
            <p className="cap" key={`${k.line}-${k.reason}`}>
              Line {k.line}: {k.reason}
            </p>
          ))}
          <ul className="ho-list">
            {imported.result.entries.slice(0, 5).map((e, i) => {
              const u = normalize(e);
              return (
                <li key={i} className="cap">
                  {e.model || "model unknown"} ({e.provider}): {u.known ? `${fmt(u.total)} tokens` : "token counts incomplete, kept as unknown"}
                </li>
              );
            })}
            {imported.result.entries.length > 5 && <li className="cap">and {imported.result.entries.length - 5} more</li>}
          </ul>
          <div className="ho-inline">
            {taskSelect(importTask, setImportTask)}
            <label className="cap">
              Run id (for rows without one)
              <input className="field" value={importRun} onChange={(e) => setImportRun(e.target.value)} />
            </label>
            <label className="cap">
              Stage (for rows without one)
              <select className="field" value={importStage} onChange={(e) => setImportStage(e.target.value as UsageStage)}>
                {STAGES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <Pill className="small ink" disabled={imported.result.entries.length === 0} onClick={commit}>
              Add {imported.result.entries.length} entries
            </Pill>
            <button type="button" className="ho-text-btn" onClick={() => setImported(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {rows.length > 0 && (
        <>
          <h3 className="ho-h2">Entries</h3>
          <ul className="ho-list">
            {rows.map((r) => {
              const u = normalize(r.data);
              return (
                <li key={r.id} className="cap">
                  {taskTitle(r.data.task_id)} · run {r.data.run_id} · {r.data.stage} · {r.data.model || "model unknown"} · {r.data.kind} ·{" "}
                  {u.known ? `${fmt(u.total)} tokens` : "unknown"}
                  {r.data.retry ? " · retry" : ""} · {r.data.outcome}{" "}
                  <button type="button" className="ho-text-btn" onClick={() => deleteRecord(r.id)}>
                    Delete
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
