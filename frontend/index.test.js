const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("date input has a visible label", () => {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.match(html, /<label for="new-due">Due date \(optional\)\s*<input id="new-due" type="date" \/>/);
});

test("empty state is hidden before the list loads", () => {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.match(html, /<div aria-live="polite">\s*<p id="empty-state" hidden><\/p>\s*<\/div>\s*<ul id="todo-list">/);
});
