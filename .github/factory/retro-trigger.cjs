// Retro trigger (retro-trigger.yml, started by the risk gate when a PR closes).
// - A merged agent PR: its friction keys (frictionKeys in policy.cjs) are
//   added to the ledger; keys with repeated friction start the retro workflow
//   (retro.md). Most merges stop here without a model.
// - A closed retro PR: its key records the fix (merged) or the rejection.
// - A closed agent PR the gate held (risk:high): each rule that held it gets a
//   sample, clean when the human approved without changes; a rule that is
//   nearly always clean starts a retro proposing to loosen it.
// The ledger is ledger.json on the orphan branch factory-retro.
const {
  RETRO_LABEL,
  frictionKeys,
  recordHits,
  dueRetros,
  markProposed,
  recordRetroOutcome,
  parseRetroKey,
  GATE_LIMITS,
  RETRO_LIMITS,
  gateKey,
  dueGateReviews,
  approvedUnchanged,
  classifyRisk,
  mergeDangerDoor,
  titleType,
  closingRefs,
  isCopilotReviewerLogin,
  AGENT_RETRY_MARKER,
  parseFixRequest,
  isSpecBranch,
} = require("./policy.cjs");

const BRANCH = "factory-retro";
const FILE = "ledger.json";

module.exports = async ({ github, context, core, now = Date.now() }) => {
  const { owner, repo } = context.repo;
  // Paused: the ledger still records (closes come once), only the retro run waits.
  const paused = process.env.PAUSED === "true";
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
  if (!/^copilot\//.test(pr.head.ref) || !pr.closed_at) return core.info(`#${pr.number}: not a closed agent PR, no retro`);
  const labels = pr.labels.map((l) => l.name);
  const at = pr.merged_at || pr.closed_at;
  const list = (fn, args) => github.paginate(fn, { owner, repo, per_page: 100, ...args });
  const riskKeys = labels.includes("risk:high")
    ? classifyRisk({ files: await list(github.rest.pulls.listFiles, { pull_number: pr.number }), labels, door: titleType(pr.title).breaking ? "one-way" : mergeDangerDoor(pr.body) }).keys
    : [];
  const prComments = await list(github.rest.issues.listComments, { issue_number: pr.number });

  // Gate calibration. A hold label means a human was asked for, whatever the
  // rules; a ticket PR into a spec branch merged without one (riskDeferred).
  let gate = null;
  if (labels.includes("risk:high") && !labels.some((l) => ["hold", "needs-human"].includes(l)) && !isSpecBranch(pr.base.ref)) {
    const keys = riskKeys.map(gateKey);
    const events = await list(github.rest.issues.listEvents, { issue_number: pr.number });
    const heldAt = events.find((e) => e.event === "labeled" && e.label?.name === "risk:high")?.created_at;
    if (keys.length && heldAt) {
      const clean = Boolean(pr.merged_at) && approvedUnchanged({
        heldAt,
        reviews: await list(github.rest.pulls.listReviews, { pull_number: pr.number }),
        reviewComments: await list(github.rest.pulls.listReviewComments, { pull_number: pr.number }),
        comments: prComments,
        commits: await list(github.rest.pulls.listCommits, { pull_number: pr.number }),
      });
      gate = { keys, clean };
    }
  }

  let keys = [];
  if (pr.merged_at) {
    const reviewComments = (await list(github.rest.pulls.listReviewComments, { pull_number: pr.number })).filter((c) => isCopilotReviewerLogin(c.user?.login) || (c.user?.login === "github-actions[bot]" && /^\[Acceptance\]/.test(c.body || "")));
    const runs = await list(github.rest.actions.listWorkflowRunsForRepo, { branch: pr.head.ref, event: "pull_request" });
    let retries = 0;
    for (const n of closingRefs(pr.body, `${owner}/${repo}`)) {
      const comments = await list(github.rest.issues.listComments, { issue_number: n });
      retries += comments.filter((c) => (c.body || "").includes(AGENT_RETRY_MARKER)).length;
    }
    keys = frictionKeys({
      reviewComments,
      failedRuns: runs.filter((r) => r.conclusion === "failure").map((r) => r.name),
      retries,
      fixRounds: new Set(prComments.map((c) => parseFixRequest(c.body)).filter((r) => r && !r.conflict).map((r) => r.round)).size,
      sizeHeld: riskKeys.some((k) => k.startsWith("size:")),
    });
  }
  if (!keys.length && !gate) return core.info(`#${pr.number}: smooth run, no retro`);

  const touched = [...keys, ...(gate ? gate.keys.map((k) => `${k}${gate.clean ? " (clean)" : ""}`) : [])];
  const due = await updateLedger((l) => {
    recordHits(l, keys, { pr: pr.number, at, now });
    if (gate) recordHits(l, gate.keys, { pr: pr.number, at, clean: gate.clean, now, limits: GATE_LIMITS });
    // One retro run opens at most maxDue pull requests: later keys stay due.
    const d = [...dueRetros(l, keys, { now }), ...(gate ? dueGateReviews(l, gate.keys, { now }) : [])].slice(0, RETRO_LIMITS.maxDue);
    if (!paused) markProposed(l, d.map((r) => r.key), now);
    return d;
  }, `retro: #${pr.number} hit ${touched.join(", ")}`);
  if (!due.length) return core.info(`#${pr.number}: recorded ${touched.join(", ")}; nothing due for a retro`);
  if (paused) return core.info(`#${pr.number}: recorded ${touched.join(", ")}; factory paused (FACTORY_PAUSED), no retro`);

  await github.rest.actions.createWorkflowDispatch({
    owner,
    repo,
    workflow_id: "retro.lock.yml",
    ref: context.payload.repository.default_branch,
    inputs: { pr: String(pr.number), retros: JSON.stringify(due) },
  });
  core.info(`#${pr.number}: retro started for ${due.map((r) => `${r.key} (${r.mode})`).join(", ")}`);
};
