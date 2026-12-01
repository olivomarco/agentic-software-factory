const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createFileStore } = require("./store");

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "todos-")), "todos.json");

test("file store keeps todos and ids across restarts", () => {
  const file = tmpFile();
  const a = createFileStore(file);
  a.create({ title: "one", done: false, dueDate: null });
  const two = a.create({ title: "two", done: false, dueDate: null });
  a.update(two.id, { done: true });
  a.remove(1);

  const b = createFileStore(file);
  assert.deepEqual(b.list(), [{ id: 2, title: "two", done: true, dueDate: null }]);
  assert.equal(b.create({ title: "three" }).id, 3);
});

test("file store starts empty when the file is missing or corrupt", () => {
  const file = tmpFile();
  assert.deepEqual(createFileStore(file).list(), []);
  fs.writeFileSync(file, "{nope");
  assert.deepEqual(createFileStore(file).list(), []);
});
