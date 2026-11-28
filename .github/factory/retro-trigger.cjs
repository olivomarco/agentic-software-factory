// Retro trigger (retro-trigger.yml, started by the risk gate on every merge):
// when an agent PR merged after friction (retroReasons in policy.cjs), start
// the retro workflow (retro.md) on it. Smooth runs start nothing, so no model
// runs for them.
const { retroReasons, closingRefs, parseFixRequest, AGENT_RETRY_MARKER } = require("./policy.cjs");

module.exports = async ({ github, context, core }) => {
  const { owner, repo } = context.repo;
  if (process.env.PAUSED === "true") return core.info("factory paused (FACTORY_PAUSED): no retro");
  const { data: pr } = await github.rest.pulls.get({ owner, repo, pull_number: Number(process.env.PR) });
  if (!pr.merged_at || !/^copilot\//.test(pr.head.ref)) return core.info(`#${pr.number}: not a merged agent PR, no retro`);

  const commentsOf = (n) => github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: n, per_page: 100 });
  const fixRounds = (await commentsOf(pr.number)).filter((c) => parseFixRequest(c.body)).length;
  let retries = 0;
  for (const n of closingRefs(pr.body, `${owner}/${repo}`)) {
    retries += (await commentsOf(n)).filter((c) => (c.body || "").includes(AGENT_RETRY_MARKER)).length;
  }
  const runs = await github.paginate(github.rest.actions.listWorkflowRunsForRepo, { owner, repo, branch: pr.head.ref, event: "pull_request", per_page: 100 });
  const failedRuns = runs.filter((r) => r.conclusion === "failure").length;

  const reasons = retroReasons({ fixRounds, retries, failedRuns, labels: pr.labels.map((l) => l.name) });
  if (!reasons.length) return core.info(`#${pr.number}: smooth run, no retro`);
  await github.rest.actions.createWorkflowDispatch({
    owner,
    repo,
    workflow_id: "retro.lock.yml",
    ref: context.payload.repository.default_branch,
    inputs: { pr: String(pr.number), reasons: reasons.join("; ") },
  });
  core.info(`#${pr.number}: retro started (${reasons.join("; ")})`);
};
