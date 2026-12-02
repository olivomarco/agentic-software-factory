// Pure rules shared by dispatch.cjs and risk-gate.cjs. No GitHub calls here,
// so the policy can be unit tested (policy.test.cjs) and reviewed on its own.

const LIMITS = { maxLines: 300, maxFiles: 12 };

// The stack manifest names the test-file pattern, the test commands and the
// dependency manifests of the project's language.
const STACK = require("./stack.json");

// Rules a stack manifest drives: the test-file regex and the sensitive paths.
function stackRules(stack) {
  return {
    testFile: new RegExp(stack.testFile),
    sensitive: [
      /^\.github\//,
      /^\.devcontainer\//,
      /^scripts\//,
      ...stack.sensitive.map((s) => new RegExp(s)),
      /^AGENTS\.md$/,
      /^ARCHITECTURE\.md$/,
      /^CONSTITUTION\.md$/,
      /^CODING_STANDARDS\.md$/,
      /^DESIGN\.md$/,
      /^PRODUCT\.md$/,
      /^\.impeccable\//,
      /^docs\/adr\//,
    ],
  };
}

// Paths whose changes always need a human, whatever their size.
const { testFile: TEST_FILE, sensitive: SENSITIVE } = stackRules(STACK);

// Sensitive paths that are text agents read, never code that runs: inside a
// spec branch they can wait for the integration PR's human. Anything not
// listed (workflows, factory scripts, extensions, scripts/, manifests,
// CODEOWNERS, the constitution) still needs a human on the ticket.
const DEFERRABLE = [
  /^\.github\/(agents|instructions)\/[^/]+\.md$/,
  /^\.github\/skills\/.+\.md$/,
  /^\.github\/copilot-instructions\.md$/,
  /^(AGENTS|ARCHITECTURE|CODING_STANDARDS|DESIGN|PRODUCT)\.md$/,
  /^docs\/adr\/[^/]+\.md$/,
];

// Files the factory needs before it builds anything. `when` gets the repo's
// facts ({ frontend }) and says whether the item applies.
const FOUNDATIONS = [
  { name: "constitution", files: ["CONSTITUTION.md"], when: () => true },
  { name: "agents", files: ["AGENTS.md"], when: () => true },
  { name: "coding standards", files: ["CODING_STANDARDS.md"], when: () => true },
  { name: "architecture", files: ["ARCHITECTURE.md"], when: () => true },
  { name: "product & design", files: ["PRODUCT.md", "DESIGN.md"], when: ({ frontend }) => frontend },
];

// Missing files of the foundations that apply. exists: path -> boolean.
function missingFoundations(exists, { frontend }) {
  return FOUNDATIONS.filter((f) => f.when({ frontend })).flatMap((f) => f.files.filter((file) => !exists(file)));
}

// Deployment is an optional Foundations item: never in FOUNDATIONS, never in
// missingFoundations. It is done when the "Runtime and deployment" section of
// ARCHITECTURE.md links an ADR in docs/adr/ that is accepted and states an
// outcome. Proposed, superseded, unlinked or unrelated ADRs do not count.
//
// Outcome shape an ADR body must carry (one line each, case-insensitive):
//   Status: accepted
//   Deployment: deferred            (no target yet)
//   Deployment: packaging-only      (hosting deferred)
//   Deployment: target Azure        (named target, here "Azure")
//
// architectureText: ARCHITECTURE.md text. readAdr: path -> text or null.
// Returns { state: "missing" | "deferred" | "packaging-only" | "target", name? }.
function deploymentStatus(architectureText, readAdr) {
  const section = /^##\s+Runtime and deployment\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/im.exec(architectureText || "");
  const links = [...new Set((section ? section[1] : "").match(/docs\/adr\/[\w.-]+\.md/g) || [])];
  for (const path of links) {
    const text = readAdr(path);
    if (typeof text !== "string") continue;
    if (!/^\s*status:\s*accepted\s*$/im.test(text)) continue;
    const m = /^\s*deployment:\s*(deferred|packaging-only|target\s+(\S.*?))\s*$/im.exec(text);
    if (!m) continue;
    const kind = m[1].toLowerCase();
    if (kind === "deferred" || kind === "packaging-only") return { state: kind };
    return { state: "target", name: m[2] };
  }
  return { state: "missing" };
}

const SPEC_BRANCH_PREFIX = "factory/spec-";
// Integration branch of a spec built locally with implement-spec (lane:local).
// Outside the factory/** ruleset so the local session can push it.
const LOCAL_SPEC_BRANCH_PREFIX = "local/spec-";

function specBranch(specNumber) {
  return `${SPEC_BRANCH_PREFIX}${specNumber}`;
}

// plan adds TICKETS_READY to the spec after its last ticket exists, so no
// ticket of a spec is built before the whole breakdown (and its blocked-by
// edges) is in place.
const TICKETS_READY = "tickets:ready";

// Why a ready-for-agent issue must wait (null: it may be assigned). A spec is
// never built itself; a ticket of a spec waits for approval and for plan to
// finish. Issues outside a spec keep the direct ready-for-agent path.
function ticketGate(issueLabels, parent) {
  const isSpec = (labels) => labels.includes("spec") || labels.includes("spec:approved");
  if (isSpec(issueLabels)) return "spec";
  if (!parent || !isSpec(parent.labels)) return null;
  if (!parent.labels.includes("spec:approved")) return "spec-not-approved";
  if (!parent.labels.includes(TICKETS_READY) || parent.planning) return "tickets-pending";
  return null;
}

// The tickets of a spec that one cloud session builds together, in order
// (null: one session per ticket). Only a fresh spec qualifies: 2 to `max`
// open tickets, all ready for the agent and none started.
// shortcut: issue-number order stands in for the blocked-by order plan writes; read the edges if plan ever numbers out of order.
function specSession(tickets, max) {
  if (!(max > 0) || tickets.length < 2 || tickets.length > max) return null;
  const labels = (t) => (t.labels || []).map((l) => l.name || l);
  if (tickets.some((t) => t.state !== "open" || !labels(t).includes("ready-for-agent") || labels(t).includes("status:in-progress"))) return null;
  return tickets.map((t) => t.number).sort((a, b) => a - b);
}

// The head of a spec's integration PR into the default branch is its own
// branch, fast-forwarded to the spec branch: GitHub stacks any PR on an open PR
// whose head is its base, so ticket, fix and sync PRs into factory/spec-N
// would otherwise wait on the integration PR. PRs opened before this keep
// factory/spec-N as their head. Returns the spec number, or null.
const INTEGRATION_BRANCH_PREFIX = "integrate/spec-";
function integrationBranch(specNumber) {
  return `${INTEGRATION_BRANCH_PREFIX}${specNumber}`;
}
function integrationSpec(headRef) {
  const m = /^(?:integrate|factory)\/spec-(\d+)$/.exec(headRef || "");
  return m ? Number(m[1]) : null;
}

