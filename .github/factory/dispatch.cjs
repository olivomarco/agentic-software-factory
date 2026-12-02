// Deterministic dispatcher (run by dispatch.yml through actions/github-script,
// authenticated with the agent token). Every run is a full, idempotent sweep:
//   1. close tickets whose PR was merged into a spec branch (closing keywords
//      only fire on the default branch);
//   1c. close an epic once all its sub-issues closed as completed;
//   1b. approve triage's `triage:agent` issues on their own after
//      AUTO_READY_HOURS without a veto, when a writer opened them, and
//      start the spec of unblocked `triage:spec` issues at once;
//   2. assign the Copilot cloud agent to unblocked `ready-for-agent` issues,
//      targeting factory/spec-<parent> when the parent is an approved spec,
//      except tickets of a `lane:local` spec (built by implement-spec locally).
//      A fresh spec of at most SPEC_SESSION_TICKETS tickets is built in one
//      session: its first ticket's agent builds them all in one PR, and the
//      spec is labelled `lane:session` so the others are not assigned;
//      A spec's tickets start only once plan has published all of them (the
//      spec carries `tickets:ready` and no plan run is active); a spec itself
//      is never built;
//   3. open the integration PR for every approved spec whose tickets are done
//      (or flag the spec once when its branch has nothing to integrate), and
//      a sync PR for a spec branch with tickets still to build, when the
//      default branch changed what agents and workflows read there;
//   4. acceptance review: start acceptance.md once per finished head of every
//      agent PR into the default branch, integration and local-lane PR whose
//      `test` check passed; retry a run that left no verdict once, then label
//      the PR `needs-human`. A ticket PR into a spec branch gets no review of
//      its own: the spec's integration PR is reviewed once instead. An agent
//      PR whose base changed agent rules (AGENTS.md, .github/agents/,
//      skills, ...) is first updated from it;
//   5. review fix loop: once Copilot code review and the acceptance review
//      judged the head, ask @copilot to address the Copilot threads,
//      [Acceptance] threads and new CodeQL alerts (a `test` or `tests-bite`
//      check with a failed step, or a conflict with the base, right away), at
//      most MAX_FIX_ROUNDS times, then label the PR `needs-human`. On an
//      integration PR the findings become a fix ticket of the spec, assigned
//      to the agent on the spec branch; a conflict there gets the sync PR
//      instead. The integration PR's head is integrate/spec-N, which follows
//      the spec branch (see integrate()). A ticket
//      PR into a spec branch gets one round, for failing checks and CodeQL.
//      A thread @copilot answered instead of fixing is not asked again: the
//      human approving a high-risk PR judges the reply, else it escalates.
//      @copilot only answers users with write access, hence the agent token.
// A ticket without an "Acceptance criteria" list (in its body, or in a brief
// commented by triage or a maintainer) is never assigned: it goes back to
// `needs-info`.
// Recovery from failures (infrastructure included):
//   - watchdog (in 1.): a ticket whose agent session failed, stalled or never
//     opened a PR is retried MAX_AGENT_RETRIES times, then handed to a human
//     (`agent:failed` + `ready-for-human`), which frees its slot;
//   - triage that never labelled an issue is re-run once, then the issue gets
//     `factory:failure`; gh-aw's own "[aw] ... failed" issues get it too;
//   - one failing item never stops the sweep: errors are collected and the run
//     fails at the end, listing them.
// Spending limits: nothing that starts a cloud agent session (assignment,
// retry, fix round) or a triage re-run happens while FACTORY_PAUSED is true,
// and at most MAX_SESSIONS_PER_DAY agent sessions start in any 24 hours
// (alerts.cjs tells the owners when the cap holds work back).
const {
  specBranch,
  closingRefs,
  waitsOnHuman,
  isSpecBranch,
  integrationBranch,
  integrationSpec,
  copilotBusy,
  copilotApproves,
  ticketAreas,
  gateMissedReview,
  inFlight,
  acceptancePasses,
  samePullDiff,
  isCopilotReviewerLogin,
  isCopilotUnfinished,
  fixLoopAction,
  acceptanceMode,
  specSession,
  reviewDeferred,
  acceptanceAction,
  ticketCriteria,
  ACCEPTANCE_MARKER_RE,
  parseFixRequest,
  AGENT_LIMITS,
  AGENT_RETRY_MARKER,
  TICKETS_READY,
  ticketGate,
  missingFoundations,
  FOUNDATIONS,
  agentHealth,
  recoveryAction,
  triageRetry,
  autoReady,
  isAcceptanceThread,
  touchesAgentRules,
  SENSITIVE,
} = require("./policy.cjs");

const { AGENT_RUN_PATH, agentSessionsLastDay } = require("./sessions.cjs");
const models = require("./models.json");

const COPILOT_LOGINS = ["copilot-swe-agent[bot]", "copilot-swe-agent"];
// Cloud agent sessions run as "dynamic" workflow runs under AGENT_RUN_PATH;
// Copilot code review uses dynamic/agents/copilot-pull-request-reviewer.
const WRITE_ROLES = new Set(["admin", "maintain", "write"]);

