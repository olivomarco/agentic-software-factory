// Checks the scriptable rules in ARCHITECTURE.md.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const sources = (dir) =>
  fs
    .readdirSync(path.join(root, dir))
    .filter((f) => f.endsWith(".js") && !f.endsWith(".test.js"))
    .map((f) => `${dir}/${f}`);

test("Layers: frontend never references backend", () => {
  for (const file of [...sources("frontend"), "frontend/index.html"]) {
    assert.doesNotMatch(read(file), /backend\//, file);
  }
});

test("Layers: logic.js is pure", () => {
  assert.doesNotMatch(read("frontend/logic.js"), /\b(document|window|fetch)\b/);
});

test("Runtime and deployment: only server.js reads process.env", () => {
  for (const file of [...sources("backend"), ...sources("frontend")]) {
    if (file === "backend/server.js") continue;
    assert.doesNotMatch(read(file), /process\.env/, file);
  }
});

test("Invariants: backend requires only node: modules and relative paths", () => {
  for (const file of sources("backend")) {
    for (const [, spec] of read(file).matchAll(/require\(["']([^"']+)["']\)/g)) {
      assert.match(spec, /^(node:|\.\.?\/)/, `${file} requires ${spec}`);
    }
  }
});

test("Dependencies: zero dependencies", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.deepStrictEqual(pkg.dependencies ?? {}, {});
  assert.deepStrictEqual(pkg.devDependencies ?? {}, {});
});
