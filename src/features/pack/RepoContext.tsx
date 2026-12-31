/**
 * Local repository context for a task: associate a folder with the project, inspect it on this computer
 * (no model, no network), suggest the files that match the task, and show exactly what would leave.
 */
import { useMemo, useState } from "react";
import { useStore } from "../../data/store";
import { Pill, toast } from "../../design/primitives";
import { isTauri, native, RepoInfo } from "../../lib/platform";
import { relevantPaths } from "../../lib/repoContext";

const PREVIEW_BYTES = 16 * 1024;
const REASONS: [keyof RepoInfo["skipped_counts"], string][] = [
  ["dependencies", "dependencies"],
  ["generated", "generated or ignored"],
  ["secrets", "secret-looking"],
  ["binary", "binary"],
  ["large", "over 512 KB"],
];

export function RepoContextCard({ projectId, taskText, selected, onSelect }: { projectId: string; taskText: string; selected: string[]; onSelect: (paths: string[]) => void }) {
  const project = useStore((s) => s.records.find((r) => r.id === projectId && r.type === "project")) as { data: { repo_path?: string } } | undefined;
  const updateRecord = useStore((s) => s.updateRecord);
  const saved = project?.data.repo_path ?? "";
  const [draft, setDraft] = useState<string | null>(null);
  const path = draft ?? saved;
  const [info, setInfo] = useState<RepoInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [previews, setPreviews] = useState<Record<string, string | null>>({});
  const [open, setOpen] = useState<string | null>(null);

  const suggested = useMemo(() => (info ? relevantPaths(info.files, taskText, 12) : []), [info, taskText]);
  const sizes = useMemo(() => new Map((info?.files ?? []).map((f) => [f.path, f.size])), [info]);

  const savePath = () => {
    if (!project || draft === null || draft.trim() === saved) return;
    updateRecord<"project">(projectId, { repo_path: draft.trim() });
    setDraft(null);
  };
  const inspect = async () => {
    savePath();
    setBusy(true);
    setError("");
    try {
      setInfo(await native.repoInspect(path.trim()));
      setPreviews({});
    } catch (e) {
      setInfo(null);
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  const toggle = (p: string) => onSelect(selected.includes(p) ? selected.filter((x) => x !== p) : [...selected, p]);
  const preview = async (p: string) => {
    if (open === p) return setOpen(null);
    setOpen(p);
    if (!info || p in previews) return;
    try {
      setPreviews((m) => ({ ...m, [p]: null }));
      const text = await native.repoRead(info.root, p, PREVIEW_BYTES);
      setPreviews((m) => ({ ...m, [p]: text }));
    } catch (e) {
      setPreviews((m) => {
        const rest = { ...m };
        delete rest[p];
        return rest;
      });
      toast(String(e), "error");
    }
  };
  const leaving = selected.map((p) => ({ path: p, tokens: Math.ceil(Math.min(sizes.get(p) ?? 0, 64 * 1024) / 4) }));
  const leavingTotal = leaving.reduce((t, l) => t + l.tokens, 0);

  return (
    <section className="card ho-card" aria-label="Repository context">
      <h2 className="ho-h2">Repository</h2>
      <p className="cap">Daiku reads this folder on your computer, with no model and no network, to suggest files. Only files you tick go into the handoff.</p>
      <div className="ho-inline">
        <input className="field" aria-label="Local repository folder" placeholder="C:\path\to\repository" value={path} onChange={(e) => setDraft(e.target.value)} onBlur={savePath} />
        <Pill className="small ink" disabled={!path.trim() || busy || !isTauri} onClick={inspect}>
          {busy ? "Inspecting…" : "Inspect"}
        </Pill>
      </div>
      {!isTauri && <p className="cap">Repository inspection needs the desktop app.</p>}
      {error && <p className="cap" role="alert">{error}</p>}
      {info && (
        <>
          <p className="small">
            Revision {info.revision ? info.revision.slice(0, 12) : "none found"}, branch {info.branch ?? "none"}. {info.files.length} files listed
            {info.truncated ? " (the walk stopped at 5000 entries, so this is partial)" : ""}.
          </p>
          <p className="cap">
            Scripts: {info.conventions.package_scripts.join(", ") || "none"}. README {info.conventions.has_readme ? "yes" : "no"}, tests {info.conventions.has_tests ? "found" : "none found"}.
            Languages: {info.conventions.languages.map((l) => `${l.ext} ${l.files}`).join(", ") || "unknown"}.
          </p>
          <p className="cap">
            Left out: {REASONS.map(([k, label]) => `${info.skipped_counts[k]} ${label}`).join(", ")}.
          </p>
          <h3 className="small">Suggested for this task</h3>
          {suggested.length === 0 ? (
            <p className="cap">No file names match the task text. Add words from the task, or tick files by hand once suggestions appear.</p>
          ) : (
            <ul className="ho-list">
              {suggested.map((s) => (
                <li key={s.path}>
                  <label>
                    <input type="checkbox" checked={selected.includes(s.path)} onChange={() => toggle(s.path)} /> {s.path}
                  </label>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <h3 className="small">Will leave this computer</h3>
      {leaving.length === 0 ? (
        <p className="cap">Nothing from the repository.</p>
      ) : (
        <>
          <ul className="ho-list">
            {leaving.map((l) => (
              <li key={l.path}>
                <span>{l.path}</span> <span className="cap">about {l.tokens} tokens (estimate)</span>{" "}
                {info && (
                  <button type="button" className="ho-text-btn" onClick={() => preview(l.path)}>
                    {open === l.path ? "Hide preview" : "Preview"}
                  </button>
                )}
                {open === l.path && <pre className="cap">{previews[l.path] === undefined || previews[l.path] === null ? "Reading…" : previews[l.path]}</pre>}
              </li>
            ))}
          </ul>
          <p className="cap">About {leavingTotal} tokens in total (estimate; the preview shows the first {PREVIEW_BYTES / 1024} KB).</p>
        </>
      )}
    </section>
  );
}
