// Extension: factory-cockpit
// A Copilot CLI canvas over the software factory: the decisions waiting for you,
// and each piece of work as one thread from idea to merge (threads.mjs).
// Buttons map to the factory's own primitives (labels, /spec comments,
// workflow runs) through the signed-in `gh` user. "Grill here" is the only
// place grilling happens: it runs the grill-with-docs skill (in a new session
// where the host can create one, see sessions.mjs) and posts the outcome to
// the issue, then sizes it as a task, a feature (/spec) or an epic (child
// issues). The idea box files new issues.
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { joinSession, createCanvas, CanvasError } from "@microsoft/copilot-sdk/extension";
import { ACTIONS, cloudTicketsInFlight, detectRepo, gh, lastUpdate, loadState, presetManifest, setAgentSecret, setConfirmed } from "./github.mjs";
import { mapCodebasePrompt } from "./codebase.mjs";
import { CONFIRMABLE, foundationsPrompt, landingTab, lockReason } from "./foundations.mjs";
import { threadsOf } from "./threads.mjs";
import { startSession } from "./sessions.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");
const instances = new Map();
// Read with the modules, not per open: after a `git pull` a running extension
// would otherwise serve the new page against its old /api/state.
const html = await readFile(join(here, "ui.html"), "utf8");

// The focus (epic, person) each repo was last viewed with. Outside the page,
// whose origin changes with the port on every open.
const SCOPES = join(homedir(), ".copilot", "factory-cockpit-scope.json");
const readScopes = () => readFile(SCOPES, "utf8").then(JSON.parse).catch(() => ({}));
async function saveScope(repo, { epic, person }) {
  const scope = { epic: Number.isInteger(epic) && epic > 0 ? epic : null, person: typeof person === "string" && /^[\w-]{1,39}$/.test(person) ? person : null };
  const all = await readScopes();
  all[repo] = scope;
  await mkdir(dirname(SCOPES), { recursive: true });
  await writeFile(SCOPES, JSON.stringify(all, null, 2));
  return scope;
}

// Actions the agent may trigger. Gate actions (approving a spec, starting an
// agent, approving a PR) stay with the human clicking in the canvas.
// Secrets the cockpit's password fields may set, in the copilot-agent environment.
const AGENT_SECRETS = ["GH_AW_AGENT_TOKEN", "FACTORY_PROJECT_TOKEN"];
const AGENT_ACTIONS = ["spec", "retriage", "retriage-failed", "rerun-run", "gate-pr", "dispatch"];

// Grilling can stall on a question words cannot settle (how a state model
// behaves, what a page should look like): offer a throwaway prototype then.
function prototypeLine(repo, number) {
  return `When a question about a state model or a UI cannot be settled in words, offer a throwaway prototype with the prototype skill at ${join(repoRoot, ".github/skills/prototype/SKILL.md")} and build it only if I agree. We are before the spec, so do not fold anything into the real code: put the verdict (and any snippet that pins the decision, such as a reducer or a type) in the summary, and offer to push the prototype to a branch named prototype/issue-${number || "<issue>"}-<slug> in ${repo}, linked from the summary, asking before the push. Never leave prototype files in the working tree on the default branch.`;
}

function grillPrompt(repo, number) {
  const skill = join(repoRoot, ".github/skills/grill-with-docs/SKILL.md");
  return [
    `Grill me about issue #${number} in ${repo}, using the grill-with-docs skill at ${skill} (read it and the files it references first).`,
    `Start by reading the issue and its comments with \`gh issue view ${number} --repo ${repo} --comments\`, including triage's questions, the reporter's answers and any earlier grilling summary, and the code it touches.`,
    "Ask one question at a time with your recommended answer, using the ask_user tool, and keep going until we have a shared understanding.",
    prototypeLine(repo, number),
    `When we are done, post one comment on the issue with \`gh issue comment ${number} --repo ${repo} --body-file -\` titled "## Grilling summary (local session)": the decisions with their reasons, the resolved terms, and anything still open.`,
    "If a term or decision belongs in GLOSSARY.md or docs/adr/, list it in the comment; do not commit files.",
    sizePrompt(repo, number),
  ].join("\n");
}

const LEAVE_TRIAGE = "needs-triage,triage:agent,triage:grill,triage:spec";

