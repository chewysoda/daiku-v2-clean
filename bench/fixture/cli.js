#!/usr/bin/env node
// Usage: node cli.js add "text" | list | remove <id>
const { load, save, addNote, listNotes, removeNote } = require("./notes");

function run(argv, file) {
  const [cmd, ...rest] = argv;
  const notes = load(file);
  if (cmd === "add") {
    const text = rest.join(" ").trim();
    if (!text) return { code: 1, out: "Nothing to add." };
    const r = addNote(notes, text);
    save(r.notes, file);
    return { code: 0, out: `Added ${r.note.id}.` };
  }
  if (cmd === "list") return { code: 0, out: listNotes(notes).join("\n") };
  if (cmd === "remove") {
    const id = Number(rest[0]);
    if (!notes.some((n) => n.id === id)) return { code: 1, out: "No such note." };
    save(removeNote(notes, id), file);
    return { code: 0, out: `Removed ${id}.` };
  }
  return { code: 1, out: "Usage: add <text> | list | remove <id>" };
}

module.exports = { run };

if (require.main === module) {
  const r = run(process.argv.slice(2));
  console.log(r.out);
  process.exit(r.code);
}
