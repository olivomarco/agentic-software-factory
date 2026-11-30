const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function page(storage, fetch = async () => ({ json: async () => [] })) {
  const elements = {};
  const document = {
    documentElement: { dataset: {} },
    getElementById: (id) => elements[id],
    createElement: (tagName) => element(tagName),
  };
  function element(tagName) {
    return {
      tagName,
      children: [],
      listeners: {},
      attributes: {},
      dataset: {},
      addEventListener(event, callback) { this.listeners[event] = callback; },
      setAttribute(name, value) { this.attributes[name] = value; },
      append(...children) { this.children.push(...children); },
      contains(target) { return this === target || this.children.some((child) => child.contains(target)); },
      replaceChildren(...children) {
        if (this.children.some((child) => child.contains(document.activeElement))) {
          document.activeElement = document.body;
        }
        this.children = children;
      },
      querySelectorAll(selector) {
        return this.children.flatMap((child) =>
          [ ...(child.tagName === selector ? [child] : []), ...child.querySelectorAll(selector) ]);
      },
      focus() { document.activeElement = this; },
    };
  }
  document.body = element("body");
  document.activeElement = document.body;
  for (const id of ["todo-list", "summary", "add-form", "new-title", "theme-toggle", "delete-status"]) {
    elements[id] = element(id);
  }
  const context = vm.createContext({
    document,
    fetch,
  });
  context.window = context;
  Object.defineProperty(context, "localStorage", { get: storage });
  const run = (file) => vm.runInContext(readFileSync(path.join(__dirname, file), "utf8"), context);
  const runHead = () => {
    const html = readFileSync(path.join(__dirname, "index.html"), "utf8");
    const headBeforeStyles = html.split('<link rel="stylesheet"')[0];
    for (const match of headBeforeStyles.matchAll(/<script(?: src="\/([^"]+)")?>([\s\S]*?)<\/script>/gi)) {
      if (match[1]) run(match[1]);
      else vm.runInContext(match[2], context);
    }
  };
  return { document, elements, run, runHead };
}

test("deleting a todo focuses the appropriate control after refresh", async () => {
  for (const [count, deleted, expected] of [[2, 0, 0], [3, 0, 0], [3, 1, 1], [3, 2, 1], [1, 0, -1]]) {
    let todos = Array.from({ length: count }, (_, id) => ({
      id, title: `Todo ${id}`, done: false,
    }));
    let releaseRefresh;
    const refreshed = new Promise((resolve) => { releaseRefresh = resolve; });
    const fetch = async (url, options) => {
      if (options.method === "DELETE") {
        todos = todos.filter((todo) => url !== `/api/todos/${todo.id}`);
        return { status: 204 };
      }
      if (todos.length < count) await refreshed;
      return { json: async () => todos };
    };
    const { document, elements, run, runHead } = page(() => ({}), fetch);
    runHead();
    run("app.js");
    await new Promise(setImmediate);
    const button = elements["todo-list"].querySelectorAll("button")[deleted];
    button.focus();
    const deleting = button.listeners.click();
    await new Promise(setImmediate);
    assert.equal(document.activeElement, button);
    releaseRefresh();
    await deleting;
    const buttons = elements["todo-list"].querySelectorAll("button");
    assert.equal(document.activeElement, expected < 0 ? elements["new-title"] : buttons[expected]);
    if (expected >= 0) assert.notEqual(document.activeElement, button);
  }
});

test("deletion preserves focus moved during a delayed request or refresh", async () => {
  for (const [phase, control] of [["DELETE", "new-title"], ["refresh", "theme-toggle"], ["refresh", "checkbox"], ["DELETE", "button"]]) {
    let todos = [{ id: 1, title: "First" }, { id: 2, title: "Second" }];
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    const fetch = async (url, options) => {
      if (options.method === "DELETE") {
        if (phase === "DELETE") await pending;
        todos = todos.filter((todo) => url !== `/api/todos/${todo.id}`);
        return { status: 204 };
      }
      if (phase === "refresh" && todos.length === 1) await pending;
      return { json: async () => todos };
    };
    const { document, elements, run, runHead } = page(() => ({}), fetch);
    runHead();
    run("app.js");
    await new Promise(setImmediate);
    const list = elements["todo-list"];
    const button = list.querySelectorAll("button")[0];
    button.focus();
    const deleting = button.listeners.click();
    await new Promise(setImmediate);
    const selected = control === "checkbox" ? list.children[1].children[0]
      : control === "button" ? list.children[1].children[3] : elements[control];
    selected.focus();
    release();
    await deleting;
    const expected = control === "checkbox" ? list.children[0].children[0]
      : control === "button" ? list.children[0].children[3] : selected;
    assert.equal(document.activeElement, expected, `${phase}: ${control}`);
  }
});

