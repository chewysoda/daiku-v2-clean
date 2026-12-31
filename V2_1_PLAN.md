# Daiku v2.1 — implementation plan and checklist

Source: `Downloads/daiku v2 clean` (left untouched). This folder is a copy made 2026-11-29, without
node_modules, dist, src-tauri/target and test-results. Baseline on the copy: `tsc` clean, `eslint` clean,
`vitest` 49 files / 667 tests passing.

## Stack, as found

Tauri 2 + Rust, React 19 + TypeScript, zustand store (`src/data/store.ts`), SQLite through
`tauri-plugin-sql` (`sqlite:daiku.db`), or `MemoryRepo` (localStorage key `daiku-preview-db`) in a plain browser.
Settings are rows in the `settings` table, surfaced as `config` in the store. Typed JSON objects live in
`records` (type + data), so new kinds of record need **no schema migration**.

Data locations for identifier `com.daiku.app` (v2's): database and settings in the app config dir
(`%APPDATA%\com.daiku.app\daiku.db`), appearance in the app data dir, maths model in the local app data dir,
webview storage in `%LOCALAPPDATA%\com.daiku.app`. The library folder is a user setting (`library_dir`).
A second source folder with the same identifier opens **the same database** and is also caught by the
single-instance plugin. v2.1 keeps `com.daiku.app` for real installs, so upgrades keep data, and uses
`src-tauri/tauri.isolated.conf.json` (identifier `com.daiku.app.v21-dev`) for development and verification.

## Flow as traced (capture → research → decision → pack → export)

- Capture: Explore → `CaptureTray.tsx` → `native.saveUrl/storeSnip` → `putAsset`. Partial failures closed
  the tray, quotes were re-saved on every attempt, and new and existing items were counted together.
- Research: Library (`Library.tsx`, `q`/`colour`/`human`/`credited` in the URL, kind in component state),
  Reader panel opened with `?read=` (`ReaderPanel.tsx`), which **replaced the whole query** on open and close.
- Decision: Lab matrices (`decisions`, `concepts`, `criteria`, `scores`) and `decision_log` records.
- Pack: shelf of packs (`lib/packs.ts`, `features/pack/packShelf.ts`). The live settings `pack_plan`,
  `claude_brief`, `pack_review`, `pack_sent` and `pack_sends` hold the current pack. Brief = `PackPlan.app`
  (AppSpec: pitch, problem, must with `=>` checks, constraints, outOfScope, questions, done).
- Export: `SendToClaude.tsx` (board/decision) and Handoff (`Pack.tsx`), both through `handOff.ts`
  `savePack`/`copyPack`. These returned nothing and recorded a "send" (`pack_sent`) on any success, so the
  dialog could not tell cancel from success, and the diff baseline advanced on every export.

## Decisions (Opus)

1. Export results: `savePack`/`copyPack` return `{ status: "done" | "cancelled" | "failed", ... }`. Only "done"
   records anything. The dialog closes only on "done".
2. New records (no migration): `build_decision`, `build_task`, `conversation`, `handoff_export`, `handback`,
   `usage_entry`. Repository path lives on `ProjectData.repo_path` (optional field, old rows unaffected).
3. Decisions: `build_decision` has status proposed | approved | superseded, `basis` evidence | assumption |
   preference, `why`, `evidence_ids`, optional `lab_decision_id` (reuses a Lab decision and its log) and
   `superseded_by`. A preference needs no citation.
4. Continuity (`src/lib/continuity.ts`, pure and tested): a conversation belongs to one project + pack. An
   export is "exported" when copy/save succeeds. It becomes the baseline only when the person marks it
   shared/received or picks it as the baseline. Cancelled, failed and draft exports never move it. Edited text
   records only the items whose blocks survive unchanged. Legacy `pack_sent` stays the per-pack diff for the
   old flow; legacy history has no conversation, so it starts a fresh handoff.
5. A change-only handoff always restates the task goal and approved essential constraints, lists added,
   changed and removed items, and lists **withdrawn** (superseded) decisions explicitly.
6. Usage: measured and estimated entries are kept apart. Totals are input + output (+ cache write/read shown
   separately). Reasoning tokens are counted only when the provider reports them outside output. Cost is
   separate from tokens. Missing usage is "unknown", never 0.
7. No claim of savings without measured runs (see `bench/`).

## Checklist (status 2026-11-29)

Phase 1: done
- [x] 1 Export dialog: labels, title, CLAUDE.md note, separate busy states, typed results (done | cancelled | failed); records only on done
- [x] 2 Pack rename bound to the pack's id and cancelled on switch; tray shows the pack and its project; "Create pack for X" only when another project's pack is collecting; "View all N items"
- [x] 3 Capture reports new, already present and failed separately; Retry failed; no duplicates; Select all + Clear
- [x] 4 Reader adds and removes only `read`; focus returns; preview loading/ready/error; Clear filters keeps the search; palette uses a combobox/listbox with the active option scrolled into view

Phase 2: done (UI not driven by automation; see gaps)
- [x] 5 Brief "More detail" (flow, hard constraints, exclusions, open questions); build decisions (proposed/approved/superseded, basis, why, evidence, Lab link); DECISIONS.md splits evidence, choices and assumptions; impact panel
- [x] 6 Tasks with prerequisites, order, cycle warning, decisions, excerpts, repo paths, pass conditions; per-row inclusion reason and size; conflict notice; outgoing-text preview
- [x] 7 Conversations (New / Continue); per-conversation baselines; withdrawn decisions; full refresh; exported vs shared; edited text records only intact blocks; legacy history never a baseline
- [x] 8 Repository link and local inspection (Rust, skip rules); REPO.md excerpts; handback format, paste/import, agent-reported vs verified; resume card on Home

Phase 3: done
- [x] 9 Usage ledger: manual and file import (Anthropic, OpenAI, JSONL, CSV), provider-aware de-duplication, unknown is never 0, estimates kept apart, cost apart, coverage badge
- [x] 10 `bench/` protocol, offline-constraint fixture, acceptance check and comparison script; runs.csv deliberately empty

Phase 4: done, partly unverified
- [x] 11 Import status and original file kept; optional MarkItDown CLI (not installed here: unverified); rule + optional Ollama labels with user correction; offline hybrid retrieval with a confirm-before-send step; retrieval eval

## Verification

- tsc, eslint (0 errors), vitest 63 files / 789 tests; cargo test --lib 22; `npm run build` web build OK.
- Playwright: 282 / 283. The one failure (looks-export "the browser can open what was converted") fails the same way on unmodified v2.
- Scenario A, C: e2e/v21.spec.ts. B: src/lib/captureBatch.test.ts. D: src/features/pack/conversationHandoff.test.ts and src/lib/continuity.test.ts. E: src/lib/handback.test.ts + the task status rule. F: src/data/v2Upgrade.test.ts against a dump of a disposable copy (DAIKU_V2_DUMP=...).
- Desktop: `npm run dev:isolated` launches with identifier com.daiku.app.v21-dev on a copy of the v2 database and library; the v2 database is not written.

Scenario F dump (run on a COPY of daiku.db, never the live file): see the Python snippet in the session notes, or export with any SQLite tool to `{ table: [[id, row], ...] }` with JSON columns parsed.
