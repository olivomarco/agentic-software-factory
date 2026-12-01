import test from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";
import { foundationsPrompt, foundationsOf, landingTab, lockReason, LOCKED_ACTIONS } from "./foundations.mjs";

const { FOUNDATIONS, missingFoundations } = createRequire(import.meta.url)("../../factory/policy.cjs");
const ALL = FOUNDATIONS.flatMap((f) => f.files);
// A repo setup-repo.sh has connected, unless a test says otherwise.
const facts = (over = {}) => ({ files: ALL, frontend: true, vars: [{ name: "FACTORY_MAX_ACTIVE", value: "10" }], stack: null, presets: [], profiles: [], pulls: [], ...over });
const setupOf = (f) => f.items.find((i) => i.name === "setup");
const without = (...gone) => ALL.filter((f) => !gone.includes(f));

test("a missing CONSTITUTION.md locks the cockpit and names the file", () => {
  const f = foundationsOf(facts({ files: without("CONSTITUTION.md") }));
  assert.equal(f.locked, true);
  assert.deepEqual(f.missing, ["CONSTITUTION.md"]);
  for (const a of ["spec", "approve-spec", "approve-agent", "build-local"]) assert.match(lockReason(f, a), /`CONSTITUTION\.md`/);
});

test("the reason reads as specified", () => {
  const f = foundationsOf(facts({ files: without("CONSTITUTION.md", "ARCHITECTURE.md") }));
  assert.equal(
    lockReason(f, "spec"),
    "Foundations first: missing `CONSTITUTION.md`, `ARCHITECTURE.md`. Set them up in the cockpit's Foundations lens, or set `FACTORY_FOUNDATIONS=off`.",
  );
});

test("capture, grill, triage and dispatch actions stay allowed while locked", () => {
  const f = foundationsOf(facts({ files: without("CONSTITUTION.md") }));
  for (const a of ["capture", "grill-new", "grill-local", "retriage", "wontfix", "gate-pr", "dispatch", "rerun-run"]) assert.equal(lockReason(f, a), null);
  assert.deepEqual(LOCKED_ACTIONS.filter((a) => lockReason(f, a)), LOCKED_ACTIONS);
});

test("PRODUCT.md and DESIGN.md lock only with a frontend", () => {
  const files = without("PRODUCT.md", "DESIGN.md");
  assert.equal(foundationsOf(facts({ files, frontend: false })).locked, false);
  assert.deepEqual(foundationsOf(facts({ files, frontend: true })).missing, ["PRODUCT.md", "DESIGN.md"]);
  assert.equal(foundationsOf(facts({ files, frontend: true })).locked, true);
});

test("FACTORY_FOUNDATIONS=off unlocks but still reports what is missing", () => {
  const f = foundationsOf(facts({ files: without("CONSTITUTION.md"), vars: [{ name: "FACTORY_FOUNDATIONS", value: "off" }] }));
  assert.equal(f.on, false);
  assert.equal(f.locked, false);
  assert.deepEqual(f.missing, ["CONSTITUTION.md"]);
  assert.equal(lockReason(f, "spec"), null);
});

test("unreadable variables keep the lock on", () => {
  const f = foundationsOf(facts({ files: without("CONSTITUTION.md"), vars: null }));
  assert.equal(f.on, true);
  assert.equal(f.locked, true);
});

test("the required set equals missingFoundations for the same facts", () => {
  for (const frontend of [true, false]) {
    for (const gone of [[], ["CONSTITUTION.md"], ["PRODUCT.md"], [...ALL]]) {
      const files = without(...gone);
      assert.deepEqual(foundationsOf(facts({ files, frontend })).missing, missingFoundations((p) => files.includes(p), { frontend }));
    }
  }
});

test("the stack item is done when stack.json names a known preset, and carries its PR", () => {
  const stackOf = (f) => f.items.find((i) => i.name === "stack");
  assert.equal(stackOf(foundationsOf(facts({ presets: ["node"], stack: { preset: "node" } }))).done, true);
  assert.equal(stackOf(foundationsOf(facts({ presets: ["node"], stack: { preset: "go" } }))).done, false);
  assert.equal(stackOf(foundationsOf(facts({ presets: ["node"], stack: null }))).done, false);
  const open = stackOf(foundationsOf(facts({ pulls: [{ number: 7, url: "u", head: "foundations/stack" }, { number: 8, url: "v", head: "feature/x" }] })));
  assert.deepEqual(open.pr, { number: 7, url: "u" });
});

