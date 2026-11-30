const test = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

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

test("preset java-spring-boot: stackRules spot check", () => {
  const manifest = JSON.parse(read(path.join(presets, "java-spring-boot", "manifest.json")));
  const rules = require("./policy.cjs").stackRules(manifest);
  assert.ok(rules.testFile.test("src/test/java/FooTest.java"));
  assert.ok(!rules.testFile.test("src/test/resources/application.yml"));
  assert.ok(!rules.testFile.test("src/main/java/Foo.java"));
  assert.ok(rules.sensitive.some((r) => r.test("pom.xml")));
  assert.ok(!rules.sensitive.some((r) => r.test("src/main/java/Foo.java")));
  assert.deepStrictEqual(manifest.codeqlLanguages, ["java-kotlin", "actions"]);
});

test("preset java-spring-boot: testOne converts source paths to Surefire selectors", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "java-test-one-"));
  const argsFile = path.join(dir, "args");
  const script = path.join(presets, "java-spring-boot", "scripts", "test-one.sh");
  fs.writeFileSync(
    path.join(dir, "mvn"),
    '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$MAVEN_ARGS_FILE"\n',
    { mode: 0o755 },
  );

  try {
    for (const [file, selector] of [
      ["src/test/java/com/example/app/FooTest.java", "com.example.app.FooTest"],
      ["service/src/test/kotlin/com/example/app/FooTests.kt", "com.example.app.FooTests"],
    ]) {
      const result = spawnSync("bash", [script, file], {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${dir}:${process.env.PATH}`,
          MAVEN_ARGS_FILE: argsFile,
        },
      });
      assert.strictEqual(result.status, 0, result.stderr);
      assert.deepStrictEqual(fs.readFileSync(argsFile, "utf8").trim().split("\n"), [
        "-B",
        "test",
        `-Dtest=${selector}`,
      ]);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("preset java-spring-boot: bootstrap enforces a parseable Java 21 minimum", () => {
  const script = path.join(presets, "java-spring-boot", "scripts", "bootstrap.sh");
  const run = (version) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "java-bootstrap-"));
    const argsFile = path.join(dir, "args");
    fs.writeFileSync(
      path.join(dir, "java"),
      '#!/bin/sh\nprintf \'%s\\n\' "$JAVA_VERSION_OUTPUT"\n',
      { mode: 0o755 },
    );
    fs.writeFileSync(
      path.join(dir, "mvn"),
      '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$MAVEN_ARGS_FILE"\n',
      { mode: 0o755 },
    );
    const result = spawnSync("bash", [script], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        JAVA_VERSION_OUTPUT: version,
        MAVEN_ARGS_FILE: argsFile,
      },
    });
    const mavenArgs = fs.existsSync(argsFile)
      ? fs.readFileSync(argsFile, "utf8").trim().split("\n")
      : null;
    fs.rmSync(dir, { recursive: true, force: true });
    return { ...result, mavenArgs };
  };

  const supported = run('openjdk version "21.0.2" 2024-01-16');
  assert.strictEqual(supported.status, 0, supported.stderr);
  assert.deepStrictEqual(supported.mavenArgs, ["-B", "install", "-DskipTests"]);

  const old = run('openjdk version "17.0.17" 2024-10-15');
  assert.notStrictEqual(old.status, 0);
  assert.strictEqual(old.mavenArgs, null);

  const unparseable = run("OpenJDK Runtime Environment");
  assert.notStrictEqual(unparseable.status, 0);
  assert.strictEqual(unparseable.mavenArgs, null);
});

test("preset java-spring-boot: Maven, ArchUnit, and package discovery are configured", () => {
  const dir = path.join(presets, "java-spring-boot");
  const manifest = JSON.parse(read(path.join(dir, "manifest.json")));
  const devcontainer = read(path.join(dir, ".devcontainer", "devcontainer.json")).toString();
  const architecture = read(path.join(dir, manifest.invariantsTest)).toString();
  const instructions = read(path.join(dir, ".github", "instructions", "test.instructions.md")).toString();

  assert.strictEqual(manifest.testOne, "bash scripts/test-one.sh {file}");
  assert.ok(manifest.files.includes("scripts/test-one.sh"));
  assert.match(devcontainer, /"ghcr\.io\/devcontainers\/features\/java:1": \{\s*"version": "none",\s*"installMaven": "true"/);
  assert.match(architecture, /@AnalyzeClasses\(packagesOf = ArchitectureTest\.class/);
  assert.match(instructions, /archunit-junit5.*test scope/);
});
