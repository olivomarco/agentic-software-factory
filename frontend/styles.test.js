const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

test("filter buttons have explicit contrasting colors in both states", () => {
  const css = readFileSync(join(__dirname, "styles.css"), "utf8");
  assert.match(css, /#filters button\s*\{\s*background:\s*#fff;\s*color:\s*#291d40;/);
  assert.match(css, /#filters button\[aria-pressed="true"\]\s*\{\s*background:\s*#1d4ed8;\s*color:\s*#fff;/);
});
