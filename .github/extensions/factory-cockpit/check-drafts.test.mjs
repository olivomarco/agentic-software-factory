import test from "node:test";
import assert from "node:assert";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { spawnSync } from "node:child_process";
import { checkDrafts } from "./check-drafts.mjs";

const repo = (files) => {
  const root = mkdtempSync(join(tmpdir(), "drafts-"));
  mkdirSync(join(root, "backend"));
  writeFileSync(join(root, "backend/app.js"), "");
  for (const [name, body] of Object.entries(files)) writeFileSync(join(root, name), body);
  return root;
};
const good = {
  "ARCHITECTURE.md": "# Arch\n\nProse needs no citation.\n\n- Routes live in `backend/app.js`.\n",
  "CODING_STANDARDS.md": "# Std\n- Keep it small (backend/app.js:3).\n",
  "GLOSSARY.md": "# Glossary\n- **Todo item**: see `backend/app.js`.\n",
};

test("a passing fixture of all three files reports nothing", () => {
  assert.deepEqual(checkDrafts(repo(good)), []);
});

test("placeholders are reported with file and line", () => {
  for (const p of ["[ASK USER]", "TODO", "TBD"]) {
    const root = repo({ ...good, "GLOSSARY.md": `# G\n\nx ${p}\n` });
    assert.deepEqual(checkDrafts(root).map(({ file, line }) => [file, line]), [["GLOSSARY.md", 3]]);
  }
});

test("a bullet citing no path or a missing path is reported", () => {
  const root = repo({ ...good, "ARCHITECTURE.md": "- No cite.\n- Missing `backend/nope.js`.\n" });
  assert.deepEqual(checkDrafts(root).map((f) => f.line), [1, 2]);
});

test("line-number citations allow sentence punctuation", () => {
  const root = repo({
    ...good,
    "CODING_STANDARDS.md": "- See backend/app.js:3.\n- See backend/app.js:3-5.\n",
  });
  assert.deepEqual(checkDrafts(root), []);
});

test("missing drafts and invalid roots are reported", () => {
  const root = repo(good);
  rmSync(join(root, "GLOSSARY.md"));
  assert.deepEqual(checkDrafts(root).map(({ file, line, message }) => [file, line, message]), [
    ["GLOSSARY.md", 1, "missing draft"],
  ]);
  assert.equal(checkDrafts(join(root, "missing-root")).length, 3);
});

test("root files with or without an extension count as citations", () => {
  const root = repo(good);
  for (const name of ["main.py", "main.go", "Cargo.toml", "Makefile"]) writeFileSync(join(root, name), "");
  writeFileSync(join(root, "ARCHITECTURE.md"), "- Entry is `main.py`.\n- Module in go: main.go.\n- Crate: Cargo.toml.\n- Build: `Makefile`.\n");
  assert.deepEqual(checkDrafts(root), []);
});

test("a directory or an absolute path is not a citation", () => {
  const root = repo(good);
  writeFileSync(join(root, "ARCHITECTURE.md"), `- Code in \`backend/\`.\n- See ${join(root, "backend/app.js")}.\n`);
  assert.deepEqual(checkDrafts(root).map((f) => f.line), [1, 2]);
});

test("citations outside the repository do not count", () => {
  const root = repo(good);
  const outside = join(root, "..", `${basename(root)}-outside.js`);
  writeFileSync(outside, "");
  writeFileSync(join(root, "ARCHITECTURE.md"), `- See ../${basename(outside)}.\n`);
  try {
    assert.deepEqual(checkDrafts(root).map((f) => f.line), [1]);
  } finally {
    rmSync(outside);
  }
});

test("a glossary entry without a path is reported", () => {
  const root = repo({ ...good, "GLOSSARY.md": "- **Term**: a thing\n" });
  assert.equal(checkDrafts(root)[0].file, "GLOSSARY.md");
});

test("canonical glossary entries check definitions through the next entry or heading", () => {
  const root = repo({
    ...good,
    "GLOSSARY.md": [
      "# Glossary",
      "",
      "**Todo item**:",
      "A thing to do.",
      "",
      "**Route**:",
      "A URL handled in `backend/app.js`.",
      "",
      "## Other terms",
      "",
      "**Setting**:",
      "A value in `backend/app.js`.",
    ].join("\n"),
  });
  assert.deepEqual(checkDrafts(root).map(({ file, line }) => [file, line]), [["GLOSSARY.md", 3]]);
});

test("the command exits non-zero on failure and zero on success", () => {
  const run = (root) => spawnSync("node", [new URL("./check-drafts.mjs", import.meta.url).pathname, root]);
  assert.equal(run(repo(good)).status, 0);
  assert.equal(run(repo({ ...good, "GLOSSARY.md": "TODO\n" })).status, 1);
  assert.equal(run(join(repo(good), "missing-root")).status, 1);
});
