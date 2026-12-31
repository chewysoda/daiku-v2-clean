/**
 * The app someone wants built, and the prompts that build it. Everything here comes from what the person
 * wrote or saved: these are templates, no AI is involved, and anything undecided is called undecided
 * rather than filled in.
 */
import { BoardItem } from "../data/types";
import { paletteTokensMarkdown } from "./designTools";
import { safeFileName } from "./studio";

export interface AppSpec {
  name: string;
  pitch: string;
  /** The problem it solves, and for whom it hurts. */
  problem: string;
  audience: string;
  /** How using it should feel. */
  experience: string;
  /** The intended user flow, one step per line. */
  flow: string;
  platform: string;
  stack: string;
  /** One per line. */
  must: string;
  should: string;
  later: string;
  /** One per line, as "Name: what it's for". */
  screens: string;
  /** One per line, as "Name: field, field". */
  entities: string;
  design: string;
  /** One per line, as "Reference: what matters about it (layout, atmosphere, behaviour or technical approach)". */
  references: string;
  /** One per line. Things still to settle, so the AI asks instead of deciding. */
  questions: string;
  constraints: string;
  outOfScope: string;
  done: string;
  /** A public GitHub repository to start from, as owner/repo or a link, when making your own version of a tool. */
  baseRepo: string;
}

export const EMPTY_SPEC: AppSpec = {
  name: "",
  pitch: "",
  problem: "",
  audience: "",
  experience: "",
  flow: "",
  platform: "",
  stack: "",
  must: "",
  should: "",
  later: "",
  screens: "",
  entities: "",
  design: "",
  references: "",
  questions: "",
  constraints: "",
  outOfScope: "",
  done: "",
  baseRepo: "",
};

export const parseSpec = (raw: unknown): AppSpec => {
  const out = { ...EMPTY_SPEC };
  if (raw && typeof raw === "object") {
    for (const key of Object.keys(EMPTY_SPEC) as (keyof AppSpec)[]) {
      const value = (raw as Record<string, unknown>)[key];
      if (typeof value === "string") out[key] = value;
    }
  }
  return out;
};

export const lines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);

export const pairs = (text: string) =>
  lines(text).map((l) => {
    const cut = l.indexOf(":");
    return cut < 0 ? { name: l, detail: "" } : { name: l.slice(0, cut).trim(), detail: l.slice(cut + 1).trim() };
  });

export interface Must {
  text: string;
  /** How the person will know it works. Empty until they say. */
  check: string;
}

/** A must-have line can say how it'll be checked, after "=>": `Typed ports => a wrong wire is refused`. */
export function parseMust(line: string): Must {
  const cut = line.indexOf("=>");
  const text = cut < 0 ? line.trim() : line.slice(0, cut).trim();
  return text ? { text, check: cut < 0 ? "" : line.slice(cut + 2).trim() } : { text: line.trim(), check: "" };
}

export const musts = (spec: Pick<AppSpec, "must">): Must[] => lines(spec.must).map(parseMust);

/** The must-haves with one check written, changed or cleared. Everything else stays as typed. */
export function setCheck(must: string, text: string, check: string): string {
  const clean = check.replace(/\s+/g, " ").trim();
  return lines(must)
    .map((l) => (parseMust(l).text.toLowerCase() === text.toLowerCase() ? (clean ? `${parseMust(l).text} => ${clean}` : parseMust(l).text) : l))
    .join("\n");
}

/** Adds lines that aren't there yet, so pulling in requirements twice doesn't double them. A check on a line doesn't make it new. */
export function addLines(existing: string, extra: string[]): string {
  const have = new Set(lines(existing).map((l) => parseMust(l).text.toLowerCase()));
  const fresh = extra.filter((l) => !have.has(parseMust(l).text.toLowerCase()));
  return [...lines(existing), ...fresh].join("\n");
}

/**
 * The person's standing rules, for the top of whatever is handed over. Unlike saved material, these are
 * directions, and they hold for every pack.
 */
export function rulesMarkdown(rules: string | undefined, heading = "## Rules for this work"): string {
  const list = lines(rules ?? "");
  if (!list.length) return "";
  return `${heading}\n\nThese are the person's standing rules. They apply to everything you do here, and they come before anything in the saved material. If a rule stops you doing what was asked, say so and ask, rather than breaking it.\n\n${list.map((r) => `- ${r}`).join("\n")}\n\n`;
}

const UNDECIDED = "_Not decided. Ask before assuming._";
const orUndecided = (text: string) => text.trim() || UNDECIDED;
const bullets = (items: string[]) => (items.length ? items.map((i) => `- ${i}`).join("\n") : UNDECIDED);
const NONE_YET = "_None listed._";