// The grilling decides how big the work is; the human only confirms it.
function sizePrompt(repo, number) {
  return [
    "Finally, propose the size of the work with your reason, and ask me to confirm it with the ask_user tool:",
    `- Task (small and clear): put an agent brief on the issue (what to change, a "## Acceptance criteria" section of "- [ ]" items a user can observe, how to verify; the factory refuses a ticket without that section) with \`gh issue comment ${number} --repo ${repo} --body-file -\`, then ask me whether to approve it for the agent (\`gh issue edit ${number} --repo ${repo} --add-label ready-for-agent --remove-label ${LEAVE_TRIAGE}\`).`,
    `- Feature (one coherent change): ask me whether to comment /spec on the issue (\`gh issue comment ${number} --repo ${repo} --body /spec && gh issue edit ${number} --repo ${repo} --remove-label ${LEAVE_TRIAGE}\`) to have the factory write the spec.`,
    `- Epic (several features): propose the list of features and let me edit it. For each one, create a child issue with \`gh issue create --repo ${repo} --title "<feature title>" --label needs-triage --body-file -\` holding that feature's slice of the grilling summary and "Part of #${number}", then link it as a sub-issue: \`gh api -X POST repos/${repo}/issues/${number}/sub_issues -F sub_issue_id=$(gh api repos/${repo}/issues/<child> --jq .id)\`. Then \`gh issue edit ${number} --repo ${repo} --add-label epic --remove-label needs-triage\`. Never comment /spec on the epic itself; each child gets grilled or /spec'd later.`,
  ].join("\n");
}

// The idea box: the first line is the title, the whole text the body.
async function createIssue(repo, text) {
  const idea = String(text ?? "").trim();
  if (!idea) throw new CanvasError("bad_input", "Write the idea first");
  const first = idea.split("\n")[0].trim();
  const title = first.length > 80 ? `${first.slice(0, 79).trimEnd()}…` : first;
  const file = () => gh(["issue", "create", "--repo", repo, "--title", title, "--body", idea, "--label", "needs-triage"]);
  // Before setup-repo.sh has run the label does not exist yet: create it, so the first idea is not lost.
  const url = (await file().catch(async (e) => {
    if (!/'needs-triage' not found/.test(e.stderr || e.message)) throw e;
    await gh(["label", "create", "needs-triage", "--repo", repo, "--color", "ededed", "--description", "A maintainer needs to evaluate this", "--force"]);
    return file();
  })).trim();
  return Number(url.split("/").pop());
}

// Architecture review: the improve-codebase-architecture skill, in this
// session (its report and grilling need a human), either from scratch or from
// the candidates the weekly architecture scout posted on an issue.
function architecturePrompt(repo, number) {
  const skills = join(repoRoot, ".github/skills");
  return [
    `Run an architecture review of ${repo} (checked out at ${repoRoot}) with the improve-codebase-architecture skill at ${skills}/improve-codebase-architecture/SKILL.md (read it, its HTML-REPORT.md, and the codebase-design, grilling and domain-modeling skills it calls, first).`,
    number > 0
      ? `Start from the candidates the architecture scout posted on issue #${number} (\`gh issue view ${number} --repo ${repo} --comments\`): check them against the current code, drop any that no longer hold, then write the HTML report and open it in the browser.`
      : "Write the HTML report and open it in the browser.",
    "Then ask me which candidate to explore, with the ask_user tool, and grill me through it one question at a time.",
    prototypeLine(repo, number),
    `When we settle on a deepening, file it as an issue with \`gh issue create --repo ${repo} --title "<refactor title>" --label refactor --body-file -\`: the problem, the deepened module and its seam, what tests change, and a "## Grilling summary (local session)" with the decisions and their reasons${number > 0 ? `, linking back to #${number}` : ""}. Then ask me whether to comment /spec on it so the factory writes the spec.`,
    "GLOSSARY.md and ADR changes the skill makes stay uncommitted: show me the diff and ask before committing or pushing anything.",
  ].join("\n");
}

function buildPrompt(repo, number) {
  const skills = join(repoRoot, ".github/skills");
  return [
    `Build the approved spec #${number} in ${repo} with the implement-spec skill at ${skills}/implement-spec/SKILL.md (read it, and the implement, tdd, code-review and pr skills it relies on, first). The issue tracker conventions are in ${join(repoRoot, "docs/agents/issue-tracker.md")}.`,
    `The spec is the issue's ## Spec section; its tickets are its sub-issues with blocked-by edges (\`gh api repos/${repo}/issues/${number}/sub_issues\`). The spec is labelled lane:local, so the factory's dispatcher will not hand these tickets to the cloud agent; skip any ticket that is already closed or labelled status:in-progress.`,
    `Use \`local/spec-${number}\` as the integration branch (factory/** is protected and only takes pull requests). Create it from \`factory/spec-${number}\` if that branch exists, since it may hold tickets the cloud agent already merged, otherwise from the default branch. Give each ticket its own worktree and branch, as the skill says.`,
    `Open the draft pull request from local/spec-${number} into the default branch, titled "Spec #${number}: <spec title>", with a body written with the pr skill that starts with "Closes #${number}" and one "Closes #<ticket>" line per ticket, and fill Merge Danger honestly (\`**Door:** one-way\` or \`**Door:** two-way\`).`,
    `Before marking the pull request ready, merge the latest origin/factory/spec-${number} (if it exists) into local/spec-${number} again, so nothing the cloud agent merged there is left behind.`,
    "Ask me before every push. When everything is merged into the integration branch and reviewed, mark the pull request ready: the risk gate treats local/spec-* pull requests as high risk, so a human approves it.",
  ].join("\n");
}

