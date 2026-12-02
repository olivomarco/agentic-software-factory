const test = require("node:test");
const assert = require("node:assert");
const alerts = require("./alerts.cjs");

test("an unreadable annotations list skips that workflow and the sweep goes on", async () => {
  const warnings = [];
  const swept = [];
  const github = {
    paginate: async (fn, params) => {
      if (typeof fn === "string") throw Object.assign(new Error("Resource not accessible by integration"), { status: 403 });
      if (fn === github.rest.actions.listJobsForWorkflowRun) return [{ name: "safe_outputs", id: 7 }];
      if (fn === github.rest.issues.listForRepo && params.labels !== "factory:failure") swept.push(params.labels);
      return [];
    },
    rest: {
      repos: { get: async () => ({ data: { default_branch: "main", owner: { type: "User" } } }) },
      actions: {
        listJobsForWorkflowRun: {},
        listWorkflowRunsForRepo: async () => ({ data: { workflow_runs: [{ id: 1, run_number: 3, name: "Triage the issue", event: "issues", conclusion: "success" }] } }),
      },
      issues: { listForRepo: {}, create: async () => assert.fail("opened an issue on an unread run") },
    },
  };
  const core = { info() {}, warning: (m) => warnings.push(m) };
  process.env.MAX_SESSIONS_PER_DAY = "0";
  await alerts({ github, context: { repo: { owner: "o", repo: "r" }, serverUrl: "https://github.com", runId: 1 }, core });
  assert.match(warnings.join("\n"), /Triage the issue: annotations of run #3 unreadable \(403\)/);
  assert.ok(swept.length > 0, "items waiting for a human were still swept");
});
