# Factory cockpit (Copilot CLI canvas)

A side panel in Copilot CLI over the factory. It follows each piece of work as
one **thread**, from the idea to the merge, and puts every decision that waits
for you in one list. It reads and acts through your signed-in `gh`, so every
change is made as you, with your permissions.

## Open it

Start `copilot` in this repository (project extensions load from
`.github/extensions/`), then ask: "open the factory cockpit". In a Codespace
the Copilot CLI is preinstalled by `scripts/bootstrap.sh`; run `/login` once,
and `gh auth login` if the Project column stays empty (the codespace token is
scoped to the repository). The canvas port is forwarded like any other. To point it at
another repository: "open the factory cockpit for OWNER/REPO".

## Buttons

| Button | What happens |
|---|---|
| Capture, Grill me (the idea box at the top) | Files your text as a `needs-triage` issue (first line = title, `⌘↵` captures). Grill me then runs Grill here on it |
| Grill here | Starts the grilling in a new session (see [Concurrent sessions](#concurrent-sessions)): the agent reads the issue, interviews you with the `grill-with-docs` skill (one question at a time) and posts a `## Grilling summary (local session)` comment on the issue. When a state-model or UI question cannot be settled in words, it offers a throwaway prototype (`prototype` skill): the verdict goes in the summary, the prototype on a `prototype/issue-N-*` branch if you agree. It ends by proposing a size for you to confirm: a **task** gets an agent brief and, if you say so, `ready-for-agent`; a **feature** gets `/spec`; an **epic** gets one child issue per feature as sub-issues and the `epic` label (hidden from the queue, shown as a tree in Specs; close it yourself) |
| Architecture review (toolbar), Review here (on an `[architecture]` issue) | Starts a new session the same way: the `improve-codebase-architecture` skill writes an HTML report of deepening candidates (from a fresh scan, or checking the scout's), grills you through the one you pick and files the agreed refactor as a `refactor` issue, ready for `/spec`. Glossary and ADR edits stay uncommitted until you say so |
| /spec | Comments the slash command and clears `needs-triage` and `triage:*`; the gh-aw workflow writes the spec on the issue |
| Build here | On an approved spec: adds `lane:local` (the dispatcher stops assigning its tickets) and sends a prompt that builds the whole spec in this session with the `implement-spec` skill on `local/spec-N`, then opens one pull request into the default branch (always high risk). Asks before every push |
| Map codebase (Foundations tab; shown only when the repo has app code) | Starts a new session that runs the `map-codebase` skill: it detects the preset and shape, interviews you with `ask_user` for every open item, and drafts `ARCHITECTURE.md`, `CODING_STANDARDS.md` and `GLOSSARY.md` in one pull request, asking before every push. The button reads Redo when all three exist; the agent then updates them in place. Stays enabled while Foundations is locked |
| Approve for agent | On issues triage labelled `triage:agent`: shows the acceptance criteria and, once you confirm, swaps `needs-triage` and `triage:*` for `ready-for-agent` (gate). Disabled when the issue has no criteria the dispatcher would accept; Grill here leads instead |
| Approve spec | Adds `spec:approved` after a confirmation (gate) |
| Approve head | Adds `human-approved` to a high-risk PR (gate, cleared on the next push) |
| Mark ready | `gh pr ready` on a draft the agent left: a `copilot/` branch with no agent session running (gate) |
| Hold / Release hold | Adds or removes `hold` |
| Re-run gate, Dispatch | Runs `risk-gate.yml` for the PR, or `dispatch.yml` |
| Retry agent | On an `agent:failed` ticket: re-adds `ready-for-agent` for a new session and a fresh retry budget (gate) |
| Re-triage, Close report | On `factory:failure` issues: re-run triage, or close a gh-aw `[aw]` failure report |
| Re-run failed jobs | Re-runs a workflow whose latest run in the last 24 hours failed |

Failures land in **Your move** with a Recover, Fix failure or Re-run verb:
tickets the agent gave up on, failed triage, gh-aw failure reports and failed
runs. See "When things fail" in `docs/factory.md`.

## Concurrent sessions

Where the host offers the `create_session` tool (the GitHub Copilot App), Grill
me, Grill here and the architecture review each start their own interactive
session in a separate worktree, so several grillings can run at once; the
toast confirms it. The Copilot CLI has no such tool, so there the prompt goes
to the current chat and grillings run one at a time. Build here always runs in
the current session.

## Threads

A thread is a task issue, or a feature spec with its tickets and every pull
request that builds them (matched by the spec branch or the issue a pull request
closes). It moves through five steps:

| Step | Means |
|---|---|
| Idea | Filed, waiting for triage or for your verdict on it |
| Shape | Being grilled, waiting for the reporter, or a spec waiting for approval |
| Build | Approved: tickets on the agent, in a local session, or by hand |
| Ship | Every ticket closed and the pull request into the default branch is open |
| Done | Closed: shipped, or dropped as not planned |

Epics are not threads: they group their features in In flight.

## Three lenses

- **Your move**: every decision waiting for a person, as a queue. A strip on top
  says what the factory did since you last looked (shipped, in review, agent
  coding). The next decision fills a card with its verb (Approve for agent,
  Grill, Spec it, Approve spec, Approve head, Mark ready, Recover, Re-run…), why,
  a time estimate, and its buttons; Skip sends it to the end. The rest fold into
  three groups, in this order: **Ship it** (merges and drafts), **Unstick it**
  (failures and hand-offs) and **Shape it** (ideas to settle), quickest first
  within each, then oldest. A group offers one-confirmation batches (Mark all
  ready, Re-run all, Retry all, Re-triage all, Approve all for agent) when two
  or more of its rows qualify; approving a head is never batched. A decision you
  act on leaves the queue at once while the factory catches up. An empty queue
  says All clear, or **Set up the factory first** while Foundations has steps
  left. The count turns red when it is not empty. A row for a ticket or a pull request names the thread it
  belongs to. A draft pull request is the agent still working, so it is not your
  move until no agent session runs on its branch.
- **In flight**: a board with a column per step (Idea, Shape, Build, Ship). A
  card shows its ticket count, the pull request checks and its epic; a card
  whose next move is yours has a red border, and each column header counts
  them.
- **Shipped**: a timeline by day of the threads closed among the 50 most
  recently closed issues. Dropped ones fold away below.

Click a title to open its **thread view**: the step track, your move on it (or
what the factory is doing), the issue or spec, the tickets with their pull
requests, checks and acceptance verdicts, and the pull request that ships it.
`⌘`-click a title, or its arrow, to open it on GitHub instead.

**Focus** narrows all three lenses to one epic, one person or both. Click an
epic chip on any card to focus on that epic; a pill under the tabs shows it, and
its ✕ clears it. The person select sits next to it. A person's work is what
they are assigned or authored; **Mine** is yours plus what nobody owns yet. The
focus is remembered per repository in `~/.copilot/factory-cockpit-scope.json`.
The thread view and search ignore it.

The search box jumps: type `#123` (an issue, ticket or pull request) and press
`Enter` to open its thread, or type words to list the threads whose title or
ticket titles match.

**Foundations** appears as a fourth lens while a required foundation file is
missing or the factory is not connected, and the cockpit opens on it. Once both
are done the tab goes away and the checklist button in the header opens it (so
does the **Foundations off** pill). It is a checklist:

- **Start here**, while pending: **Connect the factory** checks what
  `scripts/setup-repo.sh` sets up (labels, variables, the `copilot-agent`
  environment, `GH_AW_AGENT_TOKEN`, Actions, the compiled workflows, the
  rulesets, CODEOWNERS owners, Copilot code review on the default branch, and
  whether Copilot's "Require approval for workflow runs" fits the workflows
  ruleset; `?` when it cannot be read without admin rights). Each failing check
  says why and links its settings page. What GitHub cannot report (the cloud
  agent enabled, review effort, the board's default repository) has a
  **Confirm** button, as do checks with a legitimate exception (rulesets
  skipped with `--no-ruleset`, review enabled in the settings, approvals kept
  on); confirmations live in the `FACTORY_SETUP_CONFIRMED` variable. The
  password fields store `GH_AW_AGENT_TOKEN` (and `FACTORY_PROJECT_TOKEN` with
  a board) through `gh secret set` on stdin: the token never reaches the chat
  or the agent. **Run setup** has the agent explain the script, ask for its
  options in one form, run it, send you to the password field for the token
  and confirm the manual steps with you. In a
  Codespace it first has you `gh auth login`, since the Codespace's token
  cannot set variables, secrets or environments. Then, in a repo with code,
  **Map codebase** drafts three rule files in one pass; in a repo without,
  **Start from a sample** opens a `foundations/sample` pull request with a
  sample app (`.github/factory/samples/<name>/app/`) and offers to file its
  issues.
- **Required** items, then **Optional** ones (stack, deployment), each with what
  it is for, its files linked on GitHub, its open `foundations/` pull request,
  and **Set up** or **Redo**. The stack picker lists the catalogue's presets
  (`.github/factory/presets/<id>/`), the detected one first; the constitution
  picker its profiles (`presets/constitution/`).

**Capture** waits for Foundations, like every other new item (see Tab lock).

## Read the state

- **Factory status**, the pill in the header: tickets on the cloud agent against
  `FACTORY_MAX_ACTIVE`, and agent sessions started in the last 24 hours against
  `FACTORY_MAX_SESSIONS_PER_DAY` (amber from 80%, red at the cap); it opens
  In flight. It reads
  **Paused** while `FACTORY_PAUSED` is true. Without write access to the
  repository variables it shows the defaults.
- **Idle time**: rows waiting for a person show how long they have had no
  activity, amber after 2 days and red after 7.
- **Acceptance** on pull requests: the acceptance review's verdict on the
  current head (accepted, possible gaps, blocking gaps, or reviewing…, linked to
  the check) and the fix round against `FACTORY_MAX_FIX_ROUNDS`.

**Foundations lock.** While a required foundation file is missing (the policy
module's `FOUNDATIONS`, the list the dispatcher uses), the cockpit refuses
/spec, Rewrite spec, Approve spec, Approve for agent, Hand to agent, Retry agent and Build
here, from the panel and from the agent's `run`. Their buttons are disabled and
the title says why. Capture, Grill me, Grill here, triage, PR and dispatch actions stay on.
`FACTORY_FOUNDATIONS=off` lifts the lock. The header then shows an amber **Foundations off** pill (Paused takes precedence); delete the variable or set it to `on` to lock again. `get_state` includes the items and the lock.

**Tab lock.** Until every required item is done and the factory is connected
(Connect the factory has no failed check), Your move, In flight and Shipped are
disabled, with the reason in their title, and the cockpit stays on Foundations:
keys, links, threads and the agent's lens switch all land there. Nothing new is
filed or moved meanwhile: Capture, Grill and every issue or PR action are
refused, from the panel and the agent's `run`; only Foundations actions,
dispatch and re-run work. Optional items (stack, map codebase, deployment,
sample) never lock. `FACTORY_FOUNDATIONS=off` lifts this lock too.

The agent can drive the canvas too (`get_state` returns your move, the threads
in flight and the shipped ones; `show` switches the lens or opens a thread;
`run` for
`spec`, `retriage`, `retriage-failed`, `gate-pr`, `dispatch`, `rerun-run`), but the gate buttons are
deliberately not exposed to it: approving a spec, starting the agent and
approving a risky PR stay a human click.

Keyboard: `/` jumps, `r` refreshes, `j` `k` move between decisions, `Enter` takes the focused one's main action, `s` skips the next one, `1` `2` `3` `4` switch lenses, `Esc` clears the search or leaves the thread. Rarely used actions
(Re-triage, Won't fix, Re-run gate) sit in each card's `⋯` menu; gate actions and Won't fix ask
for confirmation in the panel.

The panel is served from a loopback port behind a random path. Every 10 seconds
it asks GitHub when an issue or pull request last changed (one call) and reloads
only when that moved; a full reload each minute catches checks and runs. A
background reload repaints only when something changed, and waits while a menu, a dialog
or a text selection is open.
