import test from "node:test";
import assert from "node:assert";
import { threadsOf } from "./threads.mjs";

const issue = (number, stage, extra = {}) => ({ number, title: `#${number}`, url: "", state: "open", labels: [], stage, updated: `2024-01-${String(number).padStart(2, "0")}`, ...extra });
const ticket = (number, state = "open") => ({ number, title: `#${number}`, url: "", state, labels: [] });
const pull = (number, head, base, closes = [], extra = {}) => ({ number, title: "", url: "", state: "open", head, base, closes, draft: false, gate: null, labels: [], updated: "2024-01-20", ...extra });
const byNumber = (threads) => Object.fromEntries(threads.map((t) => [t.number, t]));

test("a spec's tickets and their pull requests hang under one thread", () => {
  const { threads } = threadsOf({
    issues: [issue(10, "approved", { subIssues: 2 }), issue(11, "in-progress"), issue(12, "ready")],
    specs: [{ ...issue(10, "approved"), branch: "factory/spec-10", tickets: [ticket(11), ticket(12)] }],
    pulls: [pull(30, "copilot/a", "factory/spec-10", [11], { draft: true })],
  });
  assert.deepEqual(threads.map((t) => t.number), [10]);
  const [t] = threads;
  assert.equal(t.kind, "feature");
  assert.equal(t.step, "build");
  assert.equal(t.owner, "factory");
  assert.deepEqual(t.tickets.map((x) => [x.number, x.stage, x.pulls.map((p) => p.number)]), [[11, "in-progress", [30]], [12, "ready", []]]);
  assert.deepEqual(t.pulls, []);
});

test("steps run from idea to done", () => {
  const { threads } = threadsOf({
    issues: [issue(1, "triage:spec"), issue(2, "spec"), issue(3, "ready"), issue(4, "in-progress"), issue(5, "approved", { subIssues: 1 })],
    specs: [{ ...issue(5, "approved"), branch: "factory/spec-5", tickets: [ticket(6, "closed")] }],
    pulls: [pull(40, "copilot/x", "main", [4]), pull(41, "factory/spec-5", "main")],
    closed: { issues: [issue(7, "triage", { state: "closed" }), issue(6, "ready", { state: "closed" })], specs: [], pulls: [] },
  });
  const t = byNumber(threads);
  assert.deepEqual([1, 2, 3, 4, 5, 7].map((n) => t[n].step), ["idea", "shape", "build", "ship", "ship", "done"]);
  assert.deepEqual(t[5].pulls.map((p) => p.number), [41]);
  assert.equal(t[6], undefined);
});

test("your move lists decisions, gates and failed runs oldest first, each tied to its thread", () => {
  const { move, threads } = threadsOf({
    issues: [issue(3, "spec"), issue(1, "triage:agent"), issue(5, "approved"), issue(6, "attention", { labels: ["agent:failed"] }), issue(8, "needs-info")],
    specs: [{ ...issue(5, "approved"), branch: "factory/spec-5", tickets: [ticket(6)] }],
    pulls: [pull(9, "factory/spec-5", "main", [], { gate: "pending", updated: "2024-01-02" }), pull(4, "copilot/y", "main", [], { gate: "success" })],
    failedRuns: [{ id: 77, at: "2024-01-31" }],
  });
  assert.deepEqual(move.map((m) => [m.kind, m.number, m.thread]), [["triage:agent", 1, 1], ["gate", 9, 5], ["spec", 3, 3], ["attention", 6, 5], ["run", 77, null]]);
  const t = byNumber(threads);
  assert.equal(t[5].owner, "you");
  assert.equal(t[8].owner, "reporter");
});

test("epics group their features and are not threads themselves", () => {
  const { threads, epics } = threadsOf({
    issues: [issue(20, "epic", { labels: ["epic"] }), issue(21, "triage:spec"), issue(22, "spec")],
    specs: [{ ...issue(20, "epic", { labels: ["epic"] }), tickets: [ticket(21), ticket(22)] }, { ...issue(22, "spec"), branch: "factory/spec-22", tickets: [] }],
  });
  assert.deepEqual(threads.map((t) => [t.number, t.epic]), [[21, 20], [22, 20]]);
  assert.deepEqual(epics, [{ number: 20, title: "#20", url: "", state: "open", features: [21, 22] }]);
});
