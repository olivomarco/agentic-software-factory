const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { GATE_LABELS } = require("./policy.cjs");

// Absent where only .github/factory is copied (the rendered-presets test).
const dir = path.join(__dirname, "..", "workflows");
const skip = !fs.existsSync(path.join(dir, "risk-gate.yml"));
const read = (f) => fs.readFileSync(path.join(dir, f), "utf8");
const files = skip ? [] : fs.readdirSync(dir).filter((f) => f.endsWith(".yml"));

test("every workflow_run trigger names a workflow that exists", { skip }, () => {
  const names = new Set(files.map((f) => /^name: "?([^"\n]+)"?$/m.exec(read(f))?.[1]));
  for (const dynamic of ["Copilot cloud agent", "Copilot"]) names.add(dynamic); // the agent and code review: dynamic workflows, not files
  for (const f of files) {
    for (const [, list] of read(f).matchAll(/^\s+workflows: \[(.*)\]$/gm)) {
      for (const n of list.split(",").map((x) => x.trim().replace(/^"|"$/g, ""))) assert.ok(names.has(n), `${f}: no workflow named "${n}"`);
    }
  }
});

test("the risk gate re-runs on exactly the labels its verdict reads", { skip }, () => {
  const labels = /contains\(fromJSON\('(\[[^']*\])'\), github\.event\.label\.name\)/.exec(read("risk-gate.yml"));
  assert.ok(labels, "risk-gate.yml filters label events");
  assert.deepStrictEqual(JSON.parse(labels[1]), GATE_LABELS);
});
