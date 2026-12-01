const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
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
  assert.equal(b.create({ title: "three", done: false, dueDate: null }).id, 3);
});

test("file store starts empty when the file is missing", () => {
  const file = tmpFile();
  assert.deepEqual(createFileStore(file).list(), []);
});

test("file store rejects corrupt and invalid snapshots without changing them", () => {
  const file = tmpFile();
  const todo = { id: 1, title: "one", done: false, dueDate: null };
  for (const data of [
    "{nope",
    JSON.stringify(null),
    JSON.stringify({ todos: [null], nextId: 2 }),
    JSON.stringify({ todos: [todo], nextId: 1 }),
    JSON.stringify({ todos: [todo, todo], nextId: 2 }),
    JSON.stringify({ todos: [{ ...todo, id: -1 }], nextId: 2 }),
    JSON.stringify({ todos: [{ ...todo, id: 1.5 }], nextId: 2 }),
    JSON.stringify({ todos: [{ ...todo, title: "" }], nextId: 2 }),
    JSON.stringify({ todos: [{ ...todo, done: "yes" }], nextId: 2 }),
    JSON.stringify({ todos: [{ ...todo, dueDate: "2026-02-30" }], nextId: 2 }),
    JSON.stringify({ todos: [], nextId: Number.MAX_SAFE_INTEGER + 1 }),
  ]) {
    fs.writeFileSync(file, data);
    assert.throws(() => createFileStore(file), /Could not read/);
    assert.equal(fs.readFileSync(file, "utf8"), data);
  }
});

test("invalid JSON stops server startup and leaves the file untouched", () => {
  const file = tmpFile();
  fs.writeFileSync(file, "{nope");
  const result = spawnSync(process.execPath, [path.join(__dirname, "server.js")], {
    env: { ...process.env, TODOS_FILE: file },
    encoding: "utf8",
    timeout: 2000,
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Could not read/);
  assert.equal(fs.readFileSync(file, "utf8"), "{nope");
});

test("file store does not allocate unsafe IDs", () => {
  const file = tmpFile();
  fs.writeFileSync(file, JSON.stringify({ todos: [], nextId: Number.MAX_SAFE_INTEGER }));
  const store = createFileStore(file);
  assert.throws(() => store.create({ title: "one", done: false, dueDate: null }), /IDs exhausted/);
  assert.deepEqual(store.list(), []);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).nextId, Number.MAX_SAFE_INTEGER);
});

for (const failure of ["write", "rename"]) {
  for (const mutation of ["create", "update", "remove"]) {
    test(`failed ${failure} leaves ${mutation} unchanged`, () => {
      const file = tmpFile();
      const store = createFileStore(file);
      const todo = store.create({ title: "one", done: false, dueDate: null });
      const before = structuredClone(store.list());
      const original = fs.readFileSync(file, "utf8");
      if (failure === "write") {
        fs.mkdirSync(`${file}.tmp`);
      } else {
        fs.unlinkSync(file);
        fs.mkdirSync(file);
      }
      assert.throws(() => {
        if (mutation === "create") store.create({ title: "two", done: false, dueDate: null });
        if (mutation === "update") store.update(todo.id, { done: true });
        if (mutation === "remove") store.remove(todo.id);
      });
      assert.deepEqual(store.list(), before);
      if (failure === "write") {
        assert.equal(fs.readFileSync(file, "utf8"), original);
        fs.rmdirSync(`${file}.tmp`);
      } else {
        fs.rmdirSync(file);
        fs.writeFileSync(file, original);
      }
      assert.equal(store.create({ title: "two", done: false, dueDate: null }).id, 2);
      assert.deepEqual(createFileStore(file).list(), store.list());
    });
  }
}
