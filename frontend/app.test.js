const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function page(storage, overrides = {}) {
  function element(tagName) {
    return {
      tagName: tagName?.toUpperCase(),
      listeners: {},
      attributes: {},
      children: [],
      addEventListener(event, callback) { this.listeners[event] = callback; },
      setAttribute(name, value) { this.attributes[name] = value; },
      replaceChildren(...children) { this.children = children; },
      append(...children) { this.children.push(...children); },
      querySelector(selector) { return this.children.find((c) => c.tagName === selector.toUpperCase()); },
      focus() { document.activeElement = this; },
    };
  }
  const elements = {};
  for (const id of ["todo-list", "empty-state", "summary", "add-form", "new-title", "new-due", "theme-toggle", "shortcut-enabled"]) {
    elements[id] = element();
  }
  const filterButtons = ["all", "active", "completed"].map((filter) => ({
    ...element("button"),
    dataset: { filter },
  }));
  elements["empty-state"].hidden = true;
  const document = {
    activeElement: null,
    documentElement: { dataset: {} },
    listeners: {},
    addEventListener(event, callback) { this.listeners[event] = callback; },
    getElementById: (id) => elements[id],
    querySelectorAll: () => filterButtons,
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
  return { context, document, elements, filterButtons, run, runHead };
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
  assert.equal(document.title, "Todo: 0 items left");
  elements["theme-toggle"].listeners.click();
  assert.equal(document.documentElement.dataset.theme, "dark");
  assert.equal(elements["theme-toggle"].attributes["aria-pressed"], "true");
  assert.equal(elements["shortcut-enabled"].checked, true);
  elements["shortcut-enabled"].checked = false;
  assert.doesNotThrow(() => elements["shortcut-enabled"].listeners.change());
});

test("empty state stays hidden until the first list response", async () => {
  const html = readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.match(html, /<p id="empty-state" hidden><\/p>/);
  let resolveList;
  const { elements, run, runHead } = page(() => null, { fetch: () => new Promise((resolve) => { resolveList = resolve; }) });
  runHead();
  run("app.js");
  assert.equal(elements["empty-state"].hidden, true);
  resolveList({ json: async () => [] });
  await new Promise(setImmediate);
  assert.equal(elements["empty-state"].hidden, false);
  assert.equal(elements["empty-state"].textContent, "Add your first todo using the input above.");
  assert.equal(elements["todo-list"].children.length, 0);
  assert.equal(elements.summary.textContent, "0 items left");
});

test("adding and deleting a todo updates the empty state without reloading", async () => {
  let todos = [];
  const fetch = async (url, options) => {
    if (options.method === "POST") todos = [{ id: 1, title: "First", done: false }];
    if (options.method === "DELETE") todos = [];
    return { status: options.method === "DELETE" ? 204 : 200, json: async () => todos };
  };
  const { elements, run, runHead } = page(() => null, { fetch });
  runHead();
  run("app.js");
  await new Promise(setImmediate);
  assert.equal(elements["empty-state"].hidden, false);
  elements["new-title"].value = "First";
  elements["new-due"].value = "";
  await elements["add-form"].listeners.submit({ preventDefault() {} });
  await new Promise(setImmediate);
  assert.equal(elements["empty-state"].hidden, true);
  assert.equal(elements["todo-list"].children.length, 1);
  assert.equal(elements.summary.textContent, "1 item left");
  const remove = elements["todo-list"].children[0].children[3];
  await remove.listeners.click();
  await new Promise(setImmediate);
  assert.equal(elements["empty-state"].hidden, false);
  assert.equal(elements["todo-list"].children.length, 0);
  assert.equal(elements.summary.textContent, "0 items left");
});

test("a filter with no matches does not show the first todo prompt", async () => {
  const todos = [{ id: 1, title: "Done", done: true }];
  const { elements, filterButtons, run, runHead } = page(() => null, { fetch: async () => ({ json: async () => todos }) });
  runHead();
  run("app.js");
  await new Promise(setImmediate);
  filterButtons[1].listeners.click();
  await new Promise(setImmediate);
  assert.equal(elements["todo-list"].children.length, 0);
  assert.equal(elements["empty-state"].hidden, true);
  assert.equal(filterButtons[1].attributes["aria-pressed"], "true");
  assert.equal(elements.summary.textContent, "0 items left");
});

