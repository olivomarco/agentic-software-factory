const test = require("node:test");
const assert = require("node:assert");
const { agentSessionsLastDay } = require("./sessions.cjs");

test("agent sessions are counted from the agent workflow's own runs, not by paging every run", async () => {
  const calls = [];
  const github = {
    paginate: async () => [{ id: 1, path: ".github/workflows/ci.yml" }, { id: 9, path: "dynamic/copilot-swe-agent/copilot" }],
    rest: {
      actions: {
        listRepoWorkflows: {},
        listWorkflowRuns: async (a) => (calls.push(a), { data: { total_count: 42 } }),
        listWorkflowRunsForRepo: async () => assert.fail("pages every run of the repository"),
      },
    },
  };
  const now = Date.parse("2026-12-01T12:00:00Z");
  assert.strictEqual(await agentSessionsLastDay({ github, owner: "o", repo: "r", now }), 42);
  assert.deepStrictEqual(calls, [{ owner: "o", repo: "r", workflow_id: 9, created: ">=2026-11-30T12:00:00.000Z", per_page: 1 }]);
  assert.strictEqual(await agentSessionsLastDay({ github: { ...github, paginate: async () => [] }, owner: "o", repo: "r", now }), 0, "no agent run yet");
});
