# Bench: comparing a build with and without Daiku

This is a procedure and a small harness. It makes no API calls and ships no results. `runs.csv` starts empty
on purpose: nothing here is a measured saving until you record real runs.

## Protocol

1. **Same starting point.** Copy `fixture/` to a fresh folder per run, at the same revision (`git init` and
   commit it once, then reset between runs).
2. **Same request.** Give the agent `feature-request.md`, word for word.
3. **Same model configuration.** Same model, same settings (thinking, effort, tools), same session setup.
   Write them down once and do not change them between arms.
4. **Same acceptance check.** `node bench/acceptance.mjs <folder>` runs the fixture's tests and fails if any
   source file mentions http, https, fetch, net or axios (the approved offline-storage decision in
   `fixture/DECISIONS.md`).
5. **Two arms.** `baseline`: the agent gets the request and the fixture alone. `daiku`: the agent also gets a
   handoff pack from Daiku containing the decision. Alternate the order of runs so neither arm always goes first.
6. **Record every run, failures included.** A run that fails acceptance and is corrected is one run with its
   correction rows, or a rejected run followed by another. Never drop a bad run.
7. **Compare usage through acceptance.** Total tokens for preparation (including building the pack),
   implementation and every correction, until the acceptance check passes. Do not infer savings from prompt or
   pack size, and do not extrapolate to a full build.

## Recording usage

- In Daiku, open Usage. Add an entry by hand, or choose "Import usage file" with the provider's usage output
  (Anthropic or OpenAI usage objects, JSONL, a Claude Code transcript, or CSV). Mark each run's outcome
  accepted or rejected, and flag retries. A count you do not have stays empty (unknown).
- For the comparison script, add the same numbers to `runs.csv`, one row per call:

  `run_id,arm,accepted,stage,input,output,cache_read,cache_write,model,notes`

  `arm` is `daiku` or `baseline`. `accepted` is `yes` or `no` on at least one row of each run. Leave a count
  empty when unknown; such rows are left out and reported.

## Results

```
node bench/acceptance.mjs            # the unmodified fixture passes
node bench/compare.mjs               # per-arm totals, failures, acceptance rate
```

`compare.mjs` prints per-arm run counts, tokens across all runs (failures included), mean per accepted run and
the acceptance rate. It refuses to state a saving unless both arms have at least 3 accepted runs. Even then,
publish the individual runs with the figure: with this few runs the spread matters more than the mean.

To export from Daiku, use the app's data export, or copy the Usage table; keep `runs.csv` with the results.
