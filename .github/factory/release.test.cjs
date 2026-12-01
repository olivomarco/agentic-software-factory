const test = require("node:test");
const assert = require("node:assert");
const { isReleasePr, bump, nextTag } = require("./release.cjs");

const pr = (head, over = {}) => ({ merged: true, base: { ref: "main" }, head: { ref: head }, title: "Spec #1: x", labels: [], ...over });

test("only merged spec integration PRs into the default branch release", () => {
  assert.ok(isReleasePr(pr("factory/spec-1"), "main"));
  assert.ok(isReleasePr(pr("local/spec-2"), "main"));
  assert.ok(isReleasePr(pr("integrate/spec-4"), "main"));
  assert.ok(!isReleasePr(pr("copilot/fix-3"), "main"));
  assert.ok(!isReleasePr(pr("factory/spec-1", { merged: false }), "main"));
  assert.ok(!isReleasePr(pr("factory/spec-1", { base: { ref: "factory/spec-9" } }), "main"));
});

test("bump level comes from labels and title", () => {
  assert.strictEqual(bump(pr("factory/spec-1", { labels: [{ name: "door:one-way" }] })), "major");
  assert.strictEqual(bump(pr("factory/spec-1", { title: "feat!: drop api" })), "major");
  assert.strictEqual(bump(pr("factory/spec-1", { labels: [{ name: "enhancement" }] })), "minor");
  assert.strictEqual(bump(pr("factory/spec-1")), "patch");
});

test("nextTag bumps the highest semver tag and ignores others", () => {
  const tags = ["v1.2.3", "v1.10.0", "latest", "v1.9.9"];
  assert.strictEqual(nextTag(tags, "patch"), "v1.10.1");
  assert.strictEqual(nextTag(tags, "minor"), "v1.11.0");
  assert.strictEqual(nextTag(tags, "major"), "v2.0.0");
  assert.strictEqual(nextTag([], "patch"), "v0.0.1");
});
