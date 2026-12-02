const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const hub = require("./hub.cjs");

const ROOT = path.resolve(__dirname, "..", "..");
const sh = (dir, ...args) => { const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" }); assert.strictEqual(r.status, 0, r.stderr); return r.stdout.trim(); };
const put = (dir, p, text) => { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), text); };
const read = (dir, p) => fs.readFileSync(path.join(dir, p), "utf8");
const tmp = (t, name) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), name)); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

// The forms' labels and options are what parseForm and validate read.
const forms = (name) => fs.readFileSync(path.join(ROOT, ".github", "ISSUE_TEMPLATE", name), "utf8");
const labels = (yml) => [...yml.matchAll(/^\s+label: "?([^"\n]+)"?$/gm)].map((m) => m[1].trim());
const dropdown = (yml, id) => {
  const block = yml.split(/^\s+- type: /m).find((b) => new RegExp(`^\\s+id: ${id}$`, "m").test(b));
  return [...block.split(/^\s+options:$/m)[1].matchAll(/^\s+- "?([^"\n]+)"?$/gm)].map((m) => m[1].trim());
};

test("the issue forms ask exactly what the hub reads", () => {
  for (const file of ["factory-new-project.yml", "factory-update-project.yml"]) {
    for (const label of labels(forms(file))) assert.ok(hub.FIELDS[label] || hub.OPTIONS[label], `${file}: "${label}" is not in hub.cjs FIELDS or OPTIONS`);
  }
  const c = hub.choices();
  const yml = forms("factory-new-project.yml");
  assert.deepStrictEqual(dropdown(yml, "stack"), ["no stack", ...c.stacks]);
  assert.deepStrictEqual(dropdown(yml, "constitution"), ["no constitution", ...c.constitutions]);
  assert.deepStrictEqual(dropdown(yml, "sample"), ["no sample", ...c.samples]);
  // GitHub hides a form whose dropdown offers "None" (reserved, any case).
  for (const id of ["visibility", "stack", "constitution", "sample"]) assert.ok(!dropdown(yml, id).some((o) => /^none$/i.test(o)), id);
});

test("parseForm reads the issue-form markdown", () => {
  const spec = hub.parseForm("### Repository name\n\nshop\n\n### Description\n\n_No response_\n\n### Stack\n\nnode\n\n### Options\n\n- [X] Create a project board\n- [ ] Let integration pull requests merge without a human\n\n### First idea\n\nA cart\n\nwith totals\n\n### Unknown\n\nx");
  assert.deepStrictEqual(spec, { name: "shop", description: "", stack: "node", project: true, autoMergeIntegration: false, idea: "A cart\n\nwith totals" });
});

test("validate rejects bad names, unknown presets and a stack with a sample", () => {
  assert.deepStrictEqual(hub.validate("new", { name: "shop", stack: "node", constitution: "strict", sample: "no sample", maintainers: "@me @org/team" }), []);
  const errors = hub.validate("new", { name: "bad name", stack: "cobol", sample: "todo", maintainers: "@a b c!" });
  assert.match(errors.join("\n"), /Repository name/);
  assert.match(errors.join("\n"), /Stack\*\*: one of/);
  assert.match(errors.join("\n"), /pick one/);
  assert.match(errors.join("\n"), /`@c!`/);
  assert.deepStrictEqual(hub.validate("update", { repos: "a\norg/b", version: "v1.2.0" }), []);
  assert.match(hub.validate("update", { repos: "" }).join(), /Repositories/);
});

// A tiny hub: one distributed file of each kind, a node preset and a sample.
function fakeHub(t) {
  const dir = tmp(t, "hub-");
  sh(dir, "init", "-q", "-b", "main");
  put(dir, ".github/factory/distribution.json", read(ROOT, ".github/factory/distribution.json"));
  put(dir, ".github/factory/stack.json", "{}\n");
  put(dir, ".github/factory/models.json", "{}\n");
  put(dir, ".github/factory/hub.cjs", "hub only\n");
  put(dir, ".github/ISSUE_TEMPLATE/factory-new-project.yml", "hub only\n");
  put(dir, ".github/CODEOWNERS", "/.github/ @placeholder\n/docs/\n");
  put(dir, ".github/factory/presets/node/manifest.json", JSON.stringify({ test: "npm test", files: [".github/workflows/ci.yml"] }));
  put(dir, ".github/factory/presets/node/.github/workflows/ci.yml", "node ci\nstep 1\nstep 2\n");
  put(dir, ".github/factory/presets/constitution/strict.md", "# Strict\n");
  put(dir, ".github/factory/samples/todo/app/server.js", "sample\n");
  put(dir, ".github/workflows/ci.yml", "hub ci\n");
  put(dir, ".github/workflows/triage.md", "line 1\nline 2\nline 3\nline 4\nline 5\n");
  put(dir, ".github/workflows/gone.yml", "old\n");
  put(dir, ".github/workflows/edited-gone.yml", "old\n");
  put(dir, "docs/a.md", "a\n");
  put(dir, "scripts/run.sh", "#!/bin/sh\n");
  fs.chmodSync(path.join(dir, "scripts/run.sh"), 0o755);
  put(dir, "src/app.js", "not distributed\n");
  sh(dir, "add", "-A");
  sh(dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "v1");
  sh(dir, "tag", "v1.0.0");
  return dir;
}