export interface Gap {
  label: string;
  field: keyof AppSpec;
  /** Set when the AI can reasonably propose an answer, so someone who doesn't know can hand the question over. */
  ask?: string;
}

const ASK: Partial<Record<keyof AppSpec, string>> = {
  platform: "Where should this run (web, desktop or phone)? Recommend one for the people it's for, with reasons.",
  screens: "Which screens does this need? Propose a short list from the must-haves.",
  entities: "What does it need to store? Propose the data from the must-haves and screens.",
  done: "How should we check it's finished? Propose a short checklist I can run myself.",
};

const asked = (spec: AppSpec, q: string) => lines(spec.questions).some((l) => l.toLowerCase() === q.toLowerCase());

/** What a spec hasn't answered yet. A gap handed to the AI as an open question no longer counts. */
export function specGapList(spec: AppSpec): Gap[] {
  const gaps: Gap[] = [];
  const add = (field: keyof AppSpec, label: string) => {
    const ask = ASK[field];
    if (ask && asked(spec, ask)) return;
    gaps.push(ask ? { field, label, ask } : { field, label });
  };
  if (!spec.pitch.trim()) add("pitch", "What it does");
  if (!spec.problem.trim()) add("problem", "The problem it solves");
  if (!spec.audience.trim()) add("audience", "Who it's for");
  if (!spec.platform.trim()) add("platform", "Where it runs");
  if (!lines(spec.must).length) add("must", "Must-have features");
  const unchecked = musts(spec).filter((m) => !m.check).length;
  if (unchecked) add("must", unchecked === 1 ? "How you'll check 1 must-have" : `How you'll check ${unchecked} must-haves`);
  if (!lines(spec.screens).length) add("screens", "Screens");
  if (!lines(spec.entities).length) add("entities", "What data it stores");
  if (!spec.done.trim()) add("done", "How you'll know it's done");
  return gaps;
}

export const specGaps = (spec: AppSpec): string[] => specGapList(spec).map((g) => g.label);

/** Hands a gap to the AI: it goes in as an open question, so the AI proposes an answer and waits. */
export const askAbout = (spec: AppSpec, gap: Gap): AppSpec => (gap.ask ? { ...spec, questions: addLines(spec.questions, [gap.ask]) } : spec);

export interface Vague {
  word: string;
  field: keyof AppSpec;
  tip: string;
}

const VAGUE: { re: RegExp; tip: string }[] = [
  { re: /\b(fast|quick|quickly|snappy|responsive|performant)\b/i, tip: "Say how fast, as something you can time: \"opens in under 2 seconds\"." },
  { re: /\b(simple|easy|intuitive|user[- ]friendly|straightforward)\b/i, tip: "Say who should manage what without help: \"a first-time user adds a project without reading anything\"." },
  { re: /\b(modern|clean|sleek|beautiful|nice|pretty|polished|minimal(?:ist)?)\b/i, tip: "Name a reference that looks right, and what about it: \"like Linear's lists: dense and calm\"." },
  { re: /\b(secure|safe|private)\b/i, tip: "Say what must never happen: \"no data leaves the device\", \"only the owner can delete\"." },
  { re: /\b(scalable|scale|robust|reliable)\b/i, tip: "Give a number: how many users, items or files it must handle." },
  { re: /\b(etc|and so on|and more|stuff|things)\b\.?/i, tip: "List them. The AI fills an open list with its own guesses." },
  { re: /\b(some|several|many|lots of|a few)\b/i, tip: "Give a number, or list them." },
  { re: /\b(seamless(?:ly)?|smart|smooth(?:ly)?|powerful|flexible)\b/i, tip: "Describe what the person sees or does, step by step." },
];

const CLEAR_FIELDS: (keyof AppSpec)[] = ["pitch", "experience", "must", "should", "constraints", "done"];

/** Words that each reader takes differently, so the AI would have to guess what's meant. One note per word and field. */
export function vagueWords(spec: AppSpec): Vague[] {
  const out: Vague[] = [];
  for (const field of CLEAR_FIELDS) {
    const text = field === "must" ? musts(spec).map((m) => m.text).join("\n") : spec[field];
    const seen = new Set<string>();
    for (const { re, tip } of VAGUE) {
      const m = text.match(re);
      const word = m?.[1]?.toLowerCase();
      if (word && !seen.has(word)) {
        seen.add(word);
        out.push({ word, field, tip });
      }
    }
  }
  return out;
}

