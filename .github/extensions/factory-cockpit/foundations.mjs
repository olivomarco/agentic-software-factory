// What the repo has of the factory's foundations, and the lock that follows.
// The required files come from the policy module, the same list the dispatcher
// uses, so the cockpit and the dispatcher cannot disagree. The UI only reads
// the lock and its reason; this module decides them.
import { RULE_FILES } from "./codebase.mjs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { FOUNDATIONS, missingFoundations } = require("../../factory/policy.cjs");

// Actions that start work on a ticket or spec: refused while locked.
export const LOCKED_ACTIONS = ["spec", "approve-spec", "approve-agent", "ready-for-agent", "retry-agent", "build-local"];

// An item's pull request comes from foundations/<name>, its name slugged.
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-");

// facts: { files: names present at the repo root, frontend: boolean,
// vars: [{ name, value }] or null when unreadable, stack: parsed stack.json or
// null, presets: preset ids, profiles: constitution profile names,
// pulls: [{ number, url, head }], deployment: { state, name? } from
// policy.deploymentStatus, or undefined when unreadable, setup: setupFacts
// (labels, environment, secrets, actions; each null when unreadable),
// version: versionFacts ({ source, host, ref, latest }) or null, repo }
export function foundationsOf(facts) {
  const files = new Set(facts.files || []);
  const frontend = Boolean(facts.frontend);
  const varsKnown = Array.isArray(facts.vars);
  const on = !varsKnown || facts.vars.find((v) => v.name === "FACTORY_FOUNDATIONS")?.value !== "off";
  const missing = missingFoundations((p) => files.has(p), { frontend });
  const items = FOUNDATIONS.map((f) => {
    const gone = f.files.filter((p) => !files.has(p));
    return { name: f.name, files: f.files, applies: f.when({ frontend }), required: true, missing: gone, done: gone.length === 0 };
  });
  const options = facts.presets || [];
  const stack = facts.stack || null;
  items.push({
    name: "stack",
    applies: true,
    required: false,
    done: Boolean(stack) && (!options.length || options.includes(stack.preset)),
    options,
    profiles: facts.profiles || [],
    chosen: stack?.preset || null,
  });
  const code = facts.code || {};
  items.push({
    name: "map-codebase",
    applies: Boolean(code.hasCode || code.failed),
    failed: Boolean(code.failed),
    required: false,
    done: RULE_FILES.every((f) => files.has(f)),
    existing: RULE_FILES.filter((f) => files.has(f)),
    preset: code.preset || null,
    shape: code.shape || null,
  });
  // A repo without app code can start from one of the factory's samples.
  items.push({ name: "sample", applies: code.hasCode === false && Boolean(code.samples?.length), required: false, done: false, options: code.samples || [] });
  const checks = setupChecks(facts.setup || {}, facts.vars);
  items.unshift({ name: "setup", applies: true, required: false, done: checks.every((c) => c.ok !== false), checks });
  const dep = facts.deployment;
  items.push({
    name: "deployment",
    files: ["ARCHITECTURE.md", "docs/adr/"],
    applies: Boolean(dep),
    required: false,
    done: Boolean(dep) && dep.state !== "missing",
    outcome: dep && dep.state !== "missing" ? (dep.state === "target" ? `target ${dep.name}` : dep.state) : null,
  });
  // A hub-created repo behind the hub's latest release: optional, never locks.
  const v = facts.version;
  const behind = Boolean(v?.latest && v.ref && v.latest !== v.ref);
  items.push({
    name: "factory-update",
    applies: behind,
    required: false,
    done: false,
    current: v?.ref || null,
    latest: v?.latest || null,
    link: behind ? `https://${v.host}/${v.source}/issues/new?template=factory-update-project.yml&title=${encodeURIComponent(`Update projects: ${facts.repo || ""}`)}&repos=${encodeURIComponent(facts.repo || "")}&version=${encodeURIComponent(v.latest)}` : null,
  });
  for (const i of items) {
    const pr = (facts.pulls || []).find((p) => p.head.startsWith("foundations/") && slug(p.head.slice(12)) === slug(i.name));
    i.pr = pr ? { number: pr.number, url: pr.url } : null;
  }
  const locked = on && missing.length > 0;
  // Every tab but Foundations waits for the required items and the connection.
  const pending = items.filter((i) => (i.required || i.name === "setup") && i.applies && !i.done).map((i) => i.name);
  const tabsLocked = on && pending.length > 0;
  const tabsReason = tabsLocked ? `Finish Foundations first: ${pending.join(", ")}. Or set FACTORY_FOUNDATIONS=off.` : null;
  const foundations = { on, locked, missing, items, tabsLocked, tabsReason };
  foundations.reasons = Object.fromEntries(LOCKED_ACTIONS.map((a) => [a, lockReason(foundations, a)]).filter(([, r]) => r));
  return foundations;
}

