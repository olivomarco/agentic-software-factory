const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  isOverdue,
  reminderCue,
  msUntilNextMidnight,
  remainingCount,
  summaryText,
  filterTodos,
  showEmptyState,
  titleText,
  loadTheme,
  saveTheme,
  toggleTheme,
  themeButtonText,
  isFocusShortcut,
  focusTargetAfterDelete,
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

const sample = [
  { id: 1, done: true },
  { id: 2, done: false },
  { id: 3, done: true },
  { id: 4, done: false },
];

test("filterTodos supports all, active and completed", () => {
  assert.deepEqual(filterTodos(sample, "all"), sample);
  assert.deepEqual(filterTodos(sample, "active"), [sample[1], sample[3]]);
  assert.deepEqual(filterTodos(sample, "completed"), [sample[0], sample[2]]);
});

test("filterTodos handles an empty list and unknown filters", () => {
  for (const filter of ["all", "active", "completed", "bogus"]) {
    assert.deepEqual(filterTodos([], filter), []);
  }
  assert.deepEqual(filterTodos(sample, "bogus"), sample);
});

test("filterTodos does not modify its input", () => {
  for (const filter of ["all", "active", "completed", "bogus"]) {
    const todos = sample.map((todo) => ({ ...todo }));
    filterTodos(todos, filter);
    assert.deepEqual(todos, sample);
  }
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

test("focus after delete: first, middle, last and only", () => {
  assert.deepEqual(focusTargetAfterDelete(0, 3), { type: "todo", index: 0 });
  assert.deepEqual(focusTargetAfterDelete(1, 3), { type: "todo", index: 1 });
  assert.deepEqual(focusTargetAfterDelete(2, 3), { type: "todo", index: 1 });
  assert.deepEqual(focusTargetAfterDelete(0, 1), { type: "input" });
});
