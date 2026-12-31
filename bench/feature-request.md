# Feature request

Add tagging and a search-by-tag command.

- `add "text" --tag work --tag home` stores the tags with the note.
- `tag <id> <tag>` adds a tag to an existing note.
- `search --tag work` lists the notes that carry that tag.
- Existing notes without tags keep working.
- The offline-storage decision in `fixture/DECISIONS.md` still applies.
