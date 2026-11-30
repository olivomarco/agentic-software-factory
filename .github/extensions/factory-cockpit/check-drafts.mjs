import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const FILES = ["ARCHITECTURE.md", "CODING_STANDARDS.md", "GLOSSARY.md"];
const PLACEHOLDER = /\[ASK USER\]|\bTODO\b|\bTBD\b/;
const BULLET = /^\s*(?:[-*+]|\d+[.)])\s/;
const PATH = /[^\s`'"()<>,;]*(?:\/|\.(?:mjs|cjs|js|json|md|html|css|ya?ml|sh))[^\s`'"()<>,;]*/g;

const cited = (line) =>
  (line.match(PATH) ?? [])
    .filter((t) => !t.includes("://"))
    .map((t) => t.replace(/:\d+(?:-\d+)?$/, "").replace(/[.:!?]+$/, ""))
    .filter(Boolean);

// Returns [{ file, line, message }] for every failing draft line.
export function checkDrafts(root, files = FILES) {
  const failures = [];
  for (const file of files) {
    const path = join(root, file);
    if (!existsSync(path)) continue;
    readFileSync(path, "utf8").split("\n").forEach((text, i) => {
      const line = i + 1;
      if (PLACEHOLDER.test(text)) failures.push({ file, line, message: "leftover placeholder" });
      if (!BULLET.test(text)) return;
      const paths = cited(text);
      if (!paths.some((p) => existsSync(join(root, p)))) {
        failures.push({ file, line, message: paths.length ? `cites no existing path (${paths.join(", ")})` : "cites no repo path" });
      }
    });
  }
  return failures;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const failures = checkDrafts(process.argv[2] ?? process.cwd());
  for (const f of failures) console.error(`${f.file}:${f.line}: ${f.message}`);
  process.exit(failures.length ? 1 : 0);
}
