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
// (labels, environment, secrets, actions; each null when unreadable) }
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
  for (const i of items) {
    const pr = (facts.pulls || []).find((p) => p.head.startsWith("foundations/") && slug(p.head.slice(12)) === slug(i.name));
    i.pr = pr ? { number: pr.number, url: pr.url } : null;
  }
  const locked = on && missing.length > 0;
  const foundations = { on, locked, missing, items };
  foundations.reasons = Object.fromEntries(LOCKED_ACTIONS.map((a) => [a, lockReason(foundations, a)]).filter(([, r]) => r));
  return foundations;
}

// A sample of what setup-repo.sh creates: the labels the cockpit and the
// dispatcher write first, and a variable it always sets.
const SETUP_LABELS = ["needs-triage", "ready-for-agent", "status:in-progress", "spec:approved", "risk:low", "risk:high"];
function setupChecks({ labels, environment, secrets, actions }, vars) {
  const missing = labels && SETUP_LABELS.filter((l) => !labels.includes(l));
  return [
    { name: "labels", text: "Factory labels", ok: missing ? !missing.length : null, detail: missing?.length ? `missing ${missing.join(", ")}` : "" },
    { name: "variables", text: "Factory variables", ok: Array.isArray(vars) ? vars.some((v) => v.name === "FACTORY_MAX_ACTIVE") : null },
    { name: "environment", text: "copilot-agent environment", ok: environment ?? null },
    { name: "token", text: "Agent token (GH_AW_AGENT_TOKEN)", ok: secrets ? secrets.includes("GH_AW_AGENT_TOKEN") : environment === false ? false : null },
    { name: "actions", text: "GitHub Actions on", ok: actions ?? null },
  ];
}

// Why an action is refused, or null when it is allowed.
export function lockReason(foundations, action) {
  if (!foundations?.locked || !LOCKED_ACTIONS.includes(action)) return null;
  const list = foundations.missing.map((m) => `\`${m}\``).join(", ");
  return `Foundations first: missing ${list}. Set them up in the cockpit's Foundations lens, or set \`FACTORY_FOUNDATIONS=off\`.`;
}

// The tab the cockpit opens on: an explicit tab wins; otherwise Foundations when
// a required item is missing (whatever FACTORY_FOUNDATIONS says), else Your move.
export function landingTab(foundations, explicit) {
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
// watching. Tokens never pass through the chat.
function setupPrompt(repo, checks) {
  const gaps = checks.filter((c) => c.ok === false).map((c) => c.text + (c.detail ? ` (${c.detail})` : ""));
  return [
    `Connect ${repo} to the software factory with scripts/setup-repo.sh --repo ${repo}. Read the script's header and the "Setup" section of docs/factory.md first.`,
    `Every command I have to run myself (login, tokens, manual steps) goes in its own fenced code block, complete and ready to copy and paste: ${repo} and every value you know filled in, no placeholders except a secret gh asks me for. Before each block, one line on what it does and where I get what it asks for.`,
    `The script needs a gh login with admin rights on ${repo}. Check \`gh api repos/${repo} -q .permissions.admin\` first. In a Codespace (CODESPACES=true) gh uses the Codespace's GITHUB_TOKEN, which cannot set variables, secrets or environments: tell me to run \`unset GITHUB_TOKEN; gh auth login -h github.com -s repo,workflow\` in a terminal myself, then run every gh command and the script with \`env -u GITHUB_TOKEN -u GH_TOKEN\`.`,
    gaps.length ? `The cockpit found these missing: ${gaps.join("; ")}.` : "The cockpit could not read every setting (no admin rights?): check them as you go.",
    "Tell me in a few lines what the script changes, then ask me, with the ask_user tool, whether to run it and with which options: --owner (my handle for CODEOWNERS, a local edit to commit through a pull request) and --project (needs `gh auth refresh -s project`).",
    "Never ask me to paste a token into the chat. When GH_AW_AGENT_TOKEN is missing after the script has created the copilot-agent environment, explain the token it needs (docs/factory.md, \"The agent token\") and tell me to run `gh secret set GH_AW_AGENT_TOKEN --repo " + repo + " --env copilot-agent` myself in a terminal: gh asks for the value.",
    "If the rulesets cannot be applied (a private repository on a free plan), stop and offer to re-run with --no-ruleset, saying what that gives up.",
    `If GitHub Actions are off, ask me before turning them on with \`gh api -X PUT repos/${repo}/actions/permissions -F enabled=true\`.`,
    "End with the manual steps the script cannot do (docs/factory.md Setup, steps 4 to 6) as a checklist: a command block for each step that has one, the exact settings page URL for each step that does not.",
  ].join("\n");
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
