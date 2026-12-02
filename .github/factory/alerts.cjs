// Alerts (the alerts step of dispatch.yml): tells the factory's owners when something waits for a
// human, so nobody has to watch the board.
//   - an issue or PR gets agent:failed, factory:failure or needs-human: one
//     comment @-mentioning FACTORY_OWNERS (GitHub notifies them by mail, web
//     and mobile), once per time the label is added;
//   - a factory workflow fails on the default branch: one open
//     "[factory] <name> is failing" issue, closed when it next succeeds;
//   - an agentic workflow's latest run skipped a safe output (gh-aw ends
//     green anyway): one open "[factory] <name> skipped safe outputs" issue,
//     closed when its latest run applies them all;
//   - the daily agent session cap holds work back: one open
//     "[factory] Agent session cap reached" issue, closed when there is room;
//   - no timer (GitHub schedule or the external timer) has started the
//     dispatcher or the risk gate for two hours: one open
//     "[factory] No timer is running <name>" issue.
// FACTORY_ALERT_WEBHOOK (optional secret) also gets each alert as
// {"text": ...}: a Slack incoming webhook, or a Teams workflow that posts it.
const { ATTENTION_LABELS, alertMarker, alertDue, mentions, skippedSafeOutputs, timerStalled } = require("./policy.cjs");
const { agentSessionsLastDay } = require("./sessions.cjs");

const BOT = "github-actions[bot]";
// Dispatch also runs the board sync and these alerts, so its failure covers theirs.
const WATCHED = ["Dispatch", "Risk gate", "Evidence publish", "Acceptance review"];
// gh-aw workflows, by name.
const AGENTIC = ["Acceptance review", "Triage the issue", "Write the spec", "Plan the approved spec", "Architecture scout", "Retro", "Retro prune"];
const CAP_TITLE = "[factory] Agent session cap reached";
// The sweeps that recover from dropped events: their schedules must fire.
const SCHEDULED = { Dispatch: "dispatch.yml", "Risk gate": "risk-gate.yml" };
const HINTS = {
  "agent:failed": "The cloud agent could not finish this ticket, even after a retry. Take it over, or use **Retry** in the factory cockpit.",
  "factory:failure": "A factory workflow failed here; the comments and linked runs say where.",
  "needs-human": "The automatic loop stopped here: resolve the review threads or finish the change, then approve.",
};

