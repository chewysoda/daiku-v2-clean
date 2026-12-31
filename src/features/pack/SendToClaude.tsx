import { useState } from "react";
import { Link } from "react-router";
import { useStore } from "../../data/store";
import { Pill } from "../../design/primitives";
import { focusOptions } from "../../lib/claudePack";
import { baselineOf, chooseMode, conversationsFor } from "../../lib/continuity";
import { PackFocus, parsePlan } from "../../lib/packPlan";
import { safeFileName } from "../../lib/studio";
import { copyHandoff, createConversation, currentPackId, prepareHandoff, saveHandoff } from "./conversationHandoff";
import { copyPack, HandOffResult, savePack } from "./handOff";
import "./pack.css";

/** Exports one board or decision, with its sources and claims, from wherever it's open. */
export function SendToClaude({ focus, name }: { focus: PackFocus; name: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pill onClick={() => setOpen(true)} title={`Export “${name}”`}>
        Export
      </Pill>
      {open && <SendDialog focus={focus} name={name} onClose={() => setOpen(false)} />}
    </>
  );
}

type Action = "save" | "copy";

function SendDialog({ focus, name, onClose }: { focus: PackFocus; name: string; onClose: () => void }) {
  const saved = useStore((s) => s.config.claude_brief);
  const setSetting = useStore((s) => s.setSetting);
  const [brief, setBrief] = useState(saved);
  const [busy, setBusy] = useState<Action | null>(null);
  // "": a plain export, as before. "new": a new conversation. Otherwise the id of an existing one.
  const [conv, setConv] = useState("");
  const [convName, setConvName] = useState("");
  const records = useStore((s) => s.records);
  const project = useStore((s) => parsePlan(s.config.pack_plan).project ?? "");
  const pack = useStore((s) => currentPackId(s));
  const conversations = conversationsFor(records, project, pack);
  const chosen = conversations.find((c) => c.id === conv) ?? null;
  const modeLine = conv === "new" ? chooseMode(null, null, false) : chosen ? chooseMode(chosen, baselineOf(records, chosen), false) : null;

  // With a conversation, the handoff is tracked against it. A new one exists only if something is sent.
  const handoff = async (action: Action): Promise<HandOffResult> => {
    const made = conv === "new" ? createConversation(convName, null) : null;
    const target = made ?? chosen;
    try {
      const p = await prepareHandoff(useStore.getState(), { conversationId: target?.id ?? null, taskId: target?.data.task_id ?? null });
      const result = action === "copy" ? await copyHandoff(p) : await saveHandoff(p, `${safeFileName(name)} handoff.zip`);
      if (result.status !== "done" && made) useStore.getState().deleteRecord(made.id);
      return result;
    } catch (e) {
      if (made) useStore.getState().deleteRecord(made.id);
      return { status: "failed", error: String(e) };
    }
  };

  // The dialog closes only when the export went through. A cancel or a failure leaves it, and the brief, as they were.
  const run = async (action: Action, work: () => Promise<HandOffResult>) => {
    setBusy(action);
    if (brief !== saved) setSetting("claude_brief", brief);
    try {
      const result = await work();
      if (result.status === "done") onClose();
    } finally {
      setBusy(null);
    }
  };
  const options = (includeFiles: boolean) => focusOptions(useStore.getState(), focus, brief, includeFiles);

  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-label={`Export “${name}”`} onKeyDown={(e) => e.key === "Escape" && onClose()}>
        <h2 className="fr dialog-title">Export “{name}”</h2>
        <p className="dialog-body">
          Only this {focus.type}, with its sources and claims. Credits travel with every source, and nothing leaves this device
          until you paste or upload it.
        </p>
        <label className="send-brief">
          <span className="cap">What should the AI do with it?</span>
          <textarea
            autoFocus
            className="field"
            rows={3}
            value={brief}
            placeholder="Summarise what the evidence says, and what's still a guess."
            onChange={(e) => setBrief(e.target.value)}
          />
        </label>
        <label className="send-brief">
          <span className="cap">Conversation</span>
          <select className="field" value={conv} onChange={(e) => setConv(e.target.value)}>
            <option value="">None (plain export)</option>
            {conversations.map((c) => (
              <option key={c.id} value={c.id}>
                {c.data.name}
              </option>
            ))}
            <option value="new">New conversation…</option>
          </select>
        </label>
        {conv === "new" && <input className="field" aria-label="Conversation name" placeholder="Name it, e.g. Claude Code" value={convName} onChange={(e) => setConvName(e.target.value)} />}
        {modeLine && (
          <p className="cap send-note">
            {modeLine.mode === "full" ? "Everything." : "Only what changed."} {modeLine.why}
          </p>
        )}
        <p className="cap send-note">The ZIP opens with CLAUDE.md, which Claude Code and most coding agents read first.</p>
        <div className="dialog-actions">
          <Link className="link-btn send-more" to="/handoff" onClick={onClose}>
            Edit pack
          </Link>
          <Pill disabled={busy != null} onClick={() => void run("save", () => (conv ? handoff("save") : savePack(options(true), `${safeFileName(name)} pack.zip`)))}>
            {busy === "save" ? "Saving…" : "Save ZIP"}
          </Pill>
          <Pill ink disabled={busy != null} onClick={() => void run("copy", () => (conv ? handoff("copy") : copyPack(options(false))))}>
            {busy === "copy" ? "Copying…" : "Copy for chat"}
          </Pill>
        </div>
      </div>
    </div>
  );
}
