const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createApp } = require("./app");
const { createFileStore, createMemoryStore } = require("./store");

let server;
let base;

before(async () => {
  server = createApp();
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://localhost:${server.address().port}`;
});

after(() => server.close());

const json = (method, path, body) =>
  fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

test("creates and lists todos", async () => {
  const created = await json("POST", "/api/todos", { title: "  Write tests " });
  assert.equal(created.status, 201);
  const todo = await created.json();
  assert.equal(todo.title, "Write tests");
  assert.equal(todo.done, false);

  const list = await (await json("GET", "/api/todos")).json();
  assert.ok(list.some((t) => t.id === todo.id));
});

test("rejects a todo without a title", async () => {
  const res = await json("POST", "/api/todos", { title: "   " });
  assert.equal(res.status, 400);
});

test("rejects malformed or null JSON bodies as client errors", async () => {
  for (const [body, error] of [["{", "Invalid JSON"], ["null", "Invalid request body"]]) {
    const res = await fetch(base + "/api/todos", { method: "POST", body });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error });
  }
});

test("toggles and deletes a todo", async () => {
  const todo = await (await json("POST", "/api/todos", { title: "Toggle me" })).json();

  const patched = await (await json("PATCH", `/api/todos/${todo.id}`, { done: true })).json();
  assert.equal(patched.done, true);

  assert.equal((await json("DELETE", `/api/todos/${todo.id}`)).status, 204);
  assert.equal((await json("DELETE", `/api/todos/${todo.id}`)).status, 404);
});

test("serves the frontend", async () => {
  const res = await fetch(base + "/");
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<title>Todo/);
});

test("due date is optional and defaults to null", async () => {
  const todo = await (await json("POST", "/api/todos", { title: "No date" })).json();
  assert.equal(todo.dueDate, null);
});

test("accepts a valid due date on create and patch, and can clear it", async () => {
  const created = await json("POST", "/api/todos", { title: "Dated", dueDate: " 2026-01-31 " });
  assert.equal(created.status, 201);
  const todo = await created.json();
  assert.equal(todo.dueDate, "2026-01-31");
  const patched = await (await json("PATCH", `/api/todos/${todo.id}`, { dueDate: " 2026-02-01 " })).json();
  assert.equal(patched.dueDate, "2026-02-01");
  const unchanged = await (await json("PATCH", `/api/todos/${todo.id}`, { done: true })).json();
  assert.equal(unchanged.dueDate, "2026-02-01");
  assert.equal(unchanged.done, true);
  const cleared = await (await json("PATCH", `/api/todos/${todo.id}`, { dueDate: null })).json();
  assert.equal(cleared.dueDate, null);
});

test("rejects invalid due dates with 400", async () => {
  const todo = await (await json("POST", "/api/todos", { title: "Ok", dueDate: "2026-01-31" })).json();
  const original = await (await json("GET", "/api/todos")).json();
  for (const dueDate of ["tomorrow", "2026-13-01", "2026-02-30", "2026-1-1", "   ", 20260101]) {
    for (const [method, path, body] of [
      ["POST", "/api/todos", { title: "Bad", dueDate }],
      ["PATCH", `/api/todos/${todo.id}`, { done: true, dueDate }],
    ]) {
      const res = await json(method, path, body);
      assert.equal(res.status, 400);
      assert.equal(typeof (await res.json()).error, "string");
      assert.deepEqual(await (await json("GET", "/api/todos")).json(), original);
    }
  }
});

test("failed file save returns a generic 500 and leaves state unchanged", async (t) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "todos-")), "missing", "todos.json");
  const store = createFileStore(file);
  const logged = t.mock.method(console, "error", () => {});
  const app = createApp(store);
  await new Promise((resolve) => app.listen(0, resolve));
  t.after(() => app.close());
  const res = await fetch(`http://localhost:${app.address().port}/api/todos`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "one" }),
  });
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: "Internal server error" });
  assert.deepEqual(store.list(), []);
  assert.equal(logged.mock.callCount(), 1);
  assert.match(logged.mock.calls[0].arguments[0].message, /ENOENT/);
});

test("PATCH returns 404 if a todo is deleted while its body is arriving", async (t) => {
  const store = createMemoryStore();
  const todo = store.create({ title: "one", done: false, dueDate: null });
  let checked;
  const check = new Promise((resolve) => { checked = resolve; });
  const get = store.get;
  store.get = (id) => {
    const result = get(id);
    checked();
    return result;
  };
  const app = createApp(store);
  await new Promise((resolve) => app.listen(0, resolve));
  t.after(() => app.close());
  const url = `http://localhost:${app.address().port}/api/todos/${todo.id}`;
  const response = new Promise((resolve, reject) => {
    const req = http.request(url, { method: "PATCH", headers: { "Content-Type": "application/json" } }, resolve);
    req.on("error", reject);
    req.write('{"done":');
    check.then(async () => {
      await fetch(url, { method: "DELETE" });
      req.end("true}");
    }).catch(reject);
  });
  const res = await response;
  let body = "";
  for await (const chunk of res) body += chunk;
  assert.equal(res.statusCode, 404);
  assert.deepEqual(JSON.parse(body), { error: "Todo not found" });
});
