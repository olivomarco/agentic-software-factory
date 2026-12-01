const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function page(storage, overrides = {}) {
  function element() {
    return {
      listeners: {},
      attributes: {},
      children: [],
      addEventListener(event, callback) { this.listeners[event] = callback; },
      setAttribute(name, value) { this.attributes[name] = value; },
      replaceChildren(...children) { this.children = children; },
      append(...children) { this.children.push(...children); },
    };
  }
  const elements = {};
  for (const id of ["todo-list", "summary", "add-form", "new-title", "theme-toggle"]) {
    elements[id] = element();
  }
  const document = {
    documentElement: { dataset: {} },
    getElementById: (id) => elements[id],
    createElement: element,
  };
  const context = vm.createContext({
    document,
    setTimeout: () => 0,
    clearTimeout() {},
    fetch: async () => ({ json: async () => [] }),
    ...overrides,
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
  return { context, document, elements, run, runHead };
}

test("refresh replaces the midnight timer and updates cues after midnight", async () => {
  let now = new Date(2026, 0, 15, 23, 59);
  const timers = new Map();
  const cleared = [];
  const requests = [];
  let nextTimer = 0;
  const { context, elements, run, runHead } = page(() => ({ getItem: () => null }), {
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [now])); }
    },
    setTimeout(callback, delay) {
      const id = ++nextTimer;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) {
      cleared.push(id);
      timers.delete(id);
    },
    fetch: async (url) => {
      requests.push(url);
      return { json: async () => [{ id: 1, title: "Task", done: false, dueDate: "2026-01-15" }] };
    },
  });
  runHead();
  run("app.js");
  await new Promise(setImmediate);

  assert.equal(timers.size, 1);
  assert.equal(timers.get(1).delay, 61000);
  assert.equal(elements["todo-list"].children[0].children.find((el) => el.className === "cue").textContent, "Due today");

  await context.refresh();
  assert.ok(cleared.includes(1));
  assert.equal(timers.size, 1);
  assert.equal(timers.get(2).delay, 61000);

  now = new Date(2026, 0, 16, 0, 0, 1);
  const timer = timers.get(2);
  timers.delete(2);
  await timer.callback();
  assert.deepEqual(requests, ["/api/todos", "/api/todos", "/api/todos"]);
  assert.equal(elements["todo-list"].children[0].children.find((el) => el.className === "cue").textContent, "Overdue");
  assert.equal(timers.size, 1);
  assert.equal(timers.get(3).delay, new Date(2026, 0, 17) - now + 1000);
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