// github: the agent token (assigns, @copilot comments); bot: the workflow's
// GITHUB_TOKEN (starts acceptance.md, reads code scanning alerts).
module.exports = async ({ github, bot = github, context, core }) => {
  const { owner, repo } = context.repo;
  const fullName = `${owner}/${repo}`;
  const maxActive = Number(process.env.MAX_ACTIVE || 10);
  const requireCopilotReview = process.env.REQUIRE_COPILOT_REVIEW === "true";
  const maxFixRounds = Number(process.env.MAX_FIX_ROUNDS || 2);
  const customAgent = process.env.CUSTOM_AGENT || "factory-implementer";
  const maxAgentRetries = Number(process.env.MAX_AGENT_RETRIES ?? 2);
  const autoReadyHours = Number(process.env.AUTO_READY_HOURS ?? 3);
  const specSessionTickets = Number(process.env.SPEC_SESSION_TICKETS ?? 4);
  const minutes = (name, fallback) => (process.env[name] ? Number(process.env[name]) * 60 * 1000 : fallback);
  const limits = {
    ...AGENT_LIMITS,
    noPrMs: minutes("AGENT_NO_PR_MINUTES", AGENT_LIMITS.noPrMs),
    sessionMs: minutes("AGENT_SESSION_MINUTES", AGENT_LIMITS.sessionMs),
  };
  const foundationsOn = process.env.FACTORY_FOUNDATIONS !== "off";
  const paused = process.env.PAUSED === "true";
  const maxSessionsPerDay = Number(process.env.MAX_SESSIONS_PER_DAY || 0);
  const runUrl = `${context.serverUrl}/${fullName}/actions/runs/${context.runId}`;
  const { data: repoInfo } = await github.rest.repos.get({ owner, repo });
  const defaultBranch = repoInfo.default_branch;
  const { data: me } = await github.rest.users.getAuthenticated();
  const now = Date.now();

  // One failing item never stops the sweep; the run fails at the end instead.
  const errors = [];
  async function attempt(what, fn) {
    try {
      return await fn();
    } catch (e) {
      errors.push(`${what}: ${e.message}`);
      core.warning(`${what}: ${e.message}`);
      return undefined;
    }
  }

  const has = (issue, name) => issue.labels.some((l) => (l.name || l) === name);
  const comment = (issue_number, body) => github.rest.issues.createComment({ owner, repo, issue_number, body });
  const removeLabel = (issue_number, name) =>
    github.rest.issues.removeLabel({ owner, repo, issue_number, name }).catch((e) => {
      if (e.status !== 404) throw e;
    });
  const notFound = (e) => {
    if (e.status === 404) return null;
    throw e;
  };

  async function canWrite(login) {
    const { data } = await github.rest.repos.getCollaboratorPermissionLevel({ owner, repo, username: login }).catch(() => ({ data: {} }));
    return WRITE_ROLES.has(data.role_name) || WRITE_ROLES.has(data.permission);
  }

  const writers = new Map();
  const isWriter = async (login) => {
    if (!writers.has(login)) writers.set(login, await canWrite(login));
    return writers.get(login);
  };
  // A ticket's acceptance criteria, and its text: the body and the trusted briefs.
  async function ticketBrief(issue) {
    const raw = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: issue.number, per_page: 100 });
    const comments = [];
    for (const c of raw.filter((c) => /acceptance criteria/i.test(c.body || ""))) {
      const login = c.user?.login || "";
      comments.push({ body: c.body, ok: login === "github-actions[bot]" || (c.user?.type !== "Bot" && (await isWriter(login))) });
    }
    const trusted = comments.filter((c) => c.ok);
    return {
      criteria: ticketCriteria({ body: issue.body, comments, trusted: (c) => c.ok }),
      text: [issue.body || "", ...trusted.map((c) => c.body)].join("\n"),
    };
  }
  const hasCriteria = async (issue) => (await ticketBrief(issue)).criteria.length > 0;

  // Who added the label last? A maintainer, or this repo's own workflows (plan).
  async function labelledByTrustedActor(issue_number, label) {
    const events = await github.paginate(github.rest.issues.listEvents, { owner, repo, issue_number, per_page: 100 });
    const last = events.filter((e) => e.event === "labeled" && e.label?.name === label).pop();
    if (!last?.actor) return { ok: false, who: "unknown" };
    if (last.actor.login === "github-actions[bot]") return { ok: true, who: last.actor.login };
    return { ok: await canWrite(last.actor.login), who: last.actor.login };
  }

  async function ensureBranch(branch) {
    const existing = await github.rest.git.getRef({ owner, repo, ref: `heads/${branch}` }).catch(notFound);
    if (existing) return;
    const { data: base } = await github.rest.git.getRef({ owner, repo, ref: `heads/${defaultBranch}` });
    await github.rest.git.createRef({ owner, repo, ref: `refs/heads/${branch}`, sha: base.object.sha }).catch((e) => {
      if (e.status !== 422) throw e;
      throw new Error(
        `could not create ${branch} (${e.message}). A ruleset on factory/** probably blocks branch creation: set do_not_enforce_on_create on its required status checks (docs/ruleset-factory.json) and run scripts/setup-repo.sh again.`,
      );
    });
    core.info(`Created ${branch} from ${defaultBranch}`);
  }

  const parentOf = (issue_number) =>
    github
      .request("GET /repos/{owner}/{repo}/issues/{issue_number}/parent", { owner, repo, issue_number })
      .then((r) => r.data)
      .catch(notFound);

  const openIssues = async () =>
    (await github.paginate(github.rest.issues.listForRepo, { owner, repo, state: "open", per_page: 100 })).filter((i) => !i.pull_request);

  const subIssues = (issue_number) =>
    github.paginate("GET /repos/{owner}/{repo}/issues/{issue_number}/sub_issues", { owner, repo, issue_number, per_page: 100 });

  const isCopilot = (u) => /copilot/i.test(u?.login || "");
  const timelineOf = (issue_number) =>
    github.paginate(github.rest.issues.listEventsForTimeline, { owner, repo, issue_number, per_page: 100 });
  const lastTime = (events) => events.reduce((t, e) => Math.max(t, Date.parse(e.created_at)), 0);

  // The cloud agent's PRs for a ticket: PRs from copilot/* branches of this
  // repository that cross-reference it. Once one of them closes the ticket,
  // only those count: another ticket's PR may just mention this one.
  async function agentPrs(timeline, n) {
    const prs = await mentioningAgentPrs(timeline);
    const own = prs.filter((pr) => closingRefs(pr.body, fullName).includes(n));
    return own.length ? own : prs;
  }

  async function mentioningAgentPrs(timeline) {
    const numbers = new Set(
      timeline
        .filter((e) => e.event === "cross-referenced" && e.source?.issue?.pull_request && e.source.issue.repository?.full_name === fullName)
        .map((e) => e.source.issue.number),
    );
    const prs = [];
    for (const number of numbers) {
      const { data: pr } = await github.rest.pulls.get({ owner, repo, pull_number: number });
      if (/^copilot\//.test(pr.head.ref) && pr.head.repo?.full_name === fullName) prs.push(pr);
    }
    return prs.sort((a, b) => a.number - b.number);
  }

  // Assigns the cloud agent; returns the login that worked, or null.
  async function assignAgent(n, base, instructions = null) {
    for (const login of COPILOT_LOGINS) {
      try {
        await github.request("POST /repos/{owner}/{repo}/issues/{issue_number}/assignees", {
          owner,
          repo,
          issue_number: n,
          assignees: [login],
          agent_assignment: { base_branch: base, custom_agent: customAgent, ...(models.implement && { model: models.implement }), ...(instructions && { custom_instructions: instructions }) },
        });
      } catch (e) {
        core.info(`Assigning ${login} failed: ${e.message}`);
        continue;
      }
      const { data: after } = await github.rest.issues.get({ owner, repo, issue_number: n });
      if (after.assignees.some(isCopilot)) return login;
    }
    return null;
  }
  // A lane:session spec's open tickets, in build order (null otherwise).
  const sessionOf = async (parent) =>
    parent && has(parent, "lane:session")
      ? (await subIssues(parent.number)).filter((t) => t.state === "open").map((t) => t.number).sort((a, b) => a - b)
      : null;
  const sessionNote = (spec, tickets) =>
    `This ticket starts spec #${spec}. In this one session and pull request, build all of its open tickets in this order: ${tickets.map((t) => `#${t}`).join(", ")}. Read each issue, make one commit per ticket and run \`npm test\` after each. Start the pull request body with one closing line per ticket: ${tickets.map((t) => `"Fixes #${t}"`).join(", ")}.`;
  const baseFor = (parent) => (parent && parent.labels.some((l) => (l.name || l) === "spec:approved") ? specBranch(parent.number) : defaultBranch);
  // The issue shows the agent as "Copilot", but only its bot login unassigns it:
  // removing "Copilot" is a silent no-op.
  const unassignAgent = (issue) =>
    issue.assignees.some(isCopilot) ? github.rest.issues.removeAssignees({ owner, repo, issue_number: issue.number, assignees: COPILOT_LOGINS }) : null;

  async function cancelAgentRuns(branch) {
    const runs = await github.paginate(github.rest.actions.listWorkflowRunsForRepo, { owner, repo, branch, status: "in_progress", per_page: 100 });
    for (const run of runs.filter((r) => r.path?.startsWith(AGENT_RUN_PATH))) {
      await github.rest.actions
        .cancelWorkflowRun({ owner, repo, run_id: run.id })
        .then(() => core.info(`cancelled the stuck agent run ${run.id} on ${branch}`))
        .catch((e) => core.warning(`could not cancel agent run ${run.id}: ${e.message}`));
    }
  }

  // Agent sessions this sweep may still start (pause and the daily cap).
  let budget = Infinity;
  if (paused) {
    budget = 0;
    core.notice("FACTORY_PAUSED is true: no agent sessions, fix rounds or triage re-runs start");
  } else if (maxSessionsPerDay > 0) {
    const used = await agentSessionsLastDay({ github, owner, repo, now });
    budget = Math.max(0, maxSessionsPerDay - used);
    core.info(`${used} agent session(s) in the last 24 h (cap ${maxSessionsPerDay})`);
  }
  let held = false;
  function mayStart(what) {
    if (budget > 0) {
      budget -= 1;
      return true;
    }
    held = !paused;
    core.info(`${what}: held (${paused ? "factory paused" : `daily cap of ${maxSessionsPerDay} agent sessions reached`})`);
    return false;
  }

  // A ticket in progress whose agent failed, stalled, or lost its PR: retry
  // (a new session on its PR, or a fresh assignment), then hand to a human.
  // Retries count from the last time a maintainer made it ready-for-agent.
  async function watch(issue, parent, timeline, prs) {
    const n = issue.number;
    const readyAt = lastTime(timeline.filter((e) => e.event === "labeled" && e.label?.name === "ready-for-agent"));
    const markers = timeline.filter(
      (e) => e.event === "commented" && (e.actor || e.user)?.login === me.login && (e.body || "").includes(AGENT_RETRY_MARKER) && Date.parse(e.created_at) > readyAt,
    );
    const assignedAt = lastTime(timeline.filter((e) => e.event === "assigned" && isCopilot(e.assignee)));
    // Only tickets the agent was given: a human may mark their own work in progress.
    if (!assignedAt && !issue.assignees.some(isCopilot)) return;
    // A Retry (ready-for-agent again) starts a new attempt even if the assignment did not change.
    const since = Math.max(assignedAt, readyAt, lastTime(markers));
    const open = prs.filter((p) => p.state === "open").pop();
    // Only a PR closed during this attempt failed it: a Retry starts after the last one closed.
    const closedPr = open ? null : prs.filter((p) => p.state === "closed" && !p.merged_at && Date.parse(p.closed_at) > since).pop();
    const pr = open ? { title: open.title, draft: open.draft, timeline: await timelineOf(open.number) } : null;
    const session = await sessionOf(parent);
    // A session building a whole spec gets the time of one per ticket.
    const lim = session ? { ...limits, sessionMs: limits.sessionMs * session.length } : limits;
    const health = agentHealth({ assigned: issue.assignees.some(isCopilot), since, pr, closedPr, now, limits: lim });
    const action = recoveryAction(health, { retries: markers.length, maxRetries: maxAgentRetries });
    if (action === "none") return;
    if (action === "retry" && !mayStart(`#${n} retry`)) return;
    // A stuck session holds the PR: GitHub queues new @copilot requests behind
    // it. Cancelling it also records the session as finished.
    if (open) await cancelAgentRuns(open.head.ref);

    if (action === "retry") {
      const round = markers.length + 1;
      if (open) {
        await comment(
          open.number,
          `@copilot Your work on #${n} stopped: ${health.reason}. Please continue from the current state of this branch, finish the ticket and run \`npm test\` again.`,
        );
      } else {
        await unassignAgent(issue);
        if (!(await assignAgent(n, baseFor(parent), session && sessionNote(parent.number, session)))) throw new Error(`could not re-assign the cloud agent to #${n}`);
      }
      await comment(
        n,
        [
          `🔁 ${health.reason[0].toUpperCase()}${health.reason.slice(1)}, so the factory ${open ? `asked the agent to continue on #${open.number}` : "assigned the agent again"} (automatic retry ${round} of ${maxAgentRetries}). [Dispatch run](${runUrl})`,
          AGENT_RETRY_MARKER,
        ].join("\n"),
      );
      core.info(`#${n}: retry ${round} (${health.reason})`);
      return;
    }

    await unassignAgent(issue);
    await github.rest.issues.addLabels({ owner, repo, issue_number: n, labels: ["agent:failed", "ready-for-human"] });
    await removeLabel(n, "status:in-progress");
    if (open) await github.rest.issues.addLabels({ owner, repo, issue_number: open.number, labels: ["needs-human"] });
    // The spec's other tickets go back to one session each.
    if (session) await removeLabel(parent.number, "lane:session");
    const retried = markers.length ? ` after ${markers.length} automatic ${markers.length === 1 ? "retry" : "retries"}` : "";
    await comment(
      n,
      [
        `🧑‍🔧 The cloud agent could not finish this ticket: ${health.reason}${retried}. It is now waiting for a human${open ? `; pull request #${open.number} stays open as it is` : ""}.`,
        "",
        "To try the agent again, use **Retry** in the factory cockpit (or remove `agent:failed` and `ready-for-human` and add `ready-for-agent`). Tickets blocked by this one wait until it closes.",
        "",
        `[Dispatch run](${runUrl})`,
      ].join("\n"),
    );
    core.info(`#${n}: handed to a human (${health.reason})`);
  }

  // 1. Tickets in progress: close the ones merged into their spec branch
  // (from a copilot/* branch of this repository, closing this ticket), and
  // watch the rest. lane:local tickets belong to a local session.
  let open = await openIssues();
  for (const issue of open.filter((i) => has(i, "status:in-progress"))) {
    await attempt(`#${issue.number}`, async () => {
      const parent = await parentOf(issue.number);
      if (parent && has(parent, "lane:local")) return;
      const timeline = await timelineOf(issue.number);
      const prs = await agentPrs(timeline, issue.number);
      // Into the default branch too: a merge by the risk gate's workflow token
      // does not fire GitHub's closing keywords.
      const branch = baseFor(parent);
      const merged = prs.find((pr) => pr.merged_at && pr.base.ref === branch && closingRefs(pr.body, fullName).includes(issue.number));
      if (merged) {
        if (branch !== defaultBranch) await comment(issue.number, `Merged into \`${branch}\` by #${merged.number}; it reaches \`${defaultBranch}\` with the spec's integration pull request.`);
        await github.rest.issues.update({ owner, repo, issue_number: issue.number, state: "closed", state_reason: "completed" });
        await removeLabel(issue.number, "status:in-progress");
        core.info(`Closed #${issue.number} (merged in #${merged.number})`);
        // A spec session's PR also closes the sibling tickets it lists; any it
        // missed go back to one session each.
        const session = await sessionOf(parent);
        if (session) {
          const done = closingRefs(merged.body, fullName);
          for (const t of session.filter((t) => t !== issue.number && done.includes(t))) {
            await comment(t, `Merged into \`${branch}\` by #${merged.number} (one session for spec #${parent.number}); it reaches \`${defaultBranch}\` with the spec's integration pull request.`);
            await github.rest.issues.update({ owner, repo, issue_number: t, state: "closed", state_reason: "completed" });
            core.info(`Closed #${t} (merged in #${merged.number})`);
          }
          await removeLabel(parent.number, "lane:session");
        }
        return;
      }
      await watch(issue, parent, timeline, prs);
    });
  }

  // 1c. An epic closes once every sub-issue closed as completed. A dropped
  // (not planned) child leaves it to a human.
  for (const epic of open.filter((i) => has(i, "epic"))) {
    await attempt(`#${epic.number}`, async () => {
      const children = await subIssues(epic.number);
      if (!children.length || !children.every((c) => c.state === "closed" && c.state_reason === "completed")) return;
      await comment(epic.number, `✅ All ${children.length} sub-issues are done, so the factory closed this epic. [Dispatch run](${runUrl})`);
      await github.rest.issues.update({ owner, repo, issue_number: epic.number, state: "closed", state_reason: "completed" });
      core.info(`Closed epic #${epic.number}`);
    });
  }

  // 1b. Triage's advice goes ahead without `hold`: `triage:agent` becomes
  // `ready-for-agent` after AUTO_READY_HOURS, and an unblocked `triage:spec`
  // gets a `/spec` comment at once (posted with the agent token, so
  // spec.md runs as if a maintainer asked; once per issue). Only for issues a
  // writer opened, labelled by triage or a writer: an outsider's issue still
  // needs a maintainer. Approving the spec stays a human gate.
  const AUTO_SPEC_MARKER = "<!-- factory:auto-spec -->";
  async function promote(issue, label) {
    const n = issue.number;
    const events = await github.paginate(github.rest.issues.listEvents, { owner, repo, issue_number: n, per_page: 100 });
    const last = events.filter((e) => e.event === "labeled" && e.label?.name === label).pop();
    const labels = issue.labels.map((l) => l.name || l);
    if (!autoReady({ labels, labelledAt: last?.created_at, now, hours: autoReadyHours, label })) return;
    const by = last.actor?.login || "";
    if (by !== "github-actions[bot]" && !(await isWriter(by))) return;
    if (!(await isWriter(issue.user?.login || ""))) return;
    if (label === "triage:spec") {
      if ((issue.issue_dependencies_summary?.blocked_by ?? 0) > 0) return;
      const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: n, per_page: 100 });
      if (comments.some((c) => (c.body || "").includes(AUTO_SPEC_MARKER))) return;
      await comment(n, `/spec\n\n${AUTO_SPEC_MARKER}\n⏱️ Triage asked for a spec and nothing blocks this issue, so the factory started it. Approving it (\`spec:approved\`) is still yours. [Dispatch run](${runUrl})`);
      core.info(`#${n}: spec started after the veto window`);
      return;
    }
    if (!(await hasCriteria(issue))) return;
    await github.rest.issues.addLabels({ owner, repo, issue_number: n, labels: ["ready-for-agent"] });
    for (const l of ["needs-triage", "triage:agent"]) await removeLabel(n, l);
    await comment(n, `⏱️ Triage found this small and clear ${autoReadyHours} h ago and nobody added \`hold\`, so the factory approved it for the agent. [Dispatch run](${runUrl})`);
    core.info(`#${n}: approved for the agent after the veto window`);
  }
  if (autoReadyHours > 0) {
    for (const issue of open.filter((i) => has(i, "triage:agent"))) await attempt(`#${issue.number}`, () => promote(issue, "triage:agent"));
    // shortcut: the kill switch stops model runs, so no automatic specs while paused.
    if (!paused) for (const issue of open.filter((i) => has(i, "triage:spec"))) await attempt(`#${issue.number}`, () => promote(issue, "triage:spec"));
  }
  open = await openIssues();

  // 2. Assign unblocked tickets, oldest first, up to MAX_ACTIVE at a time.
  // A ticket whose pull request waits on a human holds no agent, so no slot.
  const openPrs = await github.paginate(github.rest.pulls.list, { owner, repo, state: "open", per_page: 100 });
  const humanWait = new Set(
    openPrs.filter((pr) => waitsOnHuman(pr.labels.map((l) => l.name))).flatMap((pr) => closingRefs(pr.body, fullName)),
  );
  let active = open.filter((i) => has(i, "status:in-progress") && !humanWait.has(i.number)).length;
  // While plan runs, the breakdown may be half-published: hold every spec ticket.
  const planning = await attempt("plan runs", async () => {
    for (const status of ["in_progress", "queued"]) {
      const { data } = await github.rest.actions.listWorkflowRuns({ owner, repo, workflow_id: "plan.lock.yml", status, per_page: 1 });
      if (data.total_count > 0) return true;
    }
    return false;
  });
  const ready = open.filter((i) => has(i, "ready-for-agent") && !has(i, "status:in-progress")).sort((a, b) => a.number - b.number);
  // Foundations lock: no assignment while a required file is missing.
  const FOUNDATIONS_MARKER = "<!-- factory:foundations -->";
  const missing = foundationsOn && ready.length
    ? await attempt("foundations", async () => {
        const found = new Map();
        const exists = async (path) => {
          if (!found.has(path)) found.set(path, !!(await github.rest.repos.getContent({ owner, repo, path }).catch(notFound)));
          return found.get(path);
        };
        const paths = ["frontend", ...FOUNDATIONS.flatMap((f) => f.files)];
        for (const p of paths) await exists(p);
        return missingFoundations((p) => found.get(p), { frontend: found.get("frontend") });
      })
    : [];
  if (missing?.length) {
    for (const t of ready) {
      await attempt(`#${t.number}`, async () => {
        const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: t.number, per_page: 100 });
        if (comments.some((c) => (c.body || "").includes(FOUNDATIONS_MARKER))) return;
        await comment(t.number, `${FOUNDATIONS_MARKER}\n🔒 The factory assigns no tickets until these files exist: ${missing.map((m) => `\`${m}\``).join(", ")}. Add them and the next sweep goes ahead. \`FACTORY_FOUNDATIONS=off\` turns this check off. [Dispatch run](${runUrl})`);
      });
    }
    core.info(`Foundations missing (${missing.join(", ")}): no tickets assigned`);
  }
  // One ticket at a time per top-level folder: the in-progress tickets' folders are taken.
  const roots = ready.length
    ? (await attempt("repository folders", async () => [].concat((await github.rest.repos.getContent({ owner, repo, path: "" })).data).filter((e) => e.type === "dir").map((e) => e.name))) || []
    : [];
  const taken = new Map();
  if (roots.length) {
    for (const i of open.filter((i) => has(i, "status:in-progress"))) {
      await attempt(`#${i.number} folders`, async () => {
        for (const a of ticketAreas((await ticketBrief(i)).text, roots)) taken.set(a, i.number);
      });
    }
  }
  for (const listed of missing?.length ? [] : ready) {
    const n = listed.number;
    if (active >= maxActive) {
      core.info(`${active} tickets in progress (MAX_ACTIVE=${maxActive}); the rest wait for the next run`);
      break;
    }
    if (budget <= 0) {
      mayStart(`#${n}`);
      break;
    }
    const outcome = await attempt(`#${n}`, async () => {
      const { data: issue } = await github.rest.issues.get({ owner, repo, issue_number: n });
      if ((issue.issue_dependencies_summary?.blocked_by ?? 0) > 0) {
        core.info(`#${n} is blocked by ${issue.issue_dependencies_summary.blocked_by} open issue(s)`);
        return "skipped";
      }
      const parent = await parentOf(n);
      if (parent?.labels.some((l) => l.name === "lane:local")) {
        core.info(`#${n} belongs to spec #${parent.number}, which is being built locally (lane:local)`);
        return "skipped";
      }
      if (parent?.labels.some((l) => l.name === "lane:session")) {
        core.info(`#${n} is built in the one session of spec #${parent.number} (lane:session)`);
        return "skipped";
      }
      const parentLabels = parent ? parent.labels.map((l) => l.name || l) : [];
      if (parentLabels.includes(TICKETS_READY) && !(await labelledByTrustedActor(parent.number, TICKETS_READY)).ok) {
        await removeLabel(parent.number, TICKETS_READY);
        parentLabels.splice(parentLabels.indexOf(TICKETS_READY), 1);
      }
      const gate = ticketGate(
        issue.labels.map((l) => l.name || l),
        parent && { labels: parentLabels, planning: planning !== false },
      );
      if (gate === "spec") {
        await comment(n, "This is a spec, so the factory does not build it directly: add `spec:approved` and the factory splits it into tickets first.");
        await removeLabel(n, "ready-for-agent");
        return "skipped";
      }
      if (gate) {
        core.info(`#${n} waits: spec #${parent.number} ${gate === "spec-not-approved" ? "is not approved" : "is still being split into tickets"}`);
        return "skipped";
      }
      const approval = await labelledByTrustedActor(n, "ready-for-agent");
      if (!approval.ok) {
        await comment(n, `\`ready-for-agent\` was added by @${approval.who}, who lacks write access, so the factory ignored it. A maintainer has to add it.`);
        await removeLabel(n, "ready-for-agent");
        return "skipped";
      }
      const { criteria, text } = await ticketBrief(issue);
      if (!criteria.length) {
        await comment(
          n,
          "This ticket has no `## Acceptance criteria` list, in its description or in a brief from triage or a maintainer, so the factory cannot judge when it is done. Add the user-observable criteria as list items under that heading, then label it `ready-for-agent` again.",
        );
        await github.rest.issues.addLabels({ owner, repo, issue_number: n, labels: ["needs-info"] });
        await removeLabel(n, "ready-for-agent");
        return "skipped";
      }
      const areas = ticketAreas(text, roots);
      const clash = areas.find((a) => taken.has(a));
      if (clash) {
        core.info(`#${n} waits: #${taken.get(clash)} is changing ${clash}/, and both pull requests would conflict`);
        return "skipped";
      }
      const base = baseFor(parent);
      if (base !== defaultBranch) await ensureBranch(base);
      if (base !== defaultBranch && !(await syncSpec(base))) {
        core.info(`#${n} waits for the sync PR that brings ${defaultBranch}'s factory changes into ${base}`);
        return "skipped";
      }
      if (!mayStart(`#${n}`)) return "skipped";
      const session = base !== defaultBranch && specSessionTickets > 0 ? specSession(await subIssues(parent.number), specSessionTickets) : null;
      // A leftover assignment (a ticket retried by hand) would make this one a no-op: no session starts.
      await unassignAgent(issue);
      if (!(await assignAgent(n, base, session && sessionNote(parent.number, session)))) {
        throw new Error(
          `could not assign the Copilot cloud agent. Check that the cloud agent is enabled and that GH_AW_AGENT_TOKEN in the copilot-agent environment is a user token (see docs/factory.md).`,
        );
      }
      await github.rest.issues.addLabels({ owner, repo, issue_number: n, labels: ["status:in-progress"] });
      for (const a of areas) taken.set(a, n);
      await removeLabel(n, "ready-for-agent");
      if (session) await github.rest.issues.addLabels({ owner, repo, issue_number: parent.number, labels: ["lane:session"] });
      await comment(n, `🚀 Assigned to the Copilot cloud agent (custom agent \`${customAgent}\`, base branch \`${base}\`${session ? `, building ${session.map((t) => `#${t}`).join(", ")} in one session` : ""}). [Dispatch run](${runUrl})`);
      core.info(`Assigned #${n} on ${base}`);
      return "assigned";
    });
    if (outcome === "assigned") active += 1;
    // An assignment failure is about the token or the agent, not the ticket.
    if (outcome === undefined && errors.at(-1)?.includes("could not assign")) break;
  }

  // 2b. Triage that never ran or never finished (a failed gh-aw run leaves the
  // issue unlabelled): re-run it once by re-adding `triage`, then flag it.
  // gh-aw's own "[aw] ... failed" issues are flagged too, never triaged.
  for (const issue of open) {
    const labels = issue.labels.map((l) => l.name || l);
    if (/^\[aw\]/.test(issue.title) && issue.user?.type === "Bot") {
      if (!labels.includes("factory:failure")) {
        await attempt(`#${issue.number}`, () => github.rest.issues.addLabels({ owner, repo, issue_number: issue.number, labels: ["factory:failure"] }));
      }
      continue;
    }
    if (paused || labels.includes("status:in-progress") || triageRetry({ labels, createdAt: issue.created_at, retries: 0, now }) === "none") continue;
    await attempt(`#${issue.number}`, async () => {
      const events = await github.paginate(github.rest.issues.listEvents, { owner, repo, issue_number: issue.number, per_page: 100 });
      const triageLabels = events.filter((e) => e.event === "labeled" && e.label?.name === "triage");
      const decision = triageRetry({
        labels,
        createdAt: issue.created_at,
        triageLabelledAt: labels.includes("triage") ? triageLabels.at(-1)?.created_at : null,
        retries: triageLabels.filter((e) => e.actor?.login === me.login).length,
        now,
      });
      if (decision === "retry") {
        await removeLabel(issue.number, "triage");
        await github.rest.issues.addLabels({ owner, repo, issue_number: issue.number, labels: ["triage"] });
        core.info(`#${issue.number}: triage never labelled it; re-running triage`);
      } else if (decision === "giveup") {
        await removeLabel(issue.number, "triage");
        await github.rest.issues.addLabels({ owner, repo, issue_number: issue.number, labels: ["factory:failure"] });
        await comment(
          issue.number,
          `⚠️ Automatic triage did not complete on this issue, even after a retry. Triage it by hand, or use **Re-triage** in the factory cockpit. [Dispatch run](${runUrl})`,
        );
        core.info(`#${issue.number}: triage failed twice; flagged factory:failure`);
      }
    });
  }

  // 3. Integration PRs for finished specs. A lane:local spec ships through the
  // local session's own local/spec-N pull request instead.
  const EMPTY_SPEC_MARKER = "<!-- factory:empty-spec -->";
  for (const spec of open.filter((i) => has(i, "spec:approved") && !has(i, "lane:local"))) {
    const tickets = await attempt(`spec #${spec.number}`, () => subIssues(spec.number));
    if (!tickets) continue;
    await attempt(`spec #${spec.number}`, () => integrate(spec, tickets));
  }
  // A ticket about to start on a spec branch first needs the default branch's
  // factory files (rules, agents, skills, workflows): the agent and the checks
  // read them from the spec branch. Returns true when the branch has them;
  // otherwise opens the sync PR (once) and the ticket waits for it. Syncing
  // only here, not on every default-branch change, keeps one sync PR per
  // ticket start. Other changes wait for the integration PR; if it then
  // conflicts, it gets the sync PR too (all: true). The risk gate merges the
  // sync PR; a conflict leaves it to a human.
  async function syncSpec(branch, { all = false } = {}) {
    const { data: cmp } = await github.rest.repos.compareCommits({ owner, repo, base: branch, head: defaultBranch });
    const files = cmp.files || [];
    // The comparison lists at most 300 files: a longer one may hide a factory file.
    if (cmp.ahead_by === 0 || (!all && files.length < 300 && !files.some((f) => SENSITIVE.some((re) => re.test(f.filename))))) return true;
    const { data: prs } = await github.rest.pulls.list({ owner, repo, head: `${owner}:${defaultBranch}`, base: branch, state: "open" });
    if (prs.length) return false;
    const { data: pr } = await github.rest.pulls.create({
      owner,
      repo,
      head: defaultBranch,
      base: branch,
      title: `chore: sync ${branch} with ${defaultBranch}`,
      body: [
        `Brings ${cmp.ahead_by} commit(s) from \`${defaultBranch}\` into \`${branch}\`, so the tickets still to build on it follow the current factory rules and checks.`,
        "",
        `**Door:** two-way. Every commit already passed the risk gate on \`${defaultBranch}\`, so this merges on its own (as a merge commit) once the checks pass; a conflict needs a human.`,
      ].join("\n"),
    });
    core.info(`Opened sync PR #${pr.number} for ${branch}`);
    return false;
  }
  async function integrate(spec, tickets) {
    if (!tickets.length || tickets.some((t) => t.state === "open")) return;
    const branch = specBranch(spec.number);
    const exists = await github.rest.git.getRef({ owner, repo, ref: `heads/${branch}` }).catch(notFound);
    const cmp = exists && (await github.rest.repos.compareCommits({ owner, repo, base: defaultBranch, head: branch })).data;
    if (!cmp?.ahead_by) {
      const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: spec.number, per_page: 100 });
      if (comments.some((c) => (c.body || "").includes(EMPTY_SPEC_MARKER))) return;
      await comment(spec.number, `${EMPTY_SPEC_MARKER}\n🪹 Every ticket is closed, but \`${branch}\` has nothing to integrate. Close this spec if its work landed another way, or reopen the tickets still to build. [Dispatch run](${runUrl})`);
      core.info(`spec #${spec.number}: all tickets closed, nothing to integrate`);
      return;
    }
    const legacy = (await github.rest.pulls.list({ owner, repo, head: `${owner}:${branch}`, base: defaultBranch, state: "open" })).data;
    if (legacy.length) return;
    // The integration PR's own head follows the spec branch (see integrationBranch).
    const head = integrationBranch(spec.number);
    const at = await github.rest.git.getRef({ owner, repo, ref: `heads/${head}` }).catch(notFound);
    if (!at) await github.rest.git.createRef({ owner, repo, ref: `refs/heads/${head}`, sha: exists.data.object.sha });
    else if (at.data.object.sha !== exists.data.object.sha) await github.rest.git.updateRef({ owner, repo, ref: `heads/${head}`, sha: exists.data.object.sha, force: false });
    const { data: prs } = await github.rest.pulls.list({ owner, repo, head: `${owner}:${head}`, base: defaultBranch, state: "open" });
    if (prs.length) return;
    const merged = await github.paginate(github.rest.pulls.list, { owner, repo, base: branch, state: "closed", per_page: 100 });
    const risky = merged.filter((p) => p.merged_at && p.labels.some((l) => (l.name || l) === "risk:high"));
    const { data: pr } = await github.rest.pulls.create({
      owner,
      repo,
      head,
      base: defaultBranch,
      title: `Spec #${spec.number}: ${spec.title}`,
      body: [
        `Closes #${spec.number}`,
        "",
        `Integrates the tickets of the approved spec #${spec.number}, each already merged into \`${branch}\` through its own pull request:`,
        "",
        ...tickets.map((t) => `- #${t.number} ${t.title}`),
        "",
        ...(risky.length
          ? ["High-risk pull requests merged into the spec branch; review them here (their `factory/risk-gate` status says why, and who approved them):", "", ...risky.map((p) => `- #${p.number} ${p.title}`), ""]
          : []),
        "The risk gate decides whether this merges on its own or waits for a human approval.",
      ].join("\n"),
    });
    await comment(spec.number, `All tickets are done. Integration pull request: #${pr.number}`);
    core.info(`Opened integration PR #${pr.number} for spec #${spec.number}`);
  }

  // 4-5. Acceptance review and fix loop. Only this token's own marker comments
  // count, so nobody else can spend or block reviews and rounds.
  const latestCheck = async (sha, name) =>
    (await bot.rest.checks.listForRef({ owner, repo, ref: sha, check_name: name, filter: "latest" })).data.check_runs.find((c) => c.status === "completed");

  // What keeps an agent PR from merging whatever the reviews say, as fix-round
  // asks: test checks that failed in a step (a job lost without one is the
  // risk gate's to re-run) and a conflict with the base (flagged as `conflict`).
  async function brokenHead(pr) {
    const asks = [];
    for (const name of ["test", "tests-bite"]) {
      const check = await latestCheck(pr.head.sha, name);
      if (check?.conclusion !== "failure") continue;
      // An Actions check run's id is its job's id.
      const { data: job } = await bot.rest.actions.getJobForWorkflowRun({ owner, repo, job_id: check.id });
      if (job.steps?.some((s) => s.conclusion === "failure")) asks.push(`- the \`${name}\` check fails ([log](${check.html_url})): make it pass;`);
    }
    // pulls.list leaves mergeable_state out.
    const { data: full } = await github.rest.pulls.get({ owner, repo, pull_number: pr.number });
    const conflict = full.mergeable_state === "dirty";
    if (conflict) asks.push(`- the branch conflicts with \`${pr.base.ref}\`: merge \`${pr.base.ref}\` into it and resolve the conflicts, keeping what both sides meant;`);
    return { asks, conflict };
  }

  // A head that only merges the base into an accepted head keeps its verdict:
  // the pull request's own diff is unchanged, so a new review would judge the
  // same change again. Any edit while merging (a conflict resolution) changes
  // the diff and gets a review.
  async function carryVerdict(pr) {
    const { data: commit } = await bot.rest.repos.getCommit({ owner, repo, ref: pr.head.sha });
    if (commit.parents?.length !== 2) return false;
    const [mine, theirs] = commit.parents.map((p) => p.sha);
    const prior = await latestCheck(mine, "acceptance");
    if (!acceptancePasses(prior?.conclusion)) return false;
    const { data: inBase } = await bot.rest.repos.compareCommits({ owner, repo, base: theirs, head: pr.base.ref });
    if (!["ahead", "identical"].includes(inBase.status)) return false;
    const diff = async (sha) => (await bot.rest.repos.compareCommitsWithBasehead({ owner, repo, basehead: `${pr.base.ref}...${sha}` })).data.files;
    if (!samePullDiff(await diff(mine), await diff(pr.head.sha))) return false;
    await bot.rest.checks.create({
      owner,
      repo,
      name: "acceptance",
      head_sha: pr.head.sha,
      status: "completed",
      conclusion: prior.conclusion,
      details_url: prior.details_url || prior.html_url,
      output: {
        title: prior.output?.title || prior.conclusion,
        summary: `Carried over from ${mine.slice(0, 7)}: this head only merges \`${pr.base.ref}\`, and the pull request's own changes are the same.\n\n${prior.output?.summary || ""}`.slice(0, 65000),
      },
    });
    // A check created by this token starts no workflow: wake the gate to merge.
    await bot.rest.actions.createWorkflowDispatch({ owner, repo, workflow_id: "risk-gate.yml", ref: defaultBranch, inputs: { pr: String(pr.number) } });
    core.info(`#${pr.number}: carried the ${prior.conclusion} acceptance verdict of ${mine.slice(0, 7)} over to its merge of ${pr.base.ref}`);
    return true;
  }

  // CodeQL alerts on the PR that neither its base nor the default branch has
  // (a factory/spec-N base may already carry earlier tickets' alerts).
  async function newAlerts({ number, base }) {
    const list = (ref) =>
      bot.paginate(bot.rest.codeScanning.listAlertsForRepo, { owner, repo, ref, state: "open", per_page: 100 }).catch((e) => {
        if ([403, 404].includes(e.status)) return null;
        throw e;
      });
    const onPr = await list(`refs/pull/${number}/head`);
    if (!onPr) return [];
    const known = new Set();
    for (const ref of new Set([defaultBranch, base.ref])) for (const a of (await list(`refs/heads/${ref}`)) || []) known.add(a.number);
    return onPr.filter((a) => !known.has(a.number));
  }

  const prs = await github.paginate(github.rest.pulls.list, { owner, repo, state: "open", per_page: 100 });
  async function review(pr) {
    const labels = pr.labels.map((l) => l.name);
    const mode = acceptanceMode(pr.head.ref, pr.base.ref);
    const deferred = reviewDeferred(pr.head.ref, pr.base.ref);
    const managedBase = pr.base.ref === defaultBranch || isSpecBranch(pr.base.ref);
    if ((!mode && !deferred) || pr.draft || pr.head.repo?.full_name !== fullName || !managedBase) return;
    if (labels.includes("needs-human") || labels.includes("hold")) return;
    const agentPr = /^copilot\//.test(pr.head.ref);
    // The spec branch only takes pull requests, so the agent fixes an
    // integration PR through a fix ticket of the spec, on the spec branch.
    const spec = integrationSpec(pr.head.ref);
    const integration = spec !== null;
    const specRef = integration ? specBranch(spec) : null;
    const fixTicketMarker = `<!-- factory:fix-ticket pr=${pr.number} -->`;

    const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: pr.number, per_page: 100 });
    const mine = comments.filter((c) => c.user?.login === me.login);
    const requests = mine.map((c) => ({ ...parseFixRequest(c.body), at: c.created_at })).filter((r) => r.sha);
    // Anyone's @copilot comment starts a session, not only the fix loop's.
    const asked = comments.filter((c) => !isCopilot(c.user) && /@copilot\b/i.test(c.body || "")).map((c) => c.created_at);
    const timeline = agentPr ? await github.paginate(github.rest.issues.listEventsForTimeline, { owner, repo, issue_number: pr.number, per_page: 100 }) : [];
    const fixPrOpen = integration && prs.some((p) => p.base.ref === specRef && /^copilot\//.test(p.head.ref));
    const busy = (agentPr && (copilotBusy(timeline, { requestedAt: asked }) || isCopilotUnfinished(pr))) ||
      (integration && (fixPrOpen || open.some((i) => (i.body || "").includes(fixTicketMarker)) || copilotBusy([], { requestedAt: requests.map((r) => r.at) })));
    if (busy) return;

    // The agent and the reviews read their rules from this branch: when the
    // base changed them since, update the branch first (CI and reviews rerun).
    if (agentPr) {
      const { data: behind } = await github.rest.repos.compareCommits({ owner, repo, base: pr.head.sha, head: pr.base.ref });
      if (touchesAgentRules((behind.files || []).map((f) => f.filename))) {
        const updated = await github.rest.pulls
          .updateBranch({ owner, repo, pull_number: pr.number, expected_head_sha: pr.head.sha })
          .then(() => true, (e) => core.info(`#${pr.number}: could not bring in the base's rule changes (${e.message})`));
        if (updated) return core.info(`#${pr.number}: updated from ${pr.base.ref}, which changed agent rules`);
      }
    }
    const escalate = async (why) => {
      await github.rest.issues.addLabels({ owner, repo, issue_number: pr.number, labels: ["needs-human"] });
      await comment(pr.number, `🧑‍⚖️ ${why}, so this pull request now needs a human. [Dispatch run](${runUrl})`);
      core.info(`#${pr.number}: escalated to a human (${why})`);
    };

    // An integration PR that conflicts with the default branch: the sync PR
    // merges the default branch into the spec branch.
    if (integration && (await github.rest.pulls.get({ owner, repo, pull_number: pr.number })).data.mergeable_state === "dirty") {
      await syncSpec(specRef, { all: true });
      return core.info(`#${pr.number}: conflicts with ${pr.base.ref}; waits for the sync PR into ${specRef}`);
    }

    // 4. The acceptance review of this head.
    const { asks: failing, conflict } = agentPr || integration ? await brokenHead(pr) : { asks: [], conflict: false };
    const verdict = deferred ? null : await latestCheck(pr.head.sha, "acceptance");
    if (!deferred && !verdict && !failing.length) {
      if (paused) return;
      const tests = await latestCheck(pr.head.sha, "test");
      if (tests?.conclusion !== "success") return;
      if (await carryVerdict(pr)) return;
      const dispatches = mine.filter((c) => ACCEPTANCE_MARKER_RE.exec(c.body || "")?.[1] === pr.head.sha).map((c) => c.created_at);
      const action = acceptanceAction({ verdict: false, dispatches, now });
      if (action === "dispatch") {
        await bot.rest.actions.createWorkflowDispatch({
          owner,
          repo,
          workflow_id: "acceptance.lock.yml",
          ref: defaultBranch,
          inputs: { pr: String(pr.number), sha: pr.head.sha, mode },
        });
        await comment(
          pr.number,
          `🔎 Acceptance review of ${pr.head.sha.slice(0, 7)} started${dispatches.length ? " again (the last run left no verdict)" : ""}. [Dispatch run](${runUrl})\n<!-- factory:acceptance sha=${pr.head.sha} -->`,
        );
        core.info(`#${pr.number}: started the acceptance review (${mode})`);
      } else if (action === "escalate") {
        await escalate("The acceptance review of this head failed twice without a verdict");
      }
      return;
    }
    // Local-lane PRs have no agent to fix them.
    if (!agentPr && !integration) {
      if (verdict.conclusion === "failure") await escalate(`The [acceptance review](${verdict.html_url}) found blocking gaps`);
      return;
    }

    // 5. Review fix loop on the cloud agent's and integration PRs. A ticket PR
    // into a spec branch gets one round, for failing checks and CodeQL only.
    const reviews = await github.paginate(github.rest.pulls.listReviews, { owner, repo, pull_number: pr.number, per_page: 100 });
    const analyzed = await latestCheck(pr.head.sha, "analyze");
    // Copilot code review is advisory unless REQUIRE_COPILOT_REVIEW: CodeQL and
    // the acceptance review are the reviews a head waits for.
    const copilotBlocks = !deferred && requireCopilotReview;
    const reviewedHead = copilotBlocks ? reviews.some((r) => r.user?.type === "Bot" && isCopilotReviewerLogin(r.user.login) && r.commit_id === pr.head.sha) : !!analyzed;
    const q = `query($owner:String!,$repo:String!,$number:Int!){repository(owner:$owner,name:$repo){pullRequest(number:$number){reviewThreads(first:100){nodes{isResolved isOutdated comments(first:1){nodes{body author{login}}} last:comments(last:1){nodes{author{login}}}}}}}}`;
    const unresolved = (await github.graphql(q, { owner, repo, number: pr.number })).repository.pullRequest.reviewThreads.nodes.filter((t) => !t.isResolved && !t.isOutdated);
    // The agent's reply is the last word on a thread it declined.
    const answered = (t) => isCopilot(t.last?.nodes?.[0]?.author) && !isCopilotReviewerLogin(t.last.nodes[0].author.login);
    const first = (list) => list.map((t) => t.comments.nodes[0] || {});
    // Copilot's threads block only when its review is required and its review of
    // this head does not recommend approval. A passing acceptance review settles its own.
    const copilotFinding = (c) => copilotBlocks && !copilotApproves(reviews, pr.head.sha) && isCopilotReviewerLogin(c.author?.login);
    const accepted = acceptancePasses(verdict?.conclusion);
    const acceptanceFinding = (c) => !accepted && isAcceptanceThread({ author: c.author?.login, body: c.body });
    const threads = first(unresolved.filter((t) => !answered(t)));
    const declined = first(unresolved.filter(answered)).filter((c) => copilotFinding(c) || acceptanceFinding(c)).length;
    const copilotThreads = threads.filter(copilotFinding).length;
    // Advisory Copilot comments ride along in a round that runs anyway.
    const copilotAdvice = copilotBlocks ? 0 : threads.filter((c) => isCopilotReviewerLogin(c.author?.login)).length;
    const acceptanceThreads = threads.filter(acceptanceFinding).length;
    // A failed verdict blocks even when the review anchored no thread.
    const acceptance = Math.max(acceptanceThreads, verdict?.conclusion === "failure" ? 1 : 0);
    const acceptanceLink = verdict ? `[acceptance review](${verdict.html_url})` : "acceptance review";
    const alerts = reviewedHead ? await newAlerts(pr) : [];
    const blocking = copilotThreads + acceptance + alerts.length;
    const requestedForHead = requests.some((r) => r.sha === pr.head.sha);
    const rounds = requests.filter((r) => !r.conflict).length;

    const maxRounds = deferred ? Math.min(1, maxFixRounds) : maxFixRounds;
    const acceptanceVerdict = deferred ? "success" : verdict?.conclusion;
    const action = fixLoopAction({ reviewedHead, acceptance: acceptanceVerdict, blocking, declined, humanGate: waitsOnHuman(labels), failing: failing.length, conflict, busy, requestedForHead, rounds, maxRounds });
    if (action === "request") {
      if (!mayStart(`PR #${pr.number} fix round`)) return;
      // A conflict-only ask is outside the rounds (see fixLoopAction).
      const conflictOnly = conflict && failing.length === 1 && blocking === 0;
      const round = rounds + 1;
      const asks = [
        ...failing,
        copilotThreads && `- ${copilotThreads} unresolved Copilot code review comment(s);`,
        copilotAdvice && `- optional: ${copilotAdvice} Copilot code review comment(s); fix them if they hold, otherwise leave them;`,
        acceptance && `- ${acceptance} blocking finding(s) of the ${acceptanceLink}: \`[Acceptance]\` threads and the criteria it marks missing or wrong;`,
        ...alerts.map((a) => `- CodeQL \`${a.rule?.id}\` (${a.rule?.security_severity_level || a.rule?.severity}) at \`${a.most_recent_instance?.location?.path}:${a.most_recent_instance?.location?.start_line}\`: ${a.most_recent_instance?.message?.text || a.rule?.description} ([alert](${a.html_url}))`),
      ].filter(Boolean);
      const marker = `<!-- factory:fix-request sha=${pr.head.sha} round=${round}${conflictOnly ? " conflict" : ""} -->`;
      if (integration) {
        const { data: ticket } = await github.rest.issues.create({
          owner,
          repo,
          title: `Fix round ${round} for #${pr.number} (spec #${spec})`,
          body: [
            `The integration pull request #${pr.number} has blocking findings on ${pr.head.sha.slice(0, 7)}:`,
            "",
            ...asks,
            "",
            `Fix the valid ones on \`${specRef}\`. On #${pr.number}, reply on each thread you decline with the reason.`,
            "",
            "## Acceptance criteria",
            "",
            "- Each finding above is fixed, or answered on its thread with the reason it does not hold.",
            "- `npm test` passes.",
            "",
            fixTicketMarker,
          ].join("\n"),
        });
        await github.request("POST /repos/{owner}/{repo}/issues/{issue_number}/sub_issues", { owner, repo, issue_number: spec, sub_issue_id: ticket.id });
        if (!(await assignAgent(ticket.number, specRef))) throw new Error(`could not assign the Copilot cloud agent to fix ticket #${ticket.number}`);
        await github.rest.issues.addLabels({ owner, repo, issue_number: ticket.number, labels: ["status:in-progress"] });
        await comment(pr.number, `🛠️ Fix round ${round} of ${maxRounds}: the agent works on these findings in #${ticket.number}, on \`${specRef}\`. This pull request is reviewed again once that one merges. [Dispatch run](${runUrl})\n${marker}`);
      } else {
        await comment(
          pr.number,
          [
            "@copilot Please address on this pull request:",
            ...asks,
            "",
            "Fix the valid ones, reply on each thread you decline with the reason, keep the description's Evidence and Merge Danger current, and run `npm test` again.",
            "",
            conflictOnly ? `_Base merge: not counted as a review fix round. [Dispatch run](${runUrl})_` : `_Review fix round ${round} of ${maxRounds}. [Dispatch run](${runUrl})_`,
            marker,
          ].join("\n"),
        );
      }
      core.info(`#${pr.number}: fix round ${round}: ${failing.length} failing check(s) or conflict, ${copilotThreads} Copilot, ${acceptance} acceptance, ${alerts.length} CodeQL`);
    } else if (action === "escalate") {
      await escalate(
        failing.length + blocking
          ? `${failing.length + blocking} blocking finding(s) remain (${failing.length} failing check(s) or conflict, ${copilotThreads} Copilot, ${acceptance} acceptance, ${alerts.length} CodeQL) after ${rounds} fix round(s), or Copilot left them unchanged: resolve or answer them, then approve`
          : `Copilot declined ${declined} finding(s) and replied why: resolve the threads whose reasons hold, or answer the rest`,
      );
    }
  }

  for (const pr of prs) await attempt(`PR #${pr.number}`, () => review(pr));

  // A Copilot review the risk gate has not seen: its review event can wait for
  // a workflow approval or start no run.
  for (const pr of prs.filter((p) => !p.draft)) {
    await attempt(`PR #${pr.number} gate`, async () => {
      const [statuses, reviews] = await Promise.all([
        bot.paginate(bot.rest.repos.listCommitStatusesForRef, { owner, repo, ref: pr.head.sha, per_page: 100 }),
        github.paginate(github.rest.pulls.listReviews, { owner, repo, pull_number: pr.number, per_page: 100 }),
      ]);
      if (!gateMissedReview({ statuses, reviews, headSha: pr.head.sha })) return;
      await bot.rest.actions.createWorkflowDispatch({ owner, repo, workflow_id: "risk-gate.yml", ref: defaultBranch, inputs: { pr: String(pr.number) } });
      core.info(`#${pr.number}: started the risk gate for a Copilot review it has not seen`);
    });
  }

  // The factory's only clock. Agent sessions can stall without an event, and
  // some rules wait out time (the veto window, triage and acceptance grace,
  // the daily cap): while such work exists, alarm.yml starts this sweep and
  // the risk gate again after its environment's wait timer. One alarm at a
  // time; an idle or paused factory arms none, so it runs nothing. FACTORY_ALARM=off
  // (plans without environment wait timers) turns it off.
  await attempt("alarm", async () => {
    if (paused || process.env.ALARM === "off") return;
    if (!inFlight({ issues: await openIssues(), prs, held, autoReady: autoReadyHours > 0 })) return core.info("alarm: nothing in flight, not armed");
    const { data } = await bot.rest.actions.listWorkflowRuns({ owner, repo, workflow_id: "alarm.yml", per_page: 10 }).catch((e) => {
      if (e.status === 404) return { data: null };
      throw e;
    });
    if (!data) return core.warning("alarm: .github/workflows/alarm.yml is missing; stalled work waits for the next event");
    if (data.workflow_runs.some((r) => r.status !== "completed")) return core.info("alarm: already armed");
    await bot.rest.actions.createWorkflowDispatch({ owner, repo, workflow_id: "alarm.yml", ref: defaultBranch });
    core.info("alarm: armed");
  });

  if (errors.length) core.setFailed(`${errors.length} item(s) failed; the rest of the sweep completed:\n- ${errors.join("\n- ")}`);
};
