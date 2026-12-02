const test = require("node:test");
const assert = require("node:assert");
const dispatch = require("./dispatch.cjs");

// A fake GitHub client: every REST call succeeds with empty data unless the
// scenario says otherwise, and the writes are recorded.
const SHA = "a".repeat(40);
const SPEC_SHA = "b".repeat(40);
const PARENT = "c".repeat(40);
async function sweep({ checks = {}, reviews = [], threads = [], head = "copilot/x", base = "main", baseAlerts = [], mergeable = "clean", failedStep = false, tickets = [], ticketPrs = [], openPrs, missing = [], off = false, subIssues = [], labels = [], compare = { ahead_by: 1, files: [] }, parents = {}, syncPrs = [], refs = {}, integrationPrs = [], prComments = [], requireCopilot = false, commit = {}, prior = null, basehead = () => [], statuses = [], alarmRuns = [{ status: "waiting" }] }) {
  const pr = { number: 7, draft: false, title: "feat: x", labels: labels.map((name) => ({ name })), head: { ref: head, sha: SHA, repo: { full_name: "o/r" } }, base: { ref: base }, assignees: [] };
  const writes = [];
  const data = {
    "repos.get": { default_branch: "main" },
    "users.getAuthenticated": { login: "factory" },
    "checks.listForRef": (a) => ({ check_runs: a.ref === PARENT ? (a.check_name === "acceptance" && prior ? [prior] : []) : checks[a.check_name] ? [{ status: "completed", conclusion: checks[a.check_name], html_url: "u" }] : [] }),
    "repos.getContent": (a) => {
      if (missing.includes(a.path)) throw Object.assign(new Error("nf"), { status: 404 });
      return {};
    },
    "issues.get": (a) => tickets.find((t) => t.number === a.issue_number) ?? { number: a.issue_number, assignees: [{ login: "Copilot" }] },
    "pulls.get": (a) => ticketPrs.find((p) => p.number === a.pull_number) || { mergeable_state: mergeable },
    "repos.compareCommits": compare,
    "repos.getCommit": commit,
    "repos.compareCommitsWithBasehead": (a) => ({ files: basehead(a.basehead.split("...")[1]) }),
    "pulls.list": (a) => (/:(integrate|factory)\/spec-/.test(a.head || "") ? integrationPrs.filter((p) => a.head.endsWith(`:${p.head.ref}`)) : syncPrs),
    "git.getRef": (a) => {
      const sha = a.ref in refs ? refs[a.ref] : a.ref.startsWith("heads/integrate/") ? null : SPEC_SHA;
      if (!sha) throw Object.assign(new Error("nf"), { status: 404 });
      return { object: { sha } };
    },
    "actions.getJobForWorkflowRun": { steps: [{ conclusion: failedStep ? "failure" : "success" }] },
    "issues.create": { number: 50, id: 500 },
    "actions.listWorkflowRuns": (a) => (a.workflow_id === "alarm.yml" ? { workflow_runs: alarmRuns } : []),
  };
  const lists = {
    "pulls.list": openPrs ?? (tickets.length ? [] : [pr]),
    "issues.listForRepo": tickets,
    "issues.listEvents": ["ready-for-agent", "tickets:ready"].map((name) => ({ event: "labeled", label: { name }, actor: { login: "github-actions[bot]" } })),
    "issues.listComments": (a) => (a.issue_number === 7 ? prComments : tickets.find((t) => t.number === a.issue_number)?.comments || []),
    "issues.listEventsForTimeline": (a) => tickets.find((t) => t.number === a.issue_number)?.timeline || [],
    "pulls.listReviews": reviews,
    "repos.listCommitStatusesForRef": statuses,
    "codeScanning.listAlertsForRepo": (a) => (a.ref.includes("pull") ? [{ number: 9, rule: { id: "js/xss" } }] : a.ref === `refs/heads/${base}` ? baseAlerts : []),
  };
  const rest = new Proxy({}, {
    get: (_, ns) => new Proxy({}, {
      get: (_, fn) => {
        const key = `${ns}.${fn}`;
        const f = async (a) => {
          if (/^(create|add|update)|^removeAssignees$/.test(fn)) writes.push({ key, ...a });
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
    paginate: async (f, a) => (typeof f === "string" ? (f.endsWith("/sub_issues") ? subIssues : []) : typeof lists[f.key] === "function" ? lists[f.key](a) : lists[f.key] || []),
    request: async (route, a) => {
      if (route.endsWith("/parent") && parents[a.issue_number]) return { data: parents[a.issue_number] };
      if (!route.startsWith("POST")) throw Object.assign(new Error("no parent"), { status: 404 });
      writes.push({ key: route, ...a });
      return { data: {} };
    },
    graphql: async () => ({ repository: { pullRequest: { reviewThreads: { nodes: threads } } }, search: { nodes: [] } }),
  };
  const failed = [];
  const core = { info() {}, warning() {}, setFailed: (m) => failed.push(m) };
  if (off) process.env.FACTORY_FOUNDATIONS = "off";
  if (requireCopilot) process.env.REQUIRE_COPILOT_REVIEW = "true";
  try {
    await dispatch({ github, context: { repo: { owner: "o", repo: "r" }, serverUrl: "s", runId: 1 }, core });
  } finally {
    delete process.env.FACTORY_FOUNDATIONS;
    delete process.env.REQUIRE_COPILOT_REVIEW;
  }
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
  const [ask] = await sweep({ checks: { test: "success", acceptance: "failure", analyze: "success" }, threads: [thread] });
  assert.match(ask.body, /^@copilot/);
  assert.match(ask.body, /1 blocking finding\(s\) of the \[acceptance review\]/);
  assert.match(ask.body, /CodeQL `js\/xss`/);
});

test("a finding the agent declined is not asked again, and a human judges the reply", async () => {
  const declined = { isResolved: false, isOutdated: false, comments: { nodes: [{ body: "[Standards] x", author: { login: "copilot-pull-request-reviewer" } }] }, last: { nodes: [{ author: { login: "Copilot" } }] } };
  const run = (labels) => sweep({ requireCopilot: true, checks: { test: "success", acceptance: "success" }, reviews: copilotReviewed, threads: [declined], labels, baseAlerts: [{ number: 9 }] });
  const low = await run([]);
  assert.ok(!low.some((w) => /^@copilot/.test(w.body || "")), "no second fix round");
  assert.match(low.find((w) => w.key === "issues.createComment").body, /Copilot declined 1 finding/);
  const high = await run(["risk:high"]);
  assert.ok(!high.some((w) => w.key === "issues.addLabels"), "its approver sees the reply; no needs-human");
});

test("a human's fresh @copilot request holds the fix loop until the agent answers it", async () => {
  // #144: escalated four times, minutes after each hand-written nudge.
  const declined = { isResolved: false, isOutdated: false, comments: { nodes: [{ body: "[Standards] x", author: { login: "copilot-pull-request-reviewer" } }] }, last: { nodes: [{ author: { login: "Copilot" } }] } };
  const nudge = { body: "@copilot the base now has the fix, please finish", user: { login: "maintainer" }, created_at: new Date().toISOString() };
  const writes = await sweep({ checks: { test: "success", acceptance: "success" }, reviews: copilotReviewed, threads: [declined], prComments: [nudge] });
  assert.deepStrictEqual(writes, []);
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

test("a conflict caused by the base is asked outside the fix rounds", async () => {
  const rounds = [1, 2].map((round) => ({ body: `<!-- factory:fix-request sha=${"d".repeat(40)} round=${round} -->`, user: { login: "factory" } }));
  const writes = await sweep({ mergeable: "dirty", prComments: rounds });
  assert.ok(!writes.some((w) => w.key === "issues.addLabels"), "no needs-human after the last round");
  assert.match(writes[0].body, /round=3 conflict -->/);
  assert.match(writes[0].body, /not counted as a review fix round/);
});

test("a head that only merges the base keeps the accepted verdict", async () => {
  // #217: a clean merge of main cost a second acceptance review.
  const merge = { checks: { test: "success" }, commit: { parents: [{ sha: PARENT }, { sha: "e".repeat(40) }] }, compare: { status: "ahead", files: [] }, prior: { status: "completed", conclusion: "neutral", html_url: "u", output: { title: "0 blocking, 1 possible", summary: "table" } } };
  const own = (patch) => () => [{ filename: "a.js", status: "modified", patch }];
  const carried = await sweep({ ...merge, basehead: own("@@ -1 +1 @@\n+y") });
  const check = carried.find((w) => w.key === "checks.create");
  assert.strictEqual(check.head_sha, SHA);
  assert.strictEqual(check.conclusion, "neutral");
  assert.match(check.output.summary, /^Carried over from ccccccc/);
  assert.deepStrictEqual(carried.find((w) => w.key === "actions.createWorkflowDispatch").inputs, { pr: "7" }, "the gate, not a new review");
  const edited = await sweep({ ...merge, basehead: (sha) => own(sha === SHA ? "@@ -1 +1 @@\n+z" : "@@ -1 +1 @@\n+y")() });
  assert.ok(!edited.some((w) => w.key === "checks.create"));
  assert.strictEqual(edited.find((w) => w.key === "actions.createWorkflowDispatch").inputs.sha, SHA, "a resolution that edits lines is reviewed");
});

test("the fix loop waits for CodeQL on the head, and for Copilot code review only when it is required", async () => {
  assert.deepStrictEqual(await sweep({ checks: { test: "success", acceptance: "failure" } }), []);
  assert.deepStrictEqual(await sweep({ requireCopilot: true, checks: { test: "success", acceptance: "failure", analyze: "success" } }), []);
});

test("advisory Copilot comments never block or escalate: a passing PR is left to merge", async () => {
  const copilot = (last) => ({ isResolved: false, isOutdated: false, comments: { nodes: [{ body: "[Standards] x", author: { login: "copilot-pull-request-reviewer" } }] }, last: { nodes: [{ author: { login: last } }] } });
  const checks = { test: "success", acceptance: "success", analyze: "success" };
  assert.deepStrictEqual(await sweep({ checks, threads: [copilot("Copilot")], baseAlerts: [{ number: 9 }] }), [], "a declined comment is not escalated");
  assert.deepStrictEqual(await sweep({ checks, threads: [copilot("copilot-pull-request-reviewer")], baseAlerts: [{ number: 9 }] }), [], "nor does an open one start a round");
  const [ask] = await sweep({ checks: { ...checks, acceptance: "failure" }, threads: [copilot("copilot-pull-request-reviewer")], baseAlerts: [{ number: 9 }] });
  assert.match(ask.body, /optional: 1 Copilot code review comment/);
});

test("a Copilot review the risk gate has not seen starts the gate for that pull request", async () => {
  const review = { user: { login: "copilot-pull-request-reviewer[bot]", type: "Bot" }, commit_id: SHA, submitted_at: "2026-12-02T09:25:14Z" };
  const gate = (at) => [{ context: "factory/risk-gate", created_at: at }];
  const started = (writes) => writes.filter((w) => w.key === "actions.createWorkflowDispatch" && w.workflow_id === "risk-gate.yml" && w.inputs?.pr === "7");
  assert.strictEqual(started(await sweep({ reviews: [review], statuses: gate("2026-12-02T09:21:00Z"), labels: ["needs-human"] })).length, 1);
  assert.strictEqual(started(await sweep({ reviews: [review], statuses: gate("2026-12-02T09:30:00Z"), labels: ["needs-human"] })).length, 0, "already judged");
});

test("a ticket PR into a spec branch skips the reviews and gets one round for new CodeQL alerts", async () => {
  const spec = { base: "factory/spec-3" };
  assert.deepStrictEqual(await sweep({ ...spec, checks: { test: "success" } }), [], "no acceptance review, CodeQL not in yet");
  const [ask, ...rest] = await sweep({ ...spec, checks: { test: "success", analyze: "success" } });
  assert.deepStrictEqual(rest, []);
  assert.match(ask.body, /^@copilot Please address/);
  assert.match(ask.body, /CodeQL `js\/xss`/);
  assert.match(ask.body, /round 1 of 1/);
  assert.deepStrictEqual(await sweep({ ...spec, checks: { test: "success", analyze: "success" }, baseAlerts: [{ number: 9 }] }), [], "the spec branch already has that alert");
});

test("an integration PR's findings become a fix ticket of its spec, assigned to the agent on the spec branch", async () => {
  // A fix PR @copilot opens from a comment here comes out stacked on this PR,
  // and cannot merge before this PR meets main's rules: the findings it fixes.
  assert.ok((await sweep({ head: "factory/spec-3", checks: { test: "success", acceptance: "failure", analyze: "success" } })).some((w) => w.key === "issues.create"), "an integration PR opened before integrate/ branches");
  const integration = { head: "integrate/spec-3", checks: { test: "success", acceptance: "failure", analyze: "success" } };
  const writes = await sweep(integration);
  const ticket = writes.find((w) => w.key === "issues.create");
  assert.match(ticket.title, /^Fix round 1 for #7/);
  assert.match(ticket.body, /blocking finding\(s\) of the \[acceptance review\]/);
  assert.match(ticket.body, /## Acceptance criteria/);
  assert.ok(writes.some((w) => w.key.endsWith("/sub_issues") && w.issue_number === 3 && w.sub_issue_id === 500), "a sub-issue of spec #3");
  assert.ok(writes.some((w) => w.key.endsWith("/assignees") && w.issue_number === 50 && w.agent_assignment.base_branch === "factory/spec-3"), "the agent works on the spec branch");
  const note = writes.find((w) => w.key === "issues.createComment" && w.issue_number === 7);
  assert.doesNotMatch(note.body, /@copilot/);
  assert.match(note.body, /#50/);
  assert.match(note.body, /<!-- factory:fix-request sha=a{40} round=1 -->/);
  const pr = { number: 7, draft: false, title: "Spec #3", labels: [], head: { ref: "integrate/spec-3", sha: SHA, repo: { full_name: "o/r" } }, base: { ref: "main" } };
  const fix = { number: 8, draft: false, title: "fix", labels: [], head: { ref: "copilot/fix", sha: SHA, repo: { full_name: "o/r" } }, base: { ref: "factory/spec-3" } };
  assert.deepStrictEqual((await sweep({ ...integration, openPrs: [pr, fix] })).filter((w) => w.issue_number === 7 || w.key === "issues.create"), [], "its fix PR is still open");
  const open = { number: 50, state: "open", labels: [{ name: "status:in-progress" }], assignees: [{ login: "Copilot" }], body: "<!-- factory:fix-ticket pr=7 -->", comments: [] };
  assert.ok(!(await sweep({ ...integration, tickets: [open], openPrs: [pr] })).some((w) => w.key === "issues.create"), "its fix ticket is still open");
});

test("an integration PR's conflict with the default branch gets a sync PR, not @copilot", async () => {
  const writes = await sweep({ head: "integrate/spec-3", mergeable: "dirty", compare: { ahead_by: 2, files: [{ filename: "backend/app.js" }] } });
  assert.ok(writes.some((w) => w.key === "pulls.create" && w.head === "main" && w.base === "factory/spec-3"), "opens the sync PR into the spec branch");
  assert.ok(!writes.some((w) => /@copilot/.test(w.body || "")), "the sync PR merges main; nothing for @copilot");
  assert.ok(!(await sweep({ head: "integrate/spec-3", mergeable: "dirty", syncPrs: [{ number: 9 }] })).some((w) => w.key === "pulls.create"), "one sync PR at a time");
});

test("the integration PR lists the high-risk tickets merged into the spec branch", async () => {
  const spec = { number: 3, title: "Spec", state: "open", labels: [{ name: "spec:approved" }, { name: "spec" }], comments: [] };
  const merged = (number, labels) => ({ number, title: `t${number}`, merged_at: "2026-11-30T10:00:00Z", labels: labels.map((name) => ({ name })) });
  const writes = await sweep({
    tickets: [spec],
    subIssues: [{ number: 4, title: "t4", state: "closed" }],
    openPrs: (a) => (a.state === "closed" ? [merged(10, ["risk:high"]), merged(11, ["risk:low"])] : []),
  });
  const body = writes.find((w) => w.key === "pulls.create" && w.base === "main").body;
  assert.match(body, /High-risk pull requests[^\n]*\n\n- #10 t10\n/);
  assert.doesNotMatch(body, /#11/);
});

test("an epic closes once every sub-issue closed as completed", async () => {
  const epic = { number: 86, title: "Epic", state: "open", labels: [{ name: "epic" }], comments: [] };
  const done = (n) => ({ number: n, state: "closed", state_reason: "completed" });
  const closed = (subIssues) => sweep({ tickets: [epic], subIssues }).then((w) => w.some((x) => x.key === "issues.update" && x.issue_number === 86 && x.state === "closed"));
  assert.ok(await closed([done(87), done(88)]));
  assert.ok(!(await closed([done(87), { number: 88, state: "open" }])), "a child is still open");
  assert.ok(!(await closed([done(87), { number: 88, state: "closed", state_reason: "not_planned" }])), "a dropped child: a human decides");
  assert.ok(!(await closed([])), "an epic with no children yet");
});

test("the integration PR's head is its own branch, fast-forwarded to the spec branch, so no PR into the spec branch is stacked on it", async () => {
  // GitHub stacks a PR on any open PR whose head is the new PR's base.
  const spec = { number: 3, title: "Spec", state: "open", labels: [{ name: "spec:approved" }, { name: "spec" }], comments: [] };
  const run = (opts) => sweep({ tickets: [spec], subIssues: [{ number: 4, title: "t4", state: "closed" }], openPrs: [], ...opts });
  const first = await run({});
  assert.ok(first.some((w) => w.key === "git.createRef" && w.ref === "refs/heads/integrate/spec-3" && w.sha === SPEC_SHA), "cut from the spec branch");
  assert.ok(first.some((w) => w.key === "pulls.create" && w.head === "integrate/spec-3" && w.base === "main"));
  const open = { number: 7, head: { ref: "integrate/spec-3" } };
  const moved = await run({ refs: { "heads/integrate/spec-3": SHA }, integrationPrs: [open] });
  assert.deepStrictEqual(moved.filter((w) => w.key.startsWith("git.") || w.key === "pulls.create").map(({ key, ref, sha, force }) => ({ key, ref, sha, force })), [
    { key: "git.updateRef", ref: "heads/integrate/spec-3", sha: SPEC_SHA, force: false },
  ], "a fix merged into the spec branch reaches the open integration PR");
  const legacy = await run({ integrationPrs: [{ number: 7, head: { ref: "factory/spec-3" } }] });
  assert.ok(!legacy.some((w) => w.key.startsWith("git.") || w.key === "pulls.create"), "an integration PR opened before integrate/ branches keeps its head");
});

test("a ticket starts on its spec branch only once the branch has the default branch's factory files", async () => {
  const spec = { number: 3, title: "Spec", state: "open", labels: ["spec", "spec:approved", "tickets:ready"].map((name) => ({ name })), comments: [] };
  const ticket = { number: 4, state: "open", labels: [{ name: "ready-for-agent" }], assignees: [{ login: "Copilot" }], body: "## Acceptance criteria\n\n- it works" };
  const run = (files, { ready = true, syncOpen = false } = {}) =>
    sweep({
      tickets: [spec, ready ? ticket : { ...ticket, labels: [] }],
      subIssues: [ticket],
      parents: { 4: spec },
      openPrs: [],
      syncPrs: syncOpen ? [{ number: 9 }] : [],
      compare: { ahead_by: 2, files: files.map((filename) => ({ filename })) },
    });
  const synced = (w) => w.some((x) => x.key === "pulls.create" && x.head === "main" && x.base === "factory/spec-3");
  const assigned = (w) => w.some((x) => x.key.endsWith("/assignees") && x.issue_number === 4);
  const app = await run(["backend/app.js"]);
  assert.ok(!synced(app) && assigned(app), "app code waits for the integration PR");
  const rules = await run(["backend/app.js", ".github/skills/tdd/SKILL.md"]);
  assert.ok(synced(rules) && !assigned(rules), "the ticket waits for the rules it reads");
  const pending = await run([".github/skills/tdd/SKILL.md"], { syncOpen: true });
  assert.ok(!synced(pending) && !assigned(pending), "one sync PR at a time");
  assert.ok(!synced(await run([".github/workflows/ci.yml"], { ready: false })), "no ticket starting, no sync");
});

test("a spec whose tickets are closed but whose branch has nothing to integrate is flagged once", async () => {
  const spec = (comments) => ({ number: 3, title: "Spec", state: "open", labels: [{ name: "spec:approved" }, { name: "spec" }], comments });
  const run = (comments) => sweep({ tickets: [spec(comments)], subIssues: [{ number: 4, state: "closed" }], openPrs: [], compare: { ahead_by: 0, files: [] } });
  const [flag, ...rest] = await run([]);
  assert.deepStrictEqual(rest, []);
  assert.match(flag.body, /factory:empty-spec[\s\S]*nothing to integrate/);
  assert.deepStrictEqual(await run([{ body: "<!-- factory:empty-spec -->" }]), []);
});

test("a ticket whose agent pull request the gate merged into main closes instead of retrying", async () => {
  // A merge with the workflow token does not fire GitHub's closing keywords (#1, #72).
  const merged = { number: 72, state: "closed", merged_at: "2026-11-30T10:30:29Z", body: "Fixes #1", head: { ref: "copilot/x", repo: { full_name: "o/r" } }, base: { ref: "main" } };
  const timeline = [
    { event: "assigned", assignee: { login: "Copilot" }, created_at: "2026-11-30T08:19:50Z" },
    { event: "cross-referenced", source: { issue: { number: 72, pull_request: {}, repository: { full_name: "o/r" } } }, created_at: "2026-11-30T08:20:00Z" },
  ];
  const ticket = { number: 1, labels: [{ name: "status:in-progress" }], assignees: [{ login: "Copilot" }], timeline };
  const writes = await sweep({ tickets: [ticket], ticketPrs: [merged] });
  assert.ok(!writes.some((w) => w.key.endsWith("/assignees")), "no second agent session");
  assert.ok(writes.some((w) => w.key === "issues.update" && w.issue_number === 1 && w.state === "closed"), "the ticket closes");
});

test("a pull request that only mentions a ticket is not taken for its agent pull request", async () => {
  // #16's retry nudged #73, an open PR for #2 that mentioned #16, after #16's own PR closed.
  const ref = (number) => ({ event: "cross-referenced", source: { issue: { number, pull_request: {}, repository: { full_name: "o/r" } } }, created_at: "2026-11-30T08:20:00Z" });
  const other = { number: 73, state: "open", body: "Fixes #2", head: { ref: "copilot/y", sha: SHA, repo: { full_name: "o/r" } }, base: { ref: "main" } };
  const own = { number: 98, state: "closed", merged_at: null, body: "Fixes #16", head: { ref: "copilot/x", repo: { full_name: "o/r" } }, base: { ref: "main" } };
  const timeline = [{ event: "assigned", assignee: { login: "Copilot" }, created_at: "2026-11-30T08:19:50Z" }, ref(73), ref(98)];
  const ticket = { number: 16, labels: [{ name: "status:in-progress" }], assignees: [{ login: "Copilot" }], timeline };
  const writes = await sweep({ tickets: [ticket], ticketPrs: [other, own], openPrs: [] });
  assert.ok(!writes.some((w) => w.issue_number === 73 || w.pull_number === 73), "#73 is left alone");
});

test("a retried ticket is not failed again by the pull request closed before the retry", async () => {
  // #4: Retry assigned the agent, and 26 s later its old closed PR #77 failed it again.
  const ref = { event: "cross-referenced", source: { issue: { number: 77, pull_request: {}, repository: { full_name: "o/r" } } }, created_at: "2026-11-27T10:00:00Z" };
  const old = { number: 77, state: "closed", merged_at: null, closed_at: "2026-11-30T15:53:24Z", body: "Fixes #4", head: { ref: "copilot/x", repo: { full_name: "o/r" } }, base: { ref: "main" } };
  const now = new Date().toISOString();
  const timeline = [ref, { event: "labeled", label: { name: "ready-for-agent" }, created_at: now }, { event: "assigned", assignee: { login: "Copilot" }, created_at: now }];
  const ticket = { number: 4, labels: [{ name: "status:in-progress" }], assignees: [{ login: "Copilot" }], timeline };
  const writes = await sweep({ tickets: [ticket], ticketPrs: [old], openPrs: [] });
  assert.ok(!writes.some((w) => w.key === "issues.addLabels" && w.labels.includes("agent:failed")), "the new attempt runs");
  const closedLater = { ...old, closed_at: new Date(Date.now() + 1000).toISOString() };
  const again = await sweep({ tickets: [ticket], ticketPrs: [closedLater], openPrs: [] });
  assert.ok(again.some((w) => w.key === "issues.addLabels" && w.labels.includes("agent:failed")), "a PR closed during this attempt still fails it");
});

test("a failed ticket unassigns the agent by its bot login, and a Retry counts from its ready-for-agent label", async () => {
  // #4: removing "Copilot" is a silent no-op, so the old assignment stayed and judged every Retry.
  const ref = { event: "cross-referenced", source: { issue: { number: 77, pull_request: {}, repository: { full_name: "o/r" } } }, created_at: "2026-11-27T10:00:00Z" };
  const old = { number: 77, state: "closed", merged_at: null, closed_at: "2026-11-30T15:53:24Z", body: "Fixes #4", head: { ref: "copilot/x", repo: { full_name: "o/r" } }, base: { ref: "main" } };
  const assigned = { event: "assigned", assignee: { login: "Copilot" }, created_at: "2026-11-27T09:00:00Z" };
  const ticket = (timeline) => ({ number: 4, labels: [{ name: "status:in-progress" }], assignees: [{ login: "Copilot" }], timeline });
  const failed = await sweep({ tickets: [ticket([assigned, ref])], ticketPrs: [old], openPrs: [] });
  assert.deepStrictEqual(failed.find((w) => w.key === "issues.removeAssignees")?.assignees, ["copilot-swe-agent[bot]", "copilot-swe-agent"]);
  const retried = await sweep({ tickets: [ticket([assigned, ref, { event: "labeled", label: { name: "ready-for-agent" }, created_at: new Date().toISOString() }])], ticketPrs: [old], openPrs: [] });
  assert.ok(!retried.some((w) => w.key === "issues.addLabels" && w.labels.includes("agent:failed")), "the Retry runs");
});

test("a ticket whose pull request waits on a human frees its agent slot", async () => {
  const waiting = { number: 1, labels: [{ name: "status:in-progress" }], assignees: [{ login: "Copilot" }], timeline: [{ event: "assigned", assignee: { login: "Copilot" }, created_at: new Date().toISOString() }] };
  const next = { number: 2, labels: [{ name: "ready-for-agent" }], assignees: [{ login: "Copilot" }], body: "## Acceptance criteria\n\n- it works" };
  const pr = (labels) => ({ number: 7, body: "Fixes #1", labels: labels.map((name) => ({ name })), head: { ref: "copilot/x", sha: SHA, repo: { full_name: "o/r" } }, base: { ref: "main" } });
  process.env.MAX_ACTIVE = "1";
  try {
    const assigned = async (labels) => (await sweep({ tickets: [waiting, next], openPrs: [pr(labels)] })).some((w) => w.key.endsWith("/assignees") && w.issue_number === 2);
    assert.ok(await assigned(["risk:high"]), "a high-risk PR waits on a human");
    assert.ok(!(await assigned([])), "a PR in automated review still holds the slot");
  } finally {
    delete process.env.MAX_ACTIVE;
  }
});

test("foundations: a missing required file blocks assignment and the notice posts once", async () => {
  const next = { number: 2, labels: [{ name: "ready-for-agent" }], assignees: [{ login: "Copilot" }], body: "## Acceptance criteria\n\n- it works" };
  const run = async (missing, { off = false, noticed = false } = {}) => {
    return sweep({ tickets: [noticed ? { ...next, comments: [{ body: "<!-- factory:foundations -->" }] } : next], openPrs: [], missing, off });
  };
  const assigned = (w) => w.some((x) => x.key.endsWith("/assignees"));
  const w = await run(["CONSTITUTION.md"]);
  assert.ok(!assigned(w), "no assignment");
  assert.strictEqual(w.filter((x) => x.key === "issues.createComment" && /factory:foundations/.test(x.body)).length, 1);
  assert.ok(!(await run(["CONSTITUTION.md"], { noticed: true })).some((x) => x.key === "issues.createComment"), "notice only once");
  assert.ok(assigned(await run([])), "all present");
  assert.ok(assigned(await run(["CONSTITUTION.md"], { off: true })), "FACTORY_FOUNDATIONS=off");
  assert.ok(assigned(await run(["PRODUCT.md", "DESIGN.md"])) === false, "frontend exists, so product & design are required");
  assert.ok(assigned(await run(["PRODUCT.md", "DESIGN.md", "frontend"])), "no frontend, not required");
});

test("a fresh small spec is built in one session: the first ticket's agent builds them all", async () => {
  const spec = (...names) => ({ number: 10, labels: ["spec", "spec:approved", "tickets:ready", ...names].map((name) => ({ name })) });
  const t1 = { number: 1, state: "open", labels: [{ name: "ready-for-agent" }], assignees: [{ login: "Copilot" }], body: "## Acceptance criteria\n\n- it works" };
  const t2 = { ...t1, number: 2, issue_dependencies_summary: { blocked_by: 1 } };
  const start = (parent) => sweep({ tickets: [t1, t2], openPrs: [], subIssues: [t1, t2], parents: { 1: parent, 2: parent } });
  const writes = await start(spec());
  const assign = writes.find((w) => w.key.endsWith("/assignees") && w.issue_number === 1);
  assert.match(assign.agent_assignment.custom_instructions, /#1, #2[\s\S]*"Fixes #1", "Fixes #2"/);
  assert.ok(writes.some((w) => w.key === "issues.addLabels" && w.issue_number === 10 && w.labels.includes("lane:session")));
  assert.ok(!(await start(spec("lane:session"))).some((w) => w.key.endsWith("/assignees")), "a running session holds the other tickets");

  const tl = [
    { event: "assigned", assignee: { login: "Copilot" }, created_at: "2026-11-30T08:19:50Z" },
    { event: "cross-referenced", source: { issue: { number: 72, pull_request: {}, repository: { full_name: "o/r" } } }, created_at: "2026-11-30T08:20:00Z" },
  ];
  const merged = { number: 72, state: "closed", merged_at: "2026-11-30T10:30:29Z", body: "Fixes #1\nFixes #2", head: { ref: "copilot/x", repo: { full_name: "o/r" } }, base: { ref: "factory/spec-10" } };
  const lead = { ...t1, labels: [{ name: "status:in-progress" }], timeline: tl };
  const done = await sweep({ tickets: [lead, t2], ticketPrs: [merged], subIssues: [lead, t2], parents: { 1: spec("lane:session"), 2: spec("lane:session") }, openPrs: [] });
  const closed = done.filter((w) => w.key === "issues.update" && w.state === "closed").map((w) => w.issue_number);
  assert.deepStrictEqual(closed.sort(), [1, 2], "the merge closes every ticket the PR lists");
});

test("the alarm is armed once while work is in flight, and never for an idle factory", async () => {
  const armed = (writes) => writes.filter((w) => w.key === "actions.createWorkflowDispatch" && w.workflow_id === "alarm.yml").length;
  assert.strictEqual(armed(await sweep({ alarmRuns: [] })), 1, "an agent PR on its way to merge");
  assert.strictEqual(armed(await sweep({ alarmRuns: [{ status: "completed" }] })), 1, "the last alarm rang");
  assert.strictEqual(armed(await sweep({})), 0, "already armed");
  assert.strictEqual(armed(await sweep({ alarmRuns: [], openPrs: [] })), 0, "idle");
  assert.strictEqual(armed(await sweep({ alarmRuns: [], labels: ["needs-human"] })), 0, "a human's turn");
});
