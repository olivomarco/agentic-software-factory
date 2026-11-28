// Retro trigger (retro-trigger.yml, started by the risk gate when a PR closes).
// - A merged agent PR: its friction keys (frictionKeys in policy.cjs) are
//   added to the ledger; keys with repeated friction start the retro workflow
//   (retro.md). Most merges stop here without a model.
// - A closed retro PR: its key records the fix (merged) or the rejection.
// The ledger is ledger.json on the orphan branch factory-retro.
const {
  RETRO_LABEL,
  frictionKeys,
  recordHits,
  dueRetros,
  markProposed,
  recordRetroOutcome,
  parseRetroKey,
  closingRefs,
  isCopilotReviewerLogin,
  AGENT_RETRY_MARKER,
} = require("./policy.cjs");

const BRANCH = "factory-retro";
const FILE = "ledger.json";

module.exports = async ({ github, context, core, now = Date.now() }) => {
  const { owner, repo } = context.repo;
  if (process.env.PAUSED === "true") return core.info("factory paused (FACTORY_PAUSED): no retro");
  const { data: pr } = await github.rest.pulls.get({ owner, repo, pull_number: Number(process.env.PR) });

  // Read, change and write the ledger; retry when another run moved the branch.
  async function updateLedger(change, message) {
    for (let attempt = 1; ; attempt++) {
      const parent = await github.rest.git.getRef({ owner, repo, ref: `heads/${BRANCH}` }).then((r) => r.data.object.sha, (e) => (e.status === 404 ? null : Promise.reject(e)));
      const ledger = parent
        ? JSON.parse(Buffer.from((await github.rest.repos.getContent({ owner, repo, path: FILE, ref: parent })).data.content, "base64").toString())
        : { keys: {} };
      const result = change(ledger);
      const { data: tree } = await github.rest.git.createTree({ owner, repo, tree: [{ path: FILE, mode: "100644", type: "blob", content: `${JSON.stringify(ledger, null, 1)}\n` }] });
      const { data: commit } = await github.rest.git.createCommit({ owner, repo, message, tree: tree.sha, parents: parent ? [parent] : [] });
      try {
        if (parent) await github.rest.git.updateRef({ owner, repo, ref: `heads/${BRANCH}`, sha: commit.sha });
        else await github.rest.git.createRef({ owner, repo, ref: `refs/heads/${BRANCH}`, sha: commit.sha });
        return result;
      } catch (e) {
        if (attempt >= 5 || ![409, 422].includes(e.status)) throw e;
        core.info(`${BRANCH} moved (attempt ${attempt}); retrying`);
      }
    }
  }

  const retroKey = pr.labels.some((l) => l.name === RETRO_LABEL) ? parseRetroKey(pr.body) : null;
  if (retroKey) {
    if (!pr.closed_at) return core.info(`#${pr.number}: retro PR still open`);
    const merged = Boolean(pr.merged_at);
    await updateLedger((l) => recordRetroOutcome(l, retroKey, { pr: pr.number, merged, at: pr.merged_at || pr.closed_at }), `retro: #${pr.number} ${merged ? "merged" : "closed"} (${retroKey})`);
    return core.info(`#${pr.number}: ${retroKey} ${merged ? "fixed" : "rejected"}`);
  }
  if (!pr.merged_at || !/^copilot\//.test(pr.head.ref)) return core.info(`#${pr.number}: not a merged agent PR, no retro`);

  const reviewComments = (await github.paginate(github.rest.pulls.listReviewComments, { owner, repo, pull_number: pr.number, per_page: 100 })).filter((c) => isCopilotReviewerLogin(c.user?.login));
  const runs = await github.paginate(github.rest.actions.listWorkflowRunsForRepo, { owner, repo, branch: pr.head.ref, event: "pull_request", per_page: 100 });
  let retries = 0;
  for (const n of closingRefs(pr.body, `${owner}/${repo}`)) {
    const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: n, per_page: 100 });
    retries += comments.filter((c) => (c.body || "").includes(AGENT_RETRY_MARKER)).length;
  }
  const keys = frictionKeys({ reviewComments, failedRuns: runs.filter((r) => r.conclusion === "failure").map((r) => r.name), retries });
  if (!keys.length) return core.info(`#${pr.number}: smooth run, no retro`);

  const due = await updateLedger((l) => {
    recordHits(l, keys, { pr: pr.number, at: pr.merged_at, now });
    const d = dueRetros(l, keys, { now });
    markProposed(l, d.map((r) => r.key), now);
    return d;
  }, `retro: #${pr.number} hit ${keys.join(", ")}`);
  if (!due.length) return core.info(`#${pr.number}: recorded ${keys.join(", ")}; nothing repeated enough for a retro`);

  await github.rest.actions.createWorkflowDispatch({
    owner,
    repo,
    workflow_id: "retro.lock.yml",
    ref: context.payload.repository.default_branch,
    inputs: { pr: String(pr.number), retros: JSON.stringify(due) },
  });
  core.info(`#${pr.number}: retro started for ${due.map((r) => `${r.key} (${r.mode})`).join(", ")}`);
};
