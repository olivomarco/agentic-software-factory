const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const factory = path.join(root, ".github", "factory");
const read = (file) => fs.readFileSync(file);

test("node preset files and stack match this repository", () => {
  const dir = path.join(factory, "presets", "node");
  const manifest = JSON.parse(read(path.join(dir, "manifest.json")));
  for (const file of manifest.files) {
    assert.ok(read(path.join(dir, file)).equals(read(path.join(root, file))), `${file} differs from the repo`);
  }
  const stack = JSON.parse(read(path.join(factory, "stack.json")));
  for (const key of ["testFile", "test", "testOne", "sensitive"]) {
    assert.deepStrictEqual(manifest[key], stack[key], key);
  }
  assert.strictEqual(manifest.test, "npm test");
  assert.strictEqual(manifest.start, "npm start");
  assert.deepStrictEqual(manifest.codeqlLanguages, ["javascript-typescript", "actions"]);
  assert.match("src/test/java/FooTest.java", new RegExp(manifest.testFile));
});

test("strict constitution profile matches this repository", () => {
  assert.ok(read(path.join(factory, "presets", "constitution", "strict.md")).equals(read(path.join(root, "CONSTITUTION.md"))));
});
