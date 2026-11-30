const test = require("node:test");
const assert = require("node:assert");
const dispatch = require("./dispatch.cjs");

// A fake GitHub client: every REST call succeeds with empty data unless the
// scenario says otherwise, and the writes are recorded.
const SHA = "a".repeat(40);
async function sweep({ checks = {}, reviews = [], threads = [], base = "main", baseAlerts = [], mergeable = "clean", failedStep = false }) {
  const pr = { number: 7, draft: false, title: "feat: x", labels: [], head: { ref: "copilot/x", sha: SHA, repo: { full_name: "o/r" } }, base: { ref: base }, assignees: [] };
  const writes = [];
  const data = {
    "repos.get": { default_branch: "main" },
    "users.getAuthenticated": { login: "factory" },
    "checks.listForRef": (a) => ({ check_runs: checks[a.check_name] ? [{ status: "completed", conclusion: checks[a.check_name], html_url: "u" }] : [] }),
    "pulls.get": { mergeable_state: mergeable },
    "actions.getJobForWorkflowRun": { steps: [{ conclusion: failedStep ? "failure" : "success" }] },
  };
  const lists = {
    "pulls.list": [pr],
    "pulls.listReviews": reviews,
    "codeScanning.listAlertsForRepo": (a) => (a.ref.includes("pull") ? [{ number: 9, rule: { id: "js/xss" } }] : a.ref === `refs/heads/${base}` ? baseAlerts : []),
  };
  const rest = new Proxy({}, {
    get: (_, ns) => new Proxy({}, {
      get: (_, fn) => {
        const key = `${ns}.${fn}`;
        const f = async (a) => {
          if (/^(create|add)/.test(fn)) writes.push({ key, ...a });
          const d = data[key];
          return { data: typeof d === "function" ? d(a) : d ?? [] };
        };
        f.key = key;
        return f;
      },
    }),
  });
  const github = {
    rest,
    paginate: async (f, a) => (typeof lists[f.key] === "function" ? lists[f.key](a) : lists[f.key] || []),
    graphql: async () => ({ repository: { pullRequest: { reviewThreads: { nodes: threads } } }, search: { nodes: [] } }),
  };
  const failed = [];
  const core = { info() {}, warning() {}, setFailed: (m) => failed.push(m) };
  await dispatch({ github, context: { repo: { owner: "o", repo: "r" }, serverUrl: "s", runId: 1 }, core });
  assert.deepStrictEqual(failed, []);
  return writes;
}

const copilotReviewed = [{ user: { type: "Bot", login: "copilot-pull-request-reviewer[bot]" }, commit_id: SHA }];

test("the acceptance review starts once CI passes on the head", async () => {
  assert.deepStrictEqual(await sweep({}), [], "no green test check yet");
  const writes = await sweep({ checks: { test: "success" } });
  assert.deepStrictEqual(writes.find((w) => w.key === "actions.createWorkflowDispatch").inputs, { pr: "7", sha: SHA, mode: "ticket" });
  assert.match(writes.find((w) => w.key === "issues.createComment").body, /<!-- factory:acceptance sha=a{40} -->/);
});

test("one fix round covers acceptance findings and new CodeQL alerts", async () => {
  const thread = { isResolved: false, isOutdated: false, comments: { nodes: [{ body: "[Acceptance] missing", author: { login: "github-actions" } }] } };
  const [ask] = await sweep({ checks: { test: "success", acceptance: "failure" }, reviews: copilotReviewed, threads: [thread] });
  assert.match(ask.body, /^@copilot/);
  assert.match(ask.body, /1 blocking finding\(s\) of the \[acceptance review\]/);
  assert.match(ask.body, /CodeQL `js\/xss`/);
});

test("a test that fails in a step goes back to the agent without waiting for reviews", async () => {
  const [ask] = await sweep({ checks: { test: "failure" }, failedStep: true });
  assert.match(ask.body, /^@copilot/);
  assert.match(ask.body, /the `test` check fails/);
  assert.deepStrictEqual(await sweep({ checks: { test: "failure" } }), [], "a lost runner is the risk gate's to re-run");
});

test("a conflict with the base goes back to the agent without waiting for reviews", async () => {
  const [ask] = await sweep({ mergeable: "dirty" });
  assert.match(ask.body, /^@copilot/);
  assert.match(ask.body, /conflicts with `main`: merge `main` into it/);
});

test("the fix loop waits for Copilot code review of the head", async () => {
  assert.deepStrictEqual(await sweep({ checks: { test: "success", acceptance: "failure" } }), []);
});

test("CodeQL alerts the spec branch already has are not the ticket's to fix", async () => {
  const thread = { isResolved: false, isOutdated: false, comments: { nodes: [{ body: "[Acceptance] missing", author: { login: "github-actions" } }] } };
  const [ask] = await sweep({ checks: { test: "success", acceptance: "failure" }, reviews: copilotReviewed, threads: [thread], base: "factory/spec-3", baseAlerts: [{ number: 9 }] });
  assert.doesNotMatch(ask.body, /CodeQL/);
});