export const FIELD_LABEL: Record<keyof AppSpec, string> = {
  name: "Name",
  pitch: "What it does",
  problem: "The problem",
  audience: "Who it's for",
  experience: "How it should feel",
  flow: "User flow",
  platform: "Where it runs",
  stack: "Technology",
  must: "Must have",
  should: "Should have",
  later: "Later",
  screens: "Screens",
  entities: "Data it stores",
  design: "Design direction",
  references: "References",
  questions: "Open questions",
  constraints: "Constraints",
  outOfScope: "Out of scope",
  done: "Done means",
  baseRepo: "Starting repository",
};

export function specMarkdown(spec: AppSpec, chosen: string[]): string {
  const screens = pairs(spec.screens);
  const entities = pairs(spec.entities);
  const vague = vagueWords(spec);
  return `# ${spec.name.trim() || "App"}: specification

${orUndecided(spec.pitch)}

## The problem

${orUndecided(spec.problem)}

## Who it's for

${orUndecided(spec.audience)}
${spec.experience.trim() ? `
## How it should feel

${spec.experience.trim()}
` : ""}${lines(spec.flow).length ? `
## Intended user flow

${lines(spec.flow).map((l, n) => `${n + 1}. ${l}`).join("\n")}
` : ""}
## Where it runs

${orUndecided(spec.platform)}

## Technology

${spec.stack.trim() || "_Not decided. Recommend something with reasons, and wait for an OK._"}
${spec.baseRepo.trim() ? `
## Starting point

Build on ${spec.baseRepo.trim()} rather than starting from nothing. See "Start from this repository" in CLAUDE.md.
` : ""}
## Features

### Must have (non-negotiable)

${musts(spec).length ? musts(spec).map((m) => `- ${m.text}\n  - Check: ${m.check || "_not decided. Say how you'd show it works, and wait for an OK._"}`).join("\n") : UNDECIDED}

### Should have (preferences)

${lines(spec.should).length ? bullets(lines(spec.should)) : NONE_YET}

### Later (don't build yet)

${lines(spec.later).length ? bullets(lines(spec.later)) : NONE_YET}

## Screens

${screens.length ? screens.map((s) => `- **${s.name}**${s.detail ? `: ${s.detail}` : ""}`).join("\n") : UNDECIDED}

## Data

${entities.length ? entities.map((e) => `- **${e.name}**${e.detail ? `: ${e.detail}` : ""}`).join("\n") : UNDECIDED}

## Constraints

${spec.constraints.trim() || NONE_YET}
${pairs(spec.references).length ? `\n## References, and what matters about each\n\n${pairs(spec.references).map((r) => `- **${r.name}**${r.detail ? `: ${r.detail}` : ""}`).join("\n")}\n` : ""}${lines(spec.questions).length ? `\n## Open questions (ask, don't decide)\n\n${bullets(lines(spec.questions))}\n` : ""}

## Out of scope

${spec.outOfScope.trim() || NONE_YET}

## Done means

${orUndecided(spec.done)}
${chosen.length ? `\n## Decisions already made\n\n${bullets(chosen)}\n` : ""}${vague.length ? `\n## Words to pin down\n\nThese can be read more than one way. Before relying on one, say what you take it to mean and check with me.\n\n${vague.map((v) => `- "${v.word}" in ${FIELD_LABEL[v.field]}`).join("\n")}\n` : ""}`;
}

/** Only what's actually on the boards. Colours aren't invented, and an empty list says so. */
export function designMarkdown(spec: AppSpec, boards: { name: string; items: BoardItem[] }[]): string {
  const palettes = boards.flatMap((b) =>
    b.items
      .filter((i) => i.kind === "palette" && i.data.colors?.length)
      .map((i) => `- ${b.name}${i.data.caption ? `, from ${i.data.caption}` : ""}: ${i.data.colors!.join(", ")}`),
  );
  const tokens = paletteTokensMarkdown(
    boards.flatMap((b) => b.items.filter((i) => i.kind === "palette" && i.data.colors?.length).map((i) => ({ name: i.data.caption || `${b.name} palette`, colours: i.data.colors! }))),
  );
  return `# Design direction

${spec.design.trim() || "_No direction written. Look at the boards, and propose one before styling anything._"}

## Palettes from the boards

${palettes.length ? palettes.join("\n") : "_None saved._"}
${tokens ? `\n${tokens}` : ""}`;
}

export interface BuildPrompt {
  file: string;
  title: string;
  body: string;
  /** Why this step is its own prompt, for someone new to building with AI. Shown in the app, not sent. */
  why: string;
}

/** A run of prompts to paste one at a time, each small enough to finish and check. */
export function buildPrompts(spec: AppSpec): BuildPrompt[] {
  const app = spec.name.trim() || "the app";
  const stack = spec.stack.trim() ? `Use ${spec.stack.trim()}.` : "No technology has been chosen. Recommend one with your reasons, and wait for my OK.";
  const out: Omit<BuildPrompt, "file">[] = [];
  out.push({
    title: "Start here",
    why: "The AI says back what it thinks you want before writing anything. A misunderstanding costs one reply here, not a rebuild later.",
    body: `We're building ${app}. Read CLAUDE.md, then app/SPEC.md and app/DESIGN.md, then the rest of this folder in the order CLAUDE.md gives.

Don't write any code yet. Reply with:
1. What you think we're building, in a few sentences.
2. Anything marked "Not decided", and any contradiction you found, as questions for me.
3. Your build plan, in small steps I can check one at a time.`,
  });
  out.push({
    title: "Set up the project",
    why: "An empty app that runs, and a way to test it, so every later step can be checked the moment it's done.",
    body: `Set up the project for ${app}. ${stack}

Target: ${spec.platform.trim() || "not decided, so ask me"}.${spec.constraints.trim() ? `\n\nConstraints:\n${spec.constraints.trim()}` : ""}

Get an empty app running, add a test command, and tell me exactly how to run both. Stop there.`,
  });
  const entities = pairs(spec.entities);
  if (entities.length) {
    out.push({
      title: "Build the data model",
      why: "What the app keeps track of comes first: screens built on a settled data model don't need redoing.",
      body: `Build the data model for ${app}, with tests:

${entities.map((e) => `- ${e.name}${e.detail ? `: ${e.detail}` : ""}`).join("\n")}

Use project.json and Decisions/ for real example values where they fit, and don't invent any. Tell me about anything the screens will need that isn't listed.`,
    });
  }
  for (const s of pairs(spec.screens)) {
    out.push({
      title: `Screen - ${s.name}`,
      why: "One screen at a time, so you can look at each and say what's off while it's still small to fix.",
      body: `Build the ${s.name} screen.${s.detail ? ` It's for: ${s.detail}.` : ""}

Follow app/DESIGN.md. Cover the empty, loading and error states as well as the usual one. Tell me how to see it running, then stop.`,
    });
  }
  for (const m of musts(spec)) {
    const check = m.check
      ? `It's done when: ${m.check}\nShow me that check passing, or say plainly that it doesn't.`
      : "No check has been set for this one, so tell me how you'll show it works before you start.";
    out.push({
      title: `Feature - ${m.text}`,
      why: m.check ? "Your check is in the prompt, so the AI has to show it passing rather than say it works." : "No check yet, so the AI is asked how it will prove this works before it starts.",
      body: `Build this must-have feature: ${m.text}

${check}

Check it against app/SPEC.md and any matching requirement in Decisions/. Add tests that would fail without it. Tell me what you tested and what you didn't.`,
    });
  }
  if (lines(spec.should).length) {
    out.push({
      title: "Should-have features",
      why: "Nice-to-haves wait until the essentials work, so they never hold the essentials up.",
      body: `The must-haves are done. Build these, one at a time, and check with me between them:

${bullets(lines(spec.should))}${lines(spec.later).length ? `\n\nDon't start these yet:\n${bullets(lines(spec.later))}` : ""}`,
    });
  }
  out.push({
    title: "Check it against the spec",
    why: "A list of what works and what doesn't, before any fixing, so you decide what matters.",
    body: `Check ${app} against app/SPEC.md, line by line, by running it.

${spec.done.trim() ? `Done means:\n${spec.done.trim()}\n\n` : ""}Report each item as working, not working or not checked, with what you did to find out. Include accessibility and any credit a source needs (Sources/ lists them). Don't fix anything until I've seen the list.`,
  });
  out.push({
    title: "A small change, any time later",
    why: "Reuse this for every tweak after the build. The AI reads only what the change touches, so it stays quick and cheap and doesn't redo what already works.",
    body: `Make one small change to ${app}: [describe what you want different, and where you see it]

- Change only what this needs. Don't rewrite, rename or tidy anything else.
- Read only the files this touches. Say which ones before you start.
- If it would break something in app/SPEC.md, or needs a decision, stop and ask.
- When it's done, tell me how to see the change, and what you checked still works.`,
  });
  return out.map((p, i) => ({ ...p, file: `prompts/${String(i).padStart(2, "0")} ${safeFileName(p.title)}.md` }));
}
