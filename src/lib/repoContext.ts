/**
 * Repository context for a task: which files probably matter (by their names, no model involved) and
 * the REPO.md section that carries a few excerpts. Pure.
 */
import type { RepoInfo } from "./platform";

const STOP = new Set(["the", "and", "for", "with", "that", "this", "from", "into", "when", "then", "should", "must", "can", "add", "make", "new", "use", "its", "are", "not", "all", "any", "has", "have", "will", "user", "page"]);

const stem = (w: string) => (w.length > 4 && w.endsWith("ies") ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

/** Lower-case words of three or more letters, split on punctuation and camelCase, with filler left out. */
export function words(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !STOP.has(w))
    .map(stem);
}

export interface RankedPath {
  path: string;
  score: number;
}

/** Files whose path segments share words with the task text, best first. Files sharing none are left out. */
export function relevantPaths(files: { path: string }[], queryText: string, limit: number): RankedPath[] {
  const query = new Set(words(queryText));
  if (!query.size || limit <= 0) return [];
  const ranked: RankedPath[] = [];
  for (const f of files) {
    const segments = f.path.split("/");
    let score = 0;
    segments.forEach((seg, i) => {
      const hit = new Set(words(seg).filter((w) => query.has(w)));
      score += hit.size * (i === segments.length - 1 ? 2 : 1);
    });
    if (score > 0) ranked.push({ path: f.path, score });
  }
  return ranked.sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.path.localeCompare(b.path)).slice(0, limit);
}

export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

const lineCount = (text: string) => (text === "" ? 0 : text.replace(/\n$/, "").split("\n").length);

/** A fence longer than any run of backticks inside, so an excerpt can't close it early. */
function fenceFor(text: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((m) => m.length));
  return "`".repeat(longest + 1);
}

export type RepoSummary = Pick<RepoInfo, "revision" | "branch" | "conventions">;

export function repoMarkdown(info: RepoSummary, excerpts: { path: string; text: string }[]): string {
  const c = info.conventions;
  const out: string[] = [
    "## Repository",
    "",
    `> The excerpts below were read from the local repository and leave this machine with this file. Daiku left out dependencies, build output, secrets and binaries.`,
    "",
    `- Revision: ${info.revision ?? "not a git repository, or none found"}`,
    `- Branch: ${info.branch ?? "none (detached or no git)"}`,
    `- Scripts in package.json: ${c.package_scripts.length ? c.package_scripts.join(", ") : "none"}`,
    `- README: ${c.has_readme ? "yes" : "no"}; tests: ${c.has_tests ? "present" : "none found"}`,
    `- Main languages (by file count): ${c.languages.length ? c.languages.map((l) => `${l.ext} (${l.files})`).join(", ") : "unknown"}`,
    "",
    "### Selected paths",
    "",
    ...(excerpts.length ? excerpts.map((e) => `- ${e.path}`) : ["- none selected"]),
  ];
  for (const e of excerpts) {
    const fence = fenceFor(e.text);
    out.push("", `### ${e.path} (${lineCount(e.text)} lines)`, "", `${fence}`, e.text.replace(/\n$/, ""), fence);
  }
  return `${out.join("\n")}\n`;
}