test("no presets: options are empty and nothing errors", () => {
  const item = foundationsOf({}).items.find((i) => i.name === "stack");
  assert.deepEqual(item.options, []);
  assert.equal(item.pr, null);
});

test("landing: Foundations when a required item is missing, even with the flag off", () => {
  assert.equal(landingTab(foundationsOf(facts({ files: without("CONSTITUTION.md") }))), "foundations");
  const off = foundationsOf(facts({ files: without("CONSTITUTION.md"), vars: [{ name: "FACTORY_FOUNDATIONS", value: "off" }] }));
  assert.equal(landingTab(off), "foundations");
});

test("landing: Your move when every required item is done, or the state is unknown", () => {
  assert.equal(landingTab(foundationsOf(facts())), "move");
  assert.equal(landingTab(foundationsOf(facts({ files: without("PRODUCT.md"), frontend: false }))), "move");
  assert.equal(landingTab(undefined), "move");
});

test("landing: an explicit tab wins", () => {
  assert.equal(landingTab(foundationsOf(facts({ files: without("CONSTITUTION.md") })), "flight"), "flight");
  assert.equal(landingTab(foundationsOf(facts()), "foundations"), "foundations");
});

test("product & design applies only with frontend/; stack is optional", () => {
  const items = (frontend) => foundationsOf(facts({ frontend })).items;
  assert.equal(items(false).find((i) => i.name === "product & design").applies, false);
  assert.equal(items(true).find((i) => i.name === "product & design").applies, true);
  assert.equal(items(true).find((i) => i.name === "stack").required, false);
});

const manifest = { files: ["package.json", "tsconfig.json"], architecture: "ARCHITECTURE.node.md", invariantsTest: "invariants.test.js" };

test("Apply on a stack preset names the folder and every manifest file", () => {
  const p = foundationsPrompt("o/r", "stack", "node", "apply", manifest);
  for (const s of [".github/factory/presets/node/", "package.json", "tsconfig.json", "ARCHITECTURE.node.md", "invariants.test.js", "stack.json"]) assert.ok(p.includes(s), s);
  assert.match(p, /\*\*Door:\*\* one-way/);
});

test("Redo says to update the existing files in place", () => {
  assert.match(foundationsPrompt("o/r", "architecture", "", "redo"), /update them in place/);
  assert.doesNotMatch(foundationsPrompt("o/r", "architecture", "", "apply"), /in place/);
});

test("an item with no options gets an interview prompt, with the app skills for app files", () => {
  const p = foundationsPrompt("o/r", "product & design", "", "apply");
  assert.match(p, /interview me/);
  assert.match(p, /PRODUCT\.md, DESIGN\.md/);
  assert.match(p, /to-spec, grilling and domain-modeling/);
  assert.match(p, /\*\*Door:\*\* two-way/);
});

test("every prompt asks for one PR on foundations/<item> and asks before every push", () => {
  for (const [item, choice, mode] of [["stack", "", "apply"], ["constitution", "strict", "redo"], ["coding standards", "", "apply"]]) {
    const p = foundationsPrompt("o/r", item, choice, mode);
    assert.ok(p.includes(`foundations/${item}`));
    assert.match(p, /Ask me before every push/);
  }
});

test("a stack with no presets still builds a prompt", () => {
  assert.match(foundationsPrompt("o/r", "stack", "", "apply"), /no presets in this repo/);
});

test("a failed code detection shows Map codebase as unavailable", () => {
  const m = foundationsOf({ code: { failed: true } }).items.find((i) => i.name === "map-codebase");
  assert.deepEqual([m.applies, m.failed], [true, true]);
});

test("Map codebase applies only to a repo with code, and never locks", () => {
  const item = (facts) => foundationsOf(facts).items.find((i) => i.name === "map-codebase");
  assert.equal(item({}).applies, false);
  const withCode = foundationsOf({ code: { hasCode: true, preset: "node", shape: "api-static-frontend" }, files: ["ARCHITECTURE.md"] });
  const m = withCode.items.find((i) => i.name === "map-codebase");
  assert.deepEqual([m.applies, m.required, m.done, m.preset], [true, false, false, "node"]);
  assert.equal(withCode.locked, true);
  assert.equal(withCode.reasons["map-codebase"], undefined);
});

