// Reads and changes the factory's state through the `gh` CLI, so the cockpit
// acts with the signed-in user's own identity and permissions.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";

// Shared with the dispatcher and the project sync, so the queue and the board agree.
const require = createRequire(import.meta.url);
const { issueStage, ticketCriteria, acceptanceMode, parseFixRequest, ACCEPTANCE_MARKER_RE, deploymentStatus } = require("../../factory/policy.cjs");
const { AGENT_RUN_PATH } = require("../../factory/sessions.cjs");
import { detectPreset, repoHasCode } from "./codebase.mjs";
import { CONFIRMED_VAR, foundationsOf, nextConfirmed } from "./foundations.mjs";

// Triage's recommendation (triage:agent|grill|spec) splits the triage stage,
// so the cockpit can lead with the matching action.
const TRIAGE_ADVICE = ["triage:agent", "triage:grill", "triage:spec"];
function stage(labels) {
  const s = issueStage(labels);
  return s === "triage" ? TRIAGE_ADVICE.find((l) => labels.includes(l)) || s : s;
}

// The criteria the dispatcher would accept: the body, or the latest brief by
// triage or a maintainer (the dispatcher re-checks write access).
const TRUSTED = ["OWNER", "MEMBER", "COLLABORATOR"];
async function withCriteria(repo, issue) {
  const d = await ghJson(["issue", "view", String(issue.number), "--repo", repo, "--json", "body,comments"]);
  const trusted = (c) => c.author?.login === "github-actions" || TRUSTED.includes(c.authorAssociation);
  return { ...issue, criteria: ticketCriteria({ body: d.body, comments: d.comments, trusted }) };
}

const run = promisify(execFile);

export async function gh(args, { cwd } = {}) {
  const { stdout } = await run("gh", args, { cwd, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: "1" } });
  return stdout;
}

const ghJson = async (args, opts) => JSON.parse((await gh(args, opts)) || "null");

// Open tickets of a spec the cloud agent is still working on. A spec cannot
// switch to the local lane while any exist: their PRs would land on
// factory/spec-N after the local branch was cut from it.
export async function cloudTicketsInFlight(repo, number) {
  const pages = await ghJson(["api", "--paginate", "--slurp", `repos/${repo}/issues/${number}/sub_issues?per_page=100`]);
  return pages
    .flat()
    .filter((t) => t.state === "open")
    .filter((t) => t.labels?.some((l) => l.name === "status:in-progress") || t.assignees?.some((a) => /copilot/i.test(a.login)))
    .map((t) => t.number);
}

// The web origin of a repo's host (https://github.com, or a GHE.com one), so
// links work on either. One call per repo, cached.
const webs = new Map();
export async function webOf(repo) {
  if (!webs.has(repo)) webs.set(repo, gh(["repo", "view", repo, "--json", "url", "--jq", ".url"]).then((u) => new URL(u.trim()).origin, () => `https://${process.env.GH_HOST || "github.com"}`));
  return webs.get(repo);
}

export async function detectRepo(cwd) {
  return (await gh(["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"], { cwd })).trim();
}

const names = (labels) => labels.map((l) => l.name);

// "Risk gate" commit status and check runs of a PR, from statusCheckRollup.
// The acceptance review's check is kept apart: the cockpit shows it as a verdict.
function gateOf(rollup) {
  const out = { gate: null, gateText: "", checks: [], acceptanceCheck: null };
  for (const c of rollup || []) {
    if (c.__typename === "StatusContext" && c.context === "factory/risk-gate") {
      out.gate = (c.state || "").toLowerCase();
      out.gateText = c.description || "";
    } else if (c.__typename === "CheckRun" && c.name === "acceptance") {
      out.acceptanceCheck = { state: (c.conclusion || c.status || "").toLowerCase(), url: c.detailsUrl };
    } else if (c.__typename === "CheckRun") {
      out.checks.push({ name: c.name, state: (c.conclusion || c.status || "").toLowerCase() });
    }
  }
  return out;
}