async function stateFor(entry, force = false) {
  if (!force && entry.cache && Date.now() - entry.cache.at < 10_000) return entry.cache.data;
  let data;
  try {
    data = await loadState(entry.repo);
  } catch (e) {
    data = { repo: entry.repo, error: `Could not read ${entry.repo}: ${e.stderr || e.message}` };
  }
  entry.cache = { at: Date.now(), data };
  return data;
}

function push(entry, msg) {
  for (const res of entry.clients) res.write(`data: ${JSON.stringify(msg)}\n\n`);
}

async function perform(entry, action, number, text, extra = {}) {
  const reason = lockReason((await stateFor(entry)).foundations, action);
  if (reason) throw new CanvasError("locked", reason);
  if (action === "foundations") {
    const { item, choice = "", mode } = extra;
    const state = await stateFor(entry);
    if (!state.foundations?.items.some((i) => i.name === item && i.applies)) throw new CanvasError("bad_input", `Unknown foundations item ${item}`);
    if (!["apply", "redo"].includes(mode)) throw new CanvasError("bad_input", "Mode is apply or redo");
    if (item === "map-codebase") {
      const found = state.foundations.items.find((i) => i.name === item);
      if (found.failed) throw new CanvasError("unavailable", "Code detection failed: the repository's files could not be read. Try again after the next refresh.");
      return `Map codebase ${await startSession(session, "Map codebase", mapCodebasePrompt(entry.repo, found, found.existing))}`;
    }
    const manifest = choice && item === "stack" ? await presetManifest(entry.repo, choice) : null;
    const checks = state.foundations.items.find((i) => i.name === item).checks;
    await session.send({ prompt: foundationsPrompt(entry.repo, item, String(choice), mode, manifest, checks) });
    return `Sent the ${mode} prompt for ${item} to the Copilot CLI chat`;
  }
  if (action === "confirm-setup") {
    const { item, mode } = extra;
    if (!CONFIRMABLE.includes(item)) throw new CanvasError("bad_input", `${item} cannot be confirmed by hand`);
    await setConfirmed(entry.repo, item, mode !== "undo");
    entry.cache = null;
    return mode === "undo" ? `${item}: confirmation removed` : `${item}: confirmed`;
  }
  if (action === "capture" || action === "grill-new") {
    const n = await createIssue(entry.repo, text);
    entry.cache = null;
    if (action === "capture") return `Filed #${n}; triage picks it up`;
    return `Filed #${n}; grilling it ${await startSession(session, `Grill #${n}`, grillPrompt(entry.repo, n))}`;
  }
  if (action === "grill-local") {
    return `Grilling #${number} ${await startSession(session, `Grill #${number}`, grillPrompt(entry.repo, number))}`;
  }
  if (action === "architecture-local") {
    const n = number > 0 ? number : 0;
    const where = await startSession(session, n ? `Architecture #${n}` : "Architecture review", architecturePrompt(entry.repo, n));
    return n ? `Architecture review of #${n} ${where}` : `Architecture review ${where}`;
  }
  if (action === "build-local") {
    if (!(Number.isInteger(number) && number > 0)) throw new CanvasError("bad_input", "A spec number is required");
    const busy = await cloudTicketsInFlight(entry.repo, number);
    if (busy.length) {
      throw new CanvasError(
        "busy",
        `The cloud agent is still working on ${busy.map((n) => `#${n}`).join(", ")}; build locally after those pull requests merge or close.`,
      );
    }
    await ACTIONS["lane-local"](entry.repo, number);
    entry.cache = null;
    await session.send({ prompt: buildPrompt(entry.repo, number) });
    return `Spec #${number} is now lane:local; building it in the Copilot CLI chat`;
  }
  const fn = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : undefined;
  if (!fn) throw new CanvasError("unknown_action", `Unknown action ${action}`);
  if (action !== "dispatch" && !(Number.isInteger(number) && number > 0)) throw new CanvasError("bad_input", "An issue or PR number is required");
  await fn(entry.repo, number);
  entry.cache = null;
  if (action === "dispatch") return "Dispatcher started";
  if (action === "rerun-run") return `Re-running workflow run ${number}`;
  if (action === "approve-agent") return `#${number} is approved for the agent; the dispatcher picks it up`;
  if (action === "retry-agent") return `#${number} is ready for the agent again; the dispatcher picks it up`;
  return `${action} done on #${number}`;
}