test("every item carries its open foundations/ PR, matched by a slug of its name", () => {
  const f = foundationsOf(facts({ pulls: [{ number: 9, url: "u9", head: "foundations/coding-standards" }, { number: 3, url: "u3", head: "foundations/constitution" }] }));
  const pr = (name) => f.items.find((i) => i.name === name).pr;
  assert.deepEqual(pr("coding standards"), { number: 9, url: "u9" });
  assert.deepEqual(pr("constitution"), { number: 3, url: "u3" });
  assert.equal(pr("agents"), null);
});

test("deployment is an optional item, done once an accepted ADR states an outcome", () => {
  const dep = (deployment) => foundationsOf(facts({ deployment })).items.find((i) => i.name === "deployment");
  assert.equal(dep(undefined).applies, false, "unreadable: not shown");
  assert.deepEqual([dep({ state: "missing" }).done, dep({ state: "missing" }).required], [false, false]);
  assert.equal(dep({ state: "target", name: "Azure" }).done, true);
  assert.equal(dep({ state: "target", name: "Azure" }).outcome, "target Azure");
  assert.equal(dep({ state: "deferred" }).outcome, "deferred");
});

test("a fresh repo (no labels, variables, environment or token) needs setup and lands on Foundations", () => {
  const f = foundationsOf(facts({ vars: [], setup: { labels: ["bug"], environment: false, secrets: null, actions: true } }));
  const setup = setupOf(f);
  assert.equal(setup.done, false);
  assert.deepEqual(setup.checks.map((c) => [c.name, c.ok]), [["labels", false], ["variables", false], ["environment", false], ["token", false], ["actions", true]]);
  assert.match(setup.checks[0].detail, /needs-triage/);
  assert.equal(landingTab(f), "foundations");
  assert.equal(f.locked, false, "setup alone does not lock: the files do");
});

test("setup facts nobody could read are unknown, not missing", () => {
  const setup = setupOf(foundationsOf(facts({ vars: null, setup: { labels: null, environment: null, secrets: null, actions: null } })));
  assert.equal(setup.done, true);
  assert.ok(setup.checks.every((c) => c.ok === null));
});

test("the setup prompt names the gaps and keeps tokens out of the chat", () => {
  const p = foundationsPrompt("o/r", "setup", "", "apply", null, [{ text: "Factory labels", ok: false, detail: "missing needs-triage" }, { text: "GitHub Actions on", ok: true }]);
  assert.match(p, /scripts\/setup-repo\.sh --repo o\/r/);
  assert.match(p, /Factory labels \(missing needs-triage\)/);
  assert.doesNotMatch(p, /GitHub Actions on\b.*missing/);
  assert.match(p, /Never ask me to paste a token/);
  assert.match(p, /gh secret set GH_AW_AGENT_TOKEN --repo o\/r --env copilot-agent/);
  assert.match(p, /unset GITHUB_TOKEN; gh auth login/, "a Codespace's token cannot run setup");
  assert.match(p, /ready to copy and paste/, "commands for the human come as copyable blocks");
});

test("a repo without code is offered its samples; code, or unknown code, hides them", () => {
  const sample = (code) => foundationsOf(facts({ code })).items.find((i) => i.name === "sample");
  assert.deepEqual([sample({ hasCode: false, samples: ["todo"] }).applies, sample({ hasCode: false, samples: ["todo"] }).options], [true, ["todo"]]);
  assert.equal(sample({ hasCode: true, samples: ["todo"] }).applies, false);
  assert.equal(sample({ failed: true }).applies, false);
  assert.equal(sample({ hasCode: false, samples: [] }).applies, false);
  const p = foundationsPrompt("o/r", "sample", "todo", "apply");
  assert.match(p, /\.github\/factory\/samples\/todo\/app\/ to the repository root without overwriting/);
  assert.match(p, /branch foundations\/sample/);
});

test("preset and profile prompts point at the catalogue's real paths", () => {
  assert.match(foundationsPrompt("o/r", "stack", "node", "apply"), /presets\/node\/manifest\.json/);
  assert.match(foundationsPrompt("o/r", "stack", "node", "apply"), /"preset": "node"/);
  assert.match(foundationsPrompt("o/r", "constitution", "strict", "apply"), /presets\/constitution\/strict\.md/);
});