// A sample of what setup-repo.sh creates: the labels the cockpit and the
// dispatcher write first, and a variable it always sets.
const SETUP_LABELS = ["needs-triage", "ready-for-agent", "status:in-progress", "spec:approved", "risk:low", "risk:high"];
// The "name" of each docs/ruleset-*.json that setup-repo.sh applies. The
// workflows one needs an organization, so it is not required.
export const RULESETS = { main: "main: risk gate + checks", factory: "factory/**: risk gate + checks", tags: "release tags: immutable v*", workflows: "workflows: admins only" };
// Settings GitHub has no API to read: the person confirms them. Confirmations
// live in the FACTORY_SETUP_CONFIRMED variable, names separated by commas.
export const CONFIRMED_VAR = "FACTORY_SETUP_CONFIRMED";
const MANUAL_STEPS = [
  { name: "cloud-agent", text: "Copilot cloud agent enabled for this repository", link: "settings/copilot" },
  { name: "review-effort", text: "Copilot code review effort set to Adaptive, maximum Balanced", link: "settings/copilot", when: ({ review }) => review },
  { name: "board-repo", text: "Project board's default repository set to this repository", link: ({ project }) => `${project}/settings`, when: ({ project }) => Boolean(project) },
];
// What a person may confirm by hand: the manual steps, and the checks that
// have a legitimate exception (--no-ruleset, review enabled in the settings,
// approvals kept on by choice).
export const CONFIRMABLE = ["rulesets", "copilot-review", "approval", ...MANUAL_STEPS.map((s) => s.name)];

export const confirmedOf = (vars) => new Set((vars?.find((v) => v.name === CONFIRMED_VAR)?.value || "").split(/[\s,]+/).filter(Boolean));

// The variable's next value once item is confirmed (on) or not; "" deletes it.
export function nextConfirmed(vars, item, on) {
  const set = confirmedOf(vars);
  on ? set.add(item) : set.delete(item);
  return [...set].sort().join(",");
}

