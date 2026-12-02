# Software factory (advanced)

Issues become specs, specs become tickets, tickets become small pull requests
that the Copilot cloud agent writes and the factory merges on its own when
they are low risk. Humans decide **what** gets built (spec approval) and look
at **risky** changes; they no longer review every diff.

Everything runs on GitHub primitives: gh-aw agentic workflows, native
sub-issues and blocked-by dependencies, the Copilot cloud agent, Copilot code
review (with a repository skill), rulesets, environments, Codespaces and a
Project board. Two deterministic
workflows (`dispatch.yml`, which also syncs the board and sends the alerts, and
`risk-gate.yml`) do the bookkeeping without a model.

```text
issue opened
  v
triage.md ........ category + state labels, agent brief or questions (triage skill)
  |
  |-- small and clear -> ready-for-agent (maintainer, or dispatch after 3 h) -.
  |                                                                            |
  |-- big or vague:                                                            |
  |   grill ........ cockpit "Grill here": live interview (grill-with-docs)    |
  |   /spec ........ ## Spec appended to the issue, label spec (to-spec skill) |
  |   HUMAN GATE: maintainer adds spec:approved                                |
  |   plan.md ...... sub-issues with blocked-by edges, ready-for-agent         |
  |                  (to-tickets skill), then tickets:ready on the spec        |
  |                  no ticket starts before the whole breakdown exists        |
  v                                                                            v
dispatch.yml ..... assigns unblocked tickets to the cloud agent (max 10 at a time)
                   base = factory/spec-N for spec tickets, else the default branch
  v
cloud agent ...... draft PR: factory-implementer agent, implement + tdd skills
                   (diagnosing-bugs first on bugs),
                   PR body by the pr skill (diagram, before/after evidence,
                   Merge Danger door + blast radius), "Fixes #n"
  v
risk-gate.yml .... marks it ready, labels risk:low / risk:high,
                   publishes the factory/risk-gate status
  |
  |   A ticket PR into factory/spec-N gets the automated checks only (test,
  |   tests-bite, CodeQL); the reviews below run once, on the integration PR,
  |   and on ticket PRs straight into main
  |
Copilot code review  [Standards] comments (code-review skill)
acceptance.md .... once CI passes: Opus reads the code against the ticket's acceptance
                   criteria and spec, as a user would; [Acceptance] comments + acceptance check
  |-- findings + new CodeQL alerts -> dispatch.yml asks @copilot to fix them
  |                (max 2 rounds; 1 round, checks and CodeQL only, on a ticket
  |                PR into factory/spec-N; then needs-human)
  |-- risk:low  + CI green + reviews passed + no blocking threads -> squash merge
  |-- risk:high into factory/spec-N for size or a one-way door only -> merges like
  |               low risk; the integration PR lists it for the human
  |-- risk:high -> gate comment with "Open in Codespace" (app running on the PR branch)
  |               HUMAN: approve (or add human-approved) -> merge
  v
dispatch.yml ..... closes the ticket, assigns the tickets it unblocked; when every
                   ticket of a spec is done, opens factory/spec-N -> main.
                   Before a ticket starts on factory/spec-N, a main -> factory/spec-N
                   PR the risk gate merges on its own, and agent PRs updated from their
                   base when it changed agent rules (AGENTS.md, .github/agents/, skills)
  v
integration PR ... integrate/spec-N -> main, fast-forwarded to factory/spec-N by the dispatcher.
                   Copilot code review + acceptance review of the whole spec; findings
                   become a fix ticket of the spec, built into factory/spec-N (max 2 rounds),
                   then it waits for a human (one review per feature, not per ticket)
```

## Human gates

| Gate | Who | How |
|---|---|---|
| Start work on a small ticket | write access | add `ready-for-agent` (the dispatcher ignores it from anyone else). On a `triage:agent` issue opened by someone with write access, the dispatcher adds it after `FACTORY_AUTO_READY_HOURS` (3) unless someone adds `hold` or removes `triage:agent`; issues from anyone else always wait for a maintainer |
| Approve a spec | admin / maintain | add `spec:approved` to the issue carrying `## Spec` |
| Risky pull request | write access | approve the current head, or add `human-approved` (it approves only the head it was added on) |
| Feature integration | write access | approve the `integrate/spec-N` pull request |
| Never merge automatically | anyone with triage | add `hold` |
| Review fix loop gave up | write access | resolve the threads on the `needs-human` PR, then approve |
| Release | `.github/workflows/release.yml`, `.github/factory/release.cjs` | When a spec's integration (or local-lane) PR merges into the default branch: creates the next `vX.Y.Z` tag and a GitHub Release with generated notes. Major for `door:one-way` or a `!` title, minor for `enhancement`, else patch. Plain code with the workflow token, no model; ticket PRs never tag; skipped while `FACTORY_PAUSED` is on |
| Build a spec yourself | write access | **Build here** in the cockpit (labels the spec `lane:local`) |

Runs never wait for a human: every stage reacts to an event (comment, label,
review) and exits, so the factory survives a weekend of nobody looking.

## Risk policy (`.github/factory/policy.cjs`)

A pull request is **low risk** when all of these hold:

- at most 300 changed lines and 12 files;
- it touches none of `.github/`, `.devcontainer/`, `scripts/`,
  `package.json` / `package-lock.json`, `AGENTS.md`, `ARCHITECTURE.md`,
  `CODING_STANDARDS.md`, `CONSTITUTION.md`,
  `docs/adr/` (renames count on both sides);