function isSpecBranch(ref) {
  return typeof ref === "string" && ref.startsWith(SPEC_BRANCH_PREFIX);
}

function isLocalSpecBranch(ref) {
  return typeof ref === "string" && ref.startsWith(LOCAL_SPEC_BRANCH_PREFIX);
}

// A pull request that brings the default branch into a spec branch: its
// commits already passed the default branch's gate.
function isMainSync(pr, defaultBranch) {
  return pr.head?.ref === defaultBranch && pr.head.repo?.full_name === pr.base?.repo?.full_name && isSpecBranch(pr.base?.ref);
}

// Files the agents take their rules from, read from the pull request's own
// checkout: a change to one of them on the base must reach open agent PRs.
const AGENT_RULES_RE = /^(AGENTS\.md|CODING_STANDARDS\.md|CONSTITUTION\.md|ARCHITECTURE\.md|\.github\/(copilot-instructions\.md|instructions\/|agents\/|skills\/))/;
const touchesAgentRules = (paths) => paths.some((p) => AGENT_RULES_RE.test(p));

// Labels that always send a pull request to a human.
const HOLD_LABELS = ["hold", "needs-human"];

// files: [{ filename, previous_filename?, additions, deletions }], labels: [string],
// door: the author's Merge Danger door ("one-way" / "two-way" / null). The door
// can only raise the risk: a two-way door never lowers it.
// keys: the rules that fired which data may loosen (gate calibration in
// retro-trigger.cjs); labels, doors and retro limits are never loosened.
function classifyRisk({ files, labels = [], door = null, limits = LIMITS }) {
  const reasons = [];
  const keys = [];
  const lines = files.reduce((sum, f) => sum + (f.additions || 0) + (f.deletions || 0), 0);
  if (lines > limits.maxLines) reasons.push(`${lines} changed lines (limit ${limits.maxLines})`), keys.push("size:lines");
  if (files.length > limits.maxFiles) reasons.push(`${files.length} files (limit ${limits.maxFiles})`), keys.push("size:files");
  const paths = files.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean));
  const sensitive = [...new Set(paths.filter((p) => SENSITIVE.some((re) => re.test(p))))];
  if (sensitive.length) reasons.push(`sensitive paths: ${sensitive.join(", ")}`);
  for (const re of SENSITIVE) if (paths.some((p) => re.test(p))) keys.push(`path:${re.source.replace(/^\^|\$$|\\/g, "")}`);
  for (const l of HOLD_LABELS) if (labels.includes(l)) reasons.push(`\`${l}\` label`);
  const outside = labels.includes(RETRO_LABEL) ? [...new Set(retroOutsideAutonomy(paths))] : [];
  if (outside.length) reasons.push(`retro change outside checks and docs/agents: ${outside.join(", ")}`);
  if (door === "one-way") reasons.push("author marked it a one-way door");
  return { risk: reasons.length ? "high" : "low", reasons, lines, keys, sensitive };
}

// Issue numbers a PR body closes: "Fixes #12", "closes: #3", "Resolves owner/repo#4" (same repo only).
function closingRefs(body, repoFullName) {
  const refs = new Set();
  const re = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+(?:([\w.-]+\/[\w.-]+))?#(\d+)\b/gi;
  for (const m of (body || "").matchAll(re)) {
    if (!m[1] || m[1].toLowerCase() === String(repoFullName).toLowerCase()) refs.add(Number(m[2]));
  }
  return [...refs];
}

// The **Door:** line of the pr skill's Merge Danger section.
function mergeDangerDoor(body) {
  const m = /\*\*Door:?\*\*:?\s*(one|two)[- ]way\b/i.exec(body || "");
  return m ? `${m[1].toLowerCase()}-way` : null;
}

// Labels describing what a pull request is. Path-based ones (documentation,
// tests, ci, dependencies, factory) come from actions/labeler instead.
const TYPE_LABELS = ["bug", "enhancement", "documentation"];
const TITLE_TYPES = {
  feat: "enhancement",
  perf: "enhancement",
  fix: "bug",
  docs: "documentation",
  refactor: "refactor",
  test: "tests",
  ci: "ci",
  build: "dependencies",
  deps: "dependencies",
};
const ONE_WAY_LABEL = "door:one-way";

// Conventional Commits title ("fix(cart): ...", "feat!: ...", "[WIP] docs: ...").
function titleType(title) {
  const m = /^(?:\[WIP\]\s*)?([a-z]+)(?:\([^)]*\))?(!)?:\s/i.exec(title || "");
  if (!m) return { label: null, breaking: false };
  return { label: TITLE_TYPES[m[1].toLowerCase()] || null, breaking: Boolean(m[2]) };
}

// Labels to add: the linked issues' type labels, the title's type, and
// door:one-way for a one-way door or a breaking ("!") title. oneWay tells the
// caller whether door:one-way should be present at all (it follows the body).
function describeLabels({ title, body, issueLabels = [] }) {
  const add = new Set(issueLabels.filter((l) => TYPE_LABELS.includes(l)));
  const t = titleType(title);
  if (t.label) add.add(t.label);
  const oneWay = mergeDangerDoor(body) === "one-way" || t.breaking;
  if (oneWay) add.add(ONE_WAY_LABEL);
  return { add: [...add], oneWay };
}

// Copilot opens a draft titled "[WIP] ..." and drops the prefix when it finishes.
function isCopilotDone(pr) {
  return /^copilot\//.test(pr.head.ref) && !/^\s*\[WIP\]/i.test(pr.title);
}
function isCopilotUnfinished(pr) {
  return /^copilot\//.test(pr.head.ref) && /^\s*\[WIP\]/i.test(pr.title || "");
}

