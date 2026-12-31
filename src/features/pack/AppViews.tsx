import { useMemo } from "react";
import { selectRecords, useStore } from "../../data/store";
import { Pill, toast } from "../../design/primitives";
import { addLines, AppSpec, askAbout, buildPrompts, FIELD_LABEL, specGapList, vagueWords } from "../../lib/appSpec";
import { packBase } from "../../lib/claudePack";
import { applyPlan, PackPlan } from "../../lib/packPlan";
import { copyText } from "../../lib/platform";

/** `help` says what a field means for someone who has never written a spec. */
type Field = { key: keyof AppSpec; label: string; hint?: string; rows?: number; help?: string };

const SECTIONS: { title: string; note?: string; fields: Field[] }[] = [
  {
    title: "The app",
    fields: [
      { key: "name", label: "Name" },
      { key: "pitch", label: "What it does", rows: 2, hint: "A visual editor that turns wired blocks into ESP32 firmware." },
      { key: "problem", label: "The problem", rows: 2, hint: "Makers can wire a circuit but stall at writing C++ for it." },
      { key: "audience", label: "Who it's for", rows: 2, hint: "Makers who know what a pin is, but not C++." },
      { key: "experience", label: "How it should feel", rows: 2, hint: "Like snapping blocks together. Mistakes are caught before upload." },
      { key: "platform", label: "Where it runs", hint: "Web, Windows desktop, iPhone…", help: "Where people will open it: in a browser, as a program on their computer, or as a phone app." },
      { key: "stack", label: "Technology", hint: "Leave empty and the AI recommends one, then waits for your OK.", help: "The languages and tools it's built with. Fine to leave empty if you don't have a preference." },
    ],
  },
  {
    title: "Features",
    note: "One per line. Each must-have gets its own prompt.",
    fields: [
      { key: "must", label: "Must have (non-negotiable)", rows: 4 },
      { key: "should", label: "Should have (preferences)", rows: 3 },
      { key: "later", label: "Later (don't build yet)", rows: 2 },
    ],
  },
  {
    title: "Screens and data",
    note: "One per line. Each screen gets its own prompt.",
    fields: [
      { key: "screens", label: "Screens", rows: 4, hint: "Dashboard: see every prototype and its status", help: "Each separate page or view someone moves between, and what they do there." },
      { key: "entities", label: "Data it stores", rows: 4, hint: "Prototype: name, material, mass, status", help: "The things it keeps track of, and the details of each. Think of the columns of a spreadsheet." },
    ],
  },
  {
    title: "Boundaries",
    fields: [
      { key: "design", label: "Design direction", rows: 3, hint: "Palettes from your boards are added automatically." },
      { key: "references", label: "References, and what matters about each", rows: 3, hint: "Linear: dense, calm lists (layout)\nArduino IDE: the serial monitor (behaviour)" },
      { key: "questions", label: "Open questions", rows: 2, hint: "The AI asks about these instead of deciding. One per line." },
      { key: "constraints", label: "Constraints", rows: 2, hint: "Works offline. Free tools only.", help: "Rules it must never break, whatever else changes." },
      { key: "outOfScope", label: "Out of scope", rows: 2, help: "What not to build, so the AI doesn't spend effort on it." },
      { key: "done", label: "Done means", rows: 3, hint: "How you'll check that it works." },
    ],
  },
];

type Update = (change: (plan: PackPlan) => PackPlan) => void;

/**
 * What the AI would have to guess, in plain words: each gap, with a way to hand it over when the person doesn't know,
 * and each word that reads more than one way, with how to pin it down.
 */
