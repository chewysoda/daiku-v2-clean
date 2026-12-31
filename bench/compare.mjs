// Compares the two arms in runs.csv. Usage: node bench/compare.mjs [runs.csv]
// One row per recorded call. Columns: run_id,arm,accepted,stage,input,output,cache_read,cache_write,model,notes
//   arm: "daiku" or "baseline". accepted: yes/no, set on the run's final row (any row of the run is enough).
// Tokens counted per row = input + output + cache_read + cache_write (Anthropic semantics, cache separate).
// For OpenAI-style counts, where input already includes cached tokens, leave cache_read empty.
// An empty count is unknown and its row is left out of the totals, and reported.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const file = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "runs.csv");
const MIN_ACCEPTED = 3;

function csv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

const [head = [], ...body] = csv(readFileSync(file, "utf8").replace(/^﻿/, ""));
const col = Object.fromEntries(head.map((h, i) => [h.trim().toLowerCase(), i]));
for (const need of ["run_id", "arm", "accepted"]) {
  if (!(need in col)) { console.error(`runs.csv needs a "${need}" column.`); process.exit(1); }
}
const get = (r, k) => (k in col ? (r[col[k]] ?? "").trim() : "");
const count = (s) => (s === "" || !Number.isFinite(Number(s)) || Number(s) < 0 ? null : Number(s));

const arms = new Map();
for (const r of body) {
  const arm = get(r, "arm").toLowerCase();
  const id = get(r, "run_id");
  if (!arm || !id) continue;
  const a = arms.get(arm) ?? { runs: new Map(), unknownRows: 0 };
  arms.set(arm, a);
  const run = a.runs.get(id) ?? { tokens: 0, accepted: false, rejected: false };
  a.runs.set(id, run);
  const accepted = get(r, "accepted").toLowerCase();
  if (/^(yes|true|1|accepted)$/.test(accepted)) run.accepted = true;
  else if (/^(no|false|0|rejected)$/.test(accepted)) run.rejected = true;
  const input = count(get(r, "input")), output = count(get(r, "output"));
  if (input === null || output === null) { a.unknownRows++; continue; }
  run.tokens += input + output + (count(get(r, "cache_read")) ?? 0) + (count(get(r, "cache_write")) ?? 0);
}

if (arms.size === 0) {
  console.log("No runs recorded yet. Nothing to compare, and no saving is claimed.");
  process.exit(0);
}

const summary = {};
for (const [arm, a] of arms) {
  const runs = [...a.runs.values()];
  const accepted = runs.filter((r) => r.accepted);
  const failed = runs.filter((r) => !r.accepted);
  summary[arm] = {
    runs: runs.length,
    accepted: accepted.length,
    failed: failed.length,
    rate: runs.length ? accepted.length / runs.length : 0,
    total: runs.reduce((t, r) => t + r.tokens, 0),
    acceptedMean: accepted.length ? accepted.reduce((t, r) => t + r.tokens, 0) / accepted.length : null,
    unknownRows: a.unknownRows,
  };
  // Failed runs stay in "total", so a corrected run's cost counts toward acceptance.
}

for (const [arm, s] of Object.entries(summary)) {
  console.log(`${arm}: ${s.runs} runs, ${s.accepted} accepted, ${s.failed} failed or not accepted (acceptance rate ${(s.rate * 100).toFixed(0)}%)`);
  console.log(`  tokens across all runs, failures included: ${s.total.toLocaleString("en-US")}`);
  console.log(`  mean tokens per accepted run: ${s.acceptedMean === null ? "n/a" : Math.round(s.acceptedMean).toLocaleString("en-US")}`);
  if (s.unknownRows) console.log(`  ${s.unknownRows} rows had unknown counts and are left out of the totals`);
}

const d = summary.daiku, b = summary.baseline;
if (!d || !b || d.accepted < MIN_ACCEPTED || b.accepted < MIN_ACCEPTED) {
  console.log(`No saving is stated: each arm needs at least ${MIN_ACCEPTED} accepted runs (daiku ${d?.accepted ?? 0}, baseline ${b?.accepted ?? 0}).`);
  process.exit(0);
}
const diff = b.acceptedMean - d.acceptedMean;
console.log(`Mean tokens per accepted run: baseline ${Math.round(b.acceptedMean)}, daiku ${Math.round(d.acceptedMean)}; difference ${Math.round(diff)} (${((diff / b.acceptedMean) * 100).toFixed(1)}% ${diff >= 0 ? "less" : "more"} with Daiku).`);
console.log("Small samples vary a lot. Report the individual runs, not only this mean.");