// Where the acceptance review and the fix loop stand on an open PR (dispatch.cjs
// steps 4-5): the verdict on this head, or "reviewing" once the dispatcher
// started it, and how many fix rounds it asked for.
export function acceptanceOf(p, check) {
  const mode = acceptanceMode(p.headRefName, p.baseRefName);
  if (!mode) return null;
  const bodies = (p.comments || []).map((c) => c.body || "");
  const started = bodies.some((b) => ACCEPTANCE_MARKER_RE.exec(b)?.[1] === p.headRefOid);
  const concluded = check && !["queued", "in_progress", "pending", "waiting", "requested"].includes(check.state);
  return {
    mode,
    verdict: concluded ? check.state : check || started ? "reviewing" : null,
    url: check?.url || null,
    rounds: bodies.filter((b) => parseFixRequest(b)).length,
  };
}

const FAILED = new Set(["failure", "timed_out", "startup_failure"]);

const dayAgo = () => new Date(Date.now() - 24 * 3600 * 1000).toISOString().slice(0, 19);

// Cloud agent sessions started in the last 24 hours, as the dispatcher counts
// them (sessions.cjs). Agent runs are "dynamic" events, so this skips the rest.
async function agentSessions(repo) {
  const pages = await ghJson(["api", "--paginate", "--slurp", `repos/${repo}/actions/runs?per_page=100&event=dynamic&created=>=${dayAgo()}`]);
  return pages.flatMap((p) => p.workflow_runs || []).filter((r) => r.path?.startsWith(AGENT_RUN_PATH));
}

// Failed workflow runs of the last day that nothing has fixed since: only the
// latest run per workflow and title counts (a later success or a successful
// re-run clears it). Dynamic runs (the cloud agent, Copilot code review)
// cannot be re-run from here.
async function failedRuns(repo) {
  const { workflow_runs: runs = [] } = await ghJson(["api", `repos/${repo}/actions/runs?per_page=100&created=>=${dayAgo()}`]);
  const latest = new Map();
  for (const r of runs) {
    if (r.status !== "completed") continue;
    const key = `${r.workflow_id}:${r.display_title}`;
    if (!latest.has(key)) latest.set(key, r);
  }
  return [...latest.values()]
    .filter((r) => FAILED.has(r.conclusion))
    .map((r) => ({
      id: r.id,
      workflow: r.name,
      title: r.display_title,
      event: r.event,
      conclusion: r.conclusion,
      attempt: r.run_attempt,
      url: r.html_url,
      at: r.updated_at,
      rerunnable: !String(r.path || "").startsWith("dynamic/"),
    }));
}

// How many recently closed issues and pull requests the cockpit shows.
const CLOSED_LIMIT = 50;

const isSpec = (i) => i.subIssues > 0 || i.labels.includes("spec") || i.stage === "spec" || i.stage === "approved";

function issueOf(i) {
  return {
    number: i.number,
    title: i.title,
    url: i.html_url,
    state: i.state,
    reason: i.state_reason || null,
    closedAt: i.closed_at || null,
    labels: names(i.labels),
    // Weekly scorecards are reports, not work: they never enter the triage flow.
    // Epics are containers: their child specs are the work, shown in the Specs tab.
    stage: names(i.labels).includes("factory:scorecard") ? "scorecard" : names(i.labels).includes("epic") ? "epic" : stage(names(i.labels)),
    assignees: i.assignees.map((a) => a.login),
    blockedBy: i.issue_dependencies_summary?.blocked_by ?? 0,
    subIssues: i.sub_issues_summary?.total ?? 0,
    comments: i.comments,
    updated: i.updated_at,
  };
}

async function withTickets(repo, spec) {
  const subs = spec.subIssues
    ? await ghJson(["api", "--paginate", "--slurp", `repos/${repo}/issues/${spec.number}/sub_issues?per_page=100`])
    : [];
  return {
    ...spec,
    branch: `factory/spec-${spec.number}`,
    tickets: subs.flat().map((t) => ({
      number: t.number,
      title: t.title,
      url: t.html_url,
      state: t.state,
      reason: t.state_reason || null,
      labels: names(t.labels),
      blockedBy: t.issue_dependencies_summary?.blocked_by ?? 0,
    })),
  };
}

