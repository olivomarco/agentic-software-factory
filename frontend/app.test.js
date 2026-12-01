const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function page(storage, fetch = async () => ({ json: async () => [] })) {
  const document = {
    documentElement: { dataset: {} },
    body: {},
    listeners: {},
    addEventListener(event, callback) { (this.listeners[event] ||= new Set()).add(callback); },
    removeEventListener(event, callback) { this.listeners[event]?.delete(callback); },
  };
  document.activeElement = document.body;
  function element(tagName) {
    return {
      tagName,
      children: [],
      listeners: {},
      attributes: {},
      addEventListener(event, callback) { this.listeners[event] = callback; },
      setAttribute(name, value) { this.attributes[name] = value; },
      append(...children) { this.children.push(...children); },
      contains(child) { return this === child || this.children.some((item) => item.contains(child)); },
      replaceChildren(...children) {
        if (this.children.some((child) => child.contains(document.activeElement))) {
          document.activeElement = document.body;
        }
        this.children = children;
      },
      querySelectorAll(selector) {
        return this.children.flatMap((child) => [
          ...(child.tagName === selector ? [child] : []),
          ...child.querySelectorAll(selector),
        ]);
      },
      focus() {
        document.activeElement = this;
        for (const listener of document.listeners.focusin || []) listener({ target: this });
      },
    };
  }
  const elements = {};
  for (const id of ["todo-list", "summary", "add-form", "new-title", "new-due", "theme-toggle"]) {
    elements[id] = element(id);
  }
  document.getElementById = (id) => elements[id];
  document.createElement = element;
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

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function todoPage(count) {
  let todos = Array.from({ length: count }, (_, index) => ({
    id: index + 1, title: `Todo ${index + 1}`, done: false,
  }));
  const deletion = deferred();
  const reload = deferred();
  let initial = true;
  const result = page(() => ({ getItem: () => null }), async (path, options) => {
    if (options.method === "DELETE") {
      await deletion.promise;
      todos = todos.filter((todo) => path !== `/api/todos/${todo.id}`);
      return { status: 204 };
    }
    if (initial) initial = false;
    else await reload.promise;
    return { json: async () => todos };
  });
  result.runHead();
  result.run("app.js");
  await new Promise(setImmediate);
  return { ...result, deletion, reload };
}

for (const [count, index, expected] of [[3, 0, 0], [3, 1, 1], [3, 2, 1], [1, 0, -1]]) {
  test(`delete row ${index} of ${count} focuses the rendered target`, async () => {
    const { document, elements, deletion, reload } = await todoPage(count);
    const list = elements["todo-list"];
    const button = list.querySelectorAll("button")[index];
    button.focus();
    const pending = button.listeners.click();
    deletion.resolve();
    await new Promise(setImmediate);
    assert.equal(document.activeElement, button);
    reload.resolve();
    await pending;
    const target = expected < 0 ? elements["new-title"] : list.querySelectorAll("button")[expected];
    assert.equal(document.activeElement, target);
  });
}

for (const stage of ["delete", "reload", "away and back"]) {
  test(`delete does not override focus changed during ${stage}`, async () => {
    const { document, elements, deletion, reload } = await todoPage(2);
    const button = elements["todo-list"].querySelectorAll("button")[0];
    button.focus();
    const pending = button.listeners.click();
    if (stage === "delete" || stage === "away and back") {
      elements["theme-toggle"].focus();
      if (stage === "away and back") button.focus();
    }
    deletion.resolve();
    await new Promise(setImmediate);
    if (stage === "reload") elements["theme-toggle"].focus();
    reload.resolve();
    await pending;
    assert.equal(document.activeElement, stage === "away and back"
      ? elements["todo-list"].querySelectorAll("button")[0]
      : elements["theme-toggle"]);
  });
}

test("mouse delete restores focus when the browser leaves focus on the body", async () => {
  const { document, elements, deletion, reload } = await todoPage(2);
  const pending = elements["todo-list"].querySelectorAll("button")[0].listeners.click();
  deletion.resolve();
  reload.resolve();
  await pending;
  assert.equal(document.activeElement, elements["todo-list"].querySelectorAll("button")[0]);
});

test("delete does not steal focus when its button was not focused", async () => {
  const { document, elements, deletion, reload } = await todoPage(1);
  elements["theme-toggle"].focus();
  const pending = elements["todo-list"].querySelectorAll("button")[0].listeners.click();
  deletion.resolve();
  reload.resolve();
  await pending;
  assert.equal(document.activeElement, elements["theme-toggle"]);
});

for (const control of [0, 3]) {
  test(`delete preserves focus moved to another row control ${control}`, async () => {
    const { document, elements, deletion, reload } = await todoPage(3);
    const list = elements["todo-list"];
    const button = list.querySelectorAll("button")[0];
    button.focus();
    const pending = button.listeners.click();
    list.children[1].children[control].focus();
    deletion.resolve();
    reload.resolve();
    await pending;
    assert.equal(document.activeElement, list.children[0].children[control]);
  });
}

test("overlapping deletions use the refreshed list length", async () => {
  const { document, elements, deletion, reload } = await todoPage(3);
  const buttons = elements["todo-list"].querySelectorAll("button");
  const first = buttons[1].listeners.click();
  buttons[2].focus();
  const second = buttons[2].listeners.click();
  deletion.resolve();
  await new Promise(setImmediate);
  reload.resolve();
  await Promise.all([first, second]);
  assert.equal(document.activeElement, elements["todo-list"].querySelectorAll("button")[0]);
});

async function overlappingPage() {
  let todos = Array.from({ length: 4 }, (_, index) => ({
    id: index + 1, title: `Todo ${index + 1}`, done: false,
  }));
  const deletions = [deferred(), deferred()];
  const reloads = [];
  let initial = true;
  const result = page(() => ({ getItem: () => null }), async (path, options) => {
    if (options.method === "DELETE") {
      const id = Number(path.split("/").pop());
      await deletions[id - 1].promise;
      todos = todos.filter((todo) => todo.id !== id);
      return { status: 204 };
    }
    if (initial) initial = false;
    else {
      const reload = deferred();
      reloads.push(reload);
      await reload.promise;
    }
    return { json: async () => todos };
  });
  result.runHead();
  result.run("app.js");
  await new Promise(setImmediate);
  return { ...result, deletions, reloads };
}

for (const order of ["first refresh renders", "second refresh superseded", "second refresh wins", "newest reload returns first"]) {
  test(`overlapping deletes preserve the next surviving todo: ${order}`, async () => {
    const { document, elements, deletions, reloads } = await overlappingPage();
    const list = elements["todo-list"];
    const buttons = list.querySelectorAll("button");
    buttons[0].focus();
    const first = buttons[0].listeners.click();
    buttons[1].focus();
    const second = buttons[1].listeners.click();

    if (order === "first refresh renders") {
      deletions[0].resolve();
      await new Promise(setImmediate);
      reloads[0].resolve();
      await first;
      assert.equal(document.activeElement, list.querySelectorAll("button")[0]);
      deletions[1].resolve();
      await new Promise(setImmediate);
      reloads[1].resolve();
    } else {
      const firstDone = order === "second refresh superseded" ? 1 : 0;
      deletions[firstDone].resolve();
      await new Promise(setImmediate);
      deletions[1 - firstDone].resolve();
      await new Promise(setImmediate);
      const firstReload = order === "newest reload returns first" ? 1 : 0;
      reloads[firstReload].resolve();
      await new Promise(setImmediate);
      reloads[1 - firstReload].resolve();
    }
    await Promise.all([first, second]);
    assert.equal(list.children[0].children[1].textContent, "Todo 3");
    assert.equal(document.activeElement, list.querySelectorAll("button")[0]);
  });
}

test("overlapping deletes preserve a newer focus choice", async () => {
  const { document, elements, deletions, reloads } = await overlappingPage();
  const buttons = elements["todo-list"].querySelectorAll("button");
  buttons[0].focus();
  const first = buttons[0].listeners.click();
  buttons[1].focus();
  const second = buttons[1].listeners.click();
  elements["theme-toggle"].focus();
  deletions[1].resolve();
  await new Promise(setImmediate);
  deletions[0].resolve();
  await new Promise(setImmediate);
  reloads[0].resolve();
  reloads[1].resolve();
  await Promise.all([first, second]);
  assert.equal(document.activeElement, elements["theme-toggle"]);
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
