const test = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const presets = path.join(__dirname, "presets");
const read = (file) => fs.readFileSync(file);
test("preset go: stackRules treat _test.go as tests and go.mod/go.sum as sensitive", () => {
  const manifest = JSON.parse(read(path.join(presets, "go", "manifest.json")));
  const { stackRules } = require("./policy.cjs");
  const rules = stackRules(manifest);
  const sensitive = (f) => rules.sensitive.some((r) => r.test(f));
  assert.ok(rules.testFile.test("x_test.go"));
  assert.ok(!rules.testFile.test("internal/x.go"));
  assert.ok(sensitive("go.mod") && sensitive("go.sum"));
  assert.ok(!sensitive("internal/x.go"));
  assert.ok(manifest.codeqlLanguages.includes("go"));
  assert.strictEqual(manifest.test, "go test -count=1 ./...");
  assert.strictEqual(manifest.testOne, "bash scripts/test-one.sh {file}");
  assert.ok(manifest.files.includes("scripts/test-one.sh"));
  const ci = read(path.join(presets, "go", ".github/workflows/ci.yml")).toString();
  assert.match(ci, /^  factory:$/m);
  assert.match(ci, /node --test "\.github\/factory\/\*\.test\.cjs" "\.github\/extensions\/factory-cockpit\/\*\.test\.mjs"/);
});
test("preset go: testOne runs all tests in the containing package", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "go-preset-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  const argsFile = path.join(dir, "go-args");
  const fakeGo = path.join(bin, "go");
  fs.writeFileSync(fakeGo, '#!/bin/sh\nprintf "%s\\n" "$@" > "$GO_ARGS"\n');
  fs.chmodSync(fakeGo, 0o755);
  const result = spawnSync(
    "bash",
    [path.join(presets, "go", "scripts/test-one.sh"), "internal/x_test.go"],
    {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, GO_ARGS: argsFile, PATH: `${bin}:${process.env.PATH}` },
    },
  );
  assert.strictEqual(result.status, 0, result.stderr);
  assert.deepStrictEqual(read(argsFile).toString().trim().split("\n"), ["test", "-count=1", "./internal"]);
});
