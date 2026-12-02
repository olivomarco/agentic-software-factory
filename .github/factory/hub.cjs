// The factory hub: turns a "New project" or "Update project" issue form into a
// child repository, or into an update pull request in existing children.
// Zero dependencies: shells out to git and gh. GH_HOST selects the host, so the
// same code serves github.com and GHE.com (EMU) organizations.
//
//   node hub.cjs check [new|update] < issue body   validation report (markdown)
//   node hub.cjs create             < issue body   creates the repo; env below
//   node hub.cjs update             < issue body   opens update PRs; env below
//   node hub.cjs tree OUT [--stack ID] [--constitution P] [--sample S] [--owner @x] [--name N]
//
// Env for create/update: GH_TOKEN (the app installation token), HUB_REPO
// (owner/name of the hub), ORG, ISSUE_NUMBER, REQUESTER, FACTORY_AGENT_TOKEN
// (copied into each child's copilot-agent environment), GH_HOST.
"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..", "..");
const FACTORY = ".github/factory";

// Issue form label → spec key. hub.test.cjs keeps this in sync with the templates.
const FIELDS = {
  "Repository name": "name",
  Description: "description",
  Visibility: "visibility",
  Stack: "stack",
  Constitution: "constitution",
  Sample: "sample",
  Maintainers: "maintainers",
  Options: "options",
  "First idea": "idea",
  Repositories: "repos",
  Version: "version",
  "Current version": "from",
  Notes: "notes",
};
const OPTIONS = { "Create a project board": "project", "Let integration pull requests merge without a human": "autoMergeIntegration" };

// GitHub issue-form markdown: "### Label\n\nvalue" sections, "_No response_"
// for empty fields, "- [X] option" for checkboxes.
function parseForm(body) {
  const spec = {};
  const parts = String(body || "").replace(/\r\n/g, "\n").split(/^### +(.+)$/m);
  for (let i = 1; i < parts.length; i += 2) {
    const key = FIELDS[parts[i].trim()];
    if (!key) continue;
    const value = parts[i + 1].trim();
    if (key === "options") {
      for (const m of value.matchAll(/^- \[([ xX])\] (.+)$/gm)) if (OPTIONS[m[2].trim()]) spec[OPTIONS[m[2].trim()]] = m[1] !== " ";
    } else spec[key] = value === "_No response_" ? "" : value;
  }
  return spec;
}

const dirs = (p) => (fs.existsSync(p) ? fs.readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : []);
function choices(hubDir = ROOT) {
  const presets = path.join(hubDir, FACTORY, "presets");
  return {
    stacks: dirs(presets).filter((d) => fs.existsSync(path.join(presets, d, "manifest.json"))),
    constitutions: fs.existsSync(path.join(presets, "constitution")) ? fs.readdirSync(path.join(presets, "constitution")).filter((f) => f.endsWith(".md")).map((f) => f.slice(0, -3)).sort() : [],
    samples: dirs(path.join(hubDir, FACTORY, "samples")).filter((d) => fs.existsSync(path.join(hubDir, FACTORY, "samples", d, "app"))),
  };
}

const none = (v) => !v || /^(none|no|-|no \w+)$/i.test(v.trim());
const handles = (s) => String(s || "").split(/[\s,]+/).map((h) => h.trim()).filter(Boolean).map((h) => (h.startsWith("@") ? h : `@${h}`));
const repoList = (s, org) => String(s || "").split(/[\s,]+/).map((r) => r.trim().replace(/^https?:\/\/[^/]+\//, "").replace(/\.git$/, "")).filter(Boolean).map((r) => (r === "all" || r.includes("/") ? r : `${org}/${r}`));

// Returns a list of problems; empty when the request can run.
function validate(kind, spec, hubDir = ROOT) {
  const errors = [];
  if (kind === "new") {
    const c = choices(hubDir);
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(spec.name || "") || /^\.+$/.test(spec.name)) errors.push("**Repository name**: letters, digits, `.`, `-` and `_` only, at most 100 characters.");
    if (!["private", "internal", "public"].includes((spec.visibility || "private").toLowerCase())) errors.push("**Visibility**: private, internal or public.");
    if (!none(spec.stack) && !c.stacks.includes(spec.stack)) errors.push(`**Stack**: one of ${c.stacks.join(", ")} or no stack.`);
    if (!none(spec.constitution) && !c.constitutions.includes(spec.constitution)) errors.push(`**Constitution**: one of ${c.constitutions.join(", ")} or no constitution.`);
    if (!none(spec.sample) && !c.samples.includes(spec.sample)) errors.push(`**Sample**: one of ${c.samples.join(", ")} or no sample.`);
    if (!none(spec.sample) && !none(spec.stack)) errors.push("**Sample** and **Stack**: pick one. A sample brings its own stack.");
    for (const h of handles(spec.maintainers)) if (!/^@[A-Za-z0-9-]+(\/[A-Za-z0-9._-]+)?$/.test(h)) errors.push(`**Maintainers**: \`${h}\` is not a @user or @org/team handle.`);
  } else {
    if (!repoList(spec.repos, "org").length) errors.push("**Repositories**: one per line, or `all`.");
    if (spec.version && spec.version !== "latest" && !/^[\w./-]+$/.test(spec.version)) errors.push("**Version**: `latest`, a release tag such as v1.6.0, or a branch.");
    if (spec.from && !/^[\w./-]+$/.test(spec.from)) errors.push("**Current version**: a release tag or commit.");
  }
  return errors;
}

// --- files ------------------------------------------------------------------

const readJson = (file, fallback = null) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } };
const glob = (pattern) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\0").replace(/\*/g, "[^/]*").replace(/\0/g, ".*")}$`);
function distribution(hubDir = ROOT) {
  const d = readJson(path.join(hubDir, FACTORY, "distribution.json"));
  if (!d) throw new Error(`${FACTORY}/distribution.json is missing`);
  const hubOnly = d.hubOnly.map(glob), seeded = d.seeded.map(glob);
  return {
    paths: d.paths,
    hubOnly: (p) => hubOnly.some((r) => r.test(p)),
    seeded: (p) => seeded.some((r) => r.test(p)),
  };
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: opts.encoding === null ? "buffer" : "utf8", maxBuffer: 1 << 28, ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0 && !opts.allowFail) throw new Error(`${cmd} ${args.filter((a) => !/x-access-token/.test(a)).join(" ")}: ${String(r.stderr || "").trim()}`);
  return opts.allowFail ? r : r.stdout;
}
const git = (dir, args, opts) => run("git", ["-C", dir, ...args], opts);

