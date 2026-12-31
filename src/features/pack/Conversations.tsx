import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { selectRecords, useStore } from "../../data/store";
import type { RecordRow } from "../../data/types";
import { Pill, toast } from "../../design/primitives";
import { baselineOf, conversationsFor, exportsOf } from "../../lib/continuity";
import { latestHandbackFor, parseHandback, statusAfter, VERIFIED_LABEL, verifyAgainst } from "../../lib/handback";
import { safeFileName } from "../../lib/studio";
import { parsePlan } from "../../lib/packPlan";
import { copyHandoff, createConversation, currentPackId, markShared, Prepared, prepareHandoff, saveHandoff, setBaseline } from "./conversationHandoff";
import { HandbackView, ResumeCard } from "./ResumeCard";
import "./handoff.css";

type Row<T extends RecordRow["type"]> = RecordRow<T>;
type Action = "copy" | "save";

const when = (iso: string) => iso.slice(0, 16).replace("T", " ");

export function ConversationsView() {
  const records = useStore((s) => s.records);
  const project = useStore((s) => parsePlan(s.config.pack_plan).project ?? "");
  const pack = useStore((s) => currentPackId(s));
  const [params] = useSearchParams();
  const [taskId, setTaskId] = useState<string>(params.get("task") ?? "");
  const [choice, setChoice] = useState<"new" | "continue">("new");
  const [convId, setConvId] = useState("");
  const [name, setName] = useState("");
  const [refresh, setRefresh] = useState(false);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<Action | null>(null);

  // ?task= is how "Continue this task" arrives; follow it when it changes.
  const wanted = params.get("task");
  useEffect(() => {
    if (wanted) setTaskId(wanted);
  }, [wanted]);

  const tasks = useMemo(() => selectRecords(records, "build_task").filter((t) => !project || t.data.project === project || t.data.project === ""), [records, project]);
  const conversations = useMemo(() => conversationsFor(records, project, pack), [records, project, pack]);
  const conversation = choice === "continue" ? (conversations.find((c) => c.id === convId) ?? null) : null;
  const baseline = conversation ? baselineOf(records, conversation) : null;
  const task = tasks.find((t) => t.id === taskId) ?? null;
  const ready = choice === "new" || !!conversation;

  const pickConversation = (id: string) => {
    setConvId(id);
    const c = conversations.find((x) => x.id === id);
    if (c?.data.task_id) setTaskId(c.data.task_id);
  };

  // Works the outgoing text out again whenever what it depends on changes. Edits are kept until then.
  const seq = useRef(0);
  const baselineId = baseline?.id ?? "";
  useEffect(() => {
    if (!ready) {
      setPrepared(null);
      return;
    }
    const mine = ++seq.current;
    void prepareHandoff(useStore.getState(), { conversationId: conversation?.id ?? null, taskId: taskId || null, refresh }).then((p) => {
      if (mine !== seq.current) return;
      setPrepared(p);
      setText(p.text);
    });
    // The records themselves are read fresh from the store inside prepareHandoff.
  }, [ready, conversation?.id, taskId, refresh, baselineId]);

  const edited = prepared != null && text !== prepared.text;

  const send = async (action: Action) => {
    if (!prepared) return;
    setBusy(action);
    try {
      let p = prepared;
      // A new conversation exists only once something is sent, so a cancelled export leaves nothing behind.
      let made: Row<"conversation"> | null = null;
      if (choice === "new") {
        made = createConversation(name, taskId || null);
        p = await prepareHandoff(useStore.getState(), { conversationId: made.id, taskId: taskId || null });
      }
      const editedText = edited ? text : undefined;
      const result = action === "copy" ? await copyHandoff(p, editedText) : await saveHandoff(p, `${safeFileName(p.conversation?.data.name ?? "handoff")} handoff.zip`);
      if (result.status === "done") {
        if (made) {
          setChoice("continue");
          setConvId(made.id);
          setName("");
        }
      } else if (made) {
        // Nothing left Daiku, so don't keep an empty conversation around.
        useStore.getState().deleteRecord(made.id);
      }
    } finally {
      setBusy(null);
    }
  };

  const history = conversation ? exportsOf(records, conversation.id) : [];
  const untied = (selectRecords(records, "handoff_export") as Row<"handoff_export">[])
    .filter((e) => e.data.conversation_id === null)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 8);
  const taskHandback = taskId ? latestHandbackFor(records, taskId) : null;

  return (
    <div className="hb-page">
      <ResumeCard project={project || null} />

      <section className="card ho-card" aria-label="Conversations">
        <div className="ho-card-head">
          <h2 className="ho-h2">Hand this pack to a conversation</h2>
        </div>
        <p className="cap">Copying or saving proves it left Daiku. Mark it shared once the agent has it, so the next update starts from there.</p>

        <label className="hb-field">
          <span className="cap">Task (optional)</span>
          <select className="field" value={taskId} onChange={(e) => setTaskId(e.target.value)}>
            <option value="">No task</option>
            {tasks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.data.title || "Untitled task"} ({t.data.status.replace("_", " ")})
              </option>
            ))}
          </select>
        </label>

        <div className="ho-inline" role="radiogroup" aria-label="Conversation">
          <Pill role="radio" aria-checked={choice === "new"} ink={choice === "new"} onClick={() => setChoice("new")}>
            New conversation
          </Pill>
          <Pill role="radio" aria-checked={choice === "continue"} ink={choice === "continue"} disabled={!conversations.length} onClick={() => setChoice("continue")}>
            Continue conversation
          </Pill>
        </div>

        {choice === "new" ? (
          <label className="hb-field">
            <span className="cap">Name (only kept here, to tell chats apart)</span>
            <input className="field" value={name} placeholder="e.g. Claude Code, login work" onChange={(e) => setName(e.target.value)} />
          </label>
        ) : (
          <label className="hb-field">
            <span className="cap">Conversation</span>
            <select className="field" value={convId} onChange={(e) => pickConversation(e.target.value)}>
              <option value="">Choose one…</option>
              {conversations.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.data.name}
                </option>
              ))}
            </select>
          </label>
        )}

        {prepared && (
          <>
            <p className="hb-mode">
              <b>{prepared.mode === "full" ? "Everything" : "Only what changed"}.</b> {prepared.why}
            </p>
            {conversation && (
              <p className="cap">
                Baseline:{" "}
                {baseline
                  ? `the export of ${when(baseline.created_at)} (${conversation.data.baseline_export_id === baseline.id ? "picked by you" : "latest marked shared"})`
                  : "none yet. Nothing is confirmed as received."}
              </p>
            )}
            {conversation && (
              <label className="hb-check">
                <input type="checkbox" checked={refresh} onChange={(e) => setRefresh(e.target.checked)} /> Full refresh
                <span className="cap"> — for a chat that has lost its context</span>
              </label>
            )}
            <label className="hb-field">
              <span className="cap">What goes out (you can edit it)</span>
              <textarea className="field bp-text" rows={10} value={text} onChange={(e) => setText(e.target.value)} />
            </label>
            <div className="ho-inline">
              <span className="cap">
                About {Math.ceil(text.length / 4).toLocaleString()} tokens (estimate){edited ? " · edited" : ""}
              </span>
              {edited && (
                <button type="button" className="ho-text-btn" onClick={() => setText(prepared.text)}>
                  Undo my edits
                </button>
              )}
              <Pill disabled={busy != null} onClick={() => void send("save")}>
                {busy === "save" ? "Saving…" : "Save ZIP"}
              </Pill>
              <Pill ink disabled={busy != null} onClick={() => void send("copy")}>
                {busy === "copy" ? "Copying…" : "Copy for chat"}
              </Pill>
            </div>
          </>
        )}
      </section>

      {conversation && (
        <section className="card ho-card" aria-label="Export history">
          <div className="ho-card-head">
            <h2 className="ho-h2">History of “{conversation.data.name}”</h2>
            {conversation.data.baseline_export_id && (
              <button type="button" className="ho-text-btn" onClick={() => setBaseline(conversation.id, null)}>
                Clear picked baseline
              </button>
            )}
          </div>
          {history.length === 0 && <p className="cap">Nothing exported to this conversation yet.</p>}
          <ul className="hb-list">
            {[...history].reverse().map((e) => (
              <li key={e.id} className="hb-export">
                <span>
                  {when(e.created_at)} · {e.data.method === "zip" ? "ZIP" : "clipboard"} · {e.data.mode === "full" ? "everything" : "changes only"}
                  {e.data.edited ? " · edited" : ""} · ~{e.data.tokens_estimate.toLocaleString()} tokens · <b>{e.data.status === "shared" ? "shared" : "exported"}</b>
                  {baseline?.id === e.id && " · baseline"}
                </span>
                <span className="ho-inline">
                  {e.data.status === "exported" && (
                    <button type="button" className="ho-text-btn" onClick={() => markShared(e.id)}>
                      Mark shared
                    </button>
                  )}
                  {baseline?.id !== e.id && (
                    <button type="button" className="ho-text-btn" onClick={() => setBaseline(conversation.id, e.id)}>
                      Use as baseline
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {untied.length > 0 && (
        <section className="card ho-card" aria-label="Not tied to a conversation">
          <h2 className="ho-h2">Not tied to a conversation</h2>
          <p className="cap">Older history and plain exports. They can’t be a baseline, because no conversation received them.</p>
          <ul className="hb-list">
            {untied.map((e) => (
              <li key={e.id}>
                {when(e.created_at)} · {e.data.method === "zip" ? "ZIP" : "clipboard"} · {e.data.mode === "full" ? "everything" : "changes only"}
                {e.data.edited ? " · edited" : ""} · ~{e.data.tokens_estimate.toLocaleString()} tokens · {e.data.status}
              </li>
            ))}
          </ul>
        </section>
      )}

      <HandbackImport task={task} project={project} conversationId={conversation?.id ?? null} />

      {taskHandback && (
        <section className="card ho-card" aria-label="Latest handback for this task">
          <div className="ho-card-head">
            <h2 className="ho-h2">Latest handback{task ? ` for “${task.data.title}”` : ""}</h2>
            <span className="cap">{when(taskHandback.created_at)}</span>
          </div>
          <HandbackView h={taskHandback.data} files />
        </section>
      )}
    </div>
  );
}

/** Paste or open what the agent handed back, check how it was read, and keep it with the task. */
function HandbackImport({ task, project, conversationId }: { task: Row<"build_task"> | null; project: string; conversationId: string | null }) {
  const [raw, setRaw] = useState("");
  const [markDone, setMarkDone] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const parsed = useMemo(() => (raw.trim() ? parseHandback(raw) : null), [raw]);
  const checks = useMemo(() => (parsed ? verifyAgainst(parsed.checks) : []), [parsed]);
  const anyFail = checks.some((c) => c.result === "fail");
  const allPass = checks.length > 0 && checks.every((c) => c.result === "pass");
  const empty = parsed != null && !parsed.changed_files.length && !parsed.decisions.length && !checks.length && !parsed.remaining.length && !parsed.next;

  const save = () => {
    if (!parsed) return;
    const s = useStore.getState();
    s.addRecord("handback", null, { ...parsed, checks, raw, project, task_id: task?.id ?? null, conversation_id: conversationId }, task ? `Handback for “${task.data.title}”` : "Handback");
    const status = task ? statusAfter(checks, markDone) : null;
    if (task && status) s.updateRecord<"build_task">(task.id, { status });
    toast(status === "failed" ? "Handback saved. The task is marked failed." : status === "done" ? "Handback saved. The task is marked done." : "Handback saved.");
    setRaw("");
    setMarkDone(false);
  };

  return (
    <section className="card ho-card" aria-label="Import a handback">
      <div className="ho-card-head">
        <h2 className="ho-h2">What the agent handed back</h2>
      </div>
      <p className="cap">
        {task ? `For “${task.data.title}”. ` : "No task chosen above, so it will be kept without one. "}Paste the reply, or open a .md, .txt or .json file. What it says is the agent’s report: Daiku hasn’t run these checks.
      </p>
      <textarea className="field bp-text" rows={6} aria-label="Handback" placeholder="## Handback&#10;### Changed files&#10;…" value={raw} onChange={(e) => setRaw(e.target.value)} />
      <div className="ho-inline">
        <input
          ref={file}
          type="file"
          accept=".md,.txt,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void f.text().then(setRaw, () => toast("Couldn't read that file.", "error"));
          }}
        />
        <Pill onClick={() => file.current?.click()}>Import file…</Pill>
      </div>

      {parsed && (
        <div className="hb-preview">
          <h3 className="ho-h3">How it was read</h3>
          {empty ? (
            <p className="cap">Nothing recognised. Look for headings such as “### Checks” and “### Next task”.</p>
          ) : (
            <>
              <p className="cap">
                {parsed.changed_files.length} changed file{parsed.changed_files.length === 1 ? "" : "s"} · {parsed.decisions.length} decision{parsed.decisions.length === 1 ? "" : "s"} · {checks.length} check{checks.length === 1 ? "" : "s"}
              </p>
              {checks.length > 0 && (
                <ul className="hb-list">
                  {checks.map((c, i) => (
                    <li key={i} className={c.result === "fail" ? "hb-fail" : ""}>
                      <b>{c.result === "pass" ? "Passed" : c.result === "fail" ? "Failed" : "No result stated"}:</b> {c.name}
                      {c.detail && <span> — {c.detail}</span>}
                      <span className="cap hb-tag"> · {VERIFIED_LABEL[c.verified]}</span>
                    </li>
                  ))}
                </ul>
              )}
              {parsed.remaining.length > 0 && <p className="hb-fail">Remaining: {parsed.remaining.join("; ")}</p>}
              {parsed.next && <p>Next: {parsed.next}</p>}
            </>
          )}
          {task && anyFail && <p className="cap">Saving marks “{task.data.title}” as failed.</p>}
          {task && allPass && (
            <label className="hb-check">
              <input type="checkbox" checked={markDone} onChange={(e) => setMarkDone(e.target.checked)} /> Mark the task done
              <span className="cap"> — every check is the agent’s word, so you decide</span>
            </label>
          )}
          <div className="ho-inline">
            <Pill ink disabled={empty} onClick={save}>
              Save handback
            </Pill>
            <button type="button" className="ho-text-btn" onClick={() => setRaw("")}>
              Clear
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
