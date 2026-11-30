const test = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const presets = path.join(__dirname, "presets");
const read = (file) => fs.readFileSync(file);
test("preset dotnet: commands, CodeQL and stackRules", () => {
  const manifest = JSON.parse(read(path.join(presets, "dotnet", "manifest.json")));
  assert.ok(manifest.codeqlLanguages.includes("csharp"));
  for (const key of ["install", "test", "start"]) assert.match(manifest[key], /^dotnet /, key);
  assert.match(manifest.architecture.layers, /Api → Application → Domain/);
  const rules = require("./policy.cjs").stackRules(manifest);
  const sensitive = (f) => rules.sensitive.some((r) => r.test(f));
  assert.ok(rules.testFile.test("tests/App.Api.Tests/FooTests.cs"));
  assert.ok(rules.testFile.test("FooTests.cs"));
  assert.ok(!rules.testFile.test("src/Foo.cs"));
  for (const f of ["src/App.Api/App.Api.csproj", "App.sln", "Directory.Packages.props", "global.json", "nested/global.json", "NuGet.config", "NuGet.Config", "nested/nuget.config"]) {
    assert.ok(sensitive(f), f);
  }
  assert.ok(!sensitive("src/Foo.cs"));
  assert.ok(!sensitive("nested/notglobal.json"));
  assert.ok(!sensitive("nested/notnuget.config"));
});
test("preset dotnet: changed-test command passes a class filter and fails closed", () => {
  const dir = path.join(presets, "dotnet");
  const manifest = JSON.parse(read(path.join(dir, "manifest.json")));
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "dotnet-preset-"));
  try {
    const log = path.join(temp, "args");
    fs.writeFileSync(path.join(temp, "dotnet"), '#!/bin/sh\nprintf "%s\\n" "$@" > "$ARGS_LOG"\nexit "${DOTNET_STATUS:-0}"\n');
    fs.chmodSync(path.join(temp, "dotnet"), 0o755);
    const env = { ...process.env, PATH: `${temp}:${process.env.PATH}`, ARGS_LOG: log };
    const file = "tests/App.Api.Tests/FooTests.cs";
    const [cmd, ...args] = manifest.testOne.split(/\s+/).map((a) => a.replace("{file}", file));
    const result = spawnSync(cmd, args, { cwd: dir, env, encoding: "utf8" });
    assert.strictEqual(result.status, 0, result.stderr);
    assert.deepStrictEqual(read(log).toString().trim().split("\n"), [
      "test", "tests/App.Api.Tests", "--filter", "FullyQualifiedName~.FooTests.",
      "--", "RunConfiguration.TreatNoTestsAsError=true",
    ]);
    const nestedArgs = manifest.testOne.split(/\s+/).slice(1).map((a) => a.replace("{file}", "tests/App.Api.Tests/Handlers/FooTests.cs"));
    assert.strictEqual(spawnSync(cmd, nestedArgs, { cwd: dir, env }).status, 0);
    assert.deepStrictEqual(read(log).toString().trim().split("\n"), [
      "test", "tests/App.Api.Tests", "--filter", "FullyQualifiedName~.FooTests.",
      "--", "RunConfiguration.TreatNoTestsAsError=true",
    ]);
    assert.strictEqual(spawnSync(cmd, args, { cwd: dir, env: { ...env, DOTNET_STATUS: "1" } }).status, 1);
    assert.notStrictEqual(spawnSync(cmd, ["../FooTests.cs"], { cwd: dir, env }).status, 0);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
