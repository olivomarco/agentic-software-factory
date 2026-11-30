# Factory cockpit (Copilot CLI canvas)

A side panel in Copilot CLI over the factory: the triage queue by stage (triage's
verdict splits new issues into Approve for agent, To grill, To spec and
Untriaged, each led by its matching button), specs
with their ticket trees and blockers, and open pull requests grouped by what the
risk gate decided. Recently closed work is one click away. It reads and acts through your signed-in `gh`, so every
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
| Hold / Release hold | Adds or removes `hold` |
| Re-run gate, Dispatch | Runs `risk-gate.yml` for the PR, or `dispatch.yml` |
| Retry agent | On an `agent:failed` ticket: re-adds `ready-for-agent` for a new session and a fresh retry budget (gate) |
| Re-triage, Close report | On `factory:failure` issues: re-run triage, or close a gh-aw `[aw]` failure report |
| Re-run failed jobs | Re-runs a workflow whose latest run in the last 24 hours failed |

**Needs attention** opens the Queue tab, and its count turns the tab badge red:
tickets the agent gave up on, failed triage, gh-aw failure reports and failed
runs. See "When things fail" in `docs/factory.md`.

## Concurrent sessions

Where the host offers the `create_session` tool (the GitHub Copilot App), Grill
me, Grill here and the architecture review each start their own interactive
session in a separate worktree, so several grillings can run at once; the
toast confirms it. The Copilot CLI has no such tool, so there the prompt goes
to the current chat and grillings run one at a time. Build here always runs in
the current session.

## Read the state

- **Factory status**, the pill in the header: tickets on the cloud agent against
  `FACTORY_MAX_ACTIVE`, and agent sessions started in the last 24 hours against
  `FACTORY_MAX_SESSIONS_PER_DAY` (amber from 80%, red at the cap). It reads
  **Paused** while `FACTORY_PAUSED` is true. Without write access to the
  repository variables it shows the defaults.
- **Idle time**: cards waiting for a person (triage verdicts, specs to approve,
  pull requests that need a human) show how long they have had no activity,
  amber after 2 days and red after 7, and those sections list the oldest first.
- **Acceptance** on pull requests: the acceptance review's verdict on the
  current head (accepted, possible gaps, blocking gaps, or reviewing…, linked to
  the check) and the fix round against `FACTORY_MAX_FIX_ROUNDS`. Ticket pull
  requests into a spec branch show none: their integration pull request is
  reviewed.
- **Epics** in Specs roll up their children: shipped, building (with its tickets
  done), spec to approve, task (triage sized it for the agent, no spec needed),
  not specced (sized as a feature, waiting for `/spec`), or to triage. **Focus epic** filters every tab to
  the epic's features, their tickets and the pull requests that build them; the
  ◆ chip on a member card does the same.

## Find things

- **Open / Closed / All**, next to the search box, switches every tab between
  open work and the 50 most recently closed issues, specs and pull requests
  (done or not planned; merged or closed unmerged). The choice is remembered.
- **Quick filters**, the chips under the search box, are per tab (the stages,
  then Blocked, Bugs… on the Queue; Epics, Approved… on Specs; Blocking review,
  Low or High risk, Into `main`, Merged… on PRs). Each one shows how many items
  it would leave, is hidden when that is none, and toggles a qualifier in the
  search box, so you can see and edit what is applied.
- **The search box** takes free text (number, title, label) and GitHub-style
  qualifiers, which it suggests as you type (`Tab` or `Enter` to accept):

  | Qualifier | Matches |
  |---|---|
  | `is:open`, `is:closed`, `is:merged`, `is:unmerged` | State |
  | `is:done`, `is:wontfix` | Closed as completed (or merged), or as not planned |
  | `is:human`, `is:agent`, `is:blocked`, `is:failed` | Waiting for a person, on the cloud agent, blocked, given up on |
  | `is:spec`, `is:draft` | Specs, draft pull requests |
  | `is:blocking` | Pull requests whose acceptance review found blocking gaps |
  | `epic:#N` | Epic `#N`, its features, their tickets and pull requests |
  | `stage:KEY` | Queue stage: `attention`, `triage:agent`, `triage:grill`, `triage:spec`, `triage`, `needs-info`, `spec`, `approved`, `ready`, `in-progress`, `human`, `scorecard` |
  | `label:NAME`, `risk:low\|high`, `base:BRANCH`, `author:LOGIN`, `assignee:LOGIN` | As on GitHub; `base:` matches a prefix, so `base:factory/` is every spec branch |

  Prefix any term with `-` to exclude it (`-label:bug`). Each tab keeps its own
  filter.

**Foundations lock.** While a required foundation file is missing (the policy
module's `FOUNDATIONS`, the list the dispatcher uses), the cockpit refuses
/spec, Rewrite spec, Approve spec, Approve for agent, Hand to agent, Retry agent and Build
here, from the panel and from the agent's `run`. Their buttons are disabled and
the title says why. Capture, Grill me, Grill here, triage, PR and dispatch actions stay on.
`FACTORY_FOUNDATIONS=off` lifts the lock. The header then shows an amber **Foundations off** pill (Paused takes precedence); delete the variable or set it to `on` to lock again. `get_state` includes the items and the lock.

The agent can drive the canvas too (`get_state`, `show` with a tab, `state` and
`filter`, and `run` for
`spec`, `retriage`, `retriage-failed`, `gate-pr`, `dispatch`, `rerun-run`), but the gate buttons are
deliberately not exposed to it: approving a spec, starting the agent and
approving a risky PR stay a human click.

Keyboard: `/` filters, `r` refreshes, `1` `2` `3` `4` switch tabs, `o` `c` `a` show open, closed or all, `Esc` clears. Rarely used actions
(Re-triage, Won't fix, Re-run gate) sit in each card's `⋯` menu; gate actions and Won't fix ask
for confirmation in the panel.

The panel is served from a loopback port behind a random path, refreshes every
minute and after each action.
