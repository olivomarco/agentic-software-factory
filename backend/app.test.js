const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createApp } = require("./app");
const { createStore } = require("./store");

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

async function withServer(server, run) {
  await new Promise((resolve) => server.listen(0, resolve));
  try {
    await run(`http://localhost:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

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

test("rejects malformed JSON with 400", async () => {
  const res = await fetch(base + "/api/todos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{",
  });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: "Invalid JSON" });
});

test("rejects non-object JSON bodies with 400", async () => {
  const todo = await (await json("POST", "/api/todos", { title: "Keep" })).json();
  for (const body of [null, [], "text", 42, true]) {
    for (const [method, path] of [["POST", "/api/todos"], ["PATCH", `/api/todos/${todo.id}`]]) {
      const res = await json(method, path, body);
      assert.equal(res.status, 400);
      assert.equal(typeof (await res.json()).error, "string");
    }
  }
});

test("PATCH returns 404 if the todo is deleted while its body arrives", async () => {
  const store = createStore();
  const todo = store.create({ title: "Delete", done: false, dueDate: null });
  let checked;
  const checkedPromise = new Promise((resolve) => (checked = resolve));
  const get = store.get;
  store.get = (id) => {
    const result = get(id);
    checked();
    return result;
  };
  await withServer(createApp(store), async (url) => {
    let response;
    const responsePromise = new Promise((resolve, reject) => {
      const req = http.request(url + `/api/todos/${todo.id}`, { method: "PATCH" }, resolve);
      req.on("error", reject);
      req.flushHeaders();
      response = req;
    });
    await checkedPromise;
    assert.equal((await fetch(url + `/api/todos/${todo.id}`, { method: "DELETE" })).status, 204);
    response.end(JSON.stringify({ done: true }));
    const res = await responsePromise;
    let body = "";
    for await (const chunk of res) body += chunk;
    assert.equal(res.statusCode, 404);
    assert.deepEqual(JSON.parse(body), { error: "Todo not found" });
  });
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

test("two app instances share persisted todos over HTTP", async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "todos-")), "todos.json");
  let created;
  await withServer(createApp(createStore(file)), async (url) => {
    created = await (await fetch(url + "/api/todos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Persist me" }),
    })).json();
    await fetch(url + `/api/todos/${created.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ done: true }),
    });
  });
  await withServer(createApp(createStore(file)), async (url) => {
    const listed = await (await fetch(url + "/api/todos")).json();
    assert.deepEqual(listed, [{ ...created, done: true }]);
  });
});

test("persistence failures return a generic 500 and log details", async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "todos-")), "todos.json");
  const store = createStore(file);
  fs.mkdirSync(file);
  const originalError = console.error;
  let loggedError;
  console.error = (error) => {
    loggedError = error;
  };
  try {
    await withServer(createApp(store), async (url) => {
      const response = await fetch(url + "/api/todos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Cannot save" }),
      });
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { error: "Internal server error" });
    });
  } finally {
    console.error = originalError;
  }
  assert.match(loggedError.code, /EISDIR/);
  assert.deepEqual(store.list(), []);
});
