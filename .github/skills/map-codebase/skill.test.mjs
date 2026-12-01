import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const skills = new URL("..", import.meta.url).pathname;
const frontmatter = (dir) => readFileSync(join(skills, dir, "SKILL.md"), "utf8").match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";

test("every skill, map-codebase included, has a name and a description", () => {
  const dirs = readdirSync(skills, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  assert.ok(dirs.includes("map-codebase"));
  for (const dir of dirs) {
    const fm = frontmatter(dir);
    assert.match(fm, /^name: .+/m, `${dir} name`);
    assert.match(fm, /^description: .+/m, `${dir} description`);
  }
});
