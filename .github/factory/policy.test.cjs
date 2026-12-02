const test = require("node:test");
const assert = require("node:assert");
const {
  issueStage,
  PROJECT_FIELDS,
  projectValues,
  classifyRisk,
  closingRefs,
  isCopilotDone,
  ticketGate,
  specSession,
  scorecard,
  scorecardTable,
  frictionKeys,
  recordHits,
  dueRetros,
  markProposed,
  recordRetroOutcome,
  retroMarker,
  parseRetroKey,
  GATE_LIMITS,
  dueGateReviews,
  approvedUnchanged,
  alertMarker,
  alertDue,
  inFlight,
  mentions,
  biteMode,
  biteVerdict,
  isEvidenceShot,
  evidenceComment,
  humanApprovals,
  isSpecBranch,
  mergeDangerDoor,
  describeLabels,
  copilotBusy,
  agentSession,
  agentHealth,
  recoveryAction,
  isInfraFailure,
  triageRetry,
  autoReady,
  blockingThreads,
  copilotApproves,
  ticketAreas,
  gateMissedReview,
  isAcceptanceThread,
  skippedSafeOutputs,
  fixLoopAction,
  acceptancePasses,
  acceptanceMode,
  reviewDeferred,
  riskDeferred,
  acceptanceAction,
  acceptanceCriteria,
  ticketCriteria,
  parseFixRequest,
  samePullDiff,
  deploymentStatus,
  FOUNDATIONS,
  missingFoundations,
} = require("./policy.cjs");

const file = (filename, additions = 10, deletions = 0) => ({ filename, additions, deletions });

test("small change outside sensitive paths is low risk", () => {
  const r = classifyRisk({ files: [file("frontend/app.js", 40, 5), file("frontend/logic.test.js", 30)] });
  assert.deepStrictEqual([r.risk, r.lines], ["low", 75]);
});

