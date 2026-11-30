---
name: map-codebase
description: Draft this repo's ARCHITECTURE.md, CODING_STANDARDS.md and GLOSSARY.md from the existing code, with a cited file behind every claim. Use when the maintainer asks to map the codebase, from the cockpit's Foundations panel (Map codebase), or to redo the rule files against code that has moved on.
---

Adapted from `acquire-codebase-knowledge` in `github/awesome-copilot` (see `../README.md`). It keeps the rule "only write what the files prove" and drops the seven `docs/codebase/` docs. This skill drafts the three rule files instead.

## Rules

- **Cite or ask.** Every rule, layer, invariant and glossary term names at least one repo-relative file that supports it, inline (`src/server.js`). A claim with no file to cite becomes a question. Do not write it.
- **No markers.** Never leave `[ASK USER]`, `TODO` or `TBD` in a file.
- **Do not guess or skip the two checks below.** Run the commands; do not eyeball the result.

## 1. Preset and shape

Run the detection module from the repo root:

```bash
git ls-files | node --input-type=module -e '
import { readFileSync } from "node:fs";
import { detectPreset, repoHasCode } from "./.github/extensions/factory-cockpit/codebase.mjs";
const files = readFileSync(0, "utf8").split("\n").filter(Boolean);
const read = (p) => { try { return readFileSync(p, "utf8"); } catch { return ""; } };
console.log(JSON.stringify({ hasCode: repoHasCode(files), ...detectPreset(files, read) }));'
```

Report the detected preset and shape. Ask the maintainer to confirm or change them. When `preset` is `null`, say no preset matches and ask which to start from. If `hasCode` is false, stop: there is nothing to map.

Then read that preset's `CODING_STANDARDS.md` and recommended shape from `.github/factory/presets/`, when the folder exists. Use them as the starting point and adjust both to the code. When it does not exist, start from the code alone.

## 2. Investigate

Read the README, any spec or design files, the manifests, entry points, tests and CI config. Note what the files show: layers and who may import whom, the API contract, invariants the code enforces, naming and test conventions, and the names the code uses for domain concepts.

## 3. Ask

Every open item goes through `ask_user`, one question at a time, each with your recommended answer (see the `grilling` skill). Open items are:

- intent that the code cannot show (the upstream `[ASK USER]` items);
- every claim you could not cite;
- every glossary term the maintainer has not confirmed.

Write the answer and its reason into the draft, with a file to cite. Leave no marker behind.

## 4. Write

- `ARCHITECTURE.md`, in this repo's sections: Layers (with rules), HTTP API contract, Invariants, and a "Drift" note in each section that needs one. Match the existing file's headings when it exists.
- `CODING_STANDARDS.md`: one rule per bullet, each citing a file.
- `GLOSSARY.md`, in the `domain-modeling` skill's format (`../domain-modeling/GLOSSARY-FORMAT.md`), built from the names the code uses. Each entry cites a file.

**Drift.** When the code contradicts a rule the maintainer confirms, the rule goes in the draft. The contradicting code goes under that section's "Drift" note, with a citation.

**Redo.** When a rule file already exists, edit it in place. Keep statements that still hold. For each one the code now contradicts, ask the maintainer through `ask_user` and name the contradicting file. Add what is new. Never regenerate a file wholesale.

## 5. Check the drafts

Run the draft check and fix every failure it prints, then run it again until it exits 0:

```bash
node .github/extensions/factory-cockpit/check-drafts.mjs
```

## 6. Deliver

Ask the maintainer before you commit or push. On a yes, open one pull request with the three drafts, using the `pr` skill.
