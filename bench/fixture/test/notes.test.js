const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { addNote, listNotes, removeNote } = require("../notes");
const { run } = require("../cli");

test("adds and lists notes", () => {
  const { notes } = addNote([], "buy milk");
  assert.deepStrictEqual(listNotes(notes), ["1: buy milk"]);
});

test("ids keep increasing after a removal", () => {
  let notes = addNote([], "a").notes;
  notes = addNote(notes, "b").notes;
  notes = removeNote(notes, 2);
  assert.strictEqual(addNote(notes, "c").note.id, 2);
});

test("cli stores notes in the given local file", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "notes-")), "n.json");
  assert.strictEqual(run(["add", "hello", "world"], file).code, 0);
  assert.strictEqual(run(["list"], file).out, "1: hello world");
  assert.strictEqual(run(["remove", "9"], file).code, 1);
  assert.strictEqual(run(["remove", "1"], file).code, 0);
  assert.strictEqual(run(["list"], file).out, "");
});
