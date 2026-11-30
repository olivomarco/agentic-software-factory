const { test } = require("node:test");
const assert = require("node:assert/strict");
const { remainingCount, summaryText, filterTodos } = require("./logic");

test("counts only incomplete todos", () => {
  assert.equal(remainingCount([{ done: true }, { done: false }, { done: false }]), 2);
});

test("summary text pluralises", () => {
  assert.equal(summaryText([{ done: false }]), "1 item left");
  assert.equal(summaryText([]), "0 items left");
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
