const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  remainingCount,
  summaryText,
  loadTheme,
  saveTheme,
  toggleTheme,
  themeButtonText,
} = require("./logic");

test("counts only incomplete todos", () => {
  assert.equal(remainingCount([{ done: true }, { done: false }, { done: false }]), 2);
});

test("summary text pluralises", () => {
  assert.equal(summaryText([{ done: false }]), "1 item left");
  assert.equal(summaryText([]), "0 items left");
});

const memoryStorage = (initial) => {
  const data = { ...initial };
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = v;
    },
  };
};

test("loadTheme defaults to light and reads a saved dark choice", () => {
  assert.equal(loadTheme(memoryStorage()), "light");
  assert.equal(loadTheme(memoryStorage({ theme: "dark" })), "dark");
  assert.equal(loadTheme(memoryStorage({ theme: "junk" })), "light");
});

test("saveTheme persists the choice", () => {
  const storage = memoryStorage();
  saveTheme(storage, "dark");
  assert.equal(loadTheme(storage), "dark");
});

test("loadTheme and saveTheme survive unavailable storage", () => {
  const broken = {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("denied");
    },
  };
  assert.equal(loadTheme(broken), "light");
  assert.doesNotThrow(() => saveTheme(broken, "dark"));
});

test("toggleTheme flips and the label reflects the mode", () => {
  assert.equal(toggleTheme("light"), "dark");
  assert.equal(toggleTheme("dark"), "light");
  assert.equal(themeButtonText("dark"), "Dark mode: on");
  assert.equal(themeButtonText("light"), "Dark mode: off");
});