function setupChecks({ labels, environment, secrets, actions, rulesets, branchRules, approval, codeowners, workflows }, vars) {
  const missing = labels && SETUP_LABELS.filter((l) => !labels.includes(l));
  const known = Array.isArray(vars);
  const value = (name) => vars?.find((v) => v.name === name)?.value;
  const confirmed = confirmedOf(vars);
  const review = value("FACTORY_REQUIRE_COPILOT_REVIEW") !== "false";
  const project = value("FACTORY_PROJECT_URL") || "";
  const gone = rulesets && [RULESETS.main, RULESETS.factory, RULESETS.tags].filter((r) => !rulesets.includes(r));
  const locked = rulesets ? rulesets.includes(RULESETS.workflows) : null;
  const checks = [
    { name: "labels", text: "Factory labels", ok: missing ? !missing.length : null, detail: missing?.length ? `missing ${missing.join(", ")}` : "" },
    { name: "variables", text: "Factory variables", ok: known ? vars.some((v) => v.name === "FACTORY_MAX_ACTIVE") : null },
    { name: "environment", text: "copilot-agent environment", ok: environment ?? null },
    { name: "token", text: "Agent token (GH_AW_AGENT_TOKEN)", ok: secrets ? secrets.includes("GH_AW_AGENT_TOKEN") : environment === false ? false : null },
    { name: "actions", text: "GitHub Actions on", ok: actions ?? null },
    { name: "workflows", text: "Compiled workflows on the default branch", ok: workflows ?? null, detail: workflows === false ? "no .lock.yml in .github/workflows: push them" : "" },
    { name: "rulesets", text: "Branch and tag rulesets", ok: gone ? !gone.length : null, detail: gone?.length ? `missing ${gone.join(", ")}; confirm if you skipped them on purpose (--no-ruleset)` : "", link: "settings/rules" },
    { name: "codeowners", text: "CODEOWNERS owners exist", ok: codeowners ? !codeowners.length : null, detail: codeowners?.[0] || "" },
  ];
  if (review) {
    checks.push({
      name: "copilot-review",
      text: "Copilot code review on the default branch",
      ok: branchRules ? branchRules.includes("copilot_code_review") : null,
      detail: branchRules && !branchRules.includes("copilot_code_review") ? "the ruleset has no copilot_code_review rule: enable automatic review in the settings, then confirm" : "",
      link: "settings/copilot",
    });
  }
  checks.push({
    name: "approval",
    text: "Copilot's \"Require approval for workflow runs\" fits the rulesets",
    ok: approval == null || locked == null ? null : approval !== locked,
    detail: approval == null || locked == null ? ""
      : approval && locked ? "ON: every run Copilot triggers waits for a click. The workflows ruleset makes turning it off safe"
      : !approval && !locked ? "OFF without the workflows ruleset: an agent branch could edit a workflow and run it. Turn it on"
      : approval ? "ON: approve Copilot's runs after checking the diff (no workflows ruleset here)" : "",
    link: "settings/copilot",
    confirmable: Boolean(approval && locked),
  });
  for (const c of checks) {
    c.confirmable ??= CONFIRMABLE.includes(c.name) && c.ok === false;
    if (c.ok === false && c.confirmable && confirmed.has(c.name)) Object.assign(c, { ok: true, confirmed: true, detail: "confirmed by hand" });
  }
  for (const s of MANUAL_STEPS) {
    if (s.when && !s.when({ review, project })) continue;
    const done = known ? confirmed.has(s.name) : null;
    checks.push({ name: s.name, text: s.text, ok: done, manual: true, confirmed: Boolean(done), link: typeof s.link === "function" ? s.link({ project }) : s.link });
  }
  return checks;
}

// While the tabs are locked only these run: setting up foundations, and the
// header's dispatch and re-run. Nothing new is filed or moved.
export const SETUP_ACTIONS = ["foundations", "confirm-setup", "dispatch", "rerun-run"];

// Why an action is refused, or null when it is allowed.
export function lockReason(foundations, action) {
  if (foundations?.tabsLocked && !SETUP_ACTIONS.includes(action) && !(foundations.locked && LOCKED_ACTIONS.includes(action))) return foundations.tabsReason;
  if (!foundations?.locked || !LOCKED_ACTIONS.includes(action)) return null;
  const list = foundations.missing.map((m) => `\`${m}\``).join(", ");
  return `Foundations first: missing ${list}. Set them up in the cockpit's Foundations lens, or set \`FACTORY_FOUNDATIONS=off\`.`;
}

// The tab the cockpit opens on: Foundations while the other tabs are locked;
// otherwise an explicit tab wins; otherwise Foundations when a required item is
// missing (whatever FACTORY_FOUNDATIONS says), else Your move.
export function landingTab(foundations, explicit) {
  if (foundations?.tabsLocked) return "foundations";
  if (explicit) return explicit;
  return foundations?.missing?.length || foundations?.items?.some((i) => i.name === "setup" && !i.done) ? "foundations" : "move";
}

