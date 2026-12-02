import test from "node:test";
import assert from "node:assert";
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { foundationsPrompt, foundationsOf, landingTab, lockReason, nextConfirmed, LOCKED_ACTIONS, RULESETS, SETUP_ACTIONS } from "./foundations.mjs";

const { FOUNDATIONS, missingFoundations } = createRequire(import.meta.url)("../../factory/policy.cjs");
const ALL = FOUNDATIONS.flatMap((f) => f.files);
// A repo setup-repo.sh has connected, unless a test says otherwise.
const CONNECTED = [{ name: "FACTORY_MAX_ACTIVE", value: "10" }, { name: "FACTORY_SETUP_CONFIRMED", value: "cloud-agent,review-effort" }];
const facts = (over = {}) => ({ files: ALL, frontend: true, vars: CONNECTED, stack: null, presets: [], profiles: [], pulls: [], ...over });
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

test("while the tabs are locked nothing new is filed: only setup, dispatch and re-run run", () => {
  const f = foundationsOf(facts({ files: without("CONSTITUTION.md") }));
  for (const a of ["capture", "grill-new", "grill-local", "retriage", "wontfix", "gate-pr"]) assert.equal(lockReason(f, a), f.tabsReason);
  for (const a of SETUP_ACTIONS) assert.equal(lockReason(f, a), null);
  for (const a of LOCKED_ACTIONS) assert.match(lockReason(f, a), /`CONSTITUTION\.md`/, "a missing file keeps its own reason");
});