// Files of the hub at ref: [{ path, mode }] for the distributed folders.
function hubFiles(hubDir, ref) {
  return git(hubDir, ["ls-tree", "-r", "-z", ref, "--", ...distribution(hubDir).paths]).split("\0").filter(Boolean)
    .map((l) => { const [meta, p] = l.split("\t"); const [mode, type] = meta.split(" "); return { path: p, mode, type }; })
    .filter((f) => f.type === "blob");
}
const blob = (hubDir, ref, p) => { const r = git(hubDir, ["show", `${ref}:${p}`], { encoding: null, allowFail: true }); return r.status === 0 ? r.stdout : null; };
function write(dir, p, content, mode) {
  const file = path.join(dir, p);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  if (mode) fs.chmodSync(file, mode === "100755" ? 0o755 : 0o644);
}

// The child's first tree, in outDir: the hub's distributed files at ref minus
// the hub-only ones, then the stack preset, constitution or sample on top, and
// .github/factory/version.json recording where it came from.
function buildTree(outDir, spec, { hubDir = ROOT, ref = "HEAD", source = "", host = "github.com", request = null } = {}) {
  const dist = distribution(hubDir);
  for (const f of hubFiles(hubDir, ref)) if (!dist.hubOnly(f.path)) write(outDir, f.path, blob(hubDir, ref, f.path), f.mode);
  const presets = path.join(outDir, FACTORY, "presets");
  if (!none(spec.stack)) {
    const manifest = readJson(path.join(presets, spec.stack, "manifest.json"));
    for (const f of manifest.files) write(outDir, f, fs.readFileSync(path.join(presets, spec.stack, f)), (fs.statSync(path.join(presets, spec.stack, f)).mode & 0o111) ? "100755" : "100644");
    fs.writeFileSync(path.join(outDir, FACTORY, "stack.json"), `${JSON.stringify({ ...manifest, preset: spec.stack }, null, 2)}\n`);
  }
  if (!none(spec.constitution)) fs.copyFileSync(path.join(presets, "constitution", `${spec.constitution}.md`), path.join(outDir, "CONSTITUTION.md"));
  if (!none(spec.sample)) fs.cpSync(path.join(hubDir, FACTORY, "samples", spec.sample, "app"), outDir, { recursive: true });
  const owners = handles(spec.maintainers).join(" ") || (spec.requester ? `@${spec.requester}` : "");
  const codeowners = path.join(outDir, ".github", "CODEOWNERS");
  if (owners && fs.existsSync(codeowners)) fs.writeFileSync(codeowners, fs.readFileSync(codeowners, "utf8").replace(/^(\S+) @\S+.*$/gm, `$1 ${owners}`));
  fs.writeFileSync(path.join(outDir, "README.md"), `# ${spec.name}\n\n${spec.description ? `${spec.description}\n\n` : ""}Built with the agentic software factory.\n\n1. Open the repository in the GitHub Copilot app.\n2. Ask "open the factory cockpit".\n3. Work through its Foundations tab, from **Start here** down.\n\nHow the factory works: [docs/how-it-works.md](docs/how-it-works.md). Factory updates: [docs/updating.md](docs/updating.md).\n`);
  const sha = git(hubDir, ["rev-parse", ref]).trim();
  const tag = git(hubDir, ["describe", "--tags", "--exact-match", ref], { allowFail: true }).stdout.trim();
  fs.writeFileSync(path.join(outDir, FACTORY, "version.json"), `${JSON.stringify({ source, host, ref: tag || sha.slice(0, 12), sha, request }, null, 2)}\n`);
  return { sha, ref: tag || sha.slice(0, 12) };
}

