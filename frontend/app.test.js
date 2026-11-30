const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function page(storage, fetch = async () => ({ json: async () => [] })) {
  const elements = {};
  const createElement = () => ({
    listeners: {},
    attributes: {},
    children: [],
    addEventListener(event, callback) { this.listeners[event] = callback; },
    setAttribute(name, value) { this.attributes[name] = value; },
    replaceChildren(...children) { this.children = children; },
    append(...children) { this.children.push(...children); },
  });
  for (const id of ["todo-list", "summary", "add-form", "new-title", "new-due", "theme-toggle"]) {
    elements[id] = createElement();
  }
  const document = {
    documentElement: { dataset: {} },
    getElementById: (id) => elements[id],
    createElement,
  };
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

test("title follows the summary on load and todo changes", async () => {
  let todos = [
    { id: 1, title: "First", done: false },
    { id: 2, title: "Second", done: false },
    { id: 3, title: "Done", done: true },
  ];
  const fetch = async (path, options) => {
    if (options.method === "POST") {
      todos.push({ id: 4, title: JSON.parse(options.body).title, done: false });
    } else if (options.method === "PATCH") {
      const todo = todos.find((item) => path === `/api/todos/${item.id}`);
      todo.done = JSON.parse(options.body).done;
    } else if (options.method === "DELETE") {
      todos = todos.filter((item) => path !== `/api/todos/${item.id}`);
    }
    return { json: async () => todos };
  };
  const { document, elements, run, runHead } = page(() => ({ getItem: () => null }), fetch);
  const settle = () => new Promise(setImmediate);
  const checkTitle = (summary) => {
    assert.equal(elements.summary.textContent, summary);
    assert.equal(document.title, `Todo: ${summary}`);
  };
  runHead();
  run("app.js");
  await settle();
  checkTitle("2 items left");

  elements["new-title"].value = "Third";
  elements["new-due"].value = "";
  await elements["add-form"].listeners.submit({ preventDefault() {} });
  await settle();
  checkTitle("3 items left");

  let checkbox = elements["todo-list"].children[0].children[0];
  checkbox.checked = true;
  await checkbox.listeners.change();
  await settle();
  checkTitle("2 items left");

  checkbox = elements["todo-list"].children[0].children[0];
  checkbox.checked = false;
  await checkbox.listeners.change();
  await settle();
  checkTitle("3 items left");

  for (const expected of ["2 items left", "1 item left", "0 items left"]) {
    const active = elements["todo-list"].children.find((item) => !item.children[0].checked);
    await active.children[3].listeners.click();
    await settle();
    checkTitle(expected);
  }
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