test("capture and grill run again once Foundations is done", () => {
  const f = foundationsOf(facts());
  for (const a of ["capture", "grill-new", "grill-local", "retriage", "gate-pr", "spec"]) assert.equal(lockReason(f, a), null);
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

test("landing: an explicit tab wins once the tabs are unlocked", () => {
  const off = [{ name: "FACTORY_FOUNDATIONS", value: "off" }];
  assert.equal(landingTab(foundationsOf(facts({ files: without("CONSTITUTION.md"), vars: off })), "flight"), "flight");
  assert.equal(landingTab(foundationsOf(facts()), "foundations"), "foundations");
});

test("tabs lock until the required items and the setup are done", () => {
  const docs = foundationsOf(facts({ files: without("CONSTITUTION.md") }));
  assert.equal(docs.tabsLocked, true);
  assert.match(docs.tabsReason, /constitution/);
  assert.equal(landingTab(docs, "flight"), "foundations");
  const unconnected = foundationsOf(facts({ vars: [] }));
  assert.equal(unconnected.locked, false);
  assert.equal(unconnected.tabsLocked, true);
  assert.match(unconnected.tabsReason, /setup/);
  const done = foundationsOf(facts());
  assert.equal(done.tabsLocked, false);
  assert.equal(done.tabsReason, null);
});

test("optional items and FACTORY_FOUNDATIONS=off leave the tabs open", () => {
  assert.equal(foundationsOf(facts({ presets: ["node"], stack: null, deployment: { state: "missing" } })).tabsLocked, false);
  const off = [{ name: "FACTORY_FOUNDATIONS", value: "off" }];
  assert.equal(foundationsOf(facts({ files: without("CONSTITUTION.md"), vars: off })).tabsLocked, false);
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
  assert.deepEqual(setup.checks.map((c) => [c.name, c.ok]), [
    ["labels", false], ["variables", false], ["environment", false], ["token", false], ["actions", true], ["workflows", null], ["rulesets", null],
    ["codeowners", null], ["copilot-review", null], ["approval", null], ["cloud-agent", false], ["review-effort", false],
  ]);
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
  assert.match(p, /Never ask me for a token/);
  assert.match(p, /password field/, "the token goes into the cockpit, not a terminal or the chat");
  assert.doesNotMatch(p, /gh secret set \S+ --repo/, "no secret command for the person to run");
  assert.match(p, /one ask_user form/);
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

const connected = (setup, vars = CONNECTED) => setupOf(foundationsOf(facts({ vars, setup })));
const checkOf = (item, name) => item.checks.find((c) => c.name === name);
const ALL_RULESETS = [RULESETS.main, RULESETS.factory, RULESETS.tags];

test("the approval setting must fit the workflows ruleset", () => {
  const approval = (on, rulesets) => checkOf(connected({ approval: on, rulesets }), "approval");
  assert.equal(approval(true, ALL_RULESETS).ok, true, "no ruleset: approvals stay on");
  assert.equal(approval(false, ALL_RULESETS).ok, false, "no ruleset and approvals off is unsafe");
  assert.equal(approval(false, ALL_RULESETS).confirmable, false, "the unsafe case cannot be waved through");
  const stalls = approval(true, [...ALL_RULESETS, RULESETS.workflows]);
  assert.equal(stalls.ok, false);
  assert.match(stalls.detail, /waits for a click/);
  assert.equal(stalls.confirmable, true);
  assert.equal(approval(false, [...ALL_RULESETS, RULESETS.workflows]).ok, true);
  assert.equal(approval(null, ALL_RULESETS).ok, null);
});

test("rulesets, review rule, codeowners and workflows are checked", () => {
  const item = connected({ rulesets: [RULESETS.main], branchRules: ["pull_request"], codeowners: ["Unknown owner on line 6"], workflows: false });
  assert.match(checkOf(item, "rulesets").detail, /factory\/\*\*/);
  assert.equal(checkOf(item, "copilot-review").ok, false);
  assert.equal(checkOf(item, "codeowners").detail, "Unknown owner on line 6");
  assert.equal(checkOf(item, "workflows").ok, false);
  assert.equal(item.done, false);
  const ok = connected({ rulesets: ALL_RULESETS, branchRules: ["copilot_code_review"], codeowners: [], workflows: true, approval: true });
  assert.equal(ok.done, true);
});

test("a confirmed exception passes; codeowners and the unsafe approval cannot be confirmed", () => {
  const vars = [...CONNECTED.slice(0, 1), { name: "FACTORY_SETUP_CONFIRMED", value: "cloud-agent,review-effort,rulesets,codeowners" }];
  const item = connected({ rulesets: [], codeowners: ["No CODEOWNERS file"] }, vars);
  assert.deepEqual([checkOf(item, "rulesets").ok, checkOf(item, "rulesets").confirmed], [true, true]);
  assert.equal(checkOf(item, "codeowners").ok, false);
});

test("manual steps wait for a confirmation; review effort and board only when they apply", () => {
  const names = (vars) => connected({}, vars).checks.filter((c) => c.manual).map((c) => [c.name, c.ok]);
  assert.deepEqual(names([{ name: "FACTORY_MAX_ACTIVE", value: "1" }]), [["cloud-agent", false], ["review-effort", false]]);
  assert.deepEqual(names([{ name: "FACTORY_REQUIRE_COPILOT_REVIEW", value: "false" }, { name: "FACTORY_PROJECT_URL", value: "https://github.com/users/o/projects/1" }]),
    [["cloud-agent", false], ["board-repo", false]]);
  const board = connected({}, [{ name: "FACTORY_PROJECT_URL", value: "https://github.com/users/o/projects/1" }]).checks.find((c) => c.name === "board-repo");
  assert.equal(board.link, "https://github.com/users/o/projects/1/settings");
  assert.equal(connected({}).done, true);
  assert.equal(foundationsOf(facts({ vars: [{ name: "FACTORY_MAX_ACTIVE", value: "1" }] })).tabsLocked, true, "an unconfirmed step keeps the tabs locked");
});

test("nextConfirmed adds and removes one name, sorted, and empties to nothing", () => {
  const vars = [{ name: "FACTORY_SETUP_CONFIRMED", value: "review-effort, cloud-agent" }];
  assert.equal(nextConfirmed(vars, "approval", true), "approval,cloud-agent,review-effort");
  assert.equal(nextConfirmed(vars, "cloud-agent", false), "review-effort");
  assert.equal(nextConfirmed([], "cloud-agent", false), "");
});

// docs/ is absent where only .github/ is copied (the rendered-presets test).
const rulesetFile = (f) => new URL(`../../../docs/ruleset-${f}.json`, import.meta.url);
test("RULESETS names match the rulesets setup-repo.sh applies", { skip: !existsSync(rulesetFile("main")) }, () => {
  const name = (f) => JSON.parse(readFileSync(rulesetFile(f))).name;
  assert.deepEqual(RULESETS, { main: name("main"), factory: name("factory"), tags: name("tags"), workflows: name("workflows") });
});

test("a hub-created repo behind the hub's latest release gets an optional update item that never locks", () => {
  const updateOf = (f) => f.items.find((i) => i.name === "factory-update");
  const version = { source: "org/factory", host: "acme.ghe.com", ref: "v1.6.0", latest: "v1.7.0" };
  const f = foundationsOf(facts({ version, repo: "org/shop" }));
  const u = updateOf(f);
  assert.equal(u.applies, true);
  assert.equal(u.required, false);
  assert.equal(f.tabsLocked, false);
  assert.equal(u.link, "https://acme.ghe.com/org/factory/issues/new?template=factory-update-project.yml&title=Update%20projects%3A%20org%2Fshop&repos=org%2Fshop&version=v1.7.0");
  assert.equal(updateOf(foundationsOf(facts({ version: { ...version, latest: "v1.6.0" } }))).applies, false);
  assert.equal(updateOf(foundationsOf(facts({ version: null }))).applies, false);
});
