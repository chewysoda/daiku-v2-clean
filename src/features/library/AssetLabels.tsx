import { useMemo, useState } from "react";
import { Asset, useStore } from "../../data/store";
import { Pill, toast } from "../../design/primitives";
import { addLabel, applySuggestions, buildTopicMap, modelVocabulary, objectTypeOf, parseLabels, removeLabel, ruleLabels, suggestWithModel } from "../../lib/classify";
import { INSTALL_HINT, parseConversion, STATUS_LABEL } from "../../lib/conversion";
import { DEFAULT_LOCAL_MODEL, unloadModel } from "../../lib/localModel";
import { projectsIn } from "../../lib/projects";
import "../research/retrieval.css";

/** A badge on a Library card for a file that wasn't fully converted. Nothing for ordinary items or clean conversions. */
export function ConversionBadge({ asset }: { asset: Pick<Asset, "via"> }) {
  const c = parseConversion(asset.via);
  if (!c || c.status === "converted") return null;
  return (
    <span className="conv-badge bad" title={c.note ?? STATUS_LABEL[c.status]}>
      {STATUS_LABEL[c.status]}
    </span>
  );
}

/** In the detail panel: what read the file, how well, and where the original is kept. */
export function ConversionDetails({ asset }: { asset: Pick<Asset, "via" | "file_path"> }) {
  const c = parseConversion(asset.via);
  if (!c) return null;
  return (
    <div className="lbl" aria-label="Import details">
      <span className="cap">import</span>
      <span className={`conv-badge ${c.status === "converted" ? "" : "bad"}`}>{STATUS_LABEL[c.status]}</span>
      <span className="cap">
        {c.original_name} · read by {c.converter === "markitdown" ? "MarkItDown" : "Daiku's built-in reader"} · {new Date(c.at).toLocaleDateString()}
      </span>
      <span className="cap" title={c.original_path ?? undefined}>
        {c.original_path ? `Original kept in your library folder: ${c.original_path.split(/[\\/]/).pop()}` : "The original file was not kept."}
      </span>
      {c.note && <span className="cap">{c.note}</span>}
      {c.status === "unsupported" && <span className="cap">{INSTALL_HINT}</span>}
    </div>
  );
}

/** Topic labels: suggested by rules or, if you ask, the local model. Yours are never changed by either. */
export function TopicLabels({ asset }: { asset: Asset }) {
  const update = useStore((s) => s.updateAsset);
  const assets = useStore((s) => s.assets);
  const records = useStore((s) => s.records);
  const modelName = useStore((s) => s.config.local_model);
  const [draft, setDraft] = useState("");
  const [asking, setAsking] = useState(false);
  const labels = parseLabels(asset.tags);
  const map = useMemo(() => buildTopicMap(assets, projectsIn({ records }).map((p) => p.data.name)), [assets, records]);
  const set = (tags: string) => update(asset.id, { tags });

  const byRules = () => {
    const found = ruleLabels(asset, map);
    const next = applySuggestions(asset.tags, found);
    if (next === asset.tags) toast(found.length ? "Those are already on it, or you removed them." : "No topic from your tags and projects fits.", "info");
    else set(next);
  };

  const byModel = async () => {
    const model = modelName.trim() || DEFAULT_LOCAL_MODEL;
    setAsking(true);
    try {
      const found = await suggestWithModel(asset, modelVocabulary(map), model);
      const next = applySuggestions(asset.tags, found);
      toast(next === asset.tags ? "The model had no new label to add." : `Added ${found.length} suggested label${found.length === 1 ? "" : "s"}. Remove any that are wrong.`, "info");
      if (next !== asset.tags) set(next);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setAsking(false);
      void unloadModel(model);
    }
  };

  return (
    <div className="lbl">
      <span className="cap">topics · {objectTypeOf(asset)}</span>
      <div className="topic-row">
        {labels.map((l) => (
          <span key={l.topic} className="topic-chip" title={l.by === "you" ? "Set by you" : `Suggested by ${l.by === "rule" ? "a rule" : "the local model"}. Remove it if it's wrong.`}>
            {l.topic}
            {l.by !== "you" && <span className="cap">{l.by}</span>}
            {l.by !== "you" && (
              <button type="button" aria-label={`Keep ${l.topic}`} title="Keep it as yours" onClick={() => set(addLabel(asset.tags, l.topic))}>
                ✓
              </button>
            )}
            <button type="button" aria-label={`Remove ${l.topic}`} onClick={() => set(removeLabel(asset.tags, l.topic))}>
              ×
            </button>
          </span>
        ))}
        {!labels.length && <span className="cap">none yet</span>}
      </div>
      <input
        className="field"
        aria-label="Add a topic"
        placeholder="Add a topic, then Enter"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && draft.trim()) {
            e.preventDefault();
            set(addLabel(asset.tags, draft));
            setDraft("");
          }
        }}
      />
      <div className="topic-row">
        <Pill className="small" onClick={byRules}>
          Suggest from my tags and projects
        </Pill>
        <Pill className="small" disabled={asking} onClick={() => void byModel()} title="Asks the model on this computer (Ollama). Nothing leaves it.">
          {asking ? "Asking…" : "Suggest labels with the local model"}
        </Pill>
      </div>
    </div>
  );
}
