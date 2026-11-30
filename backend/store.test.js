const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createStore } = require("./store");

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "todos-")), "sub", "todos.json");
const todo = (title) => ({ title, done: false, dueDate: null });

function blockFile(file) {
  fs.rmSync(file, { force: true });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.mkdirSync(file);
}

test("todos survive a restart", () => {
  const file = tmpFile();
  const first = createStore(file);
  first.create(todo("a"));
  const b = first.create(todo("b"));
  first.update(b.id, { done: true });

  const second = createStore(file);
  assert.deepEqual(second.list().map((t) => [t.title, t.done]), [["a", false], ["b", true]]);
  assert.equal(second.create(todo("c")).id, 3);
});

test("deleting the highest ID does not reuse it after a restart", () => {
  const file = tmpFile();
  const first = createStore(file);
  const a = first.create(todo("a"));
  const b = first.create(todo("b"));
  first.remove(b.id);
  const second = createStore(file);
  assert.deepEqual(second.list(), [a]);
  assert.equal(second.create(todo("c")).id, 3);
});

test("a missing file starts empty and is not created until a mutation", () => {
  const file = tmpFile();
  assert.deepEqual(createStore(file).list(), []);
  assert.equal(fs.existsSync(file), false);
});

test("without a file the store is in memory", () => {
  const store = createStore();
  store.create(todo("a"));
  assert.equal(store.list().length, 1);
});

test("invalid JSON stops startup with a readable error and leaves the file alone", () => {
  const file = tmpFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "{nope");
  assert.throws(() => createStore(file), /Invalid todo data file/);
  assert.equal(fs.readFileSync(file, "utf8"), "{nope");
});

test("invalid persisted IDs stop startup without changing the file", () => {
  const file = tmpFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const data of [
    [{ title: "missing id" }],
    [{ id: 1, ...todo("a") }, { id: 1, ...todo("b") }],
    [{ id: 0, ...todo("a") }],
    [{ id: Number.MAX_SAFE_INTEGER + 1, ...todo("a") }],
    { nextId: 1, todos: [{ id: 1, ...todo("a") }] },
    { todos: [] },
  ]) {
    const contents = JSON.stringify(data);
    fs.writeFileSync(file, contents);
    assert.throws(() => createStore(file), /Invalid todo data file/);
    assert.equal(fs.readFileSync(file, "utf8"), contents);
  }
});

test("invalid persisted fields stop startup without changing the file", () => {
  const file = tmpFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const item of [
    { id: 1 },
    { id: 1, title: "", done: false },
    { id: 1, title: "   ", done: false },
    { id: 1, title: 42, done: false },
    { id: 1, title: "valid" },
    { id: 1, title: "valid", done: "false" },
  ]) {
    for (const data of [[item], { nextId: 2, todos: [item] }]) {
      const contents = JSON.stringify(data);
      fs.writeFileSync(file, contents);
      assert.throws(() => createStore(file), /Invalid todo data file/);
      assert.equal(fs.readFileSync(file, "utf8"), contents);
    }
  }
});

test("legacy array files still load", () => {
  const file = tmpFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify([{ id: 4, title: "old", done: false }]));
  const store = createStore(file);
  assert.equal(store.create(todo("new")).id, 5);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), {
    nextId: 6,
    todos: [
      { id: 4, title: "old", done: false },
      { id: 5, title: "new", done: false, dueDate: null },
    ],
  });
});

test("failed creates leave state and the next ID unchanged", () => {
  const file = tmpFile();
  const store = createStore(file);
  blockFile(file);
  assert.throws(() => store.create(todo("rejected")), /Todo persistence failed/);
  assert.deepEqual(store.list(), []);
  fs.rmSync(file, { recursive: true });
  assert.equal(store.create(todo("accepted")).id, 1);
  assert.deepEqual(createStore(file).list().map((item) => item.title), ["accepted"]);
});

test("failed updates leave the todo unchanged", () => {
  const file = tmpFile();
  const store = createStore(file);
  const item = store.create(todo("keep"));
  blockFile(file);
  assert.throws(() => store.update(item.id, { done: true }), /Todo persistence failed/);
  assert.equal(store.get(item.id).done, false);
  fs.rmSync(file, { recursive: true });
  store.create(todo("next"));
  assert.equal(createStore(file).get(item.id).done, false);
});

test("failed removals leave the todo available", () => {
  const file = tmpFile();
  const store = createStore(file);
  const item = store.create(todo("keep"));
  blockFile(file);
  assert.throws(() => store.remove(item.id), /Todo persistence failed/);
  assert.deepEqual(store.list(), [item]);
  fs.rmSync(file, { recursive: true });
  store.create(todo("next"));
  assert.deepEqual(createStore(file).list().map((saved) => saved.title), ["keep", "next"]);
});