module.exports = async ({ github, context, core }) => {
  const { owner, repo } = context.repo;
  const { data: repoInfo } = await github.rest.repos.get({ owner, repo });
  const who = mentions(process.env.OWNERS || (repoInfo.owner.type === "User" ? owner : ""));
  const runUrl = `${context.serverUrl}/${owner}/${repo}/actions/runs/${context.runId}`;

  async function notify(text, url) {
    core.info(`alert: ${text}`);
    if (!process.env.WEBHOOK) return;
    const res = await fetch(process.env.WEBHOOK, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: `${text}\n${url}` }),
    }).catch((e) => ({ ok: false, status: e.message }));
    if (!res.ok) core.warning(`alert webhook failed: ${res.status}`);
  }

  const openByTitle = async (title) =>
    (await github.paginate(github.rest.issues.listForRepo, { owner, repo, state: "open", labels: "factory:failure", per_page: 100 })).find(
      (i) => i.title === title && i.user?.login === BOT,
    );

  // An issue that exists while a condition holds.
  async function condition(title, holds, body, closing) {
    const existing = await openByTitle(title);
    if (holds && !existing) {
      const { data } = await github.rest.issues.create({
        owner,
        repo,
        title,
        labels: ["factory:failure"],
        body: `${who ? `${who} ` : ""}${body}\n\n${alertMarker(["factory:failure"])}`,
      });
      await notify(title, data.html_url);
    } else if (!holds && existing) {
      await github.rest.issues.createComment({ owner, repo, issue_number: existing.number, body: `${closing} [Alerts run](${runUrl})` });
      await github.rest.issues.update({ owner, repo, issue_number: existing.number, state: "closed", state_reason: "completed" });
      core.info(`closed #${existing.number} (${title})`);
    }
  }

  // 1. A factory workflow failing (or recovering) on the default branch. Swept
  // from each watched workflow's latest finished run, not read from the
  // triggering event: the concurrency group drops queued runs, events included.
  const { data: recent } = await github.rest.actions.listWorkflowRunsForRepo({ owner, repo, branch: repoInfo.default_branch, status: "completed", per_page: 100 });
  for (const name of WATCHED) {
    const run = recent.workflow_runs.find((r) => r.name === name && !/^pull_request/.test(r.event) && ["failure", "success"].includes(r.conclusion));
    if (run) {
      await condition(
        `[factory] ${run.name} is failing`,
        run.conclusion === "failure",
        `The **${run.name}** workflow failed on \`${repoInfo.default_branch}\`: [run #${run.run_number}](${run.html_url}). The factory may be stalled until it is fixed; later failures do not open new issues. This issue closes itself when the workflow next succeeds.`,
        `**${run.name}** succeeded again ([run #${run.run_number}](${run.html_url})).`,
      );
    }
  }

  // 1b. Safe outputs gh-aw skipped in an agentic workflow's latest run.
  // shortcut: reads only the latest finished run per workflow, so a skip
  // followed by a clean run before this sweep goes unreported; scan more runs if that bites.
  for (const name of AGENTIC) {
    const run = recent.workflow_runs.find((r) => r.name === name && r.conclusion === "success");
    if (!run) continue;
    const jobs = await github.paginate(github.rest.actions.listJobsForWorkflowRun, { owner, repo, run_id: run.id, per_page: 100 });
    const job = jobs.find((j) => j.name === "safe_outputs");
    // GitHub sometimes refuses this read (403) for a while; skip this workflow
    // until the next sweep rather than lose the rest of this one.
    const annotations = job
      ? await github
          .paginate("GET /repos/{owner}/{repo}/check-runs/{check_run_id}/annotations", { owner, repo, check_run_id: job.id, per_page: 100 })
          .catch((e) => (core.warning(`${name}: annotations of run #${run.run_number} unreadable (${e.status || e.message}); checked next sweep`), null))
      : [];
    if (!annotations) continue;
    const skipped = skippedSafeOutputs(annotations);
    await condition(
      `[factory] ${name} skipped safe outputs`,
      skipped.length > 0,
      `The **${name}** workflow ended green, but gh-aw did not apply ${skipped.length} of its outputs: [run #${run.run_number}](${run.html_url}). The agent believes they happened. Usually a token lacks access or the workflow's \`safe-outputs\` config is wrong.\n\n${[...new Set(skipped)].slice(0, 5).map((m) => `- ${m.slice(0, 300)}`).join("\n")}\n\nThis issue closes itself when the workflow's latest run applies all its outputs.`,
      `**${name}** applied all its outputs again ([run #${run.run_number}](${run.html_url})).`,
    );
  }

  // 2. The daily cap on agent sessions.
  const cap = Number(process.env.MAX_SESSIONS_PER_DAY || 0);
  if (cap > 0 && process.env.PAUSED !== "true") {
    const used = await agentSessionsLastDay({ github, owner, repo });
    await condition(
      CAP_TITLE,
      used >= cap,
      `The cloud agent started ${used} sessions in the last 24 hours, the cap set by \`FACTORY_MAX_SESSIONS_PER_DAY\` (${cap}). The dispatcher holds new assignments, retries and review fix rounds until the 24-hour window has room; raise the variable to resume sooner. This issue closes itself then.`,
      `Below the cap again (${used} of ${cap} sessions in the last 24 hours); the dispatcher resumes.`,
    );
  }

  // 2b. A sweep no timer starts (see timerStalled). Workflows turned off on
  // purpose (`factory-pause.sh --hard`) are not active and skipped.
  for (const [name, file] of Object.entries(SCHEDULED)) {
    const { data: wf } = await github.rest.actions.getWorkflow({ owner, repo, workflow_id: file }).catch(() => ({ data: null }));
    if (wf?.state !== "active") continue;
    const { data } = await github.rest.actions.listWorkflowRuns({ owner, repo, workflow_id: file, per_page: 100 });
    await condition(
      `[factory] No timer is running ${name}`,
      timerStalled({ runs: data.workflow_runs, workflowUpdatedAt: wf.updated_at }),
      `Nothing has started the **${name}** sweep on a timer for over two hours: its GitHub schedule did not fire, and no external timer started it. Events still start it, but only a timer recovers what events miss (a review whose run never started, a stalled agent session, a merge that was due), so work can sit still until the next event. GitHub drops most runs of frequent schedules on busy accounts. Set up the external timer: [docs/external-timer.md](../blob/${repoInfo.default_branch}/docs/external-timer.md). This issue closes itself after the next timed run.`,
      `A timer started **${name}** again.`,
    );
  }

  // 3. Items waiting for a human.
  const items = new Map();
  for (const label of ATTENTION_LABELS) {
    for (const i of await github.paginate(github.rest.issues.listForRepo, { owner, repo, state: "open", labels: label, per_page: 100 })) items.set(i.number, i);
  }
  for (const item of items.values()) {
    const labels = item.labels.map((l) => l.name || l);
    const events = await github.paginate(github.rest.issues.listEvents, { owner, repo, issue_number: item.number, per_page: 100 });
    const labeledAt = {};
    for (const e of events) if (e.event === "labeled" && e.label?.name) labeledAt[e.label.name] = e.created_at;
    const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: item.number, per_page: 100 });
    const alerts = comments.filter((c) => c.user?.login === BOT);
    if (item.user?.login === BOT) alerts.push({ body: item.body, created_at: item.created_at });
    const due = alertDue({ labels, labeledAt, alerts });
    if (!due.length) continue;
    const kind = item.pull_request ? "pull request" : "issue";
    await github.rest.issues.createComment({
      owner,
      repo,
      issue_number: item.number,
      body: [`🔔 ${who ? `${who} t` : "T"}his ${kind} needs a human (${due.map((l) => `\`${l}\``).join(", ")}).`, "", ...due.map((l) => `- ${HINTS[l]}`), "", alertMarker(due)].join("\n"),
    });
    await notify(`#${item.number} ${item.title} needs a human (${due.join(", ")})`, item.html_url);
  }
};