export function SpecCheck({ plan, update, goal = "" }: { plan: PackPlan; update: Update; goal?: string }) {
  const spec = plan.app;
  const gaps = specGapList(spec);
  const vague = vagueWords({ ...spec, pitch: [goal, spec.pitch].filter((t) => t.trim()).join("\n") });
  if (!gaps.length && !vague.length) return <h2 className="pack-h2">Every question has an answer</h2>;
  return (
    <div className="spec-check">
      {gaps.length > 0 && (
        <>
          <h2 className="pack-h2">Still undecided</h2>
          <p className="cap">The AI is told to ask about anything left empty, rather than guess. Not sure? Let it propose an answer and wait for your OK.</p>
          <ul className="spec-gaps">
            {gaps.map((g) => (
              <li key={g.label}>
                <span>{g.label}</span>
                {g.ask && (
                  <button type="button" className="ho-text-btn" title={g.ask} onClick={() => update((p) => ({ ...p, app: askAbout(p.app, g) }))}>
                    Not sure, let the AI propose
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {vague.length > 0 && (
        <>
          <h3 className="ho-h3">Words the AI could read its own way</h3>
          <ul className="spec-vague">
            {vague.map((v) => (
              <li key={`${v.field}:${v.word}`}>
                <b>“{v.word}”</b> <span className="cap">in {FIELD_LABEL[v.field]}.</span> {v.tip}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

export function AppSpecView({ plan, update }: { plan: PackPlan; update: Update }) {
  const spec = plan.app;
  const set = (key: keyof AppSpec, value: string) => update((p) => ({ ...p, app: { ...p.app, [key]: value } }));

  /** Only ever copies what's written in the Lab, and leaves out anything left out of the pack. */
  const pullRequirements = () => {
    const s = applyPlan(packBase(useStore.getState(), plan.includeSamples, plan.project), plan);
    const reqs = selectRecords(s.records, "requirement");
    if (!reqs.length) {
      toast("No requirements to bring in. Add some in the Lab first.");
      return;
    }
    const text = (priority: "must" | "want") => reqs.filter((r) => r.data.priority === priority).map((r) => r.data.text);
    update((p) => ({ ...p, app: { ...p.app, must: addLines(p.app.must, text("must")), should: addLines(p.app.should, text("want")) } }));
    toast(`Brought in ${reqs.length} requirement${reqs.length === 1 ? "" : "s"} from the Lab.`);
  };

  return (
    <div className="eng-main">
      <section className="card pack-card" aria-label="Still undecided">
        <SpecCheck plan={plan} update={update} />
      </section>
      {SECTIONS.map((section) => (
        <section key={section.title} className="card pack-card" aria-label={section.title}>
          <div className="pack-card-head">
            <div>
              <h2 className="pack-h2">{section.title}</h2>
              {section.note && <p className="cap">{section.note}</p>}
            </div>
            {section.title === "Features" && (
              <Pill className="small" onClick={pullRequirements}>
                Bring in Lab requirements
              </Pill>
            )}
          </div>
          {section.fields.map((f) => (
            <label key={f.key} className="lbl">
              <span className="cap">{f.label}</span>
              {f.help && <span className="spec-help">{f.help}</span>}
              {f.rows ? (
                <textarea className="field" rows={f.rows} aria-label={f.label} placeholder={f.hint} value={spec[f.key]} onChange={(e) => set(f.key, e.target.value)} />
              ) : (
                <input className="field" aria-label={f.label} placeholder={f.hint} value={spec[f.key]} onChange={(e) => set(f.key, e.target.value)} />
              )}
            </label>
          ))}
        </section>
      ))}
    </div>
  );
}

export function PromptsView({ plan }: { plan: PackPlan }) {
  const prompts = useMemo(() => buildPrompts(plan.app), [plan.app]);
  const copy = async (text: string, what: string) => {
    toast((await copyText(text)) ? `Copied ${what}.` : "Couldn't reach the clipboard.", "info");
  };
  return (
    <div className="eng-main">
      <section className="card pack-card">
        <div className="pack-card-head">
          <div>
            <h2 className="pack-h2">{prompts.length} prompts, to paste in order</h2>
            <p className="cap">Open the unzipped folder in your AI tool, then paste them one at a time and check each result. They update as the app spec changes, and they're in the zip under prompts/.</p>
          </div>
          <Pill className="small" onClick={() => void copy(prompts.map((p) => `# ${p.title}\n\n${p.body}`).join("\n\n"), "every prompt")}>
            Copy all
          </Pill>
        </div>
      </section>
      <ol className="pack-prompts">
        {prompts.map((p, i) => (
          <li key={p.file} className="card pack-card" aria-label={p.title}>
            <div className="pack-card-head">
              <h2 className="pack-h2">
                {i}. {p.title}
              </h2>
              <Pill className="small" aria-label={`Copy prompt: ${p.title}`} onClick={() => void copy(p.body, "the prompt")}>
                Copy
              </Pill>
            </div>
            <p className="spec-help">{p.why}</p>
            <pre className="pack-prompt">{p.body}</pre>
          </li>
        ))}
      </ol>
    </div>
  );
}
