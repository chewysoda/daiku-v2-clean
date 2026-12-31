// A tiny notes store. All data stays in one local JSON file.
const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_FILE = path.join(__dirname, "notes.json");

function load(file = DEFAULT_FILE) {
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function save(notes, file = DEFAULT_FILE) {
  fs.writeFileSync(file, JSON.stringify(notes, null, 2));
}

function addNote(notes, text) {
  const id = notes.reduce((max, n) => Math.max(max, n.id), 0) + 1;
  const note = { id, text };
  return { notes: [...notes, note], note };
}

function listNotes(notes) {
  return notes.map((n) => `${n.id}: ${n.text}`);
}

function removeNote(notes, id) {
  return notes.filter((n) => n.id !== id);
}

module.exports = { DEFAULT_FILE, load, save, addNote, listNotes, removeNote };