function pullOf(p) {
  const gate = gateOf(p.statusCheckRollup);
  return {
    number: p.number,
    title: p.title,
    url: p.url,
    state: p.state === "MERGED" ? "merged" : p.state === "CLOSED" ? "closed" : "open",
    closedAt: p.mergedAt || p.closedAt || null,
    labels: names(p.labels),
    base: p.baseRefName,
    head: p.headRefName,
    draft: p.isDraft,
    author: p.author?.login,
    review: p.reviewDecision,
    size: { additions: p.additions, deletions: p.deletions, files: p.changedFiles },
    risk: names(p.labels).find((l) => l.startsWith("risk:"))?.slice(5) ?? null,
    updated: p.updatedAt || null,
    closes: (p.closingIssuesReferences || []).map((i) => i.number),
    gate: gate.gate,
    gateText: gate.gateText,
    checks: gate.checks,
    acceptance: p.state === "OPEN" ? acceptanceOf(p, gate.acceptanceCheck) : null,
  };
}

// The most recently closed issues, specs and pull requests, for the cockpit's
// Closed and All views. Kept apart from the open lists the factory acts on.
async function loadClosed(repo) {
  const [issues, prs] = await Promise.all([
    ghJson(["api", `repos/${repo}/issues?state=closed&sort=updated&per_page=${CLOSED_LIMIT}`]),
    ghJson([
      "pr", "list", "--repo", repo, "--state", "closed", "--limit", String(CLOSED_LIMIT), "--json",
      "number,title,url,labels,baseRefName,headRefName,isDraft,author,state,mergedAt,closedAt,additions,deletions,changedFiles,closingIssuesReferences",
    ]),
  ]);
  const closedIssues = issues.filter((i) => !i.pull_request).map(issueOf);
  const specs = await Promise.all(closedIssues.filter(isSpec).map((s) => withTickets(repo, s)));
  return { issues: closedIssues, specs, pulls: prs.map(pullOf), limit: CLOSED_LIMIT };
}

// The dispatcher's throttles (docs/factory.md, "Settings"), with its defaults.
// Reading variables needs write access; without it the cockpit shows defaults.
function factoryOf(vars, issues, sessions) {
  const v = Object.fromEntries((vars || []).map((x) => [x.name, x.value]));
  return {
    paused: v.FACTORY_PAUSED === "true",
    active: issues.filter((i) => i.labels.includes("status:in-progress")).length,
    maxActive: Number(v.FACTORY_MAX_ACTIVE || 10),
    sessions,
    maxSessions: Number(v.FACTORY_MAX_SESSIONS_PER_DAY || 120),
    maxFixRounds: Number(v.FACTORY_MAX_FIX_ROUNDS || 2),
    known: Boolean(vars),
  };
}

// Foundations facts from the default branch (the contents API reads it when no
// ref is given). A missing path reads as nothing.
const contents = (repo, path, api = ghJson) => api(["api", `repos/${repo}/contents/${path}`]).catch(() => null);

export async function presetManifest(repo, choice) {
  const f = await contents(repo, `.github/factory/presets/${encodeURIComponent(choice)}/manifest.json`);
  try {
    return JSON.parse(Buffer.from(f.content, "base64").toString("utf8"));
  } catch {
    return null;
  }
}

