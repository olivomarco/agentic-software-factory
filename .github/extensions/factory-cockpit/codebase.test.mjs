import test from "node:test";
import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { detectPreset, repoHasCode, SHAPES } from "./codebase.mjs";

const files = (...f) => f;
const spring = { "pom.xml": "<parent>spring-boot-starter-parent</parent>" };
const read = (map) => (p) => map[p] ?? "";

test("this repo is node with the API and static frontend shape", () => {
  const repo = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter(Boolean);
  const got = detectPreset(repo, (p) => readFileSync(p, "utf8"));
  assert.deepEqual(got, { preset: "node", shape: "api-static-frontend" });
  assert.equal(repoHasCode(repo), true);
});

test("each preset is detected from its markers", () => {
  const cases = [
    ["rust", files("Cargo.toml", "src/main.rs")],
    ["go", files("go.mod", "main.go")],
    ["dotnet", files("src/App/App.csproj")],
    ["dotnet", files("App.sln")],
    ["java-spring-boot", files("pom.xml"), spring],
    ["java-spring-boot", files("build.gradle.kts"), { "build.gradle.kts": "org.springframework.boot" }],
    ["python", files("pyproject.toml")],
    ["python", files("requirements-dev.txt")],
    ["python", files("setup.py")],
    ["node-typescript", files("package.json", "tsconfig.json"), { "package.json": '{"dependencies":{"x":"1"}}' }],
    ["node", files("package.json"), { "package.json": '{"name":"a"}' }],
  ];
  for (const [preset, list, map] of cases) {
    assert.equal(detectPreset(list, read(map || {})).preset, preset, list.join());
    assert.equal(detectPreset(list, read(map || {})).shape, SHAPES[preset]);
  }
});

test("dependencies rule out node, and unknown stacks return none", () => {
  for (const key of ["dependencies", "devDependencies"]) {
    const pkg = JSON.stringify({ [key]: { x: "1" } });
    assert.equal(detectPreset(["package.json"], read({ "package.json": pkg })).preset, null);
  }
  assert.deepEqual(detectPreset(["pom.xml"], read({ "pom.xml": "<project/>" })), { preset: null, shape: null });
  assert.deepEqual(detectPreset(["index.php"]), { preset: null, shape: null });
});

test("repo has code only outside the factory layer and root Markdown", () => {
  assert.equal(repoHasCode([".github/a.yml", ".devcontainer/d.json", "scripts/b.sh", "docs/x/y.png", "README.md", "AGENTS.md"]), false);
  assert.equal(repoHasCode(["README.md", "docs/a.md", "src/a.js"]), true);
  assert.equal(repoHasCode(["notes/a.md"]), true);
});

const presets = ".github/factory/presets";
test("every detectable preset is a catalogue folder", { skip: !existsSync(presets) }, () => {
  const folders = readdirSync(presets);
  for (const name of Object.keys(SHAPES)) assert.ok(folders.includes(name), name);
});
