const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function page(storage, todos = []) {
  const elements = {};
  for (const id of ["todo-list", "summary", "add-form", "new-title", "theme-toggle"]) {
    elements[id] = {
      listeners: {},
      attributes: {},
      addEventListener(event, callback) { this.listeners[event] = callback; },
      setAttribute(name, value) { this.attributes[name] = value; },
      replaceChildren() {},
    };
  }
  const document = {
    documentElement: { dataset: {} },
    getElementById: (id) => elements[id],
    createElement: () => ({ addEventListener() {}, append() {} }),
  };
  const context = vm.createContext({
    document,
    fetch: async () => ({ json: async () => todos }),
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

test("the page title shows the remaining count", async () => {
  const { document, run, runHead } = page(() => ({ getItem: () => null }), [{ done: false }, { done: true }, { done: false }]);
  runHead();
  run("app.js");
  await new Promise(setImmediate);
  assert.equal(document.title, "(2) Todo");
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
