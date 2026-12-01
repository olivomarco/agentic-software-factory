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

// One request for the agent's dynamic workflow and one for its runs' count,
// rather than paging the repository's every run (1,000+ a day when busy).
async function agentSessionsLastDay({ github, owner, repo, now = Date.now() }) {
  const workflows = await github.paginate(github.rest.actions.listRepoWorkflows, { owner, repo, per_page: 100 });
  const agent = workflows.find((w) => w.path?.startsWith(AGENT_RUN_PATH));
  if (!agent) return 0;
  const created = `>=${new Date(now - DAY_MS).toISOString()}`;
  const { data } = await github.rest.actions.listWorkflowRuns({ owner, repo, workflow_id: agent.id, created, per_page: 1 });
  return data.total_count;
}

module.exports = { AGENT_RUN_PATH, agentSessionsLastDay, runsSince };