- it carries no `hold` or `needs-human` label;
- its description does not declare a one-way door (`**Door:** one-way` in the
  pr skill's Merge Danger section). The door can only raise the risk: a
  two-way door never makes a large or sensitive change low risk;
- its branch lives in this repository (not a fork);
- it is not a spec integration pull request (`FACTORY_AUTO_MERGE_INTEGRATION`)
  and not a locally built spec (`local/spec-*`, always high risk).

Everything else is **high risk**. A ticket PR into a spec branch that is high
risk only for its size, a one-way door or text agents read (agent prompts,
skills, rule files other than the constitution, ADRs: `DEFERRABLE` in
`policy.cjs`) still merges there on its own: the human who approves the
integration PR judges it, and that PR lists every one of them. Code that runs
(workflows, factory scripts, extensions, `scripts/`, `.devcontainer/`,
manifests, `CODEOWNERS`), the constitution, a `hold` or `needs-human` label,
or a fork keep it waiting for a human on the ticket: workflows changed on a
spec branch run from it on push, with the repository's secrets. A pull request also waits while the cloud
agent is working on it (between its `copilot_work_started` and
`copilot_work_finished` timeline events, or right after a fix request), and
while a review thread blocks: human threads until resolved, Copilot threads
until the code under them changes. Once Copilot has reviewed the new head, the
gate resolves its outdated threads (the rulesets require resolved threads; the
new review raises again what still applies). `[Acceptance]` threads block until
the acceptance check passes on the head; the gate then resolves them (the
review's own token cannot). A `CHANGES_REQUESTED` review from a human
fails the gate whatever the risk. A one-way door counts from the Merge Danger
line or from a breaking (`type!:`) title. The thresholds are plain constants with
tests next to them (`policy.test.cjs`, run by the `factory` CI job).

## What is where

| Piece | File | Role |
|---|---|---|
| Triage | `.github/workflows/triage.md` | New issue (or label `triage`): triage skill, never adds `ready-for-agent`. Recommends one path with `triage:agent`, `triage:grill` or `triage:spec`, which the cockpit turns into its primary button |
| Spec | `.github/workflows/spec.md` | `/spec` comment: appends `## Spec`, labels `spec`, optional draft docs PR (glossary, ADR) |
| Plan | `.github/workflows/plan.md` | `spec:approved`: creates sub-issues with blocked-by edges, then labels the spec `tickets:ready`; dispatch runs when plan completes |
| Architecture scout | `.github/workflows/architecture-scout.md` | Weekly (or on demand): improve-codebase-architecture steps 1-2 on recent hot spots, posts up to 4 deepening candidates as one `[architecture]` issue (older ones closed). Proposes only; a human picks one with **Review here** in the cockpit |
| Scorecard | `.github/workflows/scorecard.yml`, `.github/factory/scorecard.cjs` | Weekly (Monday 06:17 UTC, or on demand): a `[factory] Scorecard` issue comparing the last 7 days with the 7 before — agent PRs merged and abandoned, success rate, merged by the factory vs handled by a human, fix rounds, acceptance reviews and the fix rounds they asked, retries, alerts, lead time, agent sessions, Copilot reviews, reverts, retro PRs opened, merged and closed. GitHub data only, no model; the previous scorecard is closed |
| Retro | `.github/workflows/retro-trigger.yml`, `.github/factory/retro-trigger.cjs`, `.github/workflows/retro.md` | The risk gate starts the trigger when a PR merges or a `retro` PR closes. It turns a merged `copilot/*` PR's friction into keys (`frictionKeys` in `policy.cjs`; `ticket:oversized` when it needed 2+ fix rounds or the size gate held it, so a retro can sharpen ticket slicing in `docs/agents/issue-tracker.md`), counts them in `ledger.json` on the `factory-retro` branch, and starts the retro skill only for keys hit by 2+ PRs in 8 weeks: one `retro` PR per key (14-day expiry). A closed `retro` PR records the fix or the rejection; friction after a merged fix starts a recurrence retro that reverts or reworks it. A closed `risk:high` agent PR into the default branch adds a sample per gate rule that held it (`gate:size:lines`, `gate:path:<pattern>`), clean when a human approved it without changes; 90%+ clean over 10+ PRs in 90 days starts a retro proposing to loosen that rule |
| Retro prune | `.github/workflows/retro-prune.md` | Weekly (or on demand): reads the ledger's `standard:<heading>` hits and opens up to 2 `retro` PRs deleting rules or steering that no longer earn their place |
| Dispatch | `.github/workflows/dispatch.yml`, `.github/factory/dispatch.cjs` | Assigns the cloud agent (one session for a fresh spec of up to `FACTORY_SPEC_SESSION_TICKETS` tickets; a ticket without an acceptance criteria list, in its body or a triage or maintainer brief comment, gets `needs-info` instead), closes merged tickets, opens integration PRs (or flags once a spec whose tickets are closed but whose branch is empty), starts the risk gate for a Copilot review it has not judged yet (the review's own event can wait for a workflow approval or start no run), syncs a spec branch from `main` right before a ticket starts on it, and only when `main` changed factory files (sensitive paths); the ticket waits for that sync PR to merge, starts the acceptance review. One ticket at a time per top-level folder: a ticket whose brief names a folder (`frontend/app.js`) that an in-progress ticket also names waits until that one is done, so their PRs do not conflict; a brief that names no folder never waits |
| Acceptance review | `.github/workflows/acceptance.md` | Once per finished head of an agent, integration or local-lane PR, after the `test` check passes: reads the PR's own diff against its base as git data (never runs it) and judges each acceptance criterion met, partial, missing or wrong, then what a user would notice (empty and error states, bad input, reload, wording, accessibility, regressions). Blocking findings are `[Acceptance]` line comments; usability notes are "Possible" in the summary. Posts the `acceptance` check on the reviewed commit (never a later push): `failure` blocks, `neutral` is advisory. Re-started once if no verdict after 30 minutes, then `needs-human` |
| Risk gate | `.github/workflows/risk-gate.yml`, `.github/factory/risk-gate.cjs` | Risk labels, `factory/risk-gate` status, automatic merge |
| PR labels | risk gate, `.github/labeler.yml` + `.github/workflows/labeler.yml`, `.github/release.yml` | Type labels from the linked ticket (or its spec) and the Conventional Commits title (`bug`, `enhancement`, `documentation`, `refactor`, `tests`, `ci`, `dependencies`), `door:one-way` from Merge Danger or a `!` title, path labels (`documentation`, `tests`, `ci`, `dependencies`, `factory`); release notes are grouped by them |
| Alarm | `.github/workflows/alarm.yml`, `inFlight` in `.github/factory/policy.cjs` | The factory's only clock. The dispatcher arms it while work can stall or come due without an event (an agent session, an untriaged issue, the `triage:agent` veto window, a factory PR not yet merged or handed to a human, the daily cap holding starts); after the `factory-alarm` environment's wait timer (`FACTORY_ALARM_MINUTES`, 15) it starts the dispatcher and the risk gate's sweep. One alarm at a time; an idle or paused factory runs nothing. `FACTORY_ALARM=off` where the plan has no wait timers |
| Alerts | `.github/workflows/dispatch.yml` (Alerts step), `.github/factory/alerts.cjs` | @-mentions `FACTORY_OWNERS` on items labelled `agent:failed`, `factory:failure` or `needs-human` (once per time the label is added); opens and closes `[factory] … is failing`, `[factory] … skipped safe outputs` (a gh-aw run ended green but could not apply an output, such as a token without access), and `[factory] Agent session cap reached` issues; optional webhook |
| Kill switch | `scripts/factory-pause.sh`, `vars.FACTORY_PAUSED` | `on`: no new agent sessions, fix rounds, acceptance reviews, triage re-runs, retros or automatic merges (the retro ledger keeps recording); `--hard` also disables the factory workflows; `off` resumes |
| Policy | `.github/factory/policy.cjs` (+ tests) | Pure rules shared by both scripts |
| Code review | `.github/skills/code-review/SKILL.md` | Copilot code review: the Standards axis (the acceptance review owns Spec on factory PRs); local reviews keep both axes |
| Review fix loop | `.github/factory/dispatch.cjs` (step 5) | Once CodeQL and the acceptance review have judged the head, `@copilot` addresses `[Acceptance]` findings and new CodeQL alerts (and, as optional advice in the same round, Copilot's comments), `FACTORY_MAX_FIX_ROUNDS` times; a `test` or `tests-bite` check that failed in a step, or a conflict with the base, goes to `@copilot` at once, without waiting for the reviews (a job lost without a failed step is the risk gate's to re-run), then `needs-human`; a conflict alone (another PR's merge moved the base) does not count as a round, and is asked once per head; also `needs-human` when a round ends without a new commit. A thread `@copilot` answered instead of fixing is not asked again: on a PR that already waits for a human (`risk:high`) that human judges the reply; otherwise the PR gets `needs-human`. Advisory-only findings, Copilot's comments included, never start a round or escalate; a passing acceptance review settles its own threads. A head that only merges the base into an accepted head, with the PR's own diff unchanged, gets that verdict copied instead of a new acceptance review, and the dispatcher starts the risk gate. A ticket PR into a spec branch has no reviews: it gets one round, for failing checks, conflicts and new CodeQL alerts the spec branch does not already have. On an integration PR, the findings become a fix ticket: a sub-issue of the spec, assigned to the agent on the spec branch (the `factory/**` ruleset takes no direct pushes); the round runs until the ticket closes. An integration PR that conflicts with the default branch gets the sync PR (default branch into the spec branch) instead. The integration PR's head is `integrate/spec-N`, which the dispatcher fast-forwards to the spec branch: GitHub stacks a PR on any open PR whose head is its base, so with `factory/spec-N` as that head every fix and sync PR would wait on the integration PR |
| CI | `.github/workflows/ci.yml` | `test` (app) and `factory` (policy tests) |
| Tests bite | `.github/workflows/tests-bite.yml`, `.github/factory/tests-bite.cjs` | `tests-bite` check: the test files a PR adds or changes must fail on the base branch and pass on the PR. Source changes without a test fail (`.github/`, `scripts/`, `docs/`, `samples/` and Markdown are not source); `docs`/`refactor`/`test`/`ci`/`build` titles, PRs without source changes and integration PRs skip |
| CodeQL | `.github/workflows/codeql.yml` | `analyze` check: CodeQL `security-extended` on the app (JavaScript/TypeScript) and on the factory's own workflows (`actions`), on every PR, on pushes to `main` and `factory/**`, and weekly. GitHub turns the results into a `CodeQL` check on the PR; the `code_scanning` ruleset rule blocks merging new high/critical security alerts or errors |
| Dependency review | `.github/workflows/dependency-review.yml` | `dependency-review` check: fails a PR that adds a dependency with a known high or critical vulnerability |
| Evidence | `.github/workflows/evidence.yml` + `evidence-publish.yml`, `.github/factory/evidence*.cjs` | For PRs touching `frontend/` or `backend/`: Playwright screenshots of the base branch and the PR (phone and desktop, light and dark), stored on the `factory-evidence` branch and posted as one Before/After comment. Taken by CI, not by the agent |
| Implementer | `.github/agents/factory-implementer.agent.md` | Cloud agent: implement, tdd, code-review and pr skills, `Fixes #n` |
| Models | `.github/factory/models.json`, `engine.model` in each gh-aw workflow | `implement` is the model the cloud agent is assigned with (`agent_assignment.model`); fix rounds are `@copilot` comments and keep it. Triage runs on Sonnet, spec, plan, the acceptance review, the architecture scout, retro and retro prune on Opus (pinned in their frontmatter; recompile with `gh aw compile`). Their threat detection runs on Haiku (`safe-outputs.threat-detection.model`): it only classifies the outputs, and on the workflow's model it cost about as much as the agent. Copilot code review has no model setting, only its effort level in the repository settings |
| Environment | `scripts/bootstrap.sh`, `.devcontainer/devcontainer.json` | One setup for Codespaces, the cloud agent (`copilot-setup-steps.yml`) and CI |
| Skills | `.github/skills/` | Matt Pocock's skills (MIT), see `.github/skills/README.md` |
| Skill config | `docs/agents/*.md` | Issue tracker, label vocabulary, domain docs |
| Rulesets | `docs/ruleset-main.json`, `docs/ruleset-factory.json` | Applied by the setup script |
| Cockpit | `.github/extensions/factory-cockpit/` | Copilot CLI canvas: queue, grilling, specs, tickets, PR risk; filters open and recently closed work |
| Hub | `.github/workflows/factory-hub.yml`, `.github/factory/hub.cjs`, `.github/factory/distribution.json`, `.github/ISSUE_TEMPLATE/factory-*.yml`, `scripts/setup-hub.sh` | Hub repositories only: issue forms that a GitHub App turns into child repositories or update PRs, after an approver's label ([hub.md](hub.md)). `distribution.json` lists what children never get (hub-only) and what they own after creation (seeded) |
| Project board | `.github/workflows/dispatch.yml` (Board sync step), `.github/factory/project-sync.cjs`, `scripts/setup-project.cjs` | Every issue and PR on the board, Status = factory stage (same rule as the cockpit), Kind, Risk |

## Setup

A new project starts one of three ways:

- **Hub:** in an organization with a factory hub, the **New factory project**
  issue form. An approver's label makes the hub's GitHub App create the
  repository and run step 3 and the token; the hub also sends factory updates
  as pull requests. Users: [getting-started.md](getting-started.md); the
  one-time setup: [hub.md](hub.md); updates: [updating.md](updating.md).
- **Template:** "Use this template" on the factory repository, then the
  cockpit's Foundations tab: **Run setup** does steps 3 and the token below,
  then the manual steps 4 to 6 as a checklist.
- **Script:** `scripts/new-project.sh OWNER/NAME [--public] [--stack ID]
  [--constitution P] [--sample todo]` from a clone of the factory creates the
  repository with the factory folders (minus the hub's own files) and a starter
  README, runs step 3 and asks for the agent token.

By hand, in an existing repository:

1. Install gh-aw v1.4.0: `gh extension install github/gh-aw --pin v1.4.0`.
2. Push the repository, including the compiled `.lock.yml` files.
3. Run the setup script (admin rights needed):

   ```bash
   gh auth refresh -s project   # only for --project
   GH_AW_AGENT_TOKEN=<token> FACTORY_PROJECT_TOKEN=<classic token> \
     scripts/setup-repo.sh --owner @you --project "Software factory"
   ```

   It creates the labels, enables squash merge and branch deletion, creates the
   `copilot-agent` environment (default branch only) with both tokens, applies
   the rulesets and creates, links and shapes the Project board (see "The
   Project board" below).
4. Settings > Copilot: enable the cloud agent. Turn off **Require approval for
   workflow runs** only if the script applied the `workflows: admins only` push
   ruleset (organization repositories). Otherwise leave it on and click
   **Approve and run workflows** on each agent push, after a look at the diff;
   until you do, CI does not run and nothing merges. See "Security" below.
5. Settings > Copilot > Code review: set the review effort to **Adaptive** and
   the maximum review effort to **Balanced**. Max runs several high-reasoning
   passes at about 7x the cost of Balanced; on factory PRs the review only
   checks the coding standards, and the acceptance review owns the spec.
   Open a test PR and check that the comments start with `[Standards]` and a
   heading; if they do not, add the GitHub MCP server under Copilot > MCP
   servers so the review can read the repository docs (it is shared with the
   cloud agent).
6. Settings > Codespaces: add a **prebuild** for the default branch with
   `.devcontainer/devcontainer.json`, so review codespaces open in seconds, and
   set an idle timeout and a machine-type limit in your codespaces policies.

### The agent token

Assigning the cloud agent needs a **user** token. Create a fine-grained PAT
owned by a user with a Copilot licence, scoped to this repository, with read on
Metadata and read/write on Actions, Contents, Issues and Pull requests, and
store it only in the `copilot-agent` environment. `dispatch.yml` uses it to
assign Copilot, create `factory/spec-*` branches and open integration PRs (so
CI runs on them; events caused by `GITHUB_TOKEN` start no workflows). The
gh-aw workflows that open PRs (`/spec` docs, retro) push an empty commit with
it so those PRs start CI too. The
gh-aw workflows themselves bill through `copilot-requests: write`.

### The Project board

`--project` gives the board the factory's shape (from `PROJECT_FIELDS` in
`policy.cjs`, applied by `scripts/setup-project.cjs`):

- **Status** options become the stages: Needs attention, Triage, Needs info,
  Spec, Spec approved, Ready for agent, In progress, In review, Needs human,
  Done, Won't fix. They follow the same rule as the cockpit's queue.
- **Kind** (Spec, Ticket, Bug, Enhancement, Pull request, Report, Other) and
  **Risk** (Low, High, from the risk gate's labels).
- Views: **Factory** (board by Status), **Needs a human**, **Specs** (with
  parent issue and sub-issue progress) and **Pull requests**.
- The board gets the repository's visibility (new projects start private)
  and is linked to it. Its **default repository**, where issues created on
  the board go, has no API: set it once under the project's Settings.

The Board sync step of `dispatch.yml` keeps it current: it adds every issue
and pull request and sets the three fields from labels and state, on every
Dispatch run (issue events, the agentic workflows finishing, the alarm; the
last catches the risk gate's and labeler's PR labels). It only writes what
changed. Run `gh workflow run dispatch.yml -f backfill=true` to take the whole
history.
The project's built-in workflows (auto-add, item closed) are not needed; leave
them off so they do not fight the sync over Status.

The sync writes the board with a token from the `copilot-agent` environment:

- **Organization board:** the agent token, once you add the organization's
  Projects read/write permission to it. Nothing else to create.
- **User board:** `FACTORY_PROJECT_TOKEN`, a **classic** token with the
  `project` scope (add `repo` for a private repository). Fine-grained tokens
  and GitHub Apps cannot write user-owned projects. When set, it wins over
  the agent token.

### Deployment decision (optional Foundations item)

Deployment is an optional Foundations item. It never locks the dispatcher: a
missing decision does not stop ticket assignment, and `FACTORY_FOUNDATIONS`
does not check it.

- **Start it from the CLI:** in the repo root, run the `deployment-decision`
  skill (`.github/skills/deployment-decision/SKILL.md`). It asks for **no target
  yet**, **packaging-only** or a **hosting target**, writes one accepted ADR in
  `docs/adr/`, links it from `ARCHITECTURE.md` Runtime and deployment and opens
  one pull request. It never provisions anything.
- **Cockpit prompt (Apply/Redo):** "Use the `deployment-decision` skill to run
  the deployment-decision interview for this repository. Record the result as
  one accepted ADR linked from ARCHITECTURE.md and open one pull request."
- **Completion rule:** `deploymentStatus` in `.github/factory/policy.cjs`
  reports `deferred`, `packaging-only` or `target` (with its name) when the
  linked ADR has `Status: accepted` and a `Deployment:` outcome line; otherwise
  `missing`.

### Tunables (repository variables)

`scripts/setup-repo.sh` creates every variable below that has a default, with that default, and never overwrites one that exists. `FACTORY_OWNERS` and `FACTORY_PAUSED` are left unset.

| Variable | Default | Effect |
|---|---|---|
| `FACTORY_MAX_ACTIVE` | 10 | Tickets the cloud agent works on at once; a ticket whose PR waits on a human (`risk:high`, `needs-human`, `hold`) does not count |
| `FACTORY_PAUSED` | unset | `true` pauses the factory (see Kill switch); set it with `scripts/factory-pause.sh` |
| `FACTORY_MAX_SESSIONS_PER_DAY` | 120 | Cloud agent sessions (assignments, retries, fix rounds, any other) that may start in 24 hours; `0` = no cap. A ticket takes about 3 (start, fix rounds), so 120 is about 40 tickets a day |
| `FACTORY_OWNERS` | the repository owner (personal repos) | Users or `@org/team` the alerts @-mention, comma-separated |
| `FACTORY_MAX_FIX_ROUNDS` | 2 | Times the dispatcher asks `@copilot` to address a review before `needs-human`; a conflict-only ask does not count |
| `FACTORY_REQUIRED_CHECKS` | `test,tests-bite,analyze,dependency-review,CodeQL` | Checks that must pass before an automatic merge. Agent PRs into the default branch, integration and local-lane PRs also need `acceptance` (success or neutral) |
| `FACTORY_START_CMD` | `npm start` | Command the Evidence workflow starts the app with (it sets `PORT`) |
| `FACTORY_EVIDENCE_PATHS` | `/` | Comma-separated pages the Evidence workflow captures |
| `FACTORY_TEST_CMD` | unused | `tests-bite` runs `testOne` from `.github/factory/stack.json` (default `node --test {file}`) |
| `FACTORY_REQUIRE_COPILOT_REVIEW` | `false` | `true` makes Copilot code review blocking: wait for its review of the current head, and its open threads block until that review recommends approval. By default it is advisory: the risk gate resolves its threads before merging |
| `FACTORY_AUTO_MERGE_DEFAULT_BRANCH` | `true` | Allow automatic merges into the default branch |
| `FACTORY_AUTO_MERGE_INTEGRATION` | `false` | Treat integration PRs like any other PR (`scripts/setup-repo.sh --auto-merge-integration on` sets it) |
| `FACTORY_SPEC_SESSION_TICKETS` | 4 | A fresh approved spec with 2 to this many tickets, all `ready-for-agent`, is built in one cloud agent session: the first ticket's agent builds them all, in issue order, in one PR into the spec branch, and the spec gets `lane:session`. The merge closes every ticket the PR lists; one the session missed, or all of them if it fails, go back to one session per ticket. The session gets the 90-minute limit once per ticket. `0` = one session per ticket |
| `FACTORY_MAX_AGENT_RETRIES` | 2 | Automatic retries of a stalled or failed agent session before the ticket goes to a human |
| `FACTORY_AUTO_READY_HOURS` | 3 | Hours a `triage:agent` issue opened by someone with write access waits for a veto (`hold`) before the dispatcher approves it for the agent. A `triage:spec` issue gets its `/spec` at the next sweep once nothing blocks it (once per issue; not while paused), since you approve the spec anyway; `0` = always wait for a maintainer, for both |
| `FACTORY_FOUNDATIONS` | on | `off` lets the dispatcher assign tickets while a foundation file is missing (`CONSTITUTION.md`, `AGENTS.md`, `CODING_STANDARDS.md`, `ARCHITECTURE.md`; with a `frontend/` folder also `PRODUCT.md` and `DESIGN.md`). While on, it assigns none and comments 🔒 on the ready tickets |
| `FACTORY_SETUP_CONFIRMED` | unset | Setup steps confirmed by hand in the cockpit (comma-separated): the ones GitHub cannot report (`cloud-agent`, `review-effort`, `board-repo`) and accepted exceptions (`rulesets`, `copilot-review`, `approval`). The cockpit's other tabs stay locked until every setup check passes or is confirmed |
| `FACTORY_AGENT_NO_PR_MINUTES` | 30 | Minutes after assignment without an agent PR before the session counts as stalled |
| `FACTORY_AGENT_SESSION_MINUTES` | 90 | Minutes an agent session may run before it counts as stalled |

## Using it

- **New idea:** type it in the cockpit's idea box. **Capture** files it for
  triage; **Grill me** files it and starts the grilling below right away.
- **Small, clear request:** triage labels it `triage:agent`. In the cockpit,
  press **Approve for agent** on it (or add `ready-for-agent` on GitHub); if you
  opened it, it starts on its own after 3 h unless you add `hold`. Within a minute the issue gets 🚀 and `status:in-progress`;
  Copilot opens a draft PR. If the change is low risk it merges itself once CI
  and the Copilot review are green.
- **Big or vague request:** in the cockpit, press **Grill here** and answer
  the interview live; the session posts a `## Grilling summary` on the issue.
  When a state-model or UI question needs to be seen, it offers a throwaway
  prototype (`prototype` skill); the verdict lands in the summary.
  Grilling is canvas-only: it is a fast back-and-forth that needs the code and
  docs at hand, which an issue thread cannot give. When only the reporter
  knows the answers, triage asks them on the issue (`needs-info`). The session
  ends by proposing a size: a task gets an agent brief and `ready-for-agent`,
  an epic is split into child issues (sub-issues, `epic` label) that each go
  through this flow (the dispatcher closes the epic once all of them are
  completed), and a feature goes on to the spec. Comment `/spec`,
  read the `## Spec` section, edit it if needed, then add `spec:approved`.
  Watch the sub-issues appear; once all are published the spec gets
  `tickets:ready` and they are worked in dependency order on
  `factory/spec-N`; review the integration PR at the end.
- **Keeping the code easy to change:** each week the architecture scout posts
  an `[architecture]` issue with deepening candidates (shallow modules found
  in recent hot spots). In the cockpit press **Review here** on it, or the
  toolbar's **Architecture review** for a fresh scan: Copilot CLI writes the
  HTML report, grills you through the candidate you pick and files the agreed
  refactor as an issue; comment `/spec` on it and it follows the normal path.
- **Learning from hard runs:** each merged agent PR's friction becomes keys
  (a cited standard, an `[Acceptance]` miss by area, a failed check, a retry) in a
  ledger on the `factory-retro` branch. When a key repeats (2+ PRs in 8
  weeks), the retro workflow reads only those PRs and opens one `retro` PR
  that changes the environment, never the app. A PR touching only test files
  and `docs/agents/*.md` merges through the risk gate like any low-risk PR;
  anything else (standards, instructions, `.github/`) waits for you. A closed
  one is a rejection: only new friction reopens the key. If the friction comes
  back after a merged fix, the next retro reverts or reworks that fix. Each
  week the retro prune proposes deleting rules the ledger shows unused. The
  scorecard counts retro PRs merged and closed next to fix rounds and retries.
  After a hard local session, type `/retro` in Copilot CLI.
- **Calibrating the gate:** each agent PR the gate holds is a sample for the
  rules that held it (size, sensitive path). It is clean when you approved it
  without changes: no requested changes, inline comments, `@copilot` requests
  or commits of yours after the hold. When a rule is clean on 90%+ of 10+ PRs
  in 90 days, a retro PR proposes loosening it (a higher limit, a narrower
  path); you always merge or close that one. Labels (`hold`, `needs-human`),
  one-way doors and integration PRs are never loosened.
- **Reviewing a risky PR:** the gate's comment has an **Open in Codespace**
  badge. The codespace checks out the PR branch, starts the app on port 3000
  and opens the preview, with the GitHub Pull Requests extension showing the
  review threads next to the code. Approve from there or on github.com.
- **From the terminal or a Codespace:** run `copilot` in the repository and
  open the cockpit canvas to triage, grill locally (the result is posted to the
  issue) and approve (see `.github/extensions/factory-cockpit/README.md`). In a
  Codespace the Copilot CLI is preinstalled; run `/login` once, and
  `gh auth login` if you need Project data (the codespace token is repository
  scoped).
- **Building a spec yourself:** on an approved spec, **Build here** in the
  cockpit labels it `lane:local` (the dispatcher stops handing its tickets to
  the cloud agent) and starts the `implement-spec` skill in your Copilot CLI
  session: subagents build the tickets in parallel worktrees and merge them
  into `local/spec-N` (outside the `factory/**` ruleset, so the session can
  push; it starts from `factory/spec-N` when cloud tickets already landed
  there, and merges it again before the PR is ready). The cockpit refuses
  while the cloud agent still works on a ticket of the spec. The result is one
  pull request into the default branch, always high risk, through the same
  checks and Copilot review. Use it when a spec is tightly coupled or you want to pair with the
  agent; the cloud lane stays the default because every ticket gets its own
  run, PR, review and gate.
- **Stuck?** `gh workflow run dispatch.yml` and
  `gh workflow run risk-gate.yml -f pr=<n>` re-run the sweeps; both are
  idempotent (see below for what starts them).

## When things fail

Runs fail, often for infrastructure reasons. The factory retries, then
hands the work to a human with a label; the cockpit gathers it all under
**Needs attention**.

| What fails | What happens |
|---|---|
| Cloud agent session (no PR after 30 min, runs over 90 min, finishes with an error or leaves its PR titled `[WIP]`, PR closed unmerged) | A PR the agent titled `[Blocked]` (the ticket conflicts with a rule file) goes straight to a human, without a retry. The gate never merges a Copilot PR still titled `[WIP]`. The dispatcher cancels the agent's stuck run, if any (a hung session blocks new `@copilot` requests), then retries `FACTORY_MAX_AGENT_RETRIES` times (2): `@copilot` comment on the open PR, or unassign and re-assign. The next failure unassigns Copilot, swaps `status:in-progress` for `agent:failed` + `ready-for-human` and labels the PR `needs-human`. The slot and the tickets blocked by it are freed for a person. **Retry agent** in the cockpit re-adds `ready-for-agent`, which resets the retry budget |
| Merge conflict with the base (a sibling ticket merged first) | The dispatcher asks `@copilot` to merge the base and resolve it, as a fix round; the new head goes through the reviews and the gate again. Out of rounds: `needs-human`. An integration PR's conflict gets the sync PR instead; if the sync PR conflicts too, a human resolves it |
| CI (`startup_failure`, `timed_out`, or a failed job with no failed step) | The risk gate re-runs the failed jobs once (first attempt only). Real test failures are left to the fix loop |
| Plan (a ticket could not be published, or the run failed) | The spec does not get `tickets:ready`, so none of its tickets start. Fix or delete the tickets, then add `tickets:ready` yourself to release them |
| Triage | An issue without a triage label after 1 h gets `triage` re-added (one retry), then `factory:failure` and a comment. **Re-triage** in the cockpit tries again |
| Any gh-aw workflow | gh-aw opens an `[aw] … failed` issue; the dispatcher labels it `factory:failure` |
| The sweeps themselves | Each ticket, spec and PR is handled on its own: one error no longer stops the sweep, and the run fails at the end listing every error |

Events drive the factory: labels, merges, CI, a finished cloud agent session,
a Copilot review, a finished triage, and the cockpit's **Dispatch** button. A
merged pull request starts the dispatcher at once (through the risk gate). What
no event announces, such as a session that hangs or a grace period running
out, the alarm covers: while such work is in flight the dispatcher arms
`alarm.yml`, which starts both sweeps again after the `factory-alarm`
environment's wait timer (`FACTORY_ALARM_MINUTES`, default 15). The factory
uses no frequent schedule: GitHub drops most runs of frequent schedules on
busy accounts (a 5-minute schedule here ran about every 6 hours). A daily
`dispatch.yml` run sweeps up events GitHub never delivered; delete its
`schedule` lines to run on events only. Weekly jobs (scorecard, architecture
scout, retro prune, CodeQL) keep their schedules.

Environment wait timers need a public repository or, for private ones, a
GitHub Enterprise plan. Elsewhere `setup-repo.sh` sets `FACTORY_ALARM=off`: a
hung session then waits for the next event or the daily sweep. After
`scripts/factory-pause.sh off` the script starts the dispatcher itself.
The cockpit also lists every workflow whose latest run in the last 24 hours
failed, with **Re-run failed jobs**.

Nobody has to watch for these: the Alerts step of Dispatch @-mentions the owners on
every item that ends up waiting for a human and opens an issue while a factory
workflow keeps failing or the daily session cap holds work back. To stop
everything at once (a runaway loop, a bad release of the agent, a budget
scare), run `scripts/factory-pause.sh on` (add `--hard` to also disable the
workflows), and `off` to resume.

Re-running a gh-aw run partway is safe for triage, `/spec` and dispatch, which
redo their work. `plan` stops when the spec already has sub-issues, but
re-running only its `safe_outputs` job after it created some tickets can
create duplicates; re-run the whole workflow instead.

## Branch rulesets

`docs/ruleset-main.json` (default branch) and `docs/ruleset-factory.json`
(`factory/**`) require a pull request, resolved review threads, code owner
review (CODEOWNERS covers the factory's code that runs and the constitution;
agent-readable text has no owner, so the risk gate decides on it), the `test`,
`tests-bite`, `analyze`, `dependency-review` and `factory/risk-gate` checks and
no new CodeQL alerts at or above high severity (`code_scanning` rule). The
default branch also enables automatic Copilot code review, once when a pull
request is ready (`review_on_push` is off): the risk gate asks for a review of
each later head once the agent's session is over, so a fix round that pushes
several commits gets one review. That review is advisory unless
`FACTORY_REQUIRE_COPILOT_REVIEW` is `true`: the ruleset still requires every
thread resolved, so the risk gate resolves Copilot's before merging. On
`factory/**` the checks are not enforced on branch creation
(`do_not_enforce_on_create`); otherwise the dispatcher cannot create
`factory/spec-N` (422 "Reference update failed"). No
approval count is required: the risk gate's status carries that decision, so
low-risk changes can merge without a human and high-risk ones cannot.

`docs/ruleset-workflows.json` is a **push** ruleset: only repository admins
may push a change under `.github/workflows/`, on any branch. GitHub accepts push
rulesets on organization-owned repositories only; on a personal repository the
script says so and skips it. Change a workflow yourself, on your own branch.

`docs/ruleset-tags.json` keeps release tags (`v*`, created by `release.yml`)
from being moved or deleted; only repository admins can, to fix a bad tag.

In a solo repository the only code owner cannot approve their own pull
request. `scripts/setup-repo.sh --admin-bypass` lets repository admins merge a
default-branch pull request past the ruleset (the "bypass rules" checkbox):
direct pushes stay blocked, and the bypass is visible on the pull request. Use
it for your own changes to the factory, after adding `human-approved`; leave it
off for team repositories.

## Security

- CodeQL scans the app and the workflows on every PR, dependency review
  blocks known-vulnerable dependencies, and the setup script turns on secret
  scanning with push protection (free on public repositories). The risk gate
  waits for GitHub's `CodeQL` check, so a PR with a new alert is never merged
  automatically.

- The agent token lives in an environment restricted to the default branch;
  code on the agent's branches cannot read it.
- Evidence is split in two: `evidence.yml` runs the pull request's code with a
  read-only token and only uploads an artifact; `evidence-publish.yml` runs the
  default branch's script with a write token and accepts only PNG files with
  the expected names, for the pull request whose head is still the one that
  was photographed.
- `risk-gate.yml` uses `pull_request_target` and always checks out the default
  branch, so a pull request cannot change the rules it is judged by. Changes to
  `.github/` are high risk and need code owner review.
- The required checks are pinned to the GitHub Actions app, so a PAT or
  another app cannot post them. Another *workflow* still could: `CI` runs the
  pull request's own definition (that is what `pull_request` means), so a branch
  that edits a workflow and asks for `statuses: write` could fake `test` or
  `factory/risk-gate` while it runs. Such a change touches `.github/`, so it is
  high risk and needs code owner review to merge, but the run itself happens
  first, with a token that can write to the repository and post the statuses
  of *other* pull requests. The setup script makes read-only the default token
  permission, which does not stop a workflow from asking for more. Two ways to
  close this:
  - organization repository: the `workflows: admins only` push ruleset stops
    the agent from pushing workflow changes at all, so its runs only ever use
    the default branch's definitions (CI: read-only token, no secrets). Then
    turning off **Require approval for workflow runs** is safe;
  - personal repository (no push rulesets): keep **Require approval for
    workflow runs** on and approve the agent's runs by hand, after checking the
    diff touches nothing under `.github/workflows/`. This includes the
    `workflow_run` runs on the default branch chained after Copilot's runs
    (Dispatch): they inherit actor `Copilot` and wait too.
    `scripts/setup-repo.sh` reads the setting (GitHub has no API to change
    it) and warns when it blocks runs or is unsafe.
  The same page has **Require approval for workflows on automation pull
  requests**: it holds the runs on pull requests that automation opened (the
  agent's PRs, which the agent token opens as you) even when the setting above
  is off, so the factory stops until someone approves. It follows the same
  rule: off only with the workflows push ruleset. GitHub does not report it,
  so the cockpit and the script cannot check it.
  Runs triggered by Copilot code review's comments (`pull_request_review`,
  actor `Copilot`) also wait for approval; ignore them: the gate's status
  comes from its other runs.
- There are no repository-level secrets. The gh-aw workflows authenticate with
  the run's own token (`copilot-requests: write`), and every token lives in the
  `copilot-agent` environment. Leftover `COPILOT_GITHUB_TOKEN` and
  `GH_AW_CI_TRIGGER_TOKEN` repository secrets from older setups are unused:
  delete them. The gh-aw PR workflows enter the environment only in their
  scripted `safe_outputs` and `conclusion` jobs, never in the agent's job.
- Copilot's PRs show the token owner as author. GitHub does not let authors
  approve their own PRs, which is why `human-approved` exists. When a writer
  adds it, the gate records a `factory/human-approval` status on that exact
  head; a later head has no such status, so the label is removed and has to
  be added again. In a team, prefer real approvals.
- The Copilot review requirement accepts only the
  `copilot-pull-request-reviewer[bot]` bot, and the gate asks for a new review
  whenever the current head has none.
- `ready-for-agent` and `spec:approved` are honoured only from people with write
  (respectively maintain) access or from the factory's own workflows;
  `tickets:ready` only from people with write access or from plan.
- The order spec, then tickets, then code is enforced by the dispatcher: a
  spec issue is never built itself, and a spec's tickets wait for
  `spec:approved`, `tickets:ready` and the end of every plan run.

## Known limits

- Copilot code review skills and MCP access are in public preview. The review
  picks `.github/skills/code-review` because of its name; if a review shows
  no `[Standards]` prefixes, it did not load the skill.
- Every fix round is another cloud agent session, and on a reviewed PR two more
  reviews (Copilot and acceptance): they bill as premium requests, hence the
  round cap and the single, review-free round on ticket PRs into a spec branch.
- The acceptance review reads code, it does not run it: behaviour that only
  shows at runtime (layout, timing) is left to CI's evidence screenshots and
  the human gate.
- `tests-bite` reruns whole test files, not single tests: a changed file
  counts as biting when any of its tests fails on the base branch.
- CodeQL reports its `CodeQL` check a little after the `analyze` run ends,
  so the gate may merge on the next alarm (15 minutes) instead of
  right away. Without GitHub Code Security (private repositories) CodeQL and
  dependency review cannot pass, so the setup script leaves `code_scanning`,
  `analyze` and `dependency-review` out of the rulesets and `CodeQL` out of
  `FACTORY_REQUIRED_CHECKS`.
- The `factory-evidence` branch keeps every screenshot ever published; delete
  it now and then (`git push origin --delete factory-evidence`), older
  comments then show broken images. Screenshots use the app's synthetic
  data, so they show layout and styling, not real content.
- The scorecard measures lead time from PR opened to merged (not from
  ticket to merged), counts reverts by `Revert` commit titles on the default
  branch, and counts a merged PR as human-handled when it carries `risk:high`,
  `needs-human` or `human-approved`. It reads at most the last 14 days.
- Alerts are GitHub notifications (mail, web, mobile) plus an optional
  webhook (`FACTORY_ALERT_WEBHOOK` secret, posted as `{"text": ...}`: Slack
  incoming webhooks take it as is; for Teams, a "When a webhook request is
  received" workflow that posts `text`). An org-owned repository needs
  `FACTORY_OWNERS`, since an organisation cannot be mentioned.
- The session cap counts the agent's runs; Copilot code review and gh-aw
  runs are billed too but not counted.
- `lane:session` trades parallel tickets for one session's fixed cost (start-up, CI, review wait) paid once per spec. Turn it off (`FACTORY_SPEC_SESSION_TICKETS=0`) when a spec's tickets are independent and large.
- `lane:local` only stops new assignments. Tickets the cloud agent already
  started finish on their own.

- Closing keywords only work on the default branch, and not when the risk
  gate merges with the workflow token, so the dispatcher closes tickets
  itself: it starts from open tickets assigned to Copilot and closes one only
  when a merged PR from a `copilot/*` branch of this repository into that
  ticket's own base (its spec branch, or the default branch) says `Fixes #n`.
- Merge queues need an organization-owned repository.
- The factory does not use Copilot's Agent Merge (**Watch and fix**): it is
  enabled per user in the UI, bills that user and ignores `FACTORY_PAUSED`,
  the session cap and the round cap. The fix loop covers failed checks and
  conflicts instead. On your own pull requests it is fine to use.

After changing any `.github/workflows/*.md`, run `gh aw compile --actionlint`
and commit the `.lock.yml` files with it.
