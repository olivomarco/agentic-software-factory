import test from "node:test";
import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { detectPreset, mapCodebasePrompt, repoHasCode, RULE_FILES, SHAPES } from "./codebase.mjs";

const files = (...f) => f;
const spring = { "pom.xml": "<parent>spring-boot-starter-parent</parent>" };
const read = (map) => (p) => map[p] ?? "";

const inOwnRepo = existsSync("package.json") && JSON.parse(readFileSync("package.json", "utf8")).name === "sdlc-factory-demo";

test("this repo is node with the API and static frontend shape", { skip: !inOwnRepo }, () => {
  const repo = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter(Boolean);
  const got = detectPreset(repo, (p) => readFileSync(p, "utf8"));
  assert.deepEqual(got, { preset: "node", shape: SHAPES.node });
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

test("nested project markers are detected with their matching manifest", () => {
  const list = ["api/package.json", "api/tsconfig.json"];
  assert.equal(detectPreset(list, read({ "api/package.json": '{"name":"api"}' })).preset, "node-typescript");
  assert.equal(detectPreset(["service/go.mod"], read()).preset, "go");
  assert.equal(detectPreset(["service/build.gradle", "service/src/main/java/App.java"], read({
    "service/build.gradle": "org.springframework.boot",
  })).preset, "java-spring-boot");
});

test("TypeScript takes precedence over Node regardless of manifest order", () => {
  const list = ["package.json", "web/package.json", "web/tsconfig.json"];
  const manifests = read({ "package.json": '{"private":true}', "web/package.json": '{"name":"web"}' });
  for (const order of [list, [...list].reverse()]) {
    assert.deepEqual(detectPreset(order, manifests), { preset: "node-typescript", shape: SHAPES["node-typescript"] });
  }
});

test("invalid manifests do not hide other valid projects", () => {
  for (const content of ["{", "null", "[]"]) {
    const manifests = read({ "package.json": content, "web/package.json": '{"name":"web"}' });
    for (const list of [
      ["package.json", "web/package.json", "web/tsconfig.json"],
      ["web/tsconfig.json", "web/package.json", "package.json"],
    ]) {
      assert.equal(detectPreset(list, manifests).preset, "node-typescript");
    }
    assert.equal(detectPreset(["package.json", "web/package.json"], manifests).preset, "node");
  }
});

test("factory-layer markers do not determine the application preset", () => {
  for (const dir of [".github", ".devcontainer", "scripts", "docs"]) {
    assert.equal(detectPreset([`${dir}/Cargo.toml`, "package.json"], read({ "package.json": "{}" })).preset, "node");
    assert.deepEqual(detectPreset([`${dir}/package.json`, `${dir}/tsconfig.json`], read({
      [`${dir}/package.json`]: "{}",
    })), { preset: null, shape: null });
  }
});

test("invalid package manifests return none and read failures surface", () => {
  for (const content of ["{", "null", "[]", '"package"', "42", "true"]) {
    assert.deepEqual(detectPreset(["package.json"], read({ "package.json": content })), { preset: null, shape: null });
  }
  assert.throws(() => detectPreset(["package.json"], () => {
    throw new Error("read failed");
  }), /read failed/);
});

test("a dependency-free manifest with empty dependency maps selects node", () => {
  const read = () => '{"dependencies":{},"devDependencies":{}}';
  assert.equal(detectPreset(["package.json"], read).preset, "node");
  assert.equal(detectPreset(["package.json"], () => '{"dependencies":{"a":"1"}}').preset, null);
});

test("repo has code only outside the factory layer and root Markdown", () => {
  assert.equal(repoHasCode([".github/a.yml", ".devcontainer/d.json", "scripts/b.sh", "docs/x/y.png", "README.md", "AGENTS.md"]), false);
  assert.equal(repoHasCode(["README.md", "docs/a.md", "src/a.js"]), true);
  assert.equal(repoHasCode(["notes/a.md"]), true);
});

const presets = ".github/factory/presets";
test("every detectable preset is a catalogue folder", { skip: !existsSync(presets) }, () => {
  const folders = readdirSync(presets);
  for (const name of Object.keys(SHAPES)) {
    assert.ok(folders.includes(name), name);
    assert.equal(SHAPES[name], JSON.parse(readFileSync(`${presets}/${name}/manifest.json`, "utf8")).architecture.name, name);
  }
});

test("the prompt names the skill, the detection, ask_user and asking before push", () => {
  const p = mapCodebasePrompt("o/r", { preset: "node", shape: "api-static-frontend" }, []);
  for (const part of ["map-codebase", "node", "api-static-frontend", "ask_user", "Ask me before every push"]) assert.match(p, new RegExp(part));
  assert.doesNotMatch(p, /in place|Do not rewrite/);
});

test("with no match the prompt says none, ask me", () => {
  assert.match(mapCodebasePrompt("o/r", { preset: null, shape: null }, []), /none, ask me/);
});

test("when the rule files exist the prompt says to update in place", () => {
  const p = mapCodebasePrompt("o/r", { preset: "node", shape: "api-static-frontend" }, RULE_FILES);
  assert.match(p, /^Redo/);
  assert.match(p, /update them in place/);
  assert.match(p, /Do not rewrite/);
});
