# Decisions

## D1. Offline storage (approved)

All data stays in a local file; no network calls. Notes live in `notes.json` next to the program. Nothing in
this project may use `http`, `https`, `fetch`, `net` or `axios`, and there are no dependencies.