// Well above the idea box's 8,000 characters once JSON-escaped; an oversized
// body is drained and answered, not cut off, so the panel can show why.
function readBody(req) {
  return new Promise((ok, fail) => {
    let s = "";
    req.on("data", (c) => {
      if (s.length <= 64_000) s += c;
    });
    req.on("end", () => (s.length > 64_000 ? fail(new CanvasError("too_large", "The request is too large")) : ok(s)));
    req.on("error", fail);
  });
}

async function startServer(entry) {
  const prefix = `/${entry.secret}`;
  const server = createServer(async (req, res) => {
    const send = (code, body, type = "application/json") => {
      res.writeHead(code, { "content-type": `${type}; charset=utf-8`, "cache-control": "no-store" });
      res.end(type === "application/json" ? JSON.stringify(body) : body);
    };
    // The random path segment keeps other local pages and sites from driving the cockpit.
    if (!req.url.startsWith(prefix)) return send(404, { message: "not found" });
    const [path, query] = (req.url.slice(prefix.length) || "/").split("?");
    try {
      if (req.method === "GET" && path === "/") return send(200, html, "text/html");
      if (req.method === "GET" && path === "/api/state") {
        // The refresh button and a moved pulse ask for fresh data; pushes and the minute poll take the 10 s cache.
        const data = await stateFor(entry, query === "fresh=1");
        return send(200, { ...data, ...(data.error ? {} : threadsOf(data)), landing: landingTab(data.foundations, entry.tab), viewer: entry.viewer, scope: (await readScopes())[entry.repo] || null });
      }
      if (req.method === "GET" && path === "/api/pulse") return send(200, { at: await lastUpdate(entry.repo) });
      if (req.method === "POST" && path === "/api/scope") {
        if (req.headers["content-type"] !== "application/json") return send(415, { message: "JSON only" });
        return send(200, await saveScope(entry.repo, JSON.parse(await readBody(req))));
      }
      if (req.method === "GET" && path === "/api/events") {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
        res.write(": ok\n\n");
        entry.clients.add(res);
        req.on("close", () => entry.clients.delete(res));
        return;
      }
      // Only the panel posts here, never the agent: the token skips the chat.
      if (req.method === "POST" && path === "/api/secret") {
        if (req.headers["content-type"] !== "application/json") return send(415, { message: "JSON only" });
        const { name, value } = JSON.parse(await readBody(req));
        if (!AGENT_SECRETS.includes(name)) throw new CanvasError("bad_input", `${name} is not a factory secret`);
        if (typeof value !== "string" || !/^\S{1,4096}$/.test(value)) throw new CanvasError("bad_input", "Paste the token alone: no spaces or line breaks");
        await setAgentSecret(entry.repo, name, value);
        entry.cache = null;
        return send(200, { message: `${name} stored in the copilot-agent environment` });
      }
      if (req.method === "POST" && path === "/api/action") {
        if (req.headers["content-type"] !== "application/json") return send(415, { message: "JSON only" });
        const { action, number, text, item, choice, mode } = JSON.parse(await readBody(req));
        return send(200, { message: await perform(entry, action, Number(number), text, { item, choice, mode }) });
      }
      send(404, { message: "not found" });
    } catch (e) {
      send(e instanceof CanvasError ? 400 : 500, { message: e.stderr?.trim() || e.message });
    }
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return { server, url: `http://127.0.0.1:${server.address().port}${prefix}/` };
}

const instanceOf = (ctx) => {
  const entry = instances.get(ctx.instanceId);
  if (!entry) throw new CanvasError("not_open", "Open the cockpit first");
  return entry;
};

function summary(state) {
  if (state.error) return state;
  const { threads, move, epics } = threadsOf(state);
  const line = (t) => ({ number: t.number, title: t.title, kind: t.kind, step: t.step, stage: t.stage, owner: t.owner, epic: t.epic });
  return {
    repo: state.repo,
    yourMove: move,
    inFlight: threads.filter((t) => t.step !== "done").map((t) => ({
      ...line(t),
      tickets: t.tickets.map((x) => `#${x.number} ${x.state === "open" ? x.stage : "closed"}${x.blockedBy ? ` blocked by ${x.blockedBy}` : ""}${x.pulls.map((p) => ` PR #${p.number} ${p.state}`).join("")}`),
      pulls: t.pulls.map((p) => ({ number: p.number, state: p.state, base: p.base, risk: p.risk, gate: p.gate, gateText: p.gateText, draft: p.draft })),
    })),
    shipped: threads.filter((t) => t.step === "done").map((t) => `#${t.number} ${t.title} (${t.reason || "closed"})`),
    epics,
    foundations: state.foundations && {
      on: state.foundations.on,
      locked: state.foundations.locked,
      reason: lockReason(state.foundations, "spec"),
      tabsLocked: state.foundations.tabsLocked,
      tabsReason: state.foundations.tabsReason,
      missing: state.foundations.missing,
      items: state.foundations.items,
    },
    failedRuns: (state.failedRuns || []).map((r) => ({ id: r.id, workflow: r.workflow, title: r.title, conclusion: r.conclusion, url: r.url })),
  };
}

const LENSES = ["move", "flight", "shipped", "foundations"];

const session = await joinSession({
  canvases: {
    definitions: [
      createCanvas({
        id: "factory-cockpit",
        displayName: "Factory cockpit",
        description: "Software factory dashboard: the decisions waiting for you, and each task or feature followed as one thread from idea to merge, with tickets, blockers, pull requests and their risk for a GitHub repository.",
        inputSchema: {
          type: "object",
          properties: {
            repo: { type: "string", description: "OWNER/REPO; defaults to the repository this extension lives in" },
            tab: { type: "string", enum: LENSES },
          },
        },
        actions: [
          {
            name: "get_state",
            description:
              "Return the factory state as the cockpit shows it: yourMove (decisions waiting for a person, oldest first: an issue stage, a PR gate or a failed run, each with its thread), inFlight threads (one per task or feature, with its step idea|shape|build|ship, owner, tickets and pull requests), recently shipped threads, epics, foundations and failed runs.",
            handler: async (ctx) => summary(await stateFor(instanceOf(ctx), true)),
          },
          {
            name: "show",
            description:
              "Switch the cockpit to a lens (move: your decisions, flight: work in progress, shipped, foundations) or open one thread by its issue or pull request number, then refresh it.",
            inputSchema: {
              type: "object",
              properties: {
                lens: { type: "string", enum: LENSES },
                thread: { type: "integer", description: "An issue or pull request number; opens the thread it belongs to" },
              },
            },
            handler: async (ctx) => {
              const entry = instanceOf(ctx);
              entry.cache = null;
              const { lens, thread } = ctx.input || {};
              push(entry, { lens, thread, refresh: true });
              return { ok: true };
            },
          },
          {
            name: "run",
            description: `Run a non-gate factory action: ${AGENT_ACTIONS.join(", ")}. Approving specs, starting the agent and approving PRs are left to the human in the canvas.`,
            inputSchema: {
              type: "object",
              properties: { action: { type: "string", enum: AGENT_ACTIONS }, number: { type: "integer" } },
              required: ["action"],
            },
            handler: async (ctx) => {
              const entry = instanceOf(ctx);
              const { action, number } = ctx.input || {};
              if (!AGENT_ACTIONS.includes(action)) throw new CanvasError("forbidden", `${action} is a human gate; click it in the cockpit`);
              const message = await perform(entry, action, Number(number));
              push(entry, { refresh: true });
              return { message };
            },
          },
        ],
        open: async (ctx) => {
          let entry = instances.get(ctx.instanceId);
          if (!entry) {
            const repo = ctx.input?.repo || (await detectRepo(repoRoot).catch(() => detectRepo(process.cwd())));
            entry = { repo, secret: randomBytes(16).toString("hex"), clients: new Set(), cache: null };
            entry.viewer = (await gh(["api", "user", "--jq", ".login"]).catch(() => "")).trim() || null;
            Object.assign(entry, await startServer(entry));
            instances.set(ctx.instanceId, entry);
          }
          if (ctx.input?.tab) {
            entry.tab = ctx.input.tab;
            push(entry, { lens: ctx.input.tab });
          }
          return { title: `Factory cockpit: ${entry.repo}`, url: entry.url };
        },
        onClose: async (ctx) => {
          const entry = instances.get(ctx.instanceId);
          if (!entry) return;
          instances.delete(ctx.instanceId);
          for (const res of entry.clients) res.end();
          await new Promise((ok) => entry.server.close(() => ok()));
        },
      }),
    ],
  },
});
