import { useNavigate } from "react-router";
import { selectRecords, useStore } from "../../data/store";
import type { HandbackData } from "../../data/types";
import { Pill } from "../../design/primitives";
import { failedChecks, latestHandbackIn, successorOf, VERIFIED_LABEL } from "../../lib/handback";
import "./handoff.css";

const when = (iso: string) => iso.slice(0, 16).replace("T", " ");

/** A handback as the next session needs it: what failed first, then what's left and what comes next. */
export function HandbackView({ h, files = false }: { h: HandbackData; files?: boolean }) {
  const failed = failedChecks(h);
  return (
    <div className="hb-view">
      {failed.length > 0 && (
        <ul className="hb-list">
          {failed.map((c, i) => (
            <li key={i} className="hb-fail">
              <b>Failed: {c.name}</b>
              {c.detail && <span> — {c.detail}</span>}
              <span className="cap hb-tag"> · {VERIFIED_LABEL[c.verified]}</span>
            </li>
          ))}
        </ul>
      )}
      {h.checks.length > failed.length && (
        <p className="cap hb-note">
          {h.checks.filter((c) => c.result === "pass").length} reported passing, {h.checks.filter((c) => c.result === "unknown").length} with no stated result. {VERIFIED_LABEL.agent} means the agent said so; Daiku hasn’t checked it.
        </p>
      )}
      {h.remaining.length > 0 && (
        <div>
          <span className="cap">Remaining failures</span>
          <ul className="hb-list">
            {h.remaining.map((r, i) => (
              <li key={i} className="hb-fail">
                {r}
              </li>
            ))}
          </ul>
        </div>
      )}
      {h.next.trim() && (
        <p className="hb-next">
          <span className="cap">Next </span>
          {h.next}
        </p>
      )}
      {files && h.changed_files.length > 0 && <p className="cap hb-note">Changed: {h.changed_files.join(", ")}</p>}
    </div>
  );
}

/** "Continue where you stopped": the most recent handback, read from saved records so it survives a restart. */
export function ResumeCard({ project, className = "" }: { project: string | null; className?: string }) {
  const records = useStore((s) => s.records);
  const navigate = useNavigate();
  const h = latestHandbackIn(records, project);
  if (!h) return null;
  const tasks = selectRecords(records, "build_task");
  const task = tasks.find((t) => t.id === h.data.task_id);
  const successor = successorOf(tasks, h.data);
  const go = (id: string | null) => navigate(id ? `/handoff/conversations?task=${encodeURIComponent(id)}` : "/handoff/conversations");
  return (
    <section className={`card ho-card hb-resume ${className}`} aria-label="Continue where you stopped">
      <div className="ho-card-head">
        <h2 className="ho-h2">Continue where you stopped</h2>
        <span className="cap">{when(h.created_at)}</span>
      </div>
      <p className="ho-h3">{task ? task.data.title || "Untitled task" : "A handback with no task"}</p>
      <HandbackView h={h.data} />
      <div className="ho-inline">
        <Pill ink onClick={() => go(h.data.task_id)}>
          Continue this task
        </Pill>
        {successor && <Pill onClick={() => go(successor.id)}>Start the next task: {successor.data.title}</Pill>}
      </div>
    </section>
  );
}
