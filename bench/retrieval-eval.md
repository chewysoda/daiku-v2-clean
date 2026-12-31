# Retrieval evaluation

What it checks: local, offline retrieval over approved material (`src/lib/retrieval.ts`). No network, no model, no cost.

Fixture (`src/lib/retrieval.eval.test.ts`): an ESP32 sensor-node project with 7 library items (one without a credit, so not approved), 2 claims,
2 notes and 3 decisions (one approved essential "store data offline", one proposed, one superseded), plus distractors (logo ideas, school call, provisioning idea).
Six queries, each with the evidence ids that must come back and the constraint ids that must be retrieved.

## Rerun

```
npx vitest run src/lib/retrieval.eval.test.ts --silent=false
```

`--silent=false` is needed here to see the printed table (the console is silenced by default in this setup). The test also asserts the thresholds below.

## Metrics

- recall: share of the required evidence ids found among the results shown (top 5 per source, plus constraints).
- constraint: the approved essential decision that applies was retrieved.
- citations: each shown result has a citation, and its snippet is a substring of the cited item's own text.
- tokens / irrelevant: size of the snippets shown (characters / 4), and the share that belongs to results that were not required.

## Numbers from the run on 2026-11-29

```
query                                                recall  constraint  citations tokens   irrelevant
How long will the battery last in deep sleep?        100%    n/a         ok        85       0%
Which pins can read analog sensors while Wi-Fi is on? 100%   n/a         ok        96       45%
How should the node store its sensor readings?       100%    yes         ok        174      53%
Which sensor measures temperature and humidity over I2C? 100% n/a        ok        32       0%
What enclosure rating is needed outdoors in rain?    100%    n/a         ok        25       0%
Can the node send readings to the cloud?             n/a     yes         ok        179      76%
mean recall 100% | irrelevant tokens 271/591 (46%) | top-k 5
```

Asserted: recall 100% on every query, the offline-storage constraint retrieved for both queries that touch it, every citation matching its snippet,
no proposed or superseded decision and no uncredited item ever returned, irrelevant tokens at most 55%.

## Reading the numbers

- Irrelevant tokens are high because the question words are generic ("node", "readings") and keyword ranking lets weak matches through. The last query has
  no required evidence beyond the constraint, so everything else counts as irrelevant. Query 2 also pulls in the offline-storage constraint because its text
  mentions Wi-Fi.
- The fixture is small and written by the same person who wrote the ranker. It shows the pipeline works and guards against regressions; it is not a claim
  about real libraries. Add queries from your own project before relying on it.
- The cutoff (35% of the best score) was chosen by trying 0.35, 0.5 and 0.6 on this fixture: higher cutoffs dropped required evidence (recall fell to 67%).