test("design system files are sensitive and high risk", () => {
  for (const f of ["DESIGN.md", "PRODUCT.md", ".impeccable/design.json"]) {
    const v = classifyRisk({ files: [file(f, 1)] });
    assert.strictEqual(v.risk, "high", f);
    assert.match(v.reasons[0], new RegExp(`sensitive paths: ${f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  }
  assert.strictEqual(classifyRisk({ files: [file("frontend/styles.css", 1)] }).risk, "low");
});

test("size, file count, sensitive paths, renames and hold make it high risk", () => {
  assert.match(classifyRisk({ files: [file("backend/app.js", 301)] }).reasons[0], /301 changed lines/);
  assert.match(classifyRisk({ files: Array.from({ length: 13 }, (_, i) => file(`f${i}.js`, 1)) }).reasons[0], /13 files/);
  assert.match(classifyRisk({ files: [file(".github/workflows/ci.yml", 1)] }).reasons[0], /\.github\/workflows\/ci\.yml/);
  const renamed = { ...file("evil.yml", 0), previous_filename: ".github/workflows/ci.yml" };
  assert.strictEqual(classifyRisk({ files: [renamed] }).risk, "high");
  assert.strictEqual(classifyRisk({ files: [file("scripts/bootstrap.sh", 1)] }).risk, "high");
  assert.strictEqual(classifyRisk({ files: [file("ARCHITECTURE.md", 1)] }).risk, "high");
  assert.strictEqual(classifyRisk({ files: [file("CONSTITUTION.md", 1)] }).risk, "high");
  assert.strictEqual(classifyRisk({ files: [file(".devcontainer/devcontainer.json", 1)] }).risk, "high");
  assert.strictEqual(classifyRisk({ files: [file("a.js")], labels: ["hold"] }).risk, "high");
  assert.strictEqual(classifyRisk({ files: [file("a.js")], labels: ["needs-human"] }).risk, "high");
});

test("a one-way door raises the risk, a two-way door never lowers it", () => {
  assert.strictEqual(mergeDangerDoor("## Merge Danger\n\n**Door:** One-way\n"), "one-way");
  assert.strictEqual(mergeDangerDoor("**Door:** two way"), "two-way");
  assert.strictEqual(mergeDangerDoor("no section"), null);
  assert.match(classifyRisk({ files: [file("a.js")], door: "one-way" }).reasons[0], /one-way door/);
  assert.strictEqual(classifyRisk({ files: [file("a.js", 400)], door: "two-way" }).risk, "high");
});

test("the agent is busy between work_started and work_finished, or right after a fix request", () => {
  const ev = (event, created_at) => ({ event, created_at });
  const now = Date.parse("2026-01-01T12:00:00Z");
  const done = [ev("copilot_work_started", "2026-01-01T10:00:00Z"), ev("copilot_work_finished", "2026-01-01T10:30:00Z")];
  assert.strictEqual(copilotBusy(done, { now }), false);
  assert.strictEqual(copilotBusy([...done, ev("copilot_work_started", "2026-01-01T11:00:00Z")], { now }), true);
  assert.strictEqual(copilotBusy(done, { now, requestedAt: ["2026-01-01T11:50:00Z"] }), true);
  assert.strictEqual(copilotBusy(done, { now, requestedAt: ["2026-01-01T11:00:00Z"] }), false, "stale request");
  assert.strictEqual(copilotBusy(done, { now, requestedAt: ["2026-01-01T10:10:00Z"] }), false, "already handled");
  assert.strictEqual(copilotBusy([ev("copilot_work_started", "2026-01-01T08:00:00Z")], { now }), false, "a session that never finished");
  // A session that pushed and replied but was never recorded as finished.
  const ghost = [
    ev("copilot_work_started", "2026-01-01T11:20:00Z"),
    { event: "committed", committer: { date: "2026-01-01T11:25:00Z" } },
    { event: "commented", created_at: "2026-01-01T11:50:00Z", performed_via_github_app: { slug: "copilot-swe-agent" } },
  ];
  assert.strictEqual(copilotBusy(ghost, { now }), true, "10 minutes after its reply");
  assert.strictEqual(copilotBusy(ghost.slice(0, 2), { now }), false, "idle for 35 minutes after its push");
  assert.strictEqual(copilotBusy(ghost.slice(0, 1), { now }), true, "nothing pushed yet: may still be working");
});

test("agent health: stuck, failed and closed work is noticed, slow work is not", () => {
  const ev = (event, created_at) => ({ event, created_at });
  const at = (hhmm) => Date.parse(`2026-01-01T${hhmm}:00Z`);
  const now = at("12:00");
  const pr = (timeline, extra = {}) => ({ title: "Wrap titles", draft: false, timeline, ...extra });
  const status = (args) => agentHealth({ now, ...args }).status;
  assert.strictEqual(status({ since: at("11:45") }), "ok", "no PR yet, recently assigned");
  assert.strictEqual(status({ since: at("11:00") }), "stalled", "no PR after 30 minutes");
  assert.strictEqual(status({ since: at("11:00"), assigned: false }), "unassigned");
  assert.strictEqual(status({ since: at("11:00"), closedPr: { number: 7 } }), "closed");
  assert.strictEqual(status({ since: at("10:00"), pr: pr([ev("copilot_work_started", "2026-01-01T11:10:00Z")]) }), "ok", "a 50-minute session");
  assert.strictEqual(status({ since: at("10:00"), pr: pr([ev("copilot_work_started", "2026-01-01T10:00:00Z")]) }), "stalled");
  const failed = [ev("copilot_work_started", "2026-01-01T10:00:00Z"), ev("copilot_work_finished_failure", "2026-01-01T10:20:00Z")];
  assert.strictEqual(status({ since: at("09:59"), pr: pr(failed) }), "failed");
  assert.strictEqual(status({ since: at("11:50"), pr: pr(failed) }), "ok", "retried recently");
  assert.strictEqual(status({ since: at("11:00"), pr: pr(failed) }), "stalled", "the retry was never picked up");
  const done = [ev("copilot_work_started", "2026-01-01T10:00:00Z"), ev("copilot_work_finished", "2026-01-01T10:20:00Z")];
  assert.strictEqual(status({ since: at("09:59"), pr: pr(done) }), "ok");
  assert.strictEqual(status({ since: at("09:59"), pr: pr(done, { draft: true, title: "[WIP] Wrap titles" }) }), "stalled", "gave up as WIP");
  assert.strictEqual(status({ since: at("09:59"), pr: pr(done, { title: "[WIP] Wrap titles" }) }), "stalled", "marked ready, wrap-up never ran");
  assert.strictEqual(status({ since: at("09:59"), pr: pr(done, { title: "[Blocked] Wrap titles" }) }), "blocked", "the ticket conflicts with a rule");
});

test("recovery retries once, but never overrides a human", () => {
  assert.strictEqual(recoveryAction({ status: "ok" }, { retries: 0 }), "none");
  assert.strictEqual(recoveryAction({ status: "failed" }, { retries: 0 }), "retry");
  assert.strictEqual(recoveryAction({ status: "stalled" }, { retries: 1 }), "handoff");
  assert.strictEqual(recoveryAction({ status: "closed" }, { retries: 0 }), "handoff");
  assert.strictEqual(recoveryAction({ status: "unassigned" }, { retries: 0 }), "handoff");
  assert.strictEqual(recoveryAction({ status: "blocked" }, { retries: 0 }), "handoff", "a retry would hit the same conflict");
});

test("CI failures without a failing step count as infrastructure", () => {
  const job = (conclusion, steps = []) => ({ conclusion, steps: steps.map((c) => ({ conclusion: c })) });
  assert.strictEqual(isInfraFailure({ conclusion: "startup_failure" }), true);
  assert.strictEqual(isInfraFailure({ conclusion: "failure" }, [job("failure", ["success", "failure"])]), false, "a failing test");
  assert.strictEqual(isInfraFailure({ conclusion: "failure" }, [job("failure", ["success", "cancelled"])]), true, "lost runner");
  assert.strictEqual(isInfraFailure({ conclusion: "failure" }, [job("success"), job("timed_out")]), true);
  assert.strictEqual(isInfraFailure({ conclusion: "cancelled" }, []), false, "superseded run");
});

test("triage is retried once on issues it never labelled", () => {
  const now = Date.parse("2026-01-01T12:00:00Z");
  const base = { labels: [], createdAt: "2026-01-01T10:00:00Z", retries: 0, now };
  assert.strictEqual(triageRetry(base), "retry");
  assert.strictEqual(triageRetry({ ...base, labels: ["bug", "needs-triage"] }), "none");
  assert.strictEqual(triageRetry({ ...base, createdAt: "2026-01-01T11:30:00Z" }), "none", "still within the grace period");
  assert.strictEqual(triageRetry({ ...base, labels: ["triage"], triageLabelledAt: "2026-01-01T11:30:00Z", retries: 1 }), "none");
  assert.strictEqual(triageRetry({ ...base, retries: 1 }), "giveup");
});

test("outdated Copilot threads stop blocking, human threads do not", () => {
  const threads = [
    { isResolved: false, isOutdated: true, author: "copilot-pull-request-reviewer" },
    { isResolved: false, isOutdated: false, author: "copilot-pull-request-reviewer" },
    { isResolved: false, isOutdated: true, author: "ann" },
    { isResolved: true, isOutdated: false, author: "bob" },
  ];
  assert.deepStrictEqual(blockingThreads(threads).map((t) => t.author), ["copilot-pull-request-reviewer", "ann"]);
});

test("acceptance threads stop blocking once the acceptance check passed", () => {
  const acc = { isResolved: false, isOutdated: false, author: "github-actions[bot]", body: "\\[Acceptance\\] \"criterion\" is **missing**" };
  const spoof = { isResolved: false, isOutdated: false, author: "mallory", body: "[Acceptance] fake" };
  assert.ok(isAcceptanceThread(acc), "gh-aw escapes the brackets");
  assert.ok(isAcceptanceThread({ ...acc, body: "[Acceptance] plain" }));
  assert.ok(!isAcceptanceThread(spoof), "only the workflow's own threads");
  assert.strictEqual(blockingThreads([acc, spoof]).length, 2);
  assert.deepStrictEqual(blockingThreads([acc, spoof], { acceptancePassed: true }).map((t) => t.author), ["mallory"]);
});

test("Copilot threads stop blocking once its review of the head recommends approval", () => {
  const head = "b".repeat(40);
  const review = (body, commit_id = head, login = "copilot-pull-request-reviewer[bot]") => ({ user: { login, type: "Bot" }, commit_id, body });
  const approve = "<!-- ccr-overview-v2 -->\n\n### 🟢 Approval recommended\n\nNo active issues.";
  const changes = "### 🟡 Changes recommended\n\nOne issue.";
  assert.ok(copilotApproves([review(changes), review(approve)], head));
  assert.ok(!copilotApproves([review(approve), review(changes)], head), "the last review of the head decides");
  assert.ok(!copilotApproves([review(approve, "c".repeat(40))], head), "an older head");
  assert.ok(!copilotApproves([{ ...review(approve), user: { login: "copilot-pull-request-reviewer", type: "User" } }], head), "only the bot");
  const copilot = { isResolved: false, isOutdated: false, author: "copilot-pull-request-reviewer" };
  const human = { isResolved: false, isOutdated: false, author: "ann" };
  assert.deepStrictEqual(blockingThreads([copilot, human], { copilotApproved: true }).map((t) => t.author), ["ann"]);
});

test("fix-request markers must be complete", () => {
  const sha = "a".repeat(40);
  assert.deepStrictEqual(parseFixRequest(`x\n<!-- factory:fix-request sha=${sha} round=2 -->`), { sha, round: 2, conflict: false });
  assert.deepStrictEqual(parseFixRequest(`<!-- factory:fix-request sha=${sha} round=1 conflict -->`), { sha, round: 1, conflict: true });
  assert.strictEqual(parseFixRequest("<!-- factory:fix-request sha=abc round=1 -->"), null);
  assert.strictEqual(parseFixRequest(null), null);
});

test("the fix loop asks Copilot at most maxRounds times, then escalates", () => {
  const base = { reviewedHead: true, acceptance: "success", blocking: 2, busy: false, requestedForHead: false, rounds: 0 };
  assert.strictEqual(fixLoopAction(base), "request");
  assert.strictEqual(fixLoopAction({ ...base, rounds: 2 }), "escalate");
  assert.strictEqual(fixLoopAction({ ...base, blocking: 0 }), "none");
  assert.strictEqual(fixLoopAction({ ...base, busy: true }), "none");
  assert.strictEqual(fixLoopAction({ ...base, requestedForHead: true }), "escalate", "attempt ended without a new commit");
  assert.strictEqual(fixLoopAction({ ...base, requestedForHead: true, busy: true }), "none", "attempt still running");
  assert.strictEqual(fixLoopAction({ ...base, reviewedHead: false }), "none");
});

test("a conflict alone is asked even after the last round, once per head", () => {
  const conflict = { reviewedHead: false, blocking: 0, failing: 1, conflict: true, busy: false, requestedForHead: false, rounds: 2, maxRounds: 2 };
  assert.strictEqual(fixLoopAction(conflict), "request");
  assert.strictEqual(fixLoopAction({ ...conflict, requestedForHead: true }), "escalate", "the agent could not merge the base");
  assert.strictEqual(fixLoopAction({ ...conflict, blocking: 1 }), "escalate", "other findings still count");
  assert.strictEqual(fixLoopAction({ ...conflict, failing: 2 }), "escalate");
});

test("a pull request diff is the same when only its hunk positions moved", () => {
  const f = (patch, filename = "a.js") => ({ filename, status: "modified", patch });
  assert.ok(samePullDiff([f("@@ -1,2 +1,3 @@ x\n+y")], [f("@@ -9,2 +9,3 @@ x\n+y")]));
  assert.ok(!samePullDiff([f("@@ -1 +1 @@\n+y")], [f("@@ -1 +1 @@\n+z")]), "a resolution edited a line");
  assert.ok(!samePullDiff([f("@@ -1 +1 @@\n+y")], [f("@@ -1 +1 @@\n+y"), f("@@ -1 +1 @@\n+y", "b.js")]), "a file was added");
  assert.ok(!samePullDiff([{ filename: "big.js", status: "modified" }], [{ filename: "big.js", status: "modified" }]), "no patch to compare");
});

test("findings the agent declined with a reason are not asked again; a human judges them", () => {
  const base = { reviewedHead: true, acceptance: "success", blocking: 0, declined: 2, busy: false, requestedForHead: true, rounds: 1 };
  assert.strictEqual(fixLoopAction(base), "escalate", "nobody else would see the replies");
  assert.strictEqual(fixLoopAction({ ...base, humanGate: true }), "none", "the approver judges them");
  assert.strictEqual(fixLoopAction({ ...base, humanGate: true, blocking: 1, requestedForHead: false }), "request", "other findings still get a round");
});

test("a really failing test goes back to the agent without waiting for reviews", () => {
  const base = { reviewedHead: false, acceptance: null, blocking: 0, failing: 1, busy: false, requestedForHead: false, rounds: 0 };
  assert.strictEqual(fixLoopAction(base), "request");
  assert.strictEqual(fixLoopAction({ ...base, rounds: 2 }), "escalate");
  assert.strictEqual(fixLoopAction({ ...base, requestedForHead: true }), "escalate", "attempt ended without a new commit");
  assert.strictEqual(fixLoopAction({ ...base, busy: true }), "none");
});

test("triage:agent starts on its own once it stood unvetoed for the window", () => {
  const base = { labels: ["bug", "needs-triage", "triage:agent"], labelledAt: "2026-01-01T00:00:00Z", now: Date.parse("2026-01-01T12:00:00Z"), hours: 12 };
  assert.strictEqual(autoReady(base), true);
  assert.strictEqual(autoReady({ ...base, now: Date.parse("2026-01-01T11:59:00Z") }), false, "veto window still open");
  assert.strictEqual(autoReady({ ...base, labels: [...base.labels, "hold"] }), false, "vetoed");
  assert.strictEqual(autoReady({ ...base, labels: ["bug", "needs-triage", "triage:grill"] }), false);
  assert.strictEqual(autoReady({ ...base, hours: 0 }), false, "0 turns it off");
});

test("triage:spec gets its spec written at once, unless vetoed, and only once", () => {
  const base = { labels: ["enhancement", "needs-triage", "triage:spec"], labelledAt: "2026-01-01T00:00:00Z", now: Date.parse("2026-01-01T00:05:00Z"), hours: 3, label: "triage:spec" };
  assert.strictEqual(autoReady(base), true, "a human approves the spec, so no veto window");
  assert.strictEqual(autoReady({ ...base, hours: 0 }), false, "0 turns it off");
  assert.strictEqual(autoReady({ ...base, labels: [...base.labels, "hold"] }), false, "vetoed");
  assert.strictEqual(autoReady({ ...base, labels: [...base.labels, "spec"] }), false, "spec already written");
  assert.strictEqual(autoReady({ ...base, label: "triage:agent" }), false, "a spec issue is not a task");
});

test("the fix loop waits for both reviews and never runs on advisory findings", () => {
  const base = { reviewedHead: true, acceptance: "success", blocking: 1, busy: false, requestedForHead: false, rounds: 0 };
  assert.strictEqual(fixLoopAction({ ...base, acceptance: null }), "none", "acceptance verdict not in yet");
  assert.strictEqual(fixLoopAction({ ...base, blocking: 0, acceptance: "neutral" }), "none");
});

test("an advisory acceptance verdict does not block the merge", () => {
  assert.strictEqual(acceptancePasses("success"), true);
  assert.strictEqual(acceptancePasses("neutral"), true);
  assert.strictEqual(acceptancePasses("failure"), false);
  assert.strictEqual(acceptancePasses(undefined), false);
});

test("ticket PRs into a spec branch leave the reviews to the integration PR", () => {
  assert.strictEqual(acceptanceMode("copilot/fix-12", "main"), "ticket");
  assert.strictEqual(acceptanceMode("copilot/fix-12", "factory/spec-7"), null);
  assert.strictEqual(reviewDeferred("copilot/fix-12", "factory/spec-7"), true);
  assert.strictEqual(reviewDeferred("copilot/fix-12", "main"), false);
  assert.strictEqual(reviewDeferred("factory/spec-7", "main"), false);
  assert.strictEqual(acceptanceMode("factory/spec-7", "main"), "spec");
  assert.strictEqual(acceptanceMode("local/spec-7", "main"), "spec");
  assert.strictEqual(acceptanceMode("integrate/spec-7", "main"), "spec");
  assert.strictEqual(acceptanceMode("retro/drop-rule", "main"), null);
  assert.strictEqual(acceptanceMode("feat/cockpit", "main"), null);
});

test("a large, one-way or agent-text ticket inside a spec waits for the integration PR's human, unless it changes code that runs", () => {
  const base = { risk: "high", sensitive: [], headRef: "copilot/fix-1", baseRef: "factory/spec-3", fork: false, labels: [] };
  assert.strictEqual(riskDeferred(base), true, "size or one-way door");
  const text = [".github/skills/tdd/SKILL.md", ".github/skills/impeccable/reference/craft-floor.md", ".github/agents/factory-implementer.agent.md", "AGENTS.md", "docs/adr/0003-x.md"];
  assert.strictEqual(riskDeferred({ ...base, sensitive: text }), true, "text agents read");
  for (const runs of [".github/workflows/ci.yml", ".github/factory/dispatch.cjs", ".github/skills/x/scripts/run.sh", ".github/CODEOWNERS", "CONSTITUTION.md", "scripts/bootstrap.sh", "package.json", ".devcontainer/devcontainer.json", ".github/extensions/factory-cockpit/extension.mjs"]) {
    assert.strictEqual(riskDeferred({ ...base, sensitive: [...text, runs] }), false, `${runs} needs a human on the ticket`);
  }
  assert.strictEqual(riskDeferred({ ...base, risk: "low" }), false);
  assert.strictEqual(riskDeferred({ ...base, baseRef: "main" }), false, "no integration PR behind it");
  assert.strictEqual(riskDeferred({ ...base, fork: true }), false);
  assert.strictEqual(riskDeferred({ ...base, labels: ["hold"] }), false);
  assert.strictEqual(riskDeferred({ ...base, labels: ["needs-human"] }), false);
});

test("acceptance is dispatched once per head, retried once, then handed to a human", () => {
  const now = Date.parse("2026-11-29T12:00:00Z");
  const ago = (min) => new Date(now - min * 60000).toISOString();
  assert.strictEqual(acceptanceAction({ verdict: false, dispatches: [], now }), "dispatch");
  assert.strictEqual(acceptanceAction({ verdict: true, dispatches: [], now }), "none");
  assert.strictEqual(acceptanceAction({ verdict: false, dispatches: [ago(10)], now }), "none", "still running");
  assert.strictEqual(acceptanceAction({ verdict: false, dispatches: [ago(31)], now }), "dispatch", "lost run: retry once");
  assert.strictEqual(acceptanceAction({ verdict: false, dispatches: [ago(61), ago(31)], now }), "escalate");
  assert.strictEqual(acceptanceAction({ verdict: false, dispatches: [ago(40), ago(10)], now }), "none", "retry still running");
});

test("a ticket needs an acceptance criteria section with at least one checkbox", () => {
  assert.deepStrictEqual(acceptanceCriteria("## What\nx\n\n## Acceptance criteria\n\n- [ ] Empty list shows a hint\n- [x] done\n"), ["Empty list shows a hint", "done"]);
  assert.deepStrictEqual(acceptanceCriteria("### Acceptance criteria\n- Title reads `My todos`\n* Adding still works"), ["Title reads `My todos`", "Adding still works"]);
  assert.deepStrictEqual(acceptanceCriteria("## Acceptance criteria\n\nTBD\n## Notes\n- not here"), []);
  assert.deepStrictEqual(acceptanceCriteria("- a bullet without the section"), []);
  assert.deepStrictEqual(acceptanceCriteria(null), []);
  assert.deepStrictEqual(acceptanceCriteria("**Acceptance criteria:**\n- [ ] Title reads `My todos`\n\n**Out of scope:**\n- the favicon"), ["Title reads `My todos`"], "the triage brief's bold label");
});

test("a ticket's criteria come from its body or a trusted brief, the latest brief winning", () => {
  const brief = (author, item) => ({ author, body: `## Agent brief\n\n## Acceptance criteria\n- ${item}` });
  const trusted = (c) => c.author !== "stranger";
  assert.deepStrictEqual(ticketCriteria({ body: "## Acceptance criteria\n- from body", comments: [], trusted }), ["from body"]);
  assert.deepStrictEqual(ticketCriteria({ body: "", comments: [brief("github-actions[bot]", "old"), brief("marco", "new")], trusted }), ["new"]);
  assert.deepStrictEqual(ticketCriteria({ body: "no criteria", comments: [brief("stranger", "injected")], trusted }), []);
});

test("closingRefs finds same-repo closing keywords only", () => {
  const body = "Fixes #12\ncloses: #3, resolves other/repo#9, Resolves me/app#4 and refs #7";
  assert.deepStrictEqual(closingRefs(body, "me/app").sort(), [12, 3, 4].sort());
  assert.deepStrictEqual(closingRefs(null, "me/app"), []);
});

test("Copilot is done when the [WIP] prefix is gone", () => {
  assert.strictEqual(isCopilotDone({ head: { ref: "copilot/x" }, title: "[WIP] Add toggle" }), false);
  assert.strictEqual(isCopilotDone({ head: { ref: "copilot/x" }, title: "Add toggle" }), true);
  assert.strictEqual(isCopilotDone({ head: { ref: "feature/x" }, title: "Add toggle" }), false);
});

test("approvals count only on the head, from humans other than the author", () => {
  const u = (login, type = "User") => ({ login, type });
  const reviews = [
    { user: u("ann"), state: "APPROVED", commit_id: "old" },
    { user: u("bob"), state: "APPROVED", commit_id: "head" },
    { user: u("me"), state: "APPROVED", commit_id: "head" },
    { user: u("bot", "Bot"), state: "APPROVED", commit_id: "head" },
    { user: u("cat"), state: "CHANGES_REQUESTED", commit_id: "head" },
    { user: u("dan"), state: "CHANGES_REQUESTED", commit_id: "old" },
    { user: u("dan"), state: "APPROVED", commit_id: "head" },
  ];
  assert.deepStrictEqual(humanApprovals(reviews, { headSha: "head", author: "me" }), { approvers: ["bob", "dan"], blockers: ["cat"] });
});

test("spec branches are recognised by prefix", () => {
  assert.strictEqual(isSpecBranch("factory/spec-12"), true);
  assert.strictEqual(isSpecBranch("main"), false);
});

test("a sync PR brings this repository's default branch into a spec branch", () => {
  const { isMainSync } = require("./policy.cjs");
  const pr = (head, base, from = "o/r") => ({ head: { ref: head, repo: { full_name: from } }, base: { ref: base, repo: { full_name: "o/r" } } });
  assert.strictEqual(isMainSync(pr("main", "factory/spec-12"), "main"), true);
  assert.strictEqual(isMainSync(pr("main", "factory/spec-12", "fork/r"), "main"), false, "a fork's main");
  assert.strictEqual(isMainSync(pr("main", "main"), "main"), false);
  assert.strictEqual(isMainSync(pr("copilot/x", "factory/spec-12"), "main"), false);
});

test("agent rule files are the ones agents read from their checkout", () => {
  const { touchesAgentRules } = require("./policy.cjs");
  assert.strictEqual(touchesAgentRules(["src/a.js", "AGENTS.md"]), true);
  assert.strictEqual(touchesAgentRules([".github/agents/factory-implementer.agent.md"]), true);
  assert.strictEqual(touchesAgentRules([".github/skills/tdd/SKILL.md"]), true);
  assert.strictEqual(touchesAgentRules(["docs/AGENTS.md", ".github/factory/dispatch.cjs", "frontend/app.js"]), false);
});

test("describeLabels combines ticket type, conventional title and door", () => {
  const r = describeLabels({ title: "[WIP] fix(cart): round totals", body: "**Door:** two-way", issueLabels: ["enhancement", "ready-for-agent"] });
  assert.deepStrictEqual([r.add.sort(), r.oneWay], [["bug", "enhancement"], false]);
  assert.deepStrictEqual(describeLabels({ title: "feat!: drop v1 API" }), { add: ["enhancement", "door:one-way"], oneWay: true });
  assert.deepStrictEqual(describeLabels({ title: "Spec #4: dark mode", body: "**Door:** one-way" }).add, ["door:one-way"]);
  assert.deepStrictEqual(describeLabels({ title: "chore: tidy" }).add, []);
});

test("project values follow the factory's stages", () => {
  const issue = (labels, extra = {}) => projectValues({ state: "open", title: "x", labels: labels.map((name) => ({ name })), ...extra });
  assert.deepStrictEqual(issue([]), { Status: "Triage", Kind: "Other", Risk: null });
  assert.strictEqual(issue(["bug", "status:in-progress"], { parent_issue_url: "u" }).Kind, "Ticket");
  assert.strictEqual(issue(["bug", "agent:failed", "ready-for-human"]).Status, "Needs attention");
  assert.deepStrictEqual(issue(["spec:approved"], { sub_issues_summary: { total: 2 } }), { Status: "Spec approved", Kind: "Spec", Risk: null });
  assert.strictEqual(issue(["factory:failure"], { title: "[aw] Triage failed" }).Kind, "Report");
  assert.strictEqual(issue(["bug"], { state: "closed", state_reason: "completed" }).Status, "Done");
  assert.strictEqual(issue(["bug"], { state: "closed", state_reason: "not_planned" }).Status, "Won't fix");

  const pr = (labels, extra = {}) => projectValues({ state: "open", title: "Fix", labels, pull_request: { merged_at: null }, ...extra });
  assert.deepStrictEqual(pr(["risk:low"]), { Status: "In review", Kind: "Pull request", Risk: "Low" });
  assert.strictEqual(pr(["risk:high"]).Status, "Needs human");
  assert.strictEqual(pr(["risk:high", "human-approved"]).Status, "In review");
  assert.strictEqual(pr([], { title: "[WIP] Fix" }).Status, "In progress");
  assert.strictEqual(pr(["risk:high"], { state: "closed", pull_request: { merged_at: "t" } }).Status, "Done");
  assert.strictEqual(pr([], { state: "closed" }).Status, "Won't fix");

  // Every value the sync can write exists as an option.
  const options = (f) => PROJECT_FIELDS[f].map(([n]) => n);
  for (const labels of [["agent:failed"], [], ["needs-info"], ["spec"], ["spec:approved"], ["ready-for-agent"], ["status:in-progress"], ["ready-for-human"], ["wontfix"]]) {
    assert.ok(options("Status").includes(issue(labels).Status), labels.join());
  }
  assert.strictEqual(issueStage(["ready-for-agent", "status:in-progress"]), "in-progress");
});

test("a Copilot code review does not look like the agent working", () => {
  const ev = (event, created_at, slug) => ({ event, created_at, performed_via_github_app: { slug } });
  const timeline = [
    ev("copilot_work_started", "2026-01-01T10:00:00Z", "copilot-swe-agent"),
    ev("copilot_work_finished", "2026-01-01T10:30:00Z", "copilot-swe-agent"),
    ev("copilot_work_started", "2026-01-01T10:31:00Z", "copilot-pull-request-reviewer"),
  ];
  assert.strictEqual(agentSession(timeline).running, false);
  assert.strictEqual(copilotBusy(timeline, { now: Date.parse("2026-01-01T10:35:00Z") }), false);
  // A hung session still counts from the agent's own start, not the review's.
  const hung = [timeline[0], timeline[2]];
  assert.strictEqual(agentSession(hung).started, Date.parse("2026-01-01T10:00:00Z"));
});

test("tickets of a spec wait until plan has published them all", () => {
  const spec = (...labels) => ({ labels: ["spec", ...labels] });
  assert.strictEqual(ticketGate(["ready-for-agent", "spec:approved"], null), "spec");
  assert.strictEqual(ticketGate(["ready-for-agent"], spec()), "spec-not-approved");
  assert.strictEqual(ticketGate(["ready-for-agent"], spec("spec:approved")), "tickets-pending");
  assert.strictEqual(ticketGate(["ready-for-agent"], { ...spec("spec:approved", "tickets:ready"), planning: true }), "tickets-pending");
  assert.strictEqual(ticketGate(["ready-for-agent"], spec("spec:approved", "tickets:ready")), null);
  // Outside a spec the direct ready-for-agent path stays open.
  assert.strictEqual(ticketGate(["ready-for-agent"], null), null);
  assert.strictEqual(ticketGate(["ready-for-agent"], { labels: ["enhancement"] }), null);
});

test("tests-bite asks for a test that fails on base and passes on head", () => {
  const files = ["backend/app.js", "tests/app.test.js"];
  assert.strictEqual(biteMode({ title: "fix: empty title", files }).mode, "run");
  assert.deepStrictEqual(biteMode({ title: "[WIP] fix: x", files }).tests, ["tests/app.test.js"]);
  // Source without a test fails; untyped titles are held to the same rule.
  assert.strictEqual(biteMode({ title: "feat: x", files: ["backend/app.js"] }).mode, "fail");
  assert.strictEqual(biteMode({ title: "Initial plan", files: ["frontend/app.js"] }).mode, "fail");
  // Types that need no new test, and changes without source code, skip.
  assert.strictEqual(biteMode({ title: "refactor: x", files: ["backend/app.js"] }).mode, "skip");
  assert.strictEqual(biteMode({ title: "feat: x", files: ["docs/a.md", ".github/factory/policy.cjs", "scripts/setup-repo.sh"] }).mode, "skip");
  assert.strictEqual(biteMode({ title: "Spec #3: x", files: ["backend/app.js"], headRef: "factory/spec-3" }).mode, "skip");
  assert.strictEqual(biteMode({ title: "Spec #3: x", files: ["backend/app.js"], headRef: "integrate/spec-3" }).mode, "skip");
  assert.strictEqual(biteMode({ title: "feat: x", files: ["tests/FooTest.java", "src/main/java/Foo.java"] }).mode, "run");

  assert.strictEqual(biteVerdict([{ file: "a.test.js", base: 1, head: 0 }]).ok, true);
  // A test that already passes on base does not check the change.
  assert.strictEqual(biteVerdict([{ file: "a.test.js", base: 0, head: 0 }]).ok, false);
  assert.strictEqual(biteVerdict([{ file: "a.test.js", base: 1, head: 1 }]).ok, false);
  assert.strictEqual(biteVerdict([{ file: "a.test.js", base: 1, head: 0 }, { file: "b.test.js", base: 0, head: 0 }]).ok, true);
});

test("CI evidence accepts only plain screenshot names and pairs before with after", () => {
  assert.ok(isEvidenceShot("after-mobile-dark-home.png"));
  for (const bad of ["../x.png", "after-x.png.sh", "after-A.png", "evil-x.png", "after-x/y.png", `after-${"a".repeat(80)}.png`]) {
    assert.ok(!isEvidenceShot(bad), bad);
  }
  const body = evidenceComment({
    names: ["after-mobile-light-home.png", "before-mobile-light-home.png", "after-desktop-dark-home.png", "../x.png"],
    url: (n) => `https://img/${n}`,
    sha: "0123456789abcdef",
  });
  assert.match(body, /\| `mobile-light-home` \| <img src="https:\/\/img\/before-mobile-light-home.png" width="360"> \| <img src="https:\/\/img\/after-mobile-light-home.png"/);
  // A page new in this pull request has no before.
  assert.match(body, /\| `desktop-dark-home` \| _none_ \| <img/);
  assert.ok(!body.includes("../x.png"));
});

test("the scorecard counts only the window and only the agent's PRs", () => {
  const day = (d, h = 0) => `2026-11-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:00:00Z`;
  const from = Date.parse(day(20));
  const to = Date.parse(day(27));
  const s = scorecard({
    from,
    to,
    prs: [
      { head_ref: "copilot/a", created_at: day(21), merged_at: day(21, 4), merged_by: "github-actions[bot]", labels: [] },
      { head_ref: "copilot/b", created_at: day(22), merged_at: day(23), merged_by: "olivomarco", labels: ["risk:high"] },
      { head_ref: "copilot/c", created_at: day(22), closed_at: day(24), labels: [] },
      { head_ref: "copilot/d", created_at: day(10), merged_at: day(11), labels: [] },
      { head_ref: "feature/x", created_at: day(21), merged_at: day(21, 1), labels: [] },
      { head_ref: "retro/a", created_at: day(21), merged_at: day(22), labels: ["retro"] },
      { head_ref: "retro/b", created_at: day(21), closed_at: day(23), labels: ["retro"] },
      { head_ref: "retro/c", created_at: day(10), closed_at: day(12), labels: ["retro"] },
    ],
    comments: [
      { body: "x <!-- factory:fix-request sha=1 round=1 -->", created_at: day(22) },
      { body: "🔎 started <!-- factory:acceptance sha=1 -->", created_at: day(21) },
      { body: "🔎 started <!-- factory:acceptance sha=2 -->", created_at: day(22) },
      { body: "- 1 blocking finding(s) of the [acceptance review](u) <!-- factory:fix-request sha=2 round=1 -->", created_at: day(23) },
      { body: "x <!-- factory:fix-request sha=1 round=1 -->", created_at: day(12) },
    ],
    runs: [
      { path: "dynamic/copilot-swe-agent/copilot", conclusion: "success", created_at: day(21) },
      { path: "dynamic/copilot-swe-agent/copilot", conclusion: "cancelled", created_at: day(22) },
      { path: "dynamic/agents/copilot-pull-request-reviewer", conclusion: "success", created_at: day(22) },
    ],
    commits: [{ message: 'Revert "feat: x"', date: day(25) }],
  });
  assert.strictEqual(s.opened, 3);
  assert.strictEqual(s.merged, 2);
  assert.strictEqual(s.abandoned, 1);
  assert.strictEqual(Math.round(s.successRate * 100), 67);
  assert.strictEqual(s.autoMerged, 1);
  assert.strictEqual(s.humanTouched, 1);
  assert.strictEqual(s.fixRounds, 2);
  assert.strictEqual(s.acceptanceReviews, 2);
  assert.strictEqual(s.acceptanceFixRounds, 1);
  assert.strictEqual(s.leadMedianHours, 24);
  assert.deepStrictEqual([s.sessions, s.failedSessions, s.reviews, s.reverts], [2, 1, 1, 1]);
  assert.deepStrictEqual([s.retroOpened, s.retroMerged, s.retroRejected], [2, 1, 1]);
  const table = scorecardTable(s, scorecard({ from: from - 7 * 864e5, to: from }));
  assert.match(table, /\| Success rate \(merged \/ finished\) \| 67% \| – \|/);
});

test("friction becomes canonical keys, once per PR", () => {
  const keys = frictionKeys({
    reviewComments: [
      { body: "[Standards] Backend API: return 404", path: "backend/app.js" },
      { body: "[Standards] Possible Backend API: trim", path: "backend/app.js" },
      { body: "[Constitution] Fail visibly: test weakened", path: "backend/app.test.js" },
      { body: "[Acceptance] Missing the empty state", path: "frontend/app.js" },
      { body: "[Acceptance] Possible clearer error copy", path: "backend/app.js" },
      { body: "nit, no prefix", path: "x.js" },
    ],
    failedRuns: ["CI", "CI"],
    retries: 1,
  });
  assert.deepStrictEqual(keys, ["acceptance:backend", "acceptance:frontend", "agent:retry", "check:CI", "constitution:Fail visibly", "standard:Backend API"]);
  assert.deepStrictEqual(frictionKeys({}), []);
});

test("a ticket too big for one session is friction", () => {
  assert.deepStrictEqual(frictionKeys({ fixRounds: 1 }), []);
  assert.deepStrictEqual(frictionKeys({ fixRounds: 2 }), ["ticket:oversized"]);
  assert.deepStrictEqual(frictionKeys({ sizeHeld: true }), ["ticket:oversized"]);
});

test("a retro is due after repeated friction, and recurrences follow a fix", () => {
  const day = (d) => `2026-11-${String(d).padStart(2, "0")}T00:00:00Z`;
  const now = Date.parse(day(28));
  const key = "standard:Backend API";
  const l = recordHits({}, [key], { pr: 1, at: day(20), now });
  assert.deepStrictEqual(dueRetros(l, [key], { now }), []);
  recordHits(l, [key], { pr: 1, at: day(20), now });
  assert.deepStrictEqual(dueRetros(l, [key], { now }), [], "the same PR counts once");
  recordHits(l, [key], { pr: 2, at: day(21), now });
  assert.deepStrictEqual(dueRetros(l, [key], { now }), [{ key, mode: "propose", prs: [1, 2] }]);

  markProposed(l, [key], now);
  assert.deepStrictEqual(dueRetros(l, [key], { now }), [], "an open proposal blocks a second one");
  recordRetroOutcome(l, key, { pr: 9, merged: false, at: day(22) });
  assert.deepStrictEqual(dueRetros(l, [key], { now }), [], "after a rejection only new hits count");
  recordRetroOutcome(l, key, { pr: 10, merged: true, at: day(23) });
  recordHits(l, [key], { pr: 3, at: day(24), now });
  recordHits(l, [key], { pr: 4, at: day(25), now });
  assert.deepStrictEqual(dueRetros(l, [key], { now }), [{ key, mode: "recurrence", prs: [3, 4], fix: 10 }]);

  const old = recordHits({}, [key], { pr: 5, at: "2026-09-01T00:00:00Z", now });
  recordHits(old, [key], { pr: 6, at: day(27), now });
  assert.deepStrictEqual(old.keys[key].hits.map((h) => h.pr), [6], "hits outside the window drop");
  assert.strictEqual(parseRetroKey(`body\n${retroMarker(key)}`), key);
  assert.strictEqual(parseRetroKey("no marker"), null);
});

test("a risk rule humans approve unchanged is due for loosening", () => {
  const now = Date.parse("2026-11-28T00:00:00Z");
  assert.deepStrictEqual(classifyRisk({ files: [file("scripts/a.sh"), file("AGENTS.md")], labels: ["hold"] }).keys, ["path:scripts/", "path:AGENTS.md"]);
  const key = "gate:path:scripts/";
  const ledger = {};
  for (let pr = 1; pr <= 9; pr++) recordHits(ledger, [key], { pr, at: "2026-11-20T00:00:00Z", clean: true, now, limits: GATE_LIMITS });
  assert.deepStrictEqual(dueGateReviews(ledger, [key], { now }), [], "fewer than 10 samples");
  recordHits(ledger, [key], { pr: 10, at: "2026-11-21T00:00:00Z", clean: true, now, limits: GATE_LIMITS });
  assert.deepStrictEqual(dueGateReviews(ledger, [key], { now })[0], { key, mode: "loosen", prs: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], clean: 10, total: 10 });
  recordHits(ledger, [key], { pr: 11, at: "2026-11-22T00:00:00Z", clean: false, now, limits: GATE_LIMITS });
  recordHits(ledger, [key], { pr: 12, at: "2026-11-22T00:00:00Z", clean: false, now, limits: GATE_LIMITS });
  assert.deepStrictEqual(dueGateReviews(ledger, [key], { now }), [], "10 of 12 is under 90%");
});

test("a held PR counts as approved unchanged only without human changes", () => {
  const heldAt = "2026-11-20T10:00:00Z";
  const human = { login: "marco", type: "User" };
  const agent = { login: "Copilot", type: "Bot" };
  const later = "2026-11-20T11:00:00Z";
  const commit = (author, date, parents = 1) => ({ author, parents: Array(parents).fill({}), commit: { committer: { date } } });
  assert.strictEqual(approvedUnchanged({ heldAt, reviews: [{ user: human, state: "APPROVED" }], commits: [commit(human, "2026-11-20T09:00:00Z"), commit(agent, later), commit(human, later, 2)] }), true);
  assert.strictEqual(approvedUnchanged({ heldAt, reviews: [{ user: human, state: "CHANGES_REQUESTED" }] }), false);
  assert.strictEqual(approvedUnchanged({ heldAt, reviewComments: [{ user: human, created_at: later }] }), false);
  assert.strictEqual(approvedUnchanged({ heldAt, comments: [{ user: human, created_at: later, body: "@copilot rename it" }] }), false);
  assert.strictEqual(approvedUnchanged({ heldAt, commits: [commit(human, later)] }), false);
});

test("a retro PR stays low risk only for checks and docs/agents pointers", () => {
  const retro = (paths) => classifyRisk({ files: paths.map((p) => file(p, 5)), labels: ["retro"] });
  assert.strictEqual(retro(["tests/standards.test.js", "docs/agents/domain.md"]).risk, "low");
  assert.match(retro(["backend/app.js"]).reasons[0], /retro change outside checks and docs\/agents: backend\/app\.js/);
  assert.strictEqual(retro(["docs/factory.md"]).risk, "high");
  assert.strictEqual(classifyRisk({ files: [file("docs/factory.md", 5)] }).risk, "low", "only retro PRs are limited");
});

test("alerts announce each attention label once per time it is added", () => {
  const at = (m) => `2026-11-27T10:${String(m).padStart(2, "0")}:00Z`;
  const alert = (labels, m) => ({ body: `hi\n${alertMarker(labels)}`, created_at: at(m) });
  const labels = ["agent:failed", "ready-for-human", "needs-human"];
  assert.deepStrictEqual(alertDue({ labels, labeledAt: { "agent:failed": at(1), "needs-human": at(1) } }), ["agent:failed", "needs-human"]);
  assert.deepStrictEqual(alertDue({ labels, labeledAt: { "agent:failed": at(1), "needs-human": at(1) }, alerts: [alert(["agent:failed"], 2)] }), ["needs-human"]);
  // Removed and added again later: announce again; added with the alert: covered.
  assert.deepStrictEqual(alertDue({ labels: ["agent:failed"], labeledAt: { "agent:failed": at(9) }, alerts: [alert(["agent:failed"], 2)] }), ["agent:failed"]);
  assert.deepStrictEqual(alertDue({ labels: ["factory:failure"], labeledAt: { "factory:failure": "2026-11-27T10:02:30Z" }, alerts: [alert(["factory:failure"], 2)] }), []);
  // A marker someone else wrote in prose does not count unless it is in alerts.
  assert.deepStrictEqual(alertDue({ labels: ["bug"], labeledAt: {} }), []);
  assert.strictEqual(mentions("olivomarco, @org/team"), "@olivomarco @org/team");
  assert.strictEqual(mentions(""), "");
});

test("a safe output gh-aw skipped is reported, other warnings are not", () => {
  const skip = "Skipping resolve_pull_request_review_thread for PRRT_x: configuration mismatch (Resource not accessible by integration)";
  const annotations = [
    { annotation_level: "warning", message: skip },
    { annotation_level: "warning", message: "Node.js 20 actions are deprecated" },
    { annotation_level: "notice", message: "Skipping add_labels for #1" },
  ];
  assert.deepStrictEqual(skippedSafeOutputs(annotations), [skip]);
  assert.deepStrictEqual(skippedSafeOutputs([]), []);
});

test("a stack manifest drives the test-file pattern and the sensitive manifests", () => {
  const { stackRules } = require("./policy.cjs");
  const py = stackRules({ testFile: "(^|/)test_[^/]*\\.py$", test: "pytest", testOne: "pytest {file}", sensitive: ["^pyproject\\.toml$"] });
  assert.ok(py.testFile.test("tests/test_x.py"));
  assert.ok(!py.testFile.test("x.test.js"));
  assert.ok(py.sensitive.some((re) => re.test("pyproject.toml")));
  assert.ok(py.sensitive.some((re) => re.test(".github/factory/stack.json")));
  assert.ok(!py.sensitive.some((re) => re.test("package.json")));
});

const arch = (link) => `# A\n\n## Runtime and deployment\n\nText ${link}\n\n## Other\n\ndocs/adr/0009-other.md\n`;
const adr = (status, outcome) => `# ADR\n\nStatus: ${status}\n\n${outcome}\n`;
const reader = (files) => (p) => files[p];

test("deployment is missing without a counting ADR", () => {
  const p = "docs/adr/0001-deploy.md";
  assert.deepEqual(deploymentStatus(arch("no link"), reader({})), { state: "missing" });
  assert.deepEqual(deploymentStatus(arch(p), reader({})), { state: "missing" });
  assert.deepEqual(deploymentStatus(arch(p), reader({ [p]: adr("proposed", "Deployment: deferred") })), { state: "missing" });
  assert.deepEqual(deploymentStatus(arch(p), reader({ [p]: adr("superseded", "Deployment: deferred") })), { state: "missing" });
  assert.deepEqual(deploymentStatus(arch(p), reader({ [p]: adr("accepted", "About logging") })), { state: "missing" });
  assert.deepEqual(deploymentStatus(arch("none"), reader({ "docs/adr/0009-other.md": adr("accepted", "Deployment: deferred") })), { state: "missing" });
});

test("deployment reports deferred, packaging-only and target", () => {
  const p = "docs/adr/0001-deploy.md";
  const at = (o) => deploymentStatus(arch(p), reader({ [p]: adr("Accepted", o) }));
  assert.deepEqual(at("Deployment: deferred"), { state: "deferred" });
  assert.deepEqual(at("Deployment: packaging-only"), { state: "packaging-only" });
  assert.deepEqual(at("Deployment: target Azure Container Apps"), { state: "target", name: "Azure Container Apps" });
});

test("a superseding ADR with the moved link wins", () => {
  const files = {
    "docs/adr/0001-deploy.md": adr("superseded", "Deployment: deferred"),
    "docs/adr/0002-deploy.md": adr("accepted", "Deployment: target AWS"),
  };
  assert.deepEqual(deploymentStatus(arch("docs/adr/0002-deploy.md"), reader(files)), { state: "target", name: "AWS" });
});

test("deployment never joins the required Foundations", () => {
  assert.ok(!FOUNDATIONS.some((f) => /deploy/i.test(f.name)));
  assert.deepEqual(missingFoundations(() => true, { frontend: true }), []);
  assert.deepEqual(missingFoundations(() => false, { frontend: false }), ["CONSTITUTION.md", "AGENTS.md", "CODING_STANDARDS.md", "ARCHITECTURE.md"]);
});

test("a fresh small spec is built in one session; a started or large one is not", () => {
  const t = (number, labels = ["ready-for-agent"], state = "open") => ({ number, state, labels: labels.map((name) => ({ name })) });
  assert.deepStrictEqual(specSession([t(5), t(3), t(4)], 4), [3, 4, 5]);
  assert.strictEqual(specSession([t(3)], 4), null, "one ticket is already one session");
  assert.strictEqual(specSession([t(1), t(2), t(3)], 2), null, "too many");
  assert.strictEqual(specSession([t(1), t(2)], 0), null, "0 always splits");
  assert.strictEqual(specSession([t(1), t(2, ["ready-for-agent", "status:in-progress"])], 4), null, "already started");
  assert.strictEqual(specSession([t(1), t(2, ["ready-for-human"])], 4), null, "a ticket for a human");
  assert.strictEqual(specSession([t(1), t(2, ["ready-for-agent"], "closed")], 4), null, "a ticket already done");
});

test("ticketAreas: the top-level folders a brief names, once each", () => {
  const roots = ["frontend", "backend", "docs"];
  assert.deepEqual(ticketAreas("Edit `frontend/app.js`, frontend/logic.js and backend/.", roots), ["frontend", "backend"]);
  assert.deepEqual(ticketAreas("Touch node_modules/x and my-frontend/y", roots), []);
  assert.deepEqual(ticketAreas(null, roots), []);
  assert.deepEqual(ticketAreas("The app lives under `.github/factory/samples/`. Do not edit .github/.", [...roots, ".github"]), [], "dot folders are background");
});

test("gateMissedReview: a Copilot review of the head newer than the gate's last status", () => {
  const head = "a".repeat(40);
  const gate = (at) => ({ context: "factory/risk-gate", created_at: at });
  const review = (at, commit_id = head, login = "copilot-pull-request-reviewer[bot]", type = "Bot") => ({ user: { login, type }, commit_id, submitted_at: at });
  const statuses = [gate("2026-12-02T09:21:00Z"), gate("2026-12-02T08:00:00Z"), { context: "other", created_at: "2026-12-02T10:00:00Z" }];
  assert.ok(gateMissedReview({ statuses, reviews: [review("2026-12-02T09:25:14Z")], headSha: head }));
  assert.ok(!gateMissedReview({ statuses, reviews: [review("2026-12-02T09:20:00Z")], headSha: head }), "the gate already saw it");
  assert.ok(!gateMissedReview({ statuses, reviews: [review("2026-12-02T09:25:14Z", "b".repeat(40))], headSha: head }), "another head");
  assert.ok(!gateMissedReview({ statuses, reviews: [review("2026-12-02T09:25:14Z", head, "mallory", "User")], headSha: head }), "only Copilot's review");
  assert.ok(!gateMissedReview({ statuses: [], reviews: [review("2026-12-02T09:25:14Z")], headSha: head }), "no gate status yet: its own events run it");
});

test("inFlight: the alarm stays armed only while something can stall or is due later", () => {
  const issue = (...labels) => ({ labels: labels.map((name) => ({ name })) });
  const pr = (ref, ...labels) => ({ head: { ref }, labels: labels.map((name) => ({ name })) });
  assert.ok(!inFlight({}), "an idle factory");
  assert.ok(inFlight({ issues: [issue("enhancement", "status:in-progress")] }), "an agent session");
  assert.ok(inFlight({ issues: [issue()] }), "triage has not labelled it yet");
  assert.ok(!inFlight({ issues: [issue("bug", "ready-for-human")] }), "waits for a person");
  assert.ok(inFlight({ issues: [issue("enhancement", "triage:agent")] }), "the veto window");
  assert.ok(!inFlight({ issues: [issue("enhancement", "triage:agent")], autoReady: false }), "auto-ready off");
  assert.ok(!inFlight({ issues: [issue("enhancement", "triage:agent", "hold")] }));
  assert.ok(inFlight({ prs: [pr("copilot/fix-x", "risk:low")] }), "an agent PR on its way to merge");
  assert.ok(inFlight({ prs: [pr("integrate/spec-4")] }));
  assert.ok(!inFlight({ prs: [pr("copilot/fix-x", "risk:high")] }), "a human's turn");
  assert.ok(!inFlight({ prs: [pr("copilot/fix-x", "needs-human")] }));
  assert.ok(!inFlight({ prs: [pr("feature/mine")] }), "people's own PRs");
  assert.ok(inFlight({ held: true }), "the daily cap held starts back");
  assert.ok(!inFlight({ issues: [{ ...issue(), pull_request: {} }] }), "PRs in the issue list are judged as PRs");
});