// Whether the repo has code, and the preset and shape detected from the
// default branch's tracked files (manifests read through the contents API).
// An unreadable tree is { failed: true }, not "no code".
export async function codeFacts(repo, api = ghJson) {
  const tree = await api(["api", `repos/${repo}/git/trees/HEAD?recursive=1`]).catch(() => null);
  if (!tree?.tree) return { failed: true };
  const paths = tree.tree.filter((t) => t.type === "blob").map((t) => t.path);
  const manifests = paths.filter((p) => /(?:^|\/)(package\.json|pom\.xml|build\.gradle.*)$/.test(p) && !/^(\.github|\.devcontainer|scripts|docs)\//.test(p));
  const text = {};
  await Promise.all(manifests.map(async (p) => {
    const f = await contents(repo, p, api);
    text[p] = f?.content ? Buffer.from(f.content, "base64").toString("utf8") : "";
  }));
  const samples = [...new Set(paths.map((p) => p.match(/^\.github\/factory\/samples\/([^/]+)\/app\//)?.[1]).filter(Boolean))];
  return { hasCode: repoHasCode(paths), samples, ...detectPreset(paths, (p) => text[p] || "") };
}

// The deployment decision: the ADRs linked from ARCHITECTURE.md, judged by
// policy.deploymentStatus. Unreadable reads as undefined (not shown).
export async function deploymentFacts(repo, api = ghJson) {
  const text = (f) => (f?.content ? Buffer.from(f.content, "base64").toString("utf8") : null);
  const arch = await contents(repo, "ARCHITECTURE.md", api);
  if (!arch) return { state: "missing" };
  const architecture = text(arch);
  if (architecture == null) return undefined;
  const links = [...new Set(architecture.match(/docs\/adr\/[\w.-]+\.md/g) || [])];
  const adrs = Object.fromEntries(await Promise.all(links.map(async (p) => [p, text(await contents(repo, p, api))])));
  return deploymentStatus(architecture, (p) => adrs[p] ?? null);
}

// The catalogue: one folder per stack preset (presets/<id>/manifest.json) and
// the constitution profiles as files in presets/constitution/.
export async function presetFacts(repo, api = ghJson) {
  const [dir, profiles] = await Promise.all([
    contents(repo, ".github/factory/presets", api),
    contents(repo, ".github/factory/presets/constitution", api),
  ]);
  const list = (x) => (Array.isArray(x) ? x : []);
  return {
    presets: list(dir).filter((f) => f.type === "dir" && f.name !== "constitution").map((f) => f.name),
    profiles: list(profiles).filter((f) => f.type === "file" && f.name.endsWith(".md")).map((f) => f.name.slice(0, -3)),
  };
}

// Which factory release the repo runs (.github/factory/version.json, written
// by the hub) and the hub's latest one; null when the repo has no hub or the
// hub cannot be read.
export async function versionFacts(repo, api = ghJson) {
  const file = await contents(repo, ".github/factory/version.json", api);
  let v;
  try { v = JSON.parse(Buffer.from(file.content, "base64").toString("utf8")); } catch { return null; }
  if (!v?.source) return null;
  const latest = await api(["api", `repos/${v.source}/releases/latest`]).catch(() => null);
  return { source: v.source, host: v.host || "github.com", ref: v.ref, latest: latest?.tag_name || null };
}

// What scripts/setup-repo.sh sets up. Each fact is null when it cannot be read
// (no admin rights), so only a known gap shows as missing.
export async function setupFacts(repo, api = ghJson) {
  const known = (p) => p.catch(() => null);
  const exists = (path) => api(["api", path]).then(() => true, (e) => (/HTTP 404/.test(e.stderr || e.message) ? false : null));
  const [labels, environment, secrets, actions, rulesets, approval, codeowners, workflows, branch] = await Promise.all([
    // gh label list prints nothing, not [], for a repo without labels.
    known(api(["api", "--paginate", "--slurp", `repos/${repo}/labels?per_page=100`]).then((p) => p.flat().map((x) => x.name))),
    exists(`repos/${repo}/environments/copilot-agent`),
    known(api(["api", `repos/${repo}/environments/copilot-agent/secrets`]).then((x) => x.secrets.map((s) => s.name))),
    known(api(["api", `repos/${repo}/actions/permissions`]).then((x) => x.enabled)),
    known(api(["api", `repos/${repo}/rulesets`]).then((x) => x.map((r) => r.name))),
    known(api(["api", `repos/${repo}/copilot/cloud-agent/configuration`]).then((x) => x.require_actions_workflow_approval ?? null)),
    // A 404 means there is no CODEOWNERS file at all.
    api(["api", `repos/${repo}/codeowners/errors`]).then((x) => x.errors.map((e) => e.message.split("\n")[0]), (e) => (/HTTP 404/.test(e.stderr || e.message) ? ["No CODEOWNERS file"] : null)),
    known(api(["api", `repos/${repo}/contents/.github/workflows`]).then((x) => x.some((f) => f.name.endsWith(".lock.yml")))),
    known(api(["api", `repos/${repo}`]).then((x) => x.default_branch)),
  ]);
  const branchRules = branch ? await known(api(["api", `repos/${repo}/rules/branches/${encodeURIComponent(branch)}`]).then((x) => x.map((r) => r.type))) : null;
  return { labels, environment, secrets, actions, rulesets, approval, codeowners, workflows, branchRules };
}

// Stores a secret in the copilot-agent environment. The value goes to gh on
// stdin: never in an argument, a log or the chat.
export async function setAgentSecret(repo, name, value) {
  const p = run("gh", ["secret", "set", name, "--repo", repo, "--env", "copilot-agent"], { env: { ...process.env, GH_PROMPT_DISABLED: "1" } });
  p.child.stdin.end(value);
  await p;
}

// Confirms a setup step by hand (on) or takes it back. Read fresh, so two
// people confirming at once lose nothing; empty deletes the variable.
export async function setConfirmed(repo, item, on) {
  const value = nextConfirmed(await ghJson(["variable", "list", "--repo", repo, "--json", "name,value"]), item, on);
  if (value) await gh(["variable", "set", CONFIRMED_VAR, "--repo", repo, "--body", value]);
  else await gh(["variable", "delete", CONFIRMED_VAR, "--repo", repo]).catch(() => {});
}

async function foundationFacts(repo, vars, prs) {
  const [root, stackFile, catalogue, deployment, setup, version] = await Promise.all([
    contents(repo, ""),
    contents(repo, ".github/factory/stack.json"),
    presetFacts(repo),
    deploymentFacts(repo).catch(() => undefined),
    setupFacts(repo),
    versionFacts(repo).catch(() => null),
  ]);
  if (!Array.isArray(root)) throw new Error("repository root unreadable");
  const names = root.map((f) => f.name);
  let stack = null;
  try {
    stack = JSON.parse(Buffer.from(stackFile.content, "base64").toString("utf8"));
  } catch {}
  return {
    files: names,
    code: await codeFacts(repo),
    frontend: root.some((f) => f.name === "frontend" && f.type === "dir"),
    vars,
    stack,
    ...catalogue,
    deployment,
    setup,
    version,
    repo,
    pulls: prs.filter((p) => p.headRefName.startsWith("foundations/")).map((p) => ({ number: p.number, url: p.url, head: p.headRefName })),
  };
}

// When any issue or pull request last changed: one call, so the cockpit can
// poll it often and reload in full (some 50 calls) only when it moves.
export async function lastUpdate(repo) {
  const [latest] = await ghJson(["api", `repos/${repo}/issues?state=all&sort=updated&direction=desc&per_page=1`]);
  return latest?.updated_at ?? null;
}

export async function loadState(repo) {
  const [issues, prs, vars, runs, sessions, closed] = await Promise.all([
    ghJson(["api", "--paginate", "--slurp", `repos/${repo}/issues?state=open&per_page=100`]),
    ghJson([
      "pr", "list", "--repo", repo, "--state", "open", "--limit", "100", "--json",
      "number,title,url,labels,baseRefName,headRefName,headRefOid,isDraft,author,state,reviewDecision,statusCheckRollup,additions,deletions,changedFiles,updatedAt,closingIssuesReferences",
    ]),
    ghJson(["variable", "list", "--repo", repo, "--json", "name,value"]).catch(() => null),
    failedRuns(repo).catch(() => []),
    agentSessions(repo).catch(() => null),
    loadClosed(repo).catch(() => null),
  ]);
  const foundations = await foundationFacts(repo, vars, prs).then(foundationsOf).catch(() => null);
  const projectUrl = vars?.find((x) => x.name === "FACTORY_PROJECT_URL")?.value || "";

  const openIssues = await Promise.all(
    issues.flat().filter((i) => !i.pull_request).map(issueOf).map((i) => (i.stage === "triage:agent" ? withCriteria(repo, i) : i)),
  );
  const specs = await Promise.all(openIssues.filter(isSpec).map((s) => withTickets(repo, s)));
  // Comments only where the acceptance review runs, over REST: it keeps the
  // GraphQL PR list light.
  const pulls = await Promise.all(prs.map(async (p) => pullOf(acceptanceMode(p.headRefName, p.baseRefName)
    ? { ...p, comments: await ghJson(["api", "--paginate", "--slurp", `repos/${repo}/issues/${p.number}/comments?per_page=100`]).then((x) => x.flat()).catch(() => []) }
    : p)));
  // An agent's pull request: is a session still running on its branch? Unknown stays undefined.
  const running = sessions && new Set(sessions.filter((r) => r.status !== "completed").map((r) => r.head_branch));
  for (const p of pulls) if (running && p.head.startsWith("copilot/")) p.agentActive = running.has(p.head);

  return {
    repo, web: await webOf(repo), projectUrl, fetchedAt: new Date().toISOString(), issues: openIssues, specs, pulls, closed,
    failedRuns: runs,
    foundations: foundations || undefined,
    factory: factoryOf(vars, openIssues, sessions?.length ?? null),
  };
}

const LEAVE_TRIAGE = ["needs-triage", ...TRIAGE_ADVICE].join(",");

// The only changes the cockpit makes: each one maps to a factory primitive.
export const ACTIONS = {
  "ready-for-agent": (repo, n) => gh(["issue", "edit", String(n), "--repo", repo, "--add-label", "ready-for-agent"]),
  // Leaving triage clears its state and recommendation labels.
  "approve-agent": (repo, n) =>
    gh(["issue", "edit", String(n), "--repo", repo, "--remove-label", LEAVE_TRIAGE, "--add-label", "ready-for-agent"]),
  "approve-spec": (repo, n) => gh(["issue", "edit", String(n), "--repo", repo, "--add-label", "spec:approved"]),
  "lane-local": (repo, n) => gh(["issue", "edit", String(n), "--repo", repo, "--add-label", "lane:local"]),
  retriage: (repo, n) => gh(["issue", "edit", String(n), "--repo", repo, "--add-label", "triage"]),
  spec: async (repo, n) => {
    await gh(["issue", "comment", String(n), "--repo", repo, "--body", "/spec"]);
    await gh(["issue", "edit", String(n), "--repo", repo, "--remove-label", LEAVE_TRIAGE]);
  },
  wontfix: (repo, n) => gh(["issue", "edit", String(n), "--repo", repo, "--remove-label", LEAVE_TRIAGE, "--add-label", "wontfix"]),
  "human-approve": (repo, n) => gh(["pr", "edit", String(n), "--repo", repo, "--add-label", "human-approved"]),
  "ready-pr": (repo, n) => gh(["pr", "ready", String(n), "--repo", repo]),
  hold: (repo, n) => gh(["pr", "edit", String(n), "--repo", repo, "--add-label", "hold"]),
  unhold: (repo, n) => gh(["pr", "edit", String(n), "--repo", repo, "--remove-label", "hold"]),
  // Failure recovery. retry-agent restarts the agent with a fresh retry budget.
  "retry-agent": (repo, n) =>
    gh(["issue", "edit", String(n), "--repo", repo, "--remove-label", "agent:failed,ready-for-human", "--add-label", "ready-for-agent"]),
  "retriage-failed": (repo, n) => gh(["issue", "edit", String(n), "--repo", repo, "--remove-label", "factory:failure", "--add-label", "triage"]),
  "close-report": (repo, n) => gh(["issue", "close", String(n), "--repo", repo, "--comment", "Handled from the factory cockpit."]),
  // A run that never started has no failed jobs to re-run: re-run all of it.
  "rerun-run": (repo, id) =>
    gh(["run", "rerun", String(id), "--failed", "--repo", repo]).catch(() => gh(["run", "rerun", String(id), "--repo", repo])),
  "gate-pr": (repo, n) => gh(["workflow", "run", "risk-gate.yml", "--repo", repo, "-f", `pr=${n}`]),
  dispatch: (repo) => gh(["workflow", "run", "dispatch.yml", "--repo", repo]),
};