test("filter buttons select visible todos and keep the selection on refresh", async () => {
  const todos = [
    { id: 1, title: "Active", done: false },
    { id: 2, title: "Done", done: true },
    { id: 3, title: "Also active", done: false },
  ];
  const { context, elements, filterButtons, run, runHead } = page(() => null, {
    fetch: async () => ({ json: async () => todos }),
  });
  runHead();
  run("app.js");
  await new Promise(setImmediate);

  for (const [index, titles] of [
    [1, ["Active", "Also active"]],
    [2, ["Done"]],
    [0, ["Active", "Done", "Also active"]],
  ]) {
    filterButtons[index].listeners.click();
    await new Promise(setImmediate);
    for (let refresh = 0; refresh < 2; refresh++) {
      if (refresh) await context.refresh();
      assert.deepEqual(elements["todo-list"].children.map((li) => li.children[1].textContent), titles);
      assert.deepEqual(filterButtons.map((button) => button.attributes["aria-pressed"]),
        filterButtons.map((_, i) => String(i === index)));
      assert.equal(elements.summary.textContent, "2 items left");
    }
  }
});

test("filter controls start with All selected above the list", () => {
  const html = readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.match(html, /<div id="filters"[^>]*>[\s\S]*?<button type="button" data-filter="all" aria-pressed="true">All<\/button>[\s\S]*?<button type="button" data-filter="active" aria-pressed="false">Active<\/button>[\s\S]*?<button type="button" data-filter="completed" aria-pressed="false">Completed<\/button>[\s\S]*?<\/div>\s*<ul id="todo-list">/);
});

