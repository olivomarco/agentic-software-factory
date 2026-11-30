const test = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { stackRules } = require("./policy.cjs");
const presets = path.join(__dirname, "presets");
const read = (file) => fs.readFileSync(file);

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