test("buildTree copies the distributed files, minus the hub's, plus the choices", (t) => {
  const hubDir = fakeHub(t), out = tmp(t, "child-");
  const v = hub.buildTree(out, { name: "shop", description: "Sells", stack: "node", constitution: "strict", maintainers: "@org/devs" }, { hubDir, source: "org/factory", host: "example.ghe.com", request: "org/factory#7" });
  assert.strictEqual(v.ref, "v1.0.0");
  assert.ok(!fs.existsSync(path.join(out, ".github/factory/hub.cjs")));
  assert.ok(!fs.existsSync(path.join(out, ".github/ISSUE_TEMPLATE/factory-new-project.yml")));
  assert.ok(!fs.existsSync(path.join(out, "src/app.js")));
  assert.strictEqual(read(out, ".github/workflows/ci.yml"), "node ci\nstep 1\nstep 2\n");
  assert.strictEqual(JSON.parse(read(out, ".github/factory/stack.json")).preset, "node");
  assert.strictEqual(read(out, "CONSTITUTION.md"), "# Strict\n");
  assert.strictEqual(read(out, ".github/CODEOWNERS"), "/.github/ @org/devs\n/docs/\n");
  assert.match(read(out, "README.md"), /^# shop\n\nSells/);
  assert.ok(fs.statSync(path.join(out, "scripts/run.sh")).mode & 0o100);
  assert.deepStrictEqual(JSON.parse(read(out, ".github/factory/version.json")), { source: "org/factory", host: "example.ghe.com", ref: "v1.0.0", sha: sh(hubDir, "rev-parse", "HEAD"), request: "org/factory#7" });

  const withSample = tmp(t, "child-");
  hub.buildTree(withSample, { name: "todo", sample: "todo", requester: "alice" }, { hubDir });
  assert.strictEqual(read(withSample, "server.js"), "sample\n");
  assert.strictEqual(read(withSample, ".github/CODEOWNERS"), "/.github/ @alice\n/docs/\n");
  assert.strictEqual(read(withSample, ".github/workflows/ci.yml"), "hub ci\n");
});

test("applyUpdate merges the factory's changes onto the child's own edits", (t) => {
  const hubDir = fakeHub(t), child = tmp(t, "child-");
  const from = sh(hubDir, "rev-parse", "HEAD");
  hub.buildTree(child, { name: "shop", stack: "node" }, { hubDir });
  // The child edits: triage line 5, the preset's ci step 2, docs/a.md, edited-gone.yml; deletes gone.yml's sibling.
  put(child, ".github/workflows/triage.md", "line 1\nline 2\nline 3\nline 4\nline 5 (ours)\n");
  put(child, ".github/workflows/ci.yml", "node ci\nstep 1\nstep 2 (ours)\n");
  put(child, "docs/a.md", "ours\n");
  put(child, ".github/workflows/edited-gone.yml", "ours\n");
  put(child, ".github/factory/models.json", "{\"ours\":1}\n");
  // The factory moves on.
  put(hubDir, ".github/workflows/triage.md", "line 1 (factory)\nline 2\nline 3\nline 4\nline 5\n");
  put(hubDir, ".github/factory/presets/node/.github/workflows/ci.yml", "node ci (factory)\nstep 1\nstep 2\n");
  put(hubDir, ".github/workflows/ci.yml", "hub ci (factory)\n");
  put(hubDir, "docs/a.md", "factory\n");
  put(hubDir, "docs/new.md", "new\n");
  put(hubDir, ".github/factory/models.json", "{\"factory\":2}\n");
  put(hubDir, ".github/factory/hub.cjs", "hub only v2\n");
  fs.rmSync(path.join(hubDir, ".github/workflows/gone.yml"));
  fs.rmSync(path.join(hubDir, ".github/workflows/edited-gone.yml"));
  sh(hubDir, "add", "-A");
  sh(hubDir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "v2");
  const to = sh(hubDir, "rev-parse", "HEAD");

  const r = hub.applyUpdate(child, { hubDir, from, to });
  assert.strictEqual(read(child, ".github/workflows/triage.md"), "line 1 (factory)\nline 2\nline 3\nline 4\nline 5 (ours)\n");
  assert.strictEqual(read(child, ".github/workflows/ci.yml"), "node ci (factory)\nstep 1\nstep 2 (ours)\n");
  assert.strictEqual(read(child, ".github/factory/presets/node/.github/workflows/ci.yml"), "node ci (factory)\nstep 1\nstep 2\n");
  assert.match(read(child, "docs/a.md"), /^<<<<<<< this repository\nours\n[^]*=======\nfactory\n>>>>>>> factory after\n$/);
  assert.strictEqual(read(child, "docs/new.md"), "new\n");
  assert.strictEqual(read(child, ".github/factory/models.json"), "{\"ours\":1}\n");
  assert.ok(!fs.existsSync(path.join(child, ".github/workflows/gone.yml")));
  assert.strictEqual(read(child, ".github/workflows/edited-gone.yml"), "ours\n");
  assert.ok(!fs.existsSync(path.join(child, ".github/factory/hub.cjs")));
  assert.deepStrictEqual(r.merged.sort(), [".github/workflows/ci.yml", ".github/workflows/triage.md"]);
  assert.deepStrictEqual(r.conflicts, ["docs/a.md"]);
  assert.deepStrictEqual(r.updated, [".github/factory/presets/node/.github/workflows/ci.yml"]);
  assert.deepStrictEqual(r.added, ["docs/new.md"]);
  assert.deepStrictEqual(r.deleted, [".github/workflows/gone.yml"]);
  assert.deepStrictEqual(r.skipped.map((s) => s.path).sort(), [".github/factory/models.json", ".github/workflows/ci.yml", ".github/workflows/edited-gone.yml"]);
  assert.match(hub.updateBody({ report: r, from: "v1.0.0", to: "v2", changelog: ["- v2"], rulesets: "", request: "o/h#1" }), /1 file\(s\) have conflict markers/);
});
