import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const FILES = ["ARCHITECTURE.md", "CODING_STANDARDS.md", "GLOSSARY.md"];
const PLACEHOLDER = /\[ASK USER\]|\bTODO\b|\bTBD\b/;
const BULLET = /^\s*(?:[-*+]|\d+[.)])\s/;
const GLOSSARY_ENTRY = /^\s*\*\*.+?\*\*:\s*/;
const HEADING = /^\s*#{1,6}\s/;
const TOKEN = /[^\s`'"()<>,;]+/g;

// Every token that could name a file; the filesystem decides which do.
const cited = (line) =>
  (line.match(TOKEN) ?? [])
    .filter((t) => !t.includes("://"))
    .map((t) => t.replace(/[.,!?]+$/, "").replace(/:\d+(?:-\d+)?$/, "").replace(/[.:!?]+$/, ""))
    .filter(Boolean);

const isFile = (p) => existsSync(p) && statSync(p).isFile();

const hasExistingCitation = (root, text) =>
  cited(text).some((path) => {
    if (isAbsolute(path)) return false;
    const candidate = resolve(root, path);
    const fromRoot = relative(root, candidate);
    return fromRoot !== ".." && !fromRoot.startsWith(`..${sep}`) && !isAbsolute(fromRoot) && isFile(candidate);
  });

// Returns [{ file, line, message }] for every failing draft line.
export function checkDrafts(root, files = FILES) {
  const failures = [];
  root = resolve(root);
  for (const file of files) {
    const path = join(root, file);
    if (!existsSync(path)) {
      failures.push({ file, line: 1, message: "missing draft" });
      continue;
    }
    const lines = readFileSync(path, "utf8").split("\n");
    lines.forEach((text, i) => {
      const line = i + 1;
      if (PLACEHOLDER.test(text)) failures.push({ file, line, message: "leftover placeholder" });
      if (BULLET.test(text) && !hasExistingCitation(root, text)) {
        const paths = cited(text).filter((t) => /[/.]/.test(t));
        failures.push({ file, line, message: paths.length ? `cites no existing path (${paths.join(", ")})` : "cites no repo path" });
      }
      if (file === "GLOSSARY.md" && GLOSSARY_ENTRY.test(text)) {
        let end = i + 1;
        while (end < lines.length && !HEADING.test(lines[end]) && !GLOSSARY_ENTRY.test(lines[end])) end++;
        if (!hasExistingCitation(root, lines.slice(i, end).join("\n"))) {
          failures.push({ file, line, message: "glossary entry cites no existing path" });
        }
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