test("the page title follows loading, adding, checking, unchecking, and deleting", async () => {
  const todos = [
    { id: 1, title: "First", done: false },
    { id: 2, title: "Done", done: true },
    { id: 3, title: "Last", done: false },
  ];
  const fetch = async (path, options = {}) => {
    if (options.method === "POST") {
      todos.push({ id: 4, ...JSON.parse(options.body), done: false });
    } else if (options.method === "PATCH") {
      Object.assign(todos.find((todo) => path.endsWith(`/${todo.id}`)), JSON.parse(options.body));
    } else if (options.method === "DELETE") {
      todos.splice(todos.findIndex((todo) => path.endsWith(`/${todo.id}`)), 1);
    }
    return { json: async () => todos };
  };
  const { document, elements, run, runHead } = page(() => ({ getItem: () => null }), { fetch });
  runHead();
  run("app.js");
  await new Promise(setImmediate);
  assert.equal(document.title, "Todo: 2 items left");

  elements["new-title"].value = "Added";
  elements["new-due"].value = "";
  await elements["add-form"].listeners.submit({ preventDefault() {} });
  await new Promise(setImmediate);
  assert.equal(document.title, "Todo: 3 items left");

  let checkbox = elements["todo-list"].children[0].children[0];
  checkbox.checked = true;
  await checkbox.listeners.change();
  await new Promise(setImmediate);
  assert.equal(document.title, "Todo: 2 items left");

  checkbox = elements["todo-list"].children[0].children[0];
  checkbox.checked = false;
  await checkbox.listeners.change();
  await new Promise(setImmediate);
  assert.equal(document.title, "Todo: 3 items left");

  await elements["todo-list"].children[0].children[3].listeners.click();
  await new Promise(setImmediate);
  assert.equal(document.title, "Todo: 2 items left");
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

test("pressing / focuses the new todo input", async () => {
  const { document, elements, run, runHead } = page(() => ({ getItem: () => null, setItem() {} }));
  let focused = false;
  elements["new-title"].value = "";
  elements["new-title"].focus = () => { focused = true; };
  runHead();
  run("app.js");
  let prevented = false;
  document.listeners.keydown({ key: "/", target: { tagName: "BODY" }, preventDefault() { prevented = true; } });
  assert.ok(focused && prevented);
  assert.equal(elements["new-title"].value, "");
  focused = false;
  document.listeners.keydown({ key: "/", target: { tagName: "INPUT" }, preventDefault() {} });
  assert.equal(focused, false);
});

test("shortcut handles control types, modifiers and existing text", () => {
  const { document, elements, run, runHead } = page(() => ({ getItem: () => null, setItem() {} }));
  runHead();
  run("app.js");
  const input = elements["new-title"];
  input.value = "existing";
  let focused = false;
  input.focus = () => { focused = true; };
  const press = (target, modifiers = {}) => {
    focused = false;
    let prevented = false;
    document.listeners.keydown({ key: "/", target, ...modifiers, preventDefault() { prevented = true; } });
    return [focused, prevented];
  };
  for (const target of [
    { tagName: "BODY" }, { tagName: "BUTTON" },
    { tagName: "INPUT", type: "checkbox" }, { tagName: "INPUT", type: "radio" },
    { tagName: "INPUT", type: "button" },
  ]) assert.deepEqual(press(target), [true, true]);
  assert.deepEqual(press({ tagName: "BODY" }, { shiftKey: true }), [true, true]);
  assert.equal(input.value, "existing");
  for (const target of [
    { tagName: "INPUT", type: "text" }, { tagName: "INPUT", type: "date" },
    { tagName: "TEXTAREA" }, { tagName: "SELECT" }, { tagName: "DIV", isContentEditable: true },
  ]) assert.deepEqual(press(target), [false, false]);
  for (const modifier of ["ctrlKey", "metaKey", "altKey"]) {
    assert.deepEqual(press({ tagName: "BODY" }, { [modifier]: true }), [false, false]);
  }
});

test("shortcut works after adding and deleting a todo", async () => {
  let todos = [];
  const fetch = async (path, options = {}) => {
    if (options.method === "POST") todos = [{ id: 1, title: "Test", done: false }];
    if (options.method === "DELETE") todos = [];
    return { status: options.method === "DELETE" ? 204 : 200, json: async () => todos };
  };
  const { document, elements, run, runHead } = page(() => ({ getItem: () => null, setItem() {} }), { fetch });
  runHead();
  run("app.js");
  elements["new-title"].value = "Test";
  elements["new-due"].value = "";
  await elements["add-form"].listeners.submit({ preventDefault() {} });
  await new Promise(setImmediate);
  let focused = false;
  elements["new-title"].focus = () => { focused = true; };
  const todo = elements["todo-list"].children[0];
  document.listeners.keydown({ key: "/", target: todo.children[0], preventDefault() {} });
  assert.equal(focused, true);
  focused = false;
  await todo.children[3].listeners.click();
  await new Promise(setImmediate);
  assert.equal(elements["todo-list"].children.length, 0);
  document.listeners.keydown({ key: "/", target: { tagName: "BODY" }, preventDefault() {} });
  assert.equal(focused, true);
});

test("the shortcut can be disabled, restored and saved", () => {
  const html = readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.match(html, /<label><input id="shortcut-enabled" type="checkbox" \/> Enable \/ shortcut to focus new todo<\/label>/);
  const data = {};
  const storage = {
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => { data[key] = value; },
  };
  const first = page(() => storage);
  first.runHead();
  first.run("app.js");
  let focused = false;
  first.elements["new-title"].focus = () => { focused = true; };
  const setting = first.elements["shortcut-enabled"];
  assert.equal(setting.checked, true);
  setting.checked = false;
  setting.listeners.change();
  let prevented = false;
  first.document.listeners.keydown({ key: "/", target: { tagName: "BODY" }, preventDefault() { prevented = true; } });
  assert.equal(focused, false);
  assert.equal(prevented, false);

  const second = page(() => storage);
  second.runHead();
  second.run("app.js");
  assert.equal(second.elements["shortcut-enabled"].checked, false);
  second.elements["shortcut-enabled"].checked = true;
  second.elements["shortcut-enabled"].listeners.change();
  second.elements["new-title"].focus = () => { focused = true; };
  second.document.listeners.keydown({ key: "/", target: { tagName: "BODY" }, preventDefault() {} });
  assert.equal(focused, true);
});

test("deleting a todo moves focus to the next, previous or new-todo control", async () => {
  let todos = [1, 2, 3].map((id) => ({ id, title: `T${id}`, done: false, dueDate: null }));
  const { document, elements, run, runHead } = page(() => null, {
    fetch: async (url, options) => {
      if (options?.method === "DELETE") {
        todos = todos.filter((t) => t.id !== Number(url.split("/").pop()));
        return { status: 204 };
      }
      return { json: async () => todos.map((t) => ({ ...t })) };
    },
  });
  runHead();
  run("app.js");
  await new Promise(setImmediate);
  const remove = (i) => elements["todo-list"].children[i].children.find((c) => c.tagName === "BUTTON");
  const del = async (i) => { await remove(i).listeners.click(); await new Promise(setImmediate); };

  await del(1);
  assert.equal(document.activeElement, remove(1));
  assert.equal(elements["todo-list"].children[1].children[1].textContent, "T3");
  await del(1);
  assert.equal(document.activeElement, remove(0));
  await del(0);
  assert.equal(document.activeElement, elements["new-title"]);
});
