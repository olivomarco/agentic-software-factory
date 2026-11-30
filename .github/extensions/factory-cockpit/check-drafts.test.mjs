import test from "node:test";
import assert from "node:assert";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

test("a glossary entry without a path is reported", () => {
  const root = repo({ ...good, "GLOSSARY.md": "- **Term**: a thing\n" });
  assert.equal(checkDrafts(root)[0].file, "GLOSSARY.md");
});

test("the command exits non-zero on failure and zero on success", () => {
  const run = (root) => spawnSync("node", [new URL("./check-drafts.mjs", import.meta.url).pathname, root]);
  assert.equal(run(repo(good)).status, 0);
  assert.equal(run(repo({ ...good, "GLOSSARY.md": "TODO\n" })).status, 1);
});
