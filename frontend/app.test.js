const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function page(storage, fetch = async () => ({ json: async () => [] })) {
  const element = () => ({
    listeners: {},
    attributes: {},
    children: [],
    addEventListener(event, callback) { this.listeners[event] = callback; },
    setAttribute(name, value) { this.attributes[name] = value; },
    replaceChildren(...children) { this.children = children; },
    append(...children) { this.children.push(...children); },
  });
  const elements = {};
  for (const id of ["todo-list", "summary", "add-form", "new-title", "new-due", "theme-toggle", "shortcut-enabled"]) {
    elements[id] = element();
  }
  elements["shortcut-enabled"].checked = true;
  const document = {
    documentElement: { dataset: {} },
    listeners: {},
    addEventListener(event, callback) { this.listeners[event] = callback; },
    getElementById: (id) => elements[id],
    createElement: element,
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

test("slash respects controls, modifiers and the shortcut setting", () => {
  const { document, elements, run } = page(() => ({ getItem: () => null, setItem() {} }));
  let focused = 0;
  elements["new-title"].value = "keep me";
  elements["new-title"].focus = () => focused++;
  run("logic.js");
  run("app.js");
  const press = (target, options = {}) => {
    let prevented = false;
    document.listeners.keydown({ key: "/", target, ...options, preventDefault: () => (prevented = true) });
    return prevented;
  };
  assert.equal(press({ tagName: "BODY" }), true);
  assert.equal(press({ tagName: "BUTTON" }), true);
  assert.equal(press({ tagName: "INPUT", type: "checkbox" }), true);
  assert.equal(press({ tagName: "BODY" }, { shiftKey: true }), true);
  for (const target of [
    { tagName: "INPUT", type: "text" },
    { tagName: "INPUT", type: "date" },
    { tagName: "TEXTAREA" },
    { tagName: "SELECT" },
    { tagName: "SPAN", isContentEditable: true },
  ]) {
    assert.equal(press(target), false);
  }
  for (const modifier of ["ctrlKey", "metaKey", "altKey"]) {
    assert.equal(press({ tagName: "BODY" }, { [modifier]: true }), false);
  }
  assert.equal(press({ tagName: "BODY" }, { key: "a" }), false);
  elements["shortcut-enabled"].checked = false;
  assert.equal(press({ tagName: "BODY" }), false);
  assert.equal(focused, 4);
  assert.equal(elements["new-title"].value, "keep me");
  elements["shortcut-enabled"].checked = true;
  assert.equal(press({ tagName: "BODY" }), true);
  assert.equal(focused, 5);
});

test("shortcut remains available after adding and deleting a todo", async () => {
  let todos = [];
  const fetch = async (path, options = {}) => {
    if (options.method === "POST") todos = [{ id: 1, title: JSON.parse(options.body).title, done: false }];
    if (options.method === "DELETE") todos = [];
    return { status: options.method === "DELETE" ? 204 : 200, json: async () => todos };
  };
  const { document, elements, run } = page(() => ({}), fetch);
  let focused = 0;
  elements["new-title"].focus = () => focused++;
  run("logic.js");
  run("app.js");
  await new Promise(setImmediate);
  elements["new-title"].value = "A todo";
  await elements["add-form"].listeners.submit({ preventDefault() {} });
  await new Promise(setImmediate);
  assert.equal(elements["todo-list"].children.length, 1);
  const press = () => document.listeners.keydown({ key: "/", target: { tagName: "BODY" }, preventDefault() {} });
  press();
  await elements["todo-list"].children[0].children[3].listeners.click();
  await new Promise(setImmediate);
  assert.equal(elements["todo-list"].children.length, 0);
  press();
  assert.equal(focused, 2);
});
