import test from "node:test";
import assert from "node:assert";
import { acceptanceOf, codeFacts, deploymentFacts } from "./github.mjs";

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
  assert.deepEqual(await codeFacts("o/r", api), { hasCode: true, preset: "node", shape: "Layered Node app, zero dependencies" });
  const withDep = fakeApi(tree, { "package.json": b64('{"dependencies":{"a":"1"}}') });
  assert.equal((await codeFacts("o/r", withDep)).preset, null);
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
