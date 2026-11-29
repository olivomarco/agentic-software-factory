// Cloud agent sessions started in the last 24 hours, counted from the agent's
// dynamic workflow runs. Used by the dispatcher (the daily cap) and alerts.
const AGENT_RUN_PATH = "dynamic/copilot-swe-agent/";
const DAY_MS = 24 * 60 * 60 * 1000;

// Workflow runs created since `since` (ms), newest first. Pages without the
// `created` filter, which caps results at 1,000, and stops at the window edge.
async function runsSince({ github, owner, repo, since }) {
  return github.paginate(github.rest.actions.listWorkflowRunsForRepo, { owner, repo, per_page: 100 }, (res, done) => {
    if (res.data.some((r) => Date.parse(r.created_at) < since)) done();
    return res.data.filter((r) => Date.parse(r.created_at) >= since);
  });
}

async function agentSessionsLastDay({ github, owner, repo, now = Date.now() }) {
  const runs = await runsSince({ github, owner, repo, since: now - DAY_MS });
  return runs.filter((r) => r.path?.startsWith(AGENT_RUN_PATH)).length;
}

module.exports = { AGENT_RUN_PATH, agentSessionsLastDay, runsSince };