// Brings childDir from hub commit `from` to `to`, three-way: the hub's change
// is merged onto the child's copy, so the child's own edits survive. Seeded
// and hub-only files are never touched. With a stack preset, the preset's
// copies (presets/<id>/<file>) update the child's <file>, and the hub's own
// root <file> is ignored.
function applyUpdate(childDir, { hubDir = ROOT, from, to }) {
  const dist = distribution(hubDir);
  const report = { updated: [], added: [], deleted: [], merged: [], conflicts: [], skipped: [] };
  const preset = readJson(path.join(childDir, FACTORY, "stack.json"), {})?.preset;
  const mapped = new Map();
  if (preset) for (const ref of [from, to]) {
    const m = blob(hubDir, ref, `${FACTORY}/presets/${preset}/manifest.json`);
    for (const f of m ? JSON.parse(m).files : []) mapped.set(`${FACTORY}/presets/${preset}/${f}`, f);
  }
  const rootOfPreset = new Set(mapped.values());
  const modes = new Map(hubFiles(hubDir, to).map((f) => [f.path, f.mode]));
  const changes = git(hubDir, ["diff", "--name-status", "--no-renames", "-z", from, to, "--", ...dist.paths]).split("\0").filter(Boolean);
  const targets = [];
  for (let i = 0; i < changes.length; i += 2) {
    const [status, p] = [changes[i][0], changes[i + 1]];
    if (dist.hubOnly(p)) continue;
    if (dist.seeded(p)) { report.skipped.push({ path: p, why: "seeded: this repository owns it" }); continue; }
    if (rootOfPreset.has(p)) { report.skipped.push({ path: p, why: `comes from the ${preset} preset` }); continue; }
    targets.push([status, p, p]);
    if (mapped.has(p)) targets.push([status, p, mapped.get(p)]);
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "factory-merge-"));
  try {
    for (const [status, hubPath, childPath] of targets) {
      const file = path.join(childDir, childPath);
      const old = blob(hubDir, from, hubPath), next = blob(hubDir, to, hubPath);
      const cur = fs.existsSync(file) ? fs.readFileSync(file) : null;
      const same = (a, b) => a && b && Buffer.compare(a, b) === 0;
      if (status === "D" || !next) {
        if (!cur) continue;
        if (same(cur, old)) { fs.rmSync(file); report.deleted.push(childPath); } else report.skipped.push({ path: childPath, why: "removed from the factory, but changed here: kept" });
        continue;
      }
      if (same(cur, next)) continue;
      if (!cur) {
        if (old) { report.skipped.push({ path: childPath, why: "removed in this repository: not re-added" }); continue; }
        write(childDir, childPath, next, modes.get(hubPath)); report.added.push(childPath); continue;
      }
      if (same(cur, old)) { write(childDir, childPath, next, modes.get(hubPath)); report.updated.push(childPath); continue; }
      const [a, b, c] = ["ours", "base", "theirs"].map((n) => path.join(tmp, n));
      fs.writeFileSync(a, cur); fs.writeFileSync(b, old || ""); fs.writeFileSync(c, next);
      const r = run("git", ["merge-file", "-p", "-L", "this repository", "-L", "factory before", "-L", "factory after", a, b, c], { encoding: null, allowFail: true });
      if (r.status < 0 || r.status > 127 || r.stdout.includes(0)) { report.conflicts.push(childPath); continue; }
      fs.writeFileSync(file, r.stdout);
      (r.status === 0 ? report.merged : report.conflicts).push(childPath);
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  return report;
}

// --- GitHub -----------------------------------------------------------------

const host = () => process.env.GH_HOST || "github.com";
const webUrl = (p = "") => `https://${host()}/${p}`;
function gh(args, { input, allowFail } = {}) {
  const env = { ...process.env, GH_PROMPT_DISABLED: "1" };
  if (env.GH_TOKEN && host() !== "github.com") env.GH_ENTERPRISE_TOKEN = env.GH_TOKEN;
  const r = run("gh", args, { input, env, allowFail: true });
  if (r.status !== 0) {
    if (allowFail) return null;
    throw new Error(`gh ${args.join(" ")}: ${String(r.stderr).trim()}`);
  }
  const out = String(r.stdout).trim();
  try { return out ? JSON.parse(out) : {}; } catch { return out; }
}
const api = (method, route, body, opts = {}) => gh(["api", "-X", method, route, ...(body ? ["--input", "-"] : [])], { ...opts, input: body ? JSON.stringify(body) : undefined });
const cloneUrl = (repo) => `https://x-access-token:${process.env.GH_TOKEN}@${host()}/${repo}.git`;

function setupRepo(dir, repo, args, log) {
  const env = { ...process.env, GH_PROMPT_DISABLED: "1", GH_AW_AGENT_TOKEN: process.env.FACTORY_AGENT_TOKEN || "" };
  if (host() !== "github.com") env.GH_ENTERPRISE_TOKEN = env.GH_TOKEN;
  const r = run("bash", [path.join(dir, "scripts", "setup-repo.sh"), "--repo", repo, ...args], { env, allowFail: true });
  log.setup = `${r.stdout}${r.stderr}`.trim();
  if (r.status !== 0) log.warnings.push(`scripts/setup-repo.sh failed (exit ${r.status}); its output is below. Re-run it as a repository admin.`);
}

function create(spec, env = process.env) {
  const org = env.ORG, repo = `${org}/${spec.name}`, log = { repo, warnings: [], setup: "" };
  const request = env.HUB_REPO && env.ISSUE_NUMBER ? `${env.HUB_REPO}#${env.ISSUE_NUMBER}` : null;
  const existing = api("GET", `repos/${repo}`, null, { allowFail: true });
  const empty = !existing || !api("GET", `repos/${repo}/commits?per_page=1`, null, { allowFail: true })?.length;
  if (existing) {
    // A retry: the repository is this request's (empty, or its version.json names this issue).
    const v = !empty && gh(["api", `repos/${repo}/contents/${FACTORY}/version.json`, "-H", "Accept: application/vnd.github.raw"], { allowFail: true });
    if (!request || (!empty && v?.request !== request)) throw new Error(`${repo} already exists. Pick another name.`);
  } else {
    const visibility = (spec.visibility || "private").toLowerCase();
    api("POST", `orgs/${org}/repos`, { name: spec.name, description: spec.description || "Built with the agentic software factory", visibility, has_projects: true });
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "factory-child-"));
  try {
    let ref;
    if (empty) {
      ref = buildTree(dir, { ...spec, requester: env.REQUESTER }, { source: env.HUB_REPO || "", host: host(), request }).ref;
      git(dir, ["init", "-q", "-b", "main"]);
      git(dir, ["add", "-A"]);
      git(dir, ["-c", "user.name=Factory hub", "-c", `user.email=factory-hub@users.noreply.${host()}`, "commit", "-qm", `Factory ${ref}${none(spec.sample) ? "" : ` + ${spec.sample} sample`}`]);
      git(dir, ["push", "-q", cloneUrl(repo), "main"]);
    } else {
      git(ROOT, ["clone", "-q", "--depth", "1", cloneUrl(repo), dir]);
      ref = readJson(path.join(dir, FACTORY, "version.json"), {}).ref;
    }
    setupRepo(dir, repo, [...(spec.project ? ["--project", spec.name] : []), "--auto-merge-integration", spec.autoMergeIntegration ? "on" : "off"], log);
    for (const h of [...(env.REQUESTER ? [`@${env.REQUESTER}`] : []), ...handles(spec.maintainers)]) {
      const [who, team] = h.slice(1).split("/");
      const ok = team
        ? api("PUT", `orgs/${who}/teams/${team}/repos/${repo}`, { permission: "maintain" }, { allowFail: true })
        : api("PUT", `repos/${repo}/collaborators/${who}`, { permission: "admin" }, { allowFail: true });
      if (!ok) log.warnings.push(`Could not give ${h} access; add it in the repository settings.`);
    }
    const props = [{ property_name: "factory-version", value: ref }, { property_name: "factory-stack", value: none(spec.stack) ? (none(spec.sample) ? "none" : `sample:${spec.sample}`) : spec.stack }];
    if (!api("PATCH", `repos/${repo}/properties/values`, { properties: props }, { allowFail: true })) log.warnings.push("Could not set the factory-version and factory-stack custom properties (run scripts/setup-hub.sh to define them).");
    const policy = api("GET", `orgs/${org}/copilot/coding-agent/permissions`, null, { allowFail: true });
    if (policy?.enabled_repositories === "selected") {
      const id = api("GET", `repos/${repo}`).id;
      if (!api("PUT", `orgs/${org}/copilot/coding-agent/permissions/repositories/${id}`, null, { allowFail: true })) log.warnings.push(`The organization enables the Copilot cloud agent for selected repositories only: add ${repo} in the organization's Copilot settings.`);
    } else if (policy?.enabled_repositories === "none") log.warnings.push("The Copilot cloud agent is off for the organization: an admin must enable it.");
    if (empty && spec.idea) {
      const title = spec.idea.split("\n")[0].replace(/^#+\s*/, "").slice(0, 120);
      api("POST", `repos/${repo}/issues`, { title, body: spec.idea }, { allowFail: true }) || log.warnings.push("Could not open the first issue.");
    }
    log.ref = ref;
    return log;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function resolveTarget(version, env) {
  if (version && version !== "latest") return version;
  const latest = env.HUB_REPO && api("GET", `repos/${env.HUB_REPO}/releases/latest`, null, { allowFail: true });
  return latest?.tag_name || "HEAD";
}

function childRepos(spec, org) {
  const list = repoList(spec.repos, org);
  if (!list.includes("all")) return list;
  const values = gh(["api", "--paginate", `orgs/${org}/properties/values`], { allowFail: true }) || [];
  return [...new Set([...list.filter((r) => r !== "all"), ...(Array.isArray(values) ? values : [])
    .filter((v) => v.properties?.some((p) => p.property_name === "factory-version" && p.value)).map((v) => v.repository_full_name)])];
}

function updateOne(repo, spec, to, env) {
  const log = { repo, warnings: [], setup: "" };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "factory-update-"));
  try {
    git(ROOT, ["clone", "-q", cloneUrl(repo), dir]);
    const version = readJson(path.join(dir, FACTORY, "version.json"), {});
    const fromRef = version.sha || spec.from;
    if (!fromRef) throw new Error("no .github/factory/version.json: fill **Current version** with the factory release it was created from");
    const from = git(ROOT, ["rev-parse", `${fromRef}^{commit}`], { allowFail: true }).stdout.trim();
    if (!from) throw new Error(`the hub has no commit ${fromRef}`);
    const toSha = git(ROOT, ["rev-parse", `${to}^{commit}`]).trim();
    if (from === toSha) return { ...log, status: "up to date" };
    const report = applyUpdate(dir, { from, to: toSha });
    const tag = git(ROOT, ["describe", "--tags", "--exact-match", toSha], { allowFail: true }).stdout.trim();
    fs.writeFileSync(path.join(dir, FACTORY, "version.json"), `${JSON.stringify({ ...version, source: version.source || env.HUB_REPO, host: host(), ref: tag || toSha.slice(0, 12), sha: toSha, request: `${env.HUB_REPO}#${env.ISSUE_NUMBER}` }, null, 2)}\n`);
    if (!git(dir, ["status", "--porcelain"]).trim()) return { ...log, status: "up to date" };
    const branch = `factory/update-${tag || toSha.slice(0, 7)}`;
    git(dir, ["checkout", "-q", "-b", branch]);
    git(dir, ["add", "-A"]);
    git(dir, ["-c", "user.name=Factory hub", "-c", `user.email=factory-hub@users.noreply.${host()}`, "commit", "-qm", `Update the factory to ${tag || toSha.slice(0, 12)}`]);
    git(dir, ["push", "-q", "-f", cloneUrl(repo), branch]);
    const changelog = git(ROOT, ["log", "--no-merges", "--format=- %s", `${from}..${toSha}`]).split("\n").filter(Boolean);
    const rulesets = git(ROOT, ["diff", "--name-only", from, toSha, "--", "docs/ruleset-*.json"]).trim();
    const body = updateBody({ report, from: version.ref || fromRef, to: tag || toSha.slice(0, 12), changelog, rulesets, request: `${env.HUB_REPO}#${env.ISSUE_NUMBER}`, notes: spec.notes });
    const [owner] = repo.split("/");
    const open = api("GET", `repos/${repo}/pulls?head=${owner}:${branch}&state=open`, null, { allowFail: true })?.[0];
    const pr = open
      ? api("PATCH", `repos/${repo}/pulls/${open.number}`, { body })
      : api("POST", `repos/${repo}/pulls`, { title: `Update the factory to ${tag || toSha.slice(0, 12)}`, head: branch, base: api("GET", `repos/${repo}`).default_branch, body });
    if (report.conflicts.length) api("POST", `repos/${repo}/issues/${pr.number}/labels`, { labels: ["hold"] }, { allowFail: true });
    setupRepo(dir, repo, ["--no-ruleset"], log);
    api("PATCH", `repos/${repo}/properties/values`, { properties: [{ property_name: "factory-version", value: tag || toSha.slice(0, 12) }] }, { allowFail: true });
    return { ...log, status: report.conflicts.length ? "conflicts" : "opened", pr: pr.html_url, report };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function updateBody({ report, from, to, changelog, rulesets, request, notes }) {
  const list = (title, items) => (items.length ? `\n<details><summary>${title} (${items.length})</summary>\n\n${items.map((i) => (typeof i === "string" ? `- \`${i}\`` : `- \`${i.path}\`: ${i.why}`)).join("\n")}\n</details>\n` : "");
  return `Factory update **${from} → ${to}**, requested in ${request}.${notes ? `\n\n> ${notes.replace(/\n/g, "\n> ")}` : ""}

${report.conflicts.length ? `**${report.conflicts.length} file(s) have conflict markers** (\`<<<<<<< this repository\`): resolve them on this branch, then remove the \`hold\` label.\n` : "Every change merged cleanly onto this repository's copies."}
${rulesets ? "\n**The rulesets changed.** After merging, a repository admin runs `scripts/setup-repo.sh` to apply them.\n" : ""}
${list("Conflicts", report.conflicts)}${list("Merged with this repository's edits", report.merged)}${list("Updated", report.updated)}${list("Added", report.added)}${list("Deleted", report.deleted)}${list("Not changed", report.skipped)}
<details><summary>Changelog (${changelog.length})</summary>

${changelog.slice(0, 200).join("\n")}
</details>

How updates work: [docs/updating.md](docs/updating.md).`;
}

// --- reports ------------------------------------------------------------------

const MANUAL = (repo) => [
  `Copilot cloud agent, **Require approval for workflow runs**: off (${webUrl(`${repo}/settings/copilot`)}).`,
  `Actions, **Require approval for workflows on automation pull requests**: off (${webUrl(`${repo}/settings/actions`)}).`,
  `Copilot code review effort: Adaptive, maximum Balanced (${webUrl(`${repo}/settings/copilot`)}).`,
  "Open the repository in the GitHub Copilot app, ask \"open the factory cockpit\" and finish its Foundations tab.",
];

function checkReport(kind, spec, errors) {
  if (errors.length) return `### This request needs changes\n\n${errors.map((e) => `- ${e}`).join("\n")}\n\nEdit the issue; this check runs again.`;
  const what = kind === "new"
    ? `a ${spec.visibility || "private"} repository **${spec.name}**${none(spec.stack) ? "" : `, stack **${spec.stack}**`}${none(spec.sample) ? "" : `, sample **${spec.sample}**`}${none(spec.constitution) ? "" : `, constitution **${spec.constitution}**`}`
    : `update PRs in ${String(spec.repos).split(/[\s,]+/).filter(Boolean).join(", ")} to **${spec.version || "latest"}**`;
  return `### Ready for approval\n\nThis creates ${what}. A factory approver adds the \`${kind === "new" ? "provision" : "update"}:approved\` label to run it. Editing the issue removes the label.`;
}

function createReport(log) {
  return `### Created ${webUrl(log.repo)}\n\nFactory **${log.ref}**.${log.warnings.length ? `\n\n**Warnings**\n${log.warnings.map((w) => `- ${w}`).join("\n")}` : ""}

**Left for a repository admin** (GitHub has no API for these):
${MANUAL(log.repo).map((m) => `- [ ] ${m}`).join("\n")}
${log.setup ? `\n<details><summary>scripts/setup-repo.sh output</summary>\n\n\`\`\`text\n${log.setup.slice(-60000)}\n\`\`\`\n</details>` : ""}`;
}

function updateReport(results, to) {
  return `### Factory update to ${to}\n\n${results.map((r) => `- **${r.repo}**: ${r.error ? `failed: ${r.error}` : r.status}${r.pr ? ` ${r.pr}` : ""}${(r.warnings || []).map((w) => `\n  - ${w}`).join("")}`).join("\n")}`;
}

// --- CLI ----------------------------------------------------------------------

function main(argv, env = process.env) {
  const [cmd, ...rest] = argv;
  const body = () => env.ISSUE_BODY ?? fs.readFileSync(0, "utf8");
  if (cmd === "check") {
    const spec = parseForm(body()), kind = rest[0] || ("repos" in spec ? "update" : "new"), errors = validate(kind, spec);
    process.stdout.write(checkReport(kind, spec, errors));
    return errors.length ? 1 : 0;
  }
  if (cmd === "create") {
    const spec = parseForm(body()), errors = validate("new", spec);
    if (errors.length) { process.stdout.write(checkReport("new", spec, errors)); return 1; }
    process.stdout.write(createReport(create(spec, env)));
    return 0;
  }
  if (cmd === "update") {
    const spec = parseForm(body()), errors = validate("update", spec);
    if (errors.length) { process.stdout.write(checkReport("update", spec, errors)); return 1; }
    const to = resolveTarget(spec.version, env);
    const results = childRepos(spec, env.ORG).map((repo) => { try { return updateOne(repo, spec, to, env); } catch (e) { return { repo, error: e.message }; } });
    process.stdout.write(updateReport(results, to));
    return results.some((r) => r.error) ? 1 : 0;
  }
  if (cmd === "tree") {
    const out = rest[0], opt = (n) => { const i = rest.indexOf(`--${n}`); return i > 0 ? rest[i + 1] : ""; };
    const spec = { name: opt("name") || "app", stack: opt("stack"), constitution: opt("constitution"), sample: opt("sample"), maintainers: opt("owner") };
    const errors = validate("new", spec);
    if (!out || errors.length) { process.stderr.write(`${errors.join("\n") || "usage: hub.cjs tree OUT [--stack ID] ..."}\n`); return 2; }
    const v = buildTree(out, spec, { source: opt("source"), host: host() });
    process.stdout.write(`${v.ref}\n`);
    return 0;
  }
  process.stderr.write("usage: hub.cjs check|create|update|tree\n");
  return 2;
}

if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) { process.stdout.write(`### Failed\n\n${e.message}\n`); process.exitCode = 1; }
}

module.exports = { FIELDS, OPTIONS, parseForm, validate, choices, distribution, buildTree, applyUpdate, updateBody, checkReport, main };