// Latest review per user; approvals only count on the current head and from
// someone other than the author.
function humanApprovals(reviews, { headSha, author }) {
  const latest = new Map();
  for (const r of reviews) {
    if (!r.user || r.user.type !== "User") continue;
    if (["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(r.state)) latest.set(r.user.login, r);
  }
  const approvers = [];
  const blockers = [];
  for (const [login, r] of latest) {
    if (r.state === "CHANGES_REQUESTED") blockers.push(login);
    if (r.state === "APPROVED" && r.commit_id === headSha && login !== author) approvers.push(login);
  }
  return { approvers, blockers };
}

const MINUTE = 60 * 1000;
// When the cloud agent counts as stuck. Sessions normally last minutes; the
// agent's own session limit is about an hour.
const AGENT_LIMITS = { noPrMs: 30 * MINUTE, sessionMs: 90 * MINUTE, wipMs: 15 * MINUTE };

// The agent's sessions on a PR, from its timeline: the last start, the last
// finish (any copilot_work_finished* event) and whether that finish failed.
// Copilot code review posts copilot_work_started too (from its own app) and
// never a finish, so only the coding agent's events count.
const AGENT_APP = "copilot-swe-agent";
function agentSession(timeline) {
  let started = 0;
  let finished = 0;
  let failed = false;
  for (const e of timeline) {
    const app = e.performed_via_github_app?.slug;
    if (app && app !== AGENT_APP) continue;
    const t = Date.parse(e.created_at);
    if (e.event === "copilot_work_started") started = Math.max(started, t);
    if (/^copilot_work_finished/.test(e.event || "") && t >= finished) {
      finished = t;
      failed = /fail|error/i.test(e.event);
    }
  }
  return { started, finished, failed, running: started > finished };
}

// Is the cloud agent working on the PR? The last copilot_work_started /
// copilot_work_finished timeline event decides, but a session that never
// finished stops counting after maxSessionMs (the agent died), or idleMs after
// its last push or reply: GitHub sometimes never records the finish of a
// session that did its work. A fix request posted after the last finish counts
// as work about to start, until it is staleMs old.
function copilotBusy(
  timeline,
  { requestedAt = [], now = Date.now(), staleMs = 30 * MINUTE, maxSessionMs = 2 * AGENT_LIMITS.sessionMs, idleMs = 20 * MINUTE } = {},
) {
  const { started, finished, running } = agentSession(timeline);
  if (running) {
    const acted = timeline
      .filter((e) => e.event === "committed" || (e.event === "commented" && e.performed_via_github_app?.slug === AGENT_APP))
      .map((e) => Date.parse(e.committer?.date || e.created_at))
      .filter((t) => t > started);
    return now - started < maxSessionMs && !(acted.length && now - Math.max(...acted) >= idleMs);
  }
  return requestedAt.map(Date.parse).some((t) => t > finished && now - t < staleMs);
}

// Health of a ticket the cloud agent was given. `since` is the later of the
// assignment and the last automatic retry; pr is the agent's open PR
// ({ title, draft, timeline }) and closedPr its last unmerged, closed one.
// Returns { status: ok | stalled | failed | closed | unassigned, reason }.
function agentHealth({ assigned = true, since = 0, pr = null, closedPr = null, now = Date.now(), limits = AGENT_LIMITS }) {
  const mins = (ms) => Math.round(ms / MINUTE);
  const ok = { status: "ok", reason: "" };
  if (!pr) {
    if (closedPr) return { status: "closed", reason: `its pull request #${closedPr.number} was closed without merging` };
    if (!assigned) return { status: "unassigned", reason: "the Copilot cloud agent is no longer assigned" };
    if (now - since > limits.noPrMs) return { status: "stalled", reason: `the agent opened no pull request within ${mins(limits.noPrMs)} minutes` };
    return ok;
  }
  const s = agentSession(pr.timeline || []);
  if (s.running) {
    return now - s.started > limits.sessionMs
      ? { status: "stalled", reason: `the agent's session has run for over ${mins(limits.sessionMs)} minutes without finishing` }
      : ok;
  }
  // A retry was asked for after the last session: give the agent time to start.
  if (since > s.finished) {
    return now - since > limits.noPrMs
      ? { status: "stalled", reason: `the agent did not pick the work up again within ${mins(limits.noPrMs)} minutes` }
      : ok;
  }
  if (s.failed) return { status: "failed", reason: "the agent's session ended with an error" };
  if (/^\s*\[Blocked\]/i.test(pr.title || "")) return { status: "blocked", reason: "the agent stopped: the ticket conflicts with a rule (its pull request says which)" };
  // Draft or not: a session can die after marking the PR ready but before
  // its wrap-up (title and description).
  if (/^\s*\[WIP\]/i.test(pr.title || "") && s.finished && now - s.finished > limits.wipMs) {
    return { status: "stalled", reason: `the agent's session ended but the pull request is still ${pr.draft ? "a [WIP] draft" : "titled [WIP]"}` };
  }
  return ok;
}

// What the dispatcher does about an unhealthy ticket: retry up to maxRetries
// times, except when a human closed the PR or unassigned the agent, or the
// agent itself asked for one (a retry would hit the same conflict).
function recoveryAction({ status }, { retries, maxRetries = 1 }) {
  if (status === "ok") return "none";
  if (["closed", "unassigned", "blocked"].includes(status)) return "handoff";
  return retries < maxRetries ? "retry" : "handoff";
}

const AGENT_RETRY_MARKER = "<!-- factory:agent-retry -->";

// A failed CI run looks like infrastructure, not code, when the run never
// started properly or timed out, or when a job failed without any failed step
// (a lost runner, a cancelled job).
function isInfraFailure(run, jobs = []) {
  if (["startup_failure", "timed_out"].includes(run.conclusion)) return true;
  if (run.conclusion !== "failure") return false;
  const bad = jobs.filter((j) => ["failure", "timed_out", "cancelled"].includes(j.conclusion));
  return bad.length > 0 && bad.every((j) => j.conclusion !== "failure" || !(j.steps || []).some((s) => s.conclusion === "failure"));
}

// Labels any of which mean triage ran (or a human already decided).
const TRIAGED_LABELS = ["bug", "enhancement", "documentation", "needs-triage", "needs-info", "ready-for-agent", "ready-for-human", "wontfix", "spec", "spec:approved", "factory:failure", "architecture", "factory:scorecard"];

// Should the sweep re-run triage on this issue? labels: names; createdAt and
// triageLabelledAt: ISO strings (the latter when `triage` is on the issue).
// Returns "none" | "retry" | "giveup".
function triageRetry({ labels, createdAt, triageLabelledAt = null, retries, now = Date.now(), graceMs = 60 * MINUTE, maxRetries = 1 }) {
  if (labels.some((l) => TRIAGED_LABELS.includes(l))) return "none";
  const since = Date.parse(triageLabelledAt || createdAt);
  if (now - since < graceMs) return "none";
  return retries < maxRetries ? "retry" : "giveup";
}

// Should triage's advice (`triage:agent`: start the agent; `triage:spec`: write
// the spec) go ahead without a maintainer? `triage:agent` once it stood `hours`
// unvetoed (`hold`, or the label removed); `triage:spec` at once, since a human
// approves the spec before anything is built. 0 hours turns both off. The
// caller checks who opened the issue, who added the label and, for a spec,
// that nothing blocks it.
function autoReady({ labels, labelledAt, now = Date.now(), hours = 3, label = "triage:agent" }) {
  if (!hours || !labelledAt || !labels.includes(label)) return false;
  if (labels.some((l) => ["hold", "needs-info", "possible-duplicate", "ready-for-agent", "status:in-progress", "spec", "spec:approved", "lane:local"].includes(l))) return false;
  return label === "triage:spec" || now - Date.parse(labelledAt) >= hours * 60 * MINUTE;
}

const isCopilotReviewerLogin = (login) => /^copilot-pull-request-reviewer(\[bot\])?$/.test(login || "");

// The acceptance review's finding threads. gh-aw escapes the brackets it posts.
const isAcceptanceThread = (t) => /^github-actions(\[bot\])?$/.test(t.author || "") && /^\\?\[Acceptance\\?\]/.test(t.body || "");

// Unresolved review threads that block a merge. A Copilot thread whose code has
// since changed (outdated) no longer blocks: the review of the new head
// re-raises it if it still applies. An acceptance thread stops blocking once
// the acceptance check passed on the head: that review found nothing open.
// Human threads block until resolved.
// threads: [{ isResolved, isOutdated, author, body }]
// copilotApproved: Copilot's review of the current head recommends approval,
// so its earlier threads are settled (copilotApproves).
function blockingThreads(threads, { acceptancePassed = false, copilotApproved = false } = {}) {
  return threads.filter(
    (t) =>
      !t.isResolved &&
      !((t.isOutdated || copilotApproved) && isCopilotReviewerLogin(t.author)) &&
      !(acceptancePassed && isAcceptanceThread(t)),
  );
}

// Copilot code review's own verdict on a head: its last review of headSha
// leads with "Approval recommended" once it raises nothing more.
function copilotApproves(reviews, headSha) {
  const own = reviews.filter((r) => r.user?.type === "Bot" && isCopilotReviewerLogin(r.user.login) && r.commit_id === headSha);
  return /^#+\s*\S*\s*Approval recommended/im.test(own.at(-1)?.body || "");
}

// The repository's top-level folders a ticket's brief names (`frontend/app.js`,
// `backend/`). Tickets that share one edit the same files, so the dispatcher
// runs them one at a time instead of letting their pull requests conflict.
// Dot folders (`.github`) are left out: briefs name them as background ("the
// sample lives under .github/…", "do not edit .github/"), and the factory's
// own files are not ticket work.
function ticketAreas(text, roots) {
  const named = [...(text || "").matchAll(/(?<![\w.-])([\w.-]+)\//g)].map((m) => m[1]);
  return [...new Set(named.filter((n) => !n.startsWith(".") && roots.includes(n)))];
}

// True when Copilot reviewed the head after the risk gate last judged it: the
// gate writes its status on every run, so it has not seen that review. The
// review's own event is not a reliable wake-up (it can wait for a workflow
// approval, or start no run at all), so the dispatcher starts the gate.
// statuses: the head's commit statuses; reviews: the PR's reviews.
function gateMissedReview({ statuses = [], reviews = [], headSha, context = "factory/risk-gate" }) {
  const last = statuses.filter((s) => s.context === context).map((s) => Date.parse(s.created_at)).sort((a, b) => b - a)[0];
  if (!last) return false;
  return reviews.some((r) => r.user?.type === "Bot" && isCopilotReviewerLogin(r.user.login) && r.commit_id === headSha && Date.parse(r.submitted_at) > last);
}

// Hidden marker the dispatcher puts in its fix-request comments.
// `conflict` marks a request that only asked to merge the base.
const FIX_REQUEST_RE = /<!-- factory:fix-request sha=([0-9a-f]{40}) round=(\d+)( conflict)? -->/;
function parseFixRequest(body) {
  const m = FIX_REQUEST_RE.exec(body || "");
  return m ? { sha: m[1], round: Number(m[2]), conflict: Boolean(m[3]) } : null;
}

// Review fix loop: once the PR's reviews have judged the current head, ask
// @copilot to address the blocking findings (Copilot threads, [Acceptance]
// threads, new CodeQL alerts), at most maxRounds times per PR, then hand the PR
// to a human. A request on this head that ended (agent finished or the request
// went stale) without a new commit means Copilot declined or failed: a human
// takes over. Advisory acceptance findings (verdict `neutral`) never start a round.
// reviewedHead / acceptance: whether the reviews this PR gets are in (a ticket
// PR into a spec branch passes true / "success": its only review is CodeQL).
// failing: test checks that really failed, or a conflict with the base; they
// need no review to be fixed (and a failing `test` never gets an acceptance review).
// declined: threads the agent answered instead of fixing; they are not asked
// again. A human judges the replies: the one who must approve the PR anyway
// (humanGate), otherwise the PR goes to one.
// conflict: the one failing item is a conflict with the base. Another PR's
// merge caused it, not this PR's findings, so it is asked outside the rounds.
function fixLoopAction({ reviewedHead, acceptance, blocking, declined = 0, humanGate = false, failing = 0, conflict = false, busy, requestedForHead, rounds, maxRounds = 2 }) {
  if (busy) return "none";
  const stuck = requestedForHead || rounds >= maxRounds ? "escalate" : "request";
  if (failing > 0) return conflict && failing === 1 && blocking === 0 && !requestedForHead ? "request" : stuck;
  if (!reviewedHead || !acceptance) return "none";
  if (blocking > 0) return stuck;
  return declined > 0 && !humanGate ? "escalate" : "none";
}

// Whether two compare-API file lists are the same pull request diff: same
// files, statuses and changed lines. Hunk positions may move when the base
// moves; a patch GitHub left out (too large) never matches.
function samePullDiff(a = [], b = []) {
  const key = (f) => (f.patch == null ? null : `${f.filename}\0${f.status}\0${f.patch.replace(/^@@ [^@]* @@/gm, "@@")}`);
  if (a.length !== b.length || a.some((f) => key(f) === null)) return false;
  const left = new Set(a.map(key));
  return b.every((f) => left.has(key(f)));
}

// Whether the acceptance check lets the gate merge: advisory findings (neutral) do not block.
const acceptancePasses = (conclusion) => conclusion === "success" || conclusion === "neutral";

// A ticket PR into a spec branch only gets the automated checks (tests,
// tests-bite, CodeQL); Copilot code review and the acceptance review judge the
// spec's integration PR once, instead of every ticket.
const reviewDeferred = (headRef, baseRef) => /^copilot\//.test(headRef || "") && isSpecBranch(baseRef);

// A ticket PR into a spec branch that is high risk only for its size, a
// one-way door or agent-readable text (DEFERRABLE) merges there anyway: the
// human who approves the integration PR judges it, once per feature. Code that
// runs (workflows run from the spec branch on push, with secrets), a hold
// label or a fork still need a human on the ticket.
// sensitive: classifyRisk's sensitive paths.
const riskDeferred = ({ risk, sensitive = [], headRef, baseRef, fork, labels = [] }) =>
  risk === "high" &&
  !fork &&
  reviewDeferred(headRef, baseRef) &&
  sensitive.every((p) => DEFERRABLE.some((re) => re.test(p))) &&
  !labels.some((l) => HOLD_LABELS.includes(l));

// Which PRs the acceptance review (acceptance.md) judges, and against what:
// an agent PR into the default branch against its ticket, an integration or
// local-lane PR against the whole spec. Everything else (humans', retro,
// ticket PRs into a spec branch) has no acceptance check.
function acceptanceMode(headRef, baseRef) {
  if (reviewDeferred(headRef, baseRef)) return null;
  if (/^copilot\//.test(headRef || "")) return "ticket";
  if (integrationSpec(headRef) !== null || isLocalSpecBranch(headRef)) return "spec";
  return null;
}

// Hidden marker the dispatcher puts in the comment that starts a review.
const ACCEPTANCE_MARKER_RE = /<!-- factory:acceptance sha=([0-9a-f]{40}) -->/;
const ACCEPTANCE_WAIT_MS = 30 * MINUTE;

// One acceptance review per head. A run that left no verdict after
// ACCEPTANCE_WAIT_MS is dispatched once more, then a human takes over.
// dispatches: times this head's review was started.
function acceptanceAction({ verdict, dispatches, now = Date.now(), waitMs = ACCEPTANCE_WAIT_MS }) {
  if (verdict) return "none";
  if (!dispatches.length) return "dispatch";
  if (now - Math.max(...dispatches.map(Date.parse)) < waitMs) return "none";
  return dispatches.length >= 2 ? "escalate" : "dispatch";
}

// A ticket the agent may build states what "done" means: a heading (or the
// triage brief's bold label) "Acceptance criteria" followed, before the next
// heading or bold label, by list items (plain or checkbox). Returns their text.
function acceptanceCriteria(text) {
  const m = /^(?:#{1,6}\s*Acceptance criteria|\*\*Acceptance criteria:?\*\*:?)\s*$([\s\S]*?)(?=^#{1,6}\s|^\*\*[^*\n]+\*\*:?\s*$|(?![\s\S]))/im.exec(text || "");
  return m ? [...m[1].matchAll(/^\s*[-*]\s+(?:\[[ xX]\]\s+)?(\S.*?)\s*$/gm)].map((x) => x[1]) : [];
}

// Criteria live in the issue body or in a brief commented by triage or a
// maintainer (trusted(comment)); the latest trusted brief wins.
function ticketCriteria({ body, comments = [], trusted }) {
  for (const c of [...comments].reverse()) {
    const items = trusted(c) ? acceptanceCriteria(c.body) : [];
    if (items.length) return items;
  }
  return acceptanceCriteria(body);
}

// Stage of an open issue from its labels. The cockpit groups its queue by it
// and the project board's Status follows it, so both always agree.
function issueStage(labels) {
  const has = (n) => labels.includes(n);
  if (has("agent:failed") || has("factory:failure")) return "attention";
  if (has("status:in-progress")) return "in-progress";
  if (has("ready-for-agent")) return "ready";
  if (has("spec:approved")) return "approved";
  if (has("spec")) return "spec";
  if (has("needs-info")) return "needs-info";
  if (has("ready-for-human")) return "human";
  if (has("wontfix")) return "wontfix";
  return "triage";
}

// Single-select fields of the project board. Status replaces the default
// Todo / In Progress / Done so the board view, which groups by Status, shows
// the factory's stages. scripts/setup-repo.sh creates them from this list.
const PROJECT_FIELDS = {
  Status: [
    ["Needs attention", "RED", "A run or the agent failed twice: see the cockpit"],
    ["Triage", "PURPLE", "New: triage comments, a maintainer decides"],
    ["Needs info", "ORANGE", "Waiting for the reporter"],
    ["Spec", "BLUE", "Spec written on the issue: review and approve it"],
    ["Spec approved", "GREEN", "Split into tickets, being built"],
    ["Ready for agent", "BLUE", "Waiting for a free agent slot or a blocker"],
    ["In progress", "YELLOW", "The cloud agent or a person is on it"],
    ["In review", "PINK", "Pull request open: checks and Copilot review"],
    ["Needs human", "ORANGE", "High risk or handed back: a person decides"],
    ["Done", "GREEN", "Merged or closed as completed"],
    ["Won't fix", "GRAY", "Closed without a change"],
  ],
  Kind: [
    ["Spec", "BLUE", "An issue carrying a spec"],
    ["Ticket", "PURPLE", "A sub-issue of a spec"],
    ["Bug", "RED", ""],
    ["Enhancement", "GREEN", ""],
    ["Pull request", "GRAY", ""],
    ["Report", "ORANGE", "A gh-aw failure report"],
    ["Other", "GRAY", "Not triaged yet"],
  ],
  Risk: [
    ["Low", "GREEN", "Merges automatically when checks and review pass"],
    ["High", "RED", "Needs a human approval"],
  ],
};

const STAGE_STATUS = {
  attention: "Needs attention",
  triage: "Triage",
  "needs-info": "Needs info",
  spec: "Spec",
  approved: "Spec approved",
  ready: "Ready for agent",
  "in-progress": "In progress",
  human: "Needs human",
  wontfix: "Won't fix",
};

// A pull request no agent works on until a human acts.
const waitsOnHuman = (labels) => labels.includes("needs-human") || labels.includes("hold") || (labels.includes("risk:high") && !labels.includes("human-approved"));

// Project field values for an issue or pull request, as returned by the
// REST issues API (pull requests carry `pull_request` there). null clears.
function projectValues(item) {
  const labels = (item.labels || []).map((l) => (typeof l === "string" ? l : l.name));
  const has = (n) => labels.includes(n);
  if (item.pull_request) {
    let status;
    if (item.pull_request.merged_at) status = "Done";
    else if (item.state === "closed") status = "Won't fix";
    else if (item.draft || /^\[WIP\]/i.test(item.title || "")) status = "In progress";
    else if (waitsOnHuman(labels)) status = "Needs human";
    else status = "In review";
    return { Status: status, Kind: "Pull request", Risk: has("risk:high") ? "High" : has("risk:low") ? "Low" : null };
  }
  let kind = "Other";
  if (/^\[aw\]/.test(item.title || "")) kind = "Report";
  else if (has("spec") || has("spec:approved") || item.sub_issues_summary?.total > 0) kind = "Spec";
  else if (item.parent_issue_url) kind = "Ticket";
  else if (has("bug")) kind = "Bug";
  else if (has("enhancement")) kind = "Enhancement";
  let status;
  if (item.state === "closed") status = item.state_reason === "not_planned" || item.state_reason === "duplicate" || has("wontfix") ? "Won't fix" : "Done";
  else status = STAGE_STATUS[issueStage(labels)];
  return { Status: status, Kind: kind, Risk: null };
}

// Tests-bite: a change to source code must come with a test that fails on the
// base branch and passes on the pull request, so a test that cannot catch the
// bug (or the missing feature) does not count. Types that need no new test
// (docs, refactor, test, ci, build) skip the check; so do changes that touch
// no source code.
const NON_SOURCE = /^(\.github|\.devcontainer|docs|samples|scripts)\/|\.(md|txt|png|jpe?g|svg|gif)$|^(LICENSE|CODEOWNERS|\.gitignore)$/;
const BITE_SKIP_TYPES = ["documentation", "refactor", "tests", "ci", "dependencies"];

function isTestFile(path) {
  return TEST_FILE.test(path || "");
}

// What the tests-bite check does for a pull request: "skip", "fail" (source
// changed, no test changed) or "run" the changed tests against base and head.
function biteMode({ title, files = [], headRef = "" }) {
  if (integrationSpec(headRef) !== null) return { mode: "skip", reason: "integration pull request (each ticket was checked)", tests: [] };
  const type = titleType(title).label;
  if (BITE_SKIP_TYPES.includes(type)) return { mode: "skip", reason: `${type} change`, tests: [] };
  const tests = files.filter(isTestFile);
  const source = files.filter((f) => !isTestFile(f) && !NON_SOURCE.test(f));
  if (!source.length) return { mode: "skip", reason: "no source code changed", tests };
  if (!tests.length) return { mode: "fail", reason: "source code changed but no test was added or changed", tests };
  return { mode: "run", reason: `${tests.length} changed test file(s)`, tests };
}

// The verdict after running each changed test file on base and on head.
// results: [{ file, base: exitCode, head: exitCode }]
function biteVerdict(results) {
  const notPassing = results.filter((r) => r.head !== 0).map((r) => r.file);
  if (notPassing.length) return { ok: false, reason: `failing on the pull request: ${notPassing.join(", ")}` };
  if (!results.some((r) => r.base !== 0)) {
    return { ok: false, reason: "every changed test also passes on the base branch, so none of them checks this change" };
  }
  return { ok: true, reason: `bites: ${results.filter((r) => r.base !== 0).map((r) => r.file).join(", ")}` };
}

// CI evidence (evidence.yml + evidence-publish.yml): screenshots of the base
// branch ("before") and the pull request ("after") come from an untrusted run,
// so the publisher accepts only these file names.
const EVIDENCE_SHOT = /^(before|after)-[a-z0-9]+(?:-[a-z0-9]+){0,6}\.png$/;
const EVIDENCE_MARKER = "<!-- factory:evidence -->";

function isEvidenceShot(name) {
  return typeof name === "string" && name.length <= 80 && EVIDENCE_SHOT.test(name);
}

// The pull request comment: one row per shot (viewport, scheme, page), before
// and after side by side. url(name) gives an image's address.
function evidenceComment({ names, url, sha, runUrl }) {
  const rows = new Map();
  for (const name of names.filter(isEvidenceShot).sort()) {
    const [, side, key] = /^(before|after)-(.+)\.png$/.exec(name);
    rows.set(key, { ...rows.get(key), [side]: name });
  }
  const cell = (name) => (name ? `<img src="${url(name)}" width="360">` : "_none_");
  const lines = [
    EVIDENCE_MARKER,
    `### Screenshots from CI (${sha.slice(0, 7)})`,
    "",
    "Taken by the Evidence workflow from the base branch and from this pull request, with synthetic data. The agent did not make them.",
    "",
    "| Shot | Before (base) | After (this PR) |",
    "|---|---|---|",
    ...[...rows].map(([key, r]) => `| \`${key}\` | ${cell(r.before)} | ${cell(r.after)} |`),
  ];
  if (runUrl) lines.push("", `[Evidence run](${runUrl})`);
  return lines.join("\n");
}

// Weekly scorecard (scorecard.yml): how the factory did in [from, to), from
// plain GitHub data. prs: [{ head_ref, created_at, merged_at, closed_at,
// merged_by, labels }]; comments: [{ body, created_at }] (repository issue
// comments); runs: [{ path, conclusion, created_at }]; commits: [{ message, date }].
const HUMAN_TOUCH_LABELS = ["needs-human", "human-approved", "risk:high"];
const quantile = (xs, q) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

function scorecard({ from, to, prs = [], comments = [], runs = [], commits = [] }) {
  const inWindow = (t) => Boolean(t) && Date.parse(t) >= from && Date.parse(t) < to;
  const agent = prs.filter((p) => /^copilot\//.test(p.head_ref || ""));
  const merged = agent.filter((p) => inWindow(p.merged_at));
  const abandoned = agent.filter((p) => !p.merged_at && inWindow(p.closed_at)).length;
  const marked = (marker, also = "") => comments.filter((c) => inWindow(c.created_at) && (c.body || "").includes(marker) && (c.body || "").includes(also)).length;
  const runsAt = (prefix) => runs.filter((r) => inWindow(r.created_at) && (r.path || "").startsWith(prefix));
  const sessions = runsAt("dynamic/copilot-swe-agent/");
  const hours = merged.map((p) => (Date.parse(p.merged_at) - Date.parse(p.created_at)) / 3600000);
  const touched = merged.filter((p) => (p.labels || []).some((l) => HUMAN_TOUCH_LABELS.includes(l))).length;
  const retro = prs.filter((p) => (p.labels || []).includes(RETRO_LABEL));
  return {
    opened: agent.filter((p) => inWindow(p.created_at)).length,
    merged: merged.length,
    abandoned,
    successRate: merged.length + abandoned ? merged.length / (merged.length + abandoned) : null,
    autoMerged: merged.filter((p) => p.merged_by === "github-actions[bot]").length,
    humanTouched: touched,
    fixRounds: marked("<!-- factory:fix-request"),
    acceptanceReviews: marked("<!-- factory:acceptance"),
    acceptanceFixRounds: marked("<!-- factory:fix-request", "[acceptance review]("),
    retries: marked(AGENT_RETRY_MARKER),
    alerts: marked("<!-- factory:alert"),
    leadMedianHours: quantile(hours, 0.5),
    leadP90Hours: quantile(hours, 0.9),
    sessions: sessions.length,
    failedSessions: sessions.filter((r) => r.conclusion && !["success", "skipped"].includes(r.conclusion)).length,
    reviews: runsAt("dynamic/agents/copilot-pull-request-reviewer").length,
    reverts: commits.filter((c) => inWindow(c.date) && /^Revert\b/.test(c.message || "")).length,
    retroOpened: retro.filter((p) => inWindow(p.created_at)).length,
    retroMerged: retro.filter((p) => inWindow(p.merged_at)).length,
    retroRejected: retro.filter((p) => !p.merged_at && inWindow(p.closed_at)).length,
  };
}

// Retro loop (retro-trigger.cjs). A merged agent PR's friction becomes a few
// canonical keys, counted in a small ledger on the factory-retro branch, so a
// run costs O(keys of this PR) and never compares PRs with each other.
// reviewComments: [{ body, path }] (Copilot's), failedRuns: [workflow name].
const RETRO_LABEL = "retro";
// Labels the risk gate's verdict reads: adding or removing one re-gates the PR
// (risk-gate.yml filters label events to these).
const GATE_LABELS = [...HOLD_LABELS, "human-approved", RETRO_LABEL];
const DAY_MS = 24 * 60 * 60 * 1000;
const RETRO_LIMITS = { threshold: 2, windowMs: 56 * DAY_MS, maxHits: 5, proposalMs: 14 * DAY_MS, maxDue: 3 };
const STANDARDS_RE = /^(?:Possible\s+)?\[(Standards|Constitution)\]\s*(?:Possible\s+)?([^:\n]{1,60}?):/i;
const ACCEPTANCE_RE = /^(?:Possible\s+)?\[Acceptance\]/i;

// fixRounds: dispatcher fix requests on the PR; sizeHeld: the size gate held it.
// Either one is a proxy for a ticket too big for one agent session.
function frictionKeys({ reviewComments = [], failedRuns = [], retries = 0, fixRounds = 0, sizeHeld = false }) {
  const keys = new Set();
  for (const c of reviewComments) {
    const m = STANDARDS_RE.exec(c.body || "");
    if (m) keys.add(`${/^c/i.test(m[1]) ? "constitution" : "standard"}:${m[2].trim()}`);
    else if (ACCEPTANCE_RE.test(c.body || "")) keys.add(`acceptance:${(c.path || "").split("/")[0] || "root"}`);
  }
  for (const name of failedRuns) keys.add(`check:${name}`);
  if (retries) keys.add("agent:retry");
  if (fixRounds >= 2 || sizeHeld) keys.add("ticket:oversized");
  return [...keys].sort();
}

const entryOf = (ledger, key) => ((ledger.keys ||= {})[key] ||= { hits: [] });

// Adds this PR's hits, dropping hits outside the window and keeping the last few.
// clean (gate keys only): a human approved the held PR without changes.
function recordHits(ledger, keys, { pr, at, clean, now = Date.now(), limits = RETRO_LIMITS }) {
  for (const key of keys) {
    const e = entryOf(ledger, key);
    e.hits = [...e.hits.filter((h) => h.pr !== pr), { pr, at, ...(clean !== undefined && { clean }) }]
      .filter((h) => now - Date.parse(h.at) < limits.windowMs)
      .slice(-limits.maxHits);
  }
  return ledger;
}

// Keys worth a retro now: enough hits since the last fix or rejection, and no
// proposal still open. "recurrence" means a merged fix did not stop it.
function dueRetros(ledger, keys, { now = Date.now(), limits = RETRO_LIMITS } = {}) {
  const due = [];
  for (const key of keys) {
    const e = ledger.keys?.[key];
    if (!e || (e.proposedAt && now - Date.parse(e.proposedAt) < limits.proposalMs)) continue;
    const since = Math.max(Date.parse(e.fix?.at || 0), Date.parse(e.rejectedAt || 0));
    const hits = e.hits.filter((h) => Date.parse(h.at) > since);
    if (hits.length < limits.threshold) continue;
    due.push({ key, mode: e.fix ? "recurrence" : "propose", prs: hits.map((h) => h.pr), ...(e.fix && { fix: e.fix.pr }) });
  }
  return due.slice(0, limits.maxDue);
}

// Gate calibration: a risk rule humans nearly always approve unchanged costs
// review time for nothing, so a retro proposes loosening it (a human merges).
const GATE_LIMITS = { windowMs: 90 * DAY_MS, maxHits: 20, minSamples: 10, cleanRate: 0.9, proposalMs: 14 * DAY_MS };
const gateKey = (key) => `gate:${key}`;

function dueGateReviews(ledger, keys, { now = Date.now(), limits = GATE_LIMITS } = {}) {
  const due = [];
  for (const key of keys) {
    const e = ledger.keys?.[key];
    if (!e || (e.proposedAt && now - Date.parse(e.proposedAt) < limits.proposalMs)) continue;
    const since = Math.max(Date.parse(e.fix?.at || 0), Date.parse(e.rejectedAt || 0));
    const hits = e.hits.filter((h) => Date.parse(h.at) > since);
    const clean = hits.filter((h) => h.clean).length;
    if (hits.length < limits.minSamples || clean / hits.length < limits.cleanRate) continue;
    due.push({ key, mode: "loosen", prs: hits.map((h) => h.pr), clean, total: hits.length });
  }
  return due;
}

// After a PR was held (heldAt), did a human change the outcome? Any human
// change request, inline comment, @copilot request or non-merge commit says yes.
// Bots and Copilot (agent and reviewer) do not count.
function approvedUnchanged({ heldAt, reviews = [], reviewComments = [], comments = [], commits = [] }) {
  const human = (u) => u && u.type !== "Bot" && !/copilot/i.test(u.login || "");
  const after = (t) => Date.parse(t) > Date.parse(heldAt);
  if (reviews.some((r) => human(r.user) && r.state === "CHANGES_REQUESTED")) return false;
  if (reviewComments.some((c) => human(c.user) && after(c.created_at))) return false;
  if (comments.some((c) => human(c.user) && after(c.created_at) && /@copilot\b/i.test(c.body || ""))) return false;
  return !commits.some((c) => (c.parents || []).length < 2 && human(c.author) && after(c.commit?.committer?.date));
}

function markProposed(ledger, keys, now = Date.now()) {
  for (const key of keys) entryOf(ledger, key).proposedAt = new Date(now).toISOString();
  return ledger;
}

// A retro PR closed: merged sets the fix (later hits are recurrences), closed
// unmerged is a rejection (only new hits count again).
function recordRetroOutcome(ledger, key, { pr, merged, at }) {
  const e = entryOf(ledger, key);
  delete e.proposedAt;
  if (merged) e.fix = { pr, at };
  else e.rejectedAt = at;
  return ledger;
}

const retroMarker = (key) => `<!-- factory:retro key=${key} -->`;
function parseRetroKey(body) {
  const m = /<!-- factory:retro key=([^\n]+?) -->/.exec(body || "");
  return m ? m[1] : null;
}

// A retro PR may merge without a human only when it adds checks (test files)
// or pointers in docs/agents/; anything else steers agents and needs review.
const RETRO_AUTONOMOUS = [/^docs\/agents\/[^/]+\.md$/];
function retroOutsideAutonomy(paths) {
  return paths.filter((p) => !isTestFile(p) && !RETRO_AUTONOMOUS.some((re) => re.test(p)));
}

const SCORECARD_ROWS = [
  ["opened", "Agent PRs opened"],
  ["merged", "Agent PRs merged"],
  ["abandoned", "Agent PRs closed without merging"],
  ["successRate", "Success rate (merged / finished)", "pct"],
  ["autoMerged", "Merged by the factory (no human merge)"],
  ["humanTouched", "Merged PRs a human had to handle (high risk, needs-human, approval)"],
  ["fixRounds", "Review fix rounds requested"],
  ["acceptanceReviews", "Acceptance reviews started"],
  ["acceptanceFixRounds", "Fix rounds asked by the acceptance review"],
  ["retries", "Agent session retries"],
  ["alerts", "Alerts sent"],
  ["leadMedianHours", "Lead time PR opened to merged, median", "h"],
  ["leadP90Hours", "Lead time PR opened to merged, 90th percentile", "h"],
  ["sessions", "Cloud agent sessions"],
  ["failedSessions", "Cloud agent sessions that failed or were cancelled"],
  ["reviews", "Copilot code reviews"],
  ["reverts", "Reverts on the default branch"],
  ["retroOpened", "Retro proposals opened"],
  ["retroMerged", "Retro proposals merged"],
  ["retroRejected", "Retro proposals closed without merging"],
];

function scorecardTable(current, previous) {
  const fmt = (v, kind) => (v === null || v === undefined ? "–" : kind === "pct" ? `${Math.round(v * 100)}%` : kind === "h" ? `${v.toFixed(1)} h` : String(v));
  return [
    "| Metric | Last 7 days | 7 days before |",
    "|---|---:|---:|",
    ...SCORECARD_ROWS.map(([key, name, kind]) => `| ${name} | ${fmt(current[key], kind)} | ${fmt(previous[key], kind)} |`),
  ].join("\n");
}

// Alerts (alerts.cjs): items carrying one of these labels wait for a human.
// Each label is announced once per time it is added; the alert comment
// records which labels it covered.
const ATTENTION_LABELS = ["agent:failed", "factory:failure", "needs-human"];
const ALERT_MARKER = /<!-- factory:alert labels=([a-z0-9:,_-]*) -->/;
// gh-aw logs a safe output it could not apply (a token without access, a
// target it may not write) as a warning annotation and still ends green.
// annotations: the safe_outputs job's check run annotations.
const skippedSafeOutputs = (annotations) =>
  annotations.filter((a) => a.annotation_level === "warning" && /^Skipping [a-z_]+ /.test(a.message || "")).map((a) => a.message);

const alertMarker = (labels) => `<!-- factory:alert labels=${labels.join(",")} -->`;

// Work whose next step can come from time passing rather than from an event:
// an agent session (it can stall without a sound), an issue triage has not
// labelled yet, `triage:agent` waiting out its veto window (unless auto-ready
// is off), a factory pull request not yet merged or handed to a human, and
// starts the daily session cap held back. While any exists the dispatcher
// keeps the alarm (alarm.yml) armed; an idle factory runs nothing.
function inFlight({ issues = [], prs = [], held = false, autoReady = true }) {
  if (held) return true;
  const names = (x) => (x.labels || []).map((l) => l.name || l);
  const issueWaits = (l) =>
    l.includes("status:in-progress") || (autoReady && l.includes("triage:agent") && !l.includes("hold")) || !l.some((x) => TRIAGED_LABELS.includes(x));
  const prWaits = (p) => /^(copilot|integrate)\//.test(p.head?.ref || "") && !names(p).some((l) => ["needs-human", "hold", "risk:high"].includes(l));
  return issues.some((i) => !i.pull_request && issueWaits(names(i))) || prs.some(prWaits);
}

// labels: names on the item; labeledAt: { label: ISO time it was last added };
// alerts: [{ body, created_at }] written by the alerts workflow (comments, or
// the body of an issue it opened). A label added within a minute after an
// alert that covers it counts as covered (an issue created with its label).
function alertDue({ labels, labeledAt = {}, alerts = [] }) {
  return labels.filter((label) => {
    if (!ATTENTION_LABELS.includes(label)) return false;
    const covered = alerts
      .filter((a) => (ALERT_MARKER.exec(a.body || "")?.[1] || "").split(",").includes(label))
      .reduce((t, a) => Math.max(t, Date.parse(a.created_at)), 0);
    if (!covered) return true;
    return Date.parse(labeledAt[label] || 0) > covered + 60 * 1000;
  });
}

// "@a, b, @org/team" -> "@a @b @org/team"
const mentions = (owners) =>
  (owners || "")
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((o) => (o.startsWith("@") ? o : `@${o}`))
    .join(" ");

module.exports = {
  stackRules,
  STACK,
  FOUNDATIONS,
  missingFoundations,
  deploymentStatus,
  waitsOnHuman,
  issueStage,
  PROJECT_FIELDS,
  projectValues,
  LIMITS,
  SENSITIVE,
  HOLD_LABELS,
  mergeDangerDoor,
  TYPE_LABELS,
  ONE_WAY_LABEL,
  titleType,
  describeLabels,
  copilotBusy,
  AGENT_LIMITS,
  AGENT_RETRY_MARKER,
  agentSession,
  agentHealth,
  recoveryAction,
  isInfraFailure,
  TRIAGED_LABELS,
  triageRetry,
  autoReady,
  isCopilotReviewerLogin,
  blockingThreads,
  copilotApproves,
  ticketAreas,
  gateMissedReview,
  isAcceptanceThread,
  parseFixRequest,
  fixLoopAction,
  acceptancePasses,
  samePullDiff,
  acceptanceMode,
  specSession,
  reviewDeferred,
  riskDeferred,
  acceptanceAction,
  acceptanceCriteria,
  ticketCriteria,
  ACCEPTANCE_MARKER_RE,
  isLocalSpecBranch,
  isMainSync,
  touchesAgentRules,
  specBranch,
  TICKETS_READY,
  ticketGate,
  scorecard,
  scorecardTable,
  RETRO_LABEL,
  GATE_LABELS,
  RETRO_LIMITS,
  frictionKeys,
  recordHits,
  dueRetros,
  markProposed,
  recordRetroOutcome,
  retroMarker,
  parseRetroKey,
  GATE_LIMITS,
  gateKey,
  dueGateReviews,
  approvedUnchanged,
  ATTENTION_LABELS,
  alertMarker,
  skippedSafeOutputs,
  alertDue,
  inFlight,
  mentions,
  isTestFile,
  biteMode,
  biteVerdict,
  EVIDENCE_MARKER,
  isEvidenceShot,
  evidenceComment,
  isSpecBranch, integrationBranch, integrationSpec, classifyRisk, closingRefs, isCopilotDone, isCopilotUnfinished, humanApprovals };
