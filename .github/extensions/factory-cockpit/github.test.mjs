import test from "node:test";
import assert from "node:assert";
import { acceptanceOf } from "./github.mjs";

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
