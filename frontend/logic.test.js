const { test } = require("node:test");
const assert = require("node:assert/strict");
const { isOverdue, remainingCount, summaryText } = require("./logic");

test("counts only incomplete todos", () => {
  assert.equal(remainingCount([{ done: true }, { done: false }, { done: false }]), 2);
});

test("summary text pluralises", () => {
  assert.equal(summaryText([{ done: false }]), "1 item left");
  assert.equal(summaryText([]), "0 items left");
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
