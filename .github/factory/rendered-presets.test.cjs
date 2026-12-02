const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("factory checks pass after rendering the Python stack", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "factory-python-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const factory = path.join(root, ".github", "factory");
  fs.cpSync(__dirname, factory, { recursive: true });
  fs.rmSync(path.join(factory, "rendered-presets.test.cjs"));
  // Children never get the hub's own files (distribution.json hubOnly).
  for (const f of ["hub.cjs", "hub.test.cjs"]) fs.rmSync(path.join(factory, f));
  fs.cpSync(path.join(__dirname, "..", "extensions", "factory-cockpit"),
    path.join(root, ".github", "extensions", "factory-cockpit"), { recursive: true });
  const preset = path.join(factory, "presets", "python");
  const manifest = JSON.parse(fs.readFileSync(path.join(preset, "manifest.json")));
  for (const file of manifest.files) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(preset, file), target);
  }
  fs.copyFileSync(path.join(factory, "presets", "constitution", "prototype.md"), path.join(root, "CONSTITUTION.md"));
  fs.writeFileSync(path.join(factory, "stack.json"), JSON.stringify(manifest));
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, ["--test", ".github/factory/*.test.cjs", ".github/extensions/factory-cockpit/*.test.mjs"],
    { cwd: root, encoding: "utf8", env });
  assert.strictEqual(result.status, 0, result.stdout + result.stderr);
});
