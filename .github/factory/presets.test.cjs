const test = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { stackRules } = require("./policy.cjs");
const root = path.join(__dirname, "..", "..");
const presets = path.join(__dirname, "presets");
const read = (file) => fs.readFileSync(file);
const headings = (file) =>
  read(file).toString().split("\n").filter((l) => /^#{1,2} /.test(l));
const folders = fs
  .readdirSync(presets, { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name !== "constitution")
  .map((d) => d.name);

const REQUIRED = [
  "testFile", "test", "testOne", "sensitive", "setupAction", "install", "start",
  "codeqlLanguages", "devcontainerImage", "architecture", "invariantsTest", "files",
];
const filled = (v) =>
  Array.isArray(v) ? v.length > 0 : v && typeof v === "object" ? Object.keys(v).length > 0 : Boolean(v);

for (const name of folders) {
  const dir = path.join(presets, name);
  const manifest = JSON.parse(read(path.join(dir, "manifest.json")));

  test(`preset ${name}: manifest is complete and valid`, () => {
    for (const key of REQUIRED) assert.ok(filled(manifest[key]), `${key} missing or empty`);
    assert.doesNotThrow(() => new RegExp(manifest.testFile), "testFile");
    for (const s of manifest.sensitive) assert.doesNotThrow(() => new RegExp(s), s);
    assert.ok(filled(manifest.architecture.name) && filled(manifest.architecture.layers));
  });

  test(`preset ${name}: invariants test and listed files exist`, () => {
    assert.ok(fs.existsSync(path.join(dir, manifest.invariantsTest)), manifest.invariantsTest);
    for (const f of manifest.files) assert.ok(fs.existsSync(path.join(dir, f)), f);
  });
}

test("preset node: files match the repo and the manifest matches stack.json", () => {
  const dir = path.join(presets, "node");
  const manifest = JSON.parse(read(path.join(dir, "manifest.json")));
  for (const f of manifest.files) {
    assert.ok(read(path.join(dir, f)).equals(read(path.join(root, f))), `${f} differs from the repo`);
  }
  const stack = JSON.parse(read(path.join(__dirname, "stack.json")));
  for (const key of ["testFile", "test", "testOne", "sensitive"]) {
    assert.deepStrictEqual(manifest[key], stack[key], key);
  }
  assert.strictEqual(manifest.test, "npm test");
  assert.strictEqual(manifest.start, "npm start");
  assert.deepStrictEqual(manifest.codeqlLanguages, ["javascript-typescript", "actions"]);
});

test("preset rust: stackRules treat tests/ as tests and Cargo files as sensitive", () => {
  const manifest = JSON.parse(read(path.join(presets, "rust", "manifest.json")));
  const rules = stackRules(manifest);
  assert.ok(rules.testFile.test("tests/x.rs"));
  assert.ok(!rules.testFile.test("tests/nested/x.rs"));
  assert.ok(!rules.testFile.test("src/lib.rs"));
  assert.ok(rules.sensitive.some((r) => r.test("Cargo.toml")));
  assert.ok(rules.sensitive.some((r) => r.test("Cargo.lock")));
  assert.ok(rules.sensitive.some((r) => r.test("rust-toolchain.toml")));
  assert.ok(!rules.sensitive.some((r) => r.test("src/lib.rs")));
});

test("preset rust: testOne maps a test path to its Cargo target", () => {
  const dir = path.join(presets, "rust");
  const manifest = JSON.parse(read(path.join(dir, "manifest.json")));
  const argsFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "rust-test-one-")), "args");

  try {
    const cargoDir = path.dirname(argsFile);
    const cargo = path.join(cargoDir, "cargo");
    fs.writeFileSync(cargo, '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$CARGO_ARGS_FILE"\n');
    fs.chmodSync(cargo, 0o755);
    const [cmd, ...args] = manifest.testOne
      .split(/\s+/)
      .map((arg) => arg.replace("{file}", "tests/architecture.rs"));
    const result = spawnSync(cmd, args, {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        CARGO_ARGS_FILE: argsFile,
        PATH: `${cargoDir}:${process.env.PATH}`,
      },
    });

    assert.equal(result.status, 0, result.stderr);
    assert.deepStrictEqual(fs.readFileSync(argsFile, "utf8").trim().split("\n"), [
      "test",
      "--test",
      "architecture",
    ]);
  } finally {
    fs.rmSync(path.dirname(argsFile), { recursive: true, force: true });
  }
});

test("preset node-typescript: stackRules treat .test.ts as a test and tsconfig.json as sensitive", () => {
  const manifest = JSON.parse(read(path.join(presets, "node-typescript", "manifest.json")));
  const rules = require("./policy.cjs").stackRules(manifest);
  assert.ok(rules.testFile.test("x.test.ts"));
  assert.ok(!rules.testFile.test("src/x.ts"));
  assert.ok(rules.sensitive.some((r) => r.test("tsconfig.json")));
  assert.match(read(path.join(presets, "node-typescript", ".github/workflows/ci.yml")).toString(), /tsc --noEmit/);
});

test("constitution profiles: strict is the root file, prototype keeps its articles", () => {
  const strict = path.join(presets, "constitution", "strict.md");
  const prototype = path.join(presets, "constitution", "prototype.md");
  assert.ok(read(strict).equals(read(path.join(root, "CONSTITUTION.md"))));
  assert.deepStrictEqual(headings(prototype), headings(strict));
  const text = (file, h) =>
    fs.readFileSync(file, "utf8").split(`## ${h}`)[1].split("\n## ")[0];
  assert.match(text(prototype, "Write decisions down"), /only for dependencies, security and stored data/);
  assert.match(text(prototype, "Evidence over assertion"), /screenshots are optional/);
  assert.doesNotMatch(text(strict, "Evidence over assertion"), /screenshots are optional/);
});