const APP_FILES = ["ARCHITECTURE.md", "PRODUCT.md", "DESIGN.md"];
const ONE_WAY = ["constitution", "stack"];
const PRESETS_DIR = ".github/factory/presets";

// The prompt the Apply and Redo buttons send to the Copilot CLI session. choice
// is a preset or profile id ("" when the item has none); manifest is the
// preset's parsed JSON ({ files, architecture, invariantsTest }) when the repo
// has one. Nothing here runs anything: the agent does the work, and asks first.
export function foundationsPrompt(repo, item, choice, mode, manifest = null, checks = []) {
  if (item === "setup") return setupPrompt(repo, checks);
  if (item === "sample") return samplePrompt(repo, choice);
  const found = FOUNDATIONS.find((f) => f.name === item);
  const files = found ? found.files : item === "stack" ? ["stack.json"] : [item];
  const redo = mode === "redo";
  const lines = [`${redo ? "Redo" : "Set up"} the "${item}" foundation of ${repo}: ${files.join(", ")}.`];
  if (choice && item === "stack") {
    const list = manifest ? [...(manifest.files || []), manifest.architecture, manifest.invariantsTest].filter(Boolean) : [];
    lines.push(
      `Chosen preset: ${choice}, in the folder ${PRESETS_DIR}/${choice}/ with its manifest ${PRESETS_DIR}/${choice}/manifest.json.`,
      list.length ? `The manifest names these files: ${list.join(", ")}. Cover every one.` : "Read the manifest for its files, architecture and invariantsTest, and cover every one.",
    );
  } else if (choice) {
    lines.push(`Chosen profile: ${choice}, the file ${PRESETS_DIR}/constitution/${choice}.md.`);
  } else {
    lines.push(`There is nothing to pick from${item === "stack" ? " (no presets in this repo)" : ""}: interview me, one question at a time with the ask_user tool, and write ${files.join(", ")} from my answers.`);
  }
  if (files.some((f) => APP_FILES.includes(f))) {
    lines.push("For these files, use the to-spec, grilling and domain-modeling skills in .github/skills/ (read them first).");
  }
  if (item === "deployment") lines.push("Use the `deployment-decision` skill to run the deployment-decision interview for this repository. Record the result as one accepted ADR linked from ARCHITECTURE.md and open one pull request.");
  lines.push(
    redo
      ? "Read the current files and update them in place, keeping this repo's own decisions. Do not re-render them from the preset."
      : "Render and adjust the files for this repo.",
  );
  if (item === "stack") lines.push(`Write .github/factory/stack.json from the manifest, with "preset": "${choice}".`);
  lines.push(
    `Work on branch foundations/${item}. Open one pull request into the default branch, with a body written with the pr skill and \`**Door:** ${ONE_WAY.includes(item) ? "one-way" : "two-way"}\`.`,
    "Ask me before every push.",
  );
  return lines.join("\n");
}

