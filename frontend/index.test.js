const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("date input has a visible label", () => {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.match(html, /<label for="new-due">Due date \(optional\)\s*<input id="new-due" type="date" \/>/);
});

test("page has one h1 and title reading My todos", () => {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  assert.match(html, /<title>My todos<\/title>/);
  assert.equal(html.match(/<h1>/g).length, 1);
  assert.match(html, /<h1>My todos<\/h1>/);
});