test("successful deletions update a live status", async () => {
  const html = readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.match(html, /id="delete-status"[^>]*role="status"/);
  let todos = [{ id: 1, title: "First" }, { id: 2, title: "Second" }];
  const fetch = async (url, options) => {
    if (options.method === "DELETE") {
      todos = todos.filter((todo) => url !== `/api/todos/${todo.id}`);
      return { status: 204 };
    }
    return { json: async () => todos };
  };
  const { elements, run, runHead } = page(() => ({}), fetch);
  runHead();
  run("app.js");
  await new Promise(setImmediate);
  await elements["todo-list"].querySelectorAll("button")[0].listeners.click();
  assert.equal(elements["delete-status"].textContent, "Todo deleted.");
  const deleting = elements["todo-list"].querySelectorAll("button")[0].listeners.click();
  assert.equal(elements["delete-status"].textContent, "");
  await deleting;
  assert.equal(elements["delete-status"].textContent, "Todo deleted.");
});

test("a failed deletion is not announced as successful", async () => {
  const fetch = async (url, options) => options.method === "DELETE"
    ? { status: 404, json: async () => ({ error: "Not found" }) }
    : { json: async () => [{ id: 1, title: "First" }] };
  const { elements, run, runHead } = page(() => ({}), fetch);
  runHead();
  run("app.js");
  await new Promise(setImmediate);
  await elements["todo-list"].querySelectorAll("button")[0].listeners.click();
  assert.equal(elements["delete-status"].textContent, "");
  assert.equal(elements["todo-list"].querySelectorAll("button").length, 1);
});

test("concurrent deletions focus the input when the refreshed list is empty", async () => {
  let todos = [{ id: 1, title: "First" }, { id: 2, title: "Second" }];
  const fetch = async (url, options) => {
    if (options.method === "DELETE") {
      todos = todos.filter((todo) => url !== `/api/todos/${todo.id}`);
      return { status: 204 };
    }
    return { json: async () => todos };
  };
  const { document, elements, run, runHead } = page(() => ({}), fetch);
  runHead();
  run("app.js");
  await new Promise(setImmediate);
  const buttons = elements["todo-list"].querySelectorAll("button");
  await Promise.all(buttons.map((button) => button.listeners.click()));
  assert.equal(document.activeElement, elements["new-title"]);
});

test("blocked storage still allows startup, loading todos, and toggling", async () => {
  const { document, elements, run, runHead } = page(() => { throw new Error("denied"); });
  runHead();
  run("app.js");
  await new Promise(setImmediate);
  assert.equal(document.documentElement.dataset.theme, "light");
  assert.equal(elements["theme-toggle"].textContent, "Dark mode: off");
  assert.equal(elements.summary.textContent, "0 items left");
  elements["theme-toggle"].listeners.click();
  assert.equal(document.documentElement.dataset.theme, "dark");
  assert.equal(elements["theme-toggle"].attributes["aria-pressed"], "true");
});

test("saved dark theme is applied before the stylesheet loads", () => {
  const { document, runHead } = page(() => ({ getItem: () => "dark" }));
  runHead();
  assert.equal(document.documentElement.dataset.theme, "dark");
});

test("the toggle saves using the storage obtained at startup", () => {
  let value = "dark";
  let accesses = 0;
  const storage = {
    getItem: () => value,
    setItem: (key, theme) => { value = theme; },
  };
  const { document, elements, run, runHead } = page(() => {
    accesses += 1;
    if (accesses > 1) throw new Error("denied");
    return storage;
  });
  runHead();
  run("app.js");
  elements["theme-toggle"].listeners.click();
  assert.equal(document.documentElement.dataset.theme, "light");
  assert.equal(value, "light");
  assert.equal(accesses, 1);
});

test("dark theme opts native controls into the dark color scheme", () => {
  const css = readFileSync(path.join(__dirname, "styles.css"), "utf8");
  assert.match(css, /:root\[data-theme="dark"\]\s*\{[^}]*color-scheme:\s*dark\s*;/);
});

test("dark theme keeps overdue dates and the date focus indicator visible", () => {
  const css = readFileSync(path.join(__dirname, "styles.css"), "utf8");
  assert.match(css, /:root\[data-theme="dark"\] \.overdue \.due\s*\{[^}]*color:\s*#ff9aab\s*;/);
  assert.match(css, /:root\[data-theme="dark"\] #new-due:focus-visible,[^{]*\{[^}]*outline-color:\s*#cfbfff\s*;/);
});
