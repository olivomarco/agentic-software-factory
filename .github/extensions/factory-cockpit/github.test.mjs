import test from "node:test";
import assert from "node:assert";
import { acceptanceOf, codeFacts, deploymentFacts, presetFacts, setupFacts } from "./github.mjs";

const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);
const pr = (headRefName, bodies = []) => ({ headRefName, headRefOid: HEAD, comments: bodies.map((body) => ({ body })) });

test("acceptance shows the check's verdict, reviewing once started on this head, and the fix rounds", () => {
  assert.equal(acceptanceOf(pr("feature/x"), null), null);
  assert.equal(acceptanceOf({ ...pr("copilot/fix-1"), baseRefName: "factory/spec-12" }, null), null, "reviewed on its integration PR");
  assert.deepEqual(acceptanceOf(pr("factory/spec-12"), { state: "failure", url: "u" }), { mode: "spec", verdict: "failure", url: "u", rounds: 0 });
  assert.equal(acceptanceOf(pr("copilot/fix-1", [`<!-- factory:acceptance sha=${OLD} -->`]), null).verdict, null);
  assert.equal(acceptanceOf(pr("copilot/fix-1", [`<!-- factory:acceptance sha=${HEAD} -->`]), null).verdict, "reviewing");
  assert.equal(acceptanceOf(pr("copilot/fix-1"), { state: "in_progress" }).verdict, "reviewing");
  const fixes = [`<!-- factory:fix-request sha=${OLD} round=1 -->`, `<!-- factory:fix-request sha=${HEAD} round=2 -->`, "looks good"];
  assert.equal(acceptanceOf(pr("copilot/fix-1", fixes), { state: "success" }).rounds, 2);
});

const b64 = (s) => ({ content: Buffer.from(s).toString("base64") });
const fakeApi = (tree, files = {}) => async ([, url]) => {
  if (url.includes("/git/trees/")) {
    if (!tree) throw new Error("boom");
    return { tree };
  }
  const path = url.split("/contents/")[1];
  if (!(path in files)) throw new Error("404");
  return files[path];
};

test("code facts read the tree, keep blobs and decode manifests", async () => {
  const tree = [
    { type: "blob", path: "package.json" },
    { type: "tree", path: "backend" },
    { type: "blob", path: "backend/app.js" },
    { type: "blob", path: ".github/package.json" },
  ];
  const api = fakeApi(tree, { "package.json": b64('{"dependencies":{}}') });
  assert.deepEqual(await codeFacts("o/r", api), { hasCode: true, samples: [], preset: "node", shape: "Layered Node app, zero dependencies" });
  const withDep = fakeApi(tree, { "package.json": b64('{"dependencies":{"a":"1"}}') });
  assert.equal((await codeFacts("o/r", withDep)).preset, null);
});

test("code facts list the samples, whose apps are not the repo's code", async () => {
  const facts = await codeFacts("o/r", fakeApi([
    { type: "blob", path: ".github/factory/samples/todo/app/package.json" },
    { type: "blob", path: ".github/factory/samples/todo/README.md" },
    { type: "blob", path: "README.md" },
  ]));
  assert.deepEqual([facts.hasCode, facts.samples], [false, ["todo"]]);
});

test("code facts report an unreadable tree as failed, and an unreadable manifest as no preset", async () => {
  assert.deepEqual(await codeFacts("o/r", fakeApi(null)), { failed: true });
  const facts = await codeFacts("o/r", fakeApi([{ type: "blob", path: "package.json" }]));
  assert.deepEqual([facts.hasCode, facts.preset], [true, null]);
});

test("the deployment decision is read from the ADR that ARCHITECTURE.md links", async () => {
  const b64 = (t) => ({ content: Buffer.from(t).toString("base64") });
  const files = {
    "ARCHITECTURE.md": "# A\n\n## Runtime and deployment\n\nSee docs/adr/0002-deploy.md.\n",
    "docs/adr/0002-deploy.md": "Status: accepted\nDeployment: target Azure\n",
  };
  const api = async ([, path]) => {
    const f = files[path.replace("repos/o/r/contents/", "")];
    if (!f) throw new Error("404");
    return b64(f);
  };
  assert.deepEqual(await deploymentFacts("o/r", api), { state: "target", name: "Azure" });
  delete files["docs/adr/0002-deploy.md"];
  assert.deepEqual(await deploymentFacts("o/r", api), { state: "missing" });
});

test("presets are the catalogue's folders, profiles the constitution folder's files", async () => {
  const api = async ([, path]) => ({
    "repos/o/r/contents/.github/factory/presets": [{ name: "node", type: "dir" }, { name: "go", type: "dir" }, { name: "constitution", type: "dir" }, { name: "README.md", type: "file" }],
    "repos/o/r/contents/.github/factory/presets/constitution": [{ name: "strict.md", type: "file" }, { name: "prototype.md", type: "file" }],
  })[path];
  assert.deepEqual(await presetFacts("o/r", api), { presets: ["node", "go"], profiles: ["strict", "prototype"] });
  assert.deepEqual(await presetFacts("o/r", async () => { throw new Error("HTTP 404"); }), { presets: [], profiles: [] });
});

test("setup facts: a 404 environment is missing, a 403 is unknown", async () => {
  const fail = (code) => Object.assign(new Error("gh"), { stderr: `gh: Not Found (HTTP ${code})` });
  const api = (code, labels = [{ name: "needs-triage" }]) => async (args) => {
    if (args.includes("repos/o/r/labels?per_page=100")) return [labels];
    if (args[1].endsWith("/actions/permissions")) return { enabled: false };
    throw fail(code);
  };
  assert.deepEqual(await setupFacts("o/r", api(404)), {
    labels: ["needs-triage"], environment: false, secrets: null, actions: false,
    rulesets: null, approval: null, codeowners: ["No CODEOWNERS file"], workflows: null, branchRules: null,
  });
  assert.equal((await setupFacts("o/r", api(403))).environment, null);
  assert.deepEqual((await setupFacts("o/r", api(404, []))).labels, [], "a repo without labels is a known gap");
});

test("setup facts read rulesets, the review rule, approval, CODEOWNERS errors and compiled workflows", async () => {
  const answers = {
    "repos/o/r": { default_branch: "trunk" },
    "repos/o/r/rulesets": [{ name: "main: risk gate + checks" }],
    "repos/o/r/rules/branches/trunk": [{ type: "pull_request" }, { type: "copilot_code_review" }],
    "repos/o/r/copilot/cloud-agent/configuration": { require_actions_workflow_approval: true },
    "repos/o/r/codeowners/errors": { errors: [{ message: "Unknown owner on line 6: make sure @x exists\n\n  /x @x" }] },
    "repos/o/r/contents/.github/workflows": [{ name: "ci.yml" }, { name: "triage.lock.yml" }],
  };
  const f = await setupFacts("o/r", async (args) => {
    if (args[1] in answers) return answers[args[1]];
    throw Object.assign(new Error("gh"), { stderr: "HTTP 403" });
  });
  assert.deepEqual([f.rulesets, f.branchRules, f.approval, f.codeowners, f.workflows],
    [["main: risk gate + checks"], ["pull_request", "copilot_code_review"], true, ["Unknown owner on line 6: make sure @x exists"], true]);
});
