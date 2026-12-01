const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  isOverdue,
  reminderCue,
  msUntilNextMidnight,
  remainingCount,
  summaryText,
  showEmptyState,
  titleText,
  loadTheme,
  saveTheme,
  toggleTheme,
  themeButtonText,
  focusIndexAfterDelete,
  isFocusShortcut,
} = require("./logic");

test("counts only incomplete todos", () => {
  assert.equal(remainingCount([{ done: true }, { done: false }, { done: false }]), 2);
});

test("summary text pluralises", () => {
  assert.equal(summaryText([{ done: false }]), "1 item left");
  assert.equal(summaryText([]), "0 items left");
  assert.equal(summaryText([{ done: true }]), "0 items left");
});

test("empty state shows only when there are no todos", () => {
  assert.equal(showEmptyState([]), true);
  assert.equal(showEmptyState([{ done: false }]), false);
  assert.equal(showEmptyState([{ done: true }]), false);
  assert.equal(showEmptyState([{ done: false }, { done: true }]), false);
});

test("overdue only for incomplete todos with a past due date", () => {
  const today = "2026-05-10";
  assert.equal(isOverdue({ done: false, dueDate: "2026-05-09" }, today), true);
  assert.equal(isOverdue({ done: false, dueDate: today }, today), false);
  assert.equal(isOverdue({ done: false, dueDate: "2026-05-11" }, today), false);
  assert.equal(isOverdue({ done: true, dueDate: "2026-05-09" }, today), false);
  assert.equal(isOverdue({ done: false, dueDate: null }, today), false);
  assert.equal(isOverdue({ done: false }, today), false);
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

test("focus after delete moves to the next row, the previous one for the last row, or nothing", () => {
  assert.equal(focusIndexAfterDelete(0, 2), 0);
  assert.equal(focusIndexAfterDelete(1, 2), 0);
  assert.equal(focusIndexAfterDelete(1, 3), 1);
  assert.equal(focusIndexAfterDelete(2, 3), 1);
  assert.equal(focusIndexAfterDelete(0, 1), -1);
});

test("reminder cue: due today, overdue, or none", () => {
  const today = "2026-05-10";
  assert.equal(reminderCue({ done: false, dueDate: today }, today), "Due today");
  assert.equal(reminderCue({ done: false, dueDate: "2026-05-09" }, today), "Overdue");
  assert.equal(reminderCue({ done: false, dueDate: "2026-05-11" }, today), "");
  assert.equal(reminderCue({ done: false, dueDate: null }, today), "");
  assert.equal(reminderCue({ done: true, dueDate: today }, today), "");
  assert.equal(reminderCue({ done: true, dueDate: "2026-05-09" }, today), "");
});

test("midnight refresh delay counts down to the next local midnight", () => {
  assert.equal(msUntilNextMidnight(new Date(2026, 4, 10, 23, 59, 0)), 60000);
  assert.equal(msUntilNextMidnight(new Date(2026, 4, 10, 23, 59, 59)), 1000);
});

test("titleText uses the summary wording for incomplete todos", () => {
  assert.equal(titleText([]), "Todo: 0 items left");
  assert.equal(titleText([{ done: true }]), "Todo: 0 items left");
  assert.equal(titleText([{ done: false }, { done: true }]), "Todo: 1 item left");
  assert.equal(titleText([{ done: false }, { done: true }, { done: false }]), "Todo: 2 items left");
});

test("the focus shortcut requires / without modifiers outside editable controls", () => {
  const plain = { key: "/", ctrlKey: false, metaKey: false, altKey: false };
  assert.equal(isFocusShortcut(plain, false), true);
  assert.equal(isFocusShortcut({ ...plain, shiftKey: true }, false), true);
  assert.equal(isFocusShortcut(plain, true), false);
  assert.equal(isFocusShortcut({ ...plain, key: "a" }, false), false);
  for (const modifier of ["ctrlKey", "metaKey", "altKey"]) {
    assert.equal(isFocusShortcut({ ...plain, [modifier]: true }, false), false);
  }
});
