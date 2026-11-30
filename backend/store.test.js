const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createStore } = require("./store");

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "todos-")), "sub", "todos.json");

test("todos survive a restart", () => {
  const file = tmpFile();
  const first = createStore(file);
  first.create({ title: "a", done: false, dueDate: null });
  const b = first.create({ title: "b", done: false, dueDate: null });
  first.update(b.id, { done: true });

  const second = createStore(file);
  assert.deepEqual(second.list().map((t) => [t.title, t.done]), [["a", false], ["b", true]]);
  assert.equal(second.create({ title: "c", done: false, dueDate: null }).id, 3);
});

test("removed todos stay removed after a restart", () => {
  const file = tmpFile();
  const first = createStore(file);
  const a = first.create({ title: "a", done: false, dueDate: null });
  first.remove(a.id);
  assert.deepEqual(createStore(file).list(), []);
});

test("without a file nothing is written", () => {
  const store = createStore();
  store.create({ title: "a", done: false, dueDate: null });
  assert.equal(store.list().length, 1);
});

test("a corrupt file stops startup", () => {
  const file = tmpFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "{nope");
  assert.throws(() => createStore(file));
});