// Connect the factory: scripts/setup-repo.sh, run by the agent with the person
// watching. Tokens never pass through the chat: the cockpit's password field
// stores them.
function setupPrompt(repo, checks) {
  const host = process.env.GH_HOST || "github.com";
  const url = (c) => (c.link?.startsWith("http") ? c.link : `https://${host}/${repo}/${c.link}`);
  const gaps = checks.filter((c) => c.ok === false && !c.manual).map((c) => c.text + (c.detail ? ` (${c.detail})` : ""));
  const line = (c) => `${c.name}: ${c.text}${c.link ? `, at ${url(c)}` : ""}`;
  const manual = checks.filter((c) => c.ok === false && c.manual).map(line);
  const exceptions = checks.filter((c) => c.ok === false && c.confirmable && !c.manual).map(line);
  return [
    `Connect ${repo} to the software factory with scripts/setup-repo.sh --repo ${repo}. Read the script's header and the "Setup" section of docs/factory.md first.`,
    `Every command I have to run myself (login, manual steps) goes in its own fenced code block, complete and ready to copy and paste: ${repo} and every value you know filled in. Before each block, one line on what it does.`,
    `The script needs a gh login with admin rights on ${repo}. Check \`gh api repos/${repo} -q .permissions.admin\` first. In a Codespace (CODESPACES=true) gh uses the Codespace's GITHUB_TOKEN, which cannot set variables, secrets or environments: tell me to run \`unset GITHUB_TOKEN; gh auth login -h ${host} -s repo,workflow\` in a terminal myself, then run every gh command and the script with \`env -u GITHUB_TOKEN -u GH_TOKEN\`.`,
    gaps.length ? `The cockpit found these missing: ${gaps.join("; ")}.` : "The cockpit could not read every setting (no admin rights?): check them as you go.",
    `Tell me in a few lines what the script changes, then ask me for every option in one ask_user form: run it now (yes/no); --owner (my handle for CODEOWNERS, a local edit to commit through a pull request); --project TITLE or none (needs \`gh auth refresh -s project\`); --admin-bypass (default yes when \`gh api repos/${repo} -q .owner.type\` is User and I am the only collaborator, since a sole code owner cannot approve their own pull request; else no); --auto-merge-integration on|off (default off). Say in each field's description what it does.`,
    "If the rulesets cannot be applied (a private repository on a free plan), stop and offer, with ask_user, to re-run with --no-ruleset, saying what that gives up.",
    `If GitHub Actions are off, ask me before turning them on with \`gh api -X PUT repos/${repo}/actions/permissions -F enabled=true\`.`,
    "Never ask me for a token, and never put one in a command. When GH_AW_AGENT_TOKEN (or, for a user-owned board, FACTORY_PROJECT_TOKEN) is missing after the script has created the copilot-agent environment, explain the token it needs (docs/factory.md, \"The agent token\": where to create it and which permissions) and tell me to paste it into the password field of the \"Connect the factory\" row in the cockpit's Foundations tab: the cockpit hands it to gh secret set, so it never reaches this chat. Wait for me to say it is done.",
    manual.length || exceptions.length
      ? `After the script: ${manual.length ? `GitHub cannot report these, so I confirm them: ${manual.join("; ")}. ` : ""}${exceptions.length ? `These may have a legitimate exception; re-check each and ask only if it still fails: ${exceptions.join("; ")}. ` : ""}For each, tell me what to set and the page, then ask me with ask_user whether it is done (yes / not yet / skip on purpose). Record every yes or skip with \`gh variable list --repo ${repo} --json name,value -q '.[] | select(.name=="FACTORY_SETUP_CONFIRMED") | .value'\` then \`gh variable set FACTORY_SETUP_CONFIRMED --repo ${repo} --body "<the existing names plus this one, comma-separated>"\`. The cockpit's Confirm buttons write the same variable.`
      : "",
    "End with what is still open, if anything, and remind me that the cockpit's other tabs unlock once every Connect the factory check is green.",
  ].filter(Boolean).join("\n");
}

// Start from a sample: its app/ folder copied to the root through a pull request.
function samplePrompt(repo, choice) {
  const dir = `.github/factory/samples/${choice || "todo"}`;
  return [
    `Start ${repo} from the factory's sample in ${dir}/: read its README.md first.`,
    `On branch foundations/sample, copy the contents of ${dir}/app/ to the repository root without overwriting any existing file (stop and tell me if one exists), run its tests, and open one pull request into the default branch, with a body written with the pr skill and \`**Door:** two-way\`.`,
    "Ask me before the push.",
    `After the pull request, ask me with the ask_user tool whether to also file the sample's issues with ${dir}/create-issues.sh (it lists them with --dry-run first).`,
  ].join("\n");
}
