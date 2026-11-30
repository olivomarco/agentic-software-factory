const test = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const presets = path.join(__dirname, "presets");
const read = (file) => fs.readFileSync(file);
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
