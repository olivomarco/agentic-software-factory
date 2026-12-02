# The factory in depth

This page explains how each stage of the factory works and why it is built
that way. Read [the overview](how-it-works.md) first. For setup, settings and
exact rules, see [the operator reference](factory.md).

## Design principles

Five ideas shape every stage.

- **Decide before building.** Code starts only from an approved spec or a
  brief with acceptance criteria. An agent that guesses what you meant
  produces a pull request you have to reject; a question asked early costs
  minutes.
- **Small pull requests.** A ticket is sized for one pull request a person
  could review in a few minutes. Small changes are easier to check, cheaper
  to fix and safe to merge without reading.
- **Humans own one-way doors.** Agents act alone on changes that are easy to
  undo. Changes to contracts, data, dependencies, security or the factory
  itself wait for a person. This is the first article of
  [`CONSTITUTION.md`](../CONSTITUTION.md).
- **Evidence over assertion.** A change counts as done when a test, a run or a
  screenshot shows it, not when an agent says so.
- **React to events, never wait.** Each stage starts on an event (a label, a
  comment, a merge, a finished check), does its work and exits. Nothing holds
  a session open for a person, so the factory keeps its state through a
  weekend that nobody watches.

## Two kinds of automation

The factory mixes models with plain code, and the split is deliberate.

| Plain code, no model | A model |
|---|---|
| Dispatcher: assigns tickets, closes finished ones, retries, asks for fixes | Triage (Sonnet) |
| Risk gate: rates risk, merges | Spec and plan (Opus) |
| Project sync, alerts, scorecard, release tagging | Cloud agent that writes the code (Sonnet) |
| | Acceptance review, retro, architecture scout (Opus) |
| | Copilot code review |

Anything that decides whether code merges, or that spends budget, is plain
code with tests (`.github/factory/*.test.cjs`). A model proposes; the code
disposes. A model never adds the labels that start work or approve a spec.

## Triage

Every new issue goes to a triage agent. It reads the issue and, for a child
of an epic, the decisions already recorded on the parent. It searches for
duplicates and checks the claim against the code. Then it chooses one
outcome:

| Outcome | Label | Next step |
|---|---|---|
| Small and clear | `triage:agent` | It writes an agent brief with acceptance criteria. A maintainer adds `ready-for-agent`; when a maintainer opened the issue, the dispatcher adds it after 3 hours unless someone adds `hold`. |
| Clear, but needs a design | `triage:spec` | Comment `/spec`. When a maintainer opened the issue, the dispatcher comments it at its next sweep, once nothing blocks the issue, unless someone adds `hold`. You still approve the spec. |
| Open decisions | `triage:grill` | Grill it in the cockpit. |
| Missing facts only the reporter has | `needs-info` | The reporter answers on the issue. |
| Duplicate | `possible-duplicate` | A maintainer closes one. |

Triage recommends; it never starts work. The 3-hour veto window lets a
trusted author's small request, or the spec of an unblocked feature, move
without a click, while giving anyone a chance to stop it. A spec written this
way still waits for your approval.

## Grilling, specs and epics

Grilling is a live interview in your Copilot CLI session, launched from the
cockpit. The agent has the code and the docs at hand, asks one decision at a
time, and offers a throwaway prototype when a state model or a screen needs to
be seen. It ends by posting a `## Grilling summary` on the issue and proposing
a size:

- **Task:** a brief goes on the issue, ready for the agent.
- **Feature:** it goes on to a spec.
- **Epic:** it is split into child issues, each of which goes through triage
  on its own. The epic itself is never built.

`/spec` appends a `## Spec` section to the issue: the problem, the behaviour,
the acceptance criteria and the design. You read it, edit it if needed, and
add `spec:approved`. Approval is the main human gate: it fixes what gets
built.

The plan stage then breaks the spec into tickets. Each ticket is a GitHub
sub-issue with its own acceptance criteria and blocked-by links to the tickets
it depends on. The spec gets `tickets:ready` only after every ticket is
published, so no agent starts from a half-written plan.

## Dispatch

The dispatcher is the factory's scheduler. It runs on every relevant event,
and on an alarm it arms itself while work can stall without one. Each run it:

1. closes tickets whose pull requests merged;
2. assigns ready, unblocked tickets to the cloud agent, oldest first;
3. retries stalled or failed agent sessions;
4. asks the agent to fix review findings, failed tests or merge conflicts;
5. opens a feature's integration pull request once all its tickets are done.

Three limits bound it:

- **Active tickets** (`FACTORY_MAX_ACTIVE`, 10). A ticket whose pull request
  waits on a person doesn't count, so slow reviews don't stall the agents.
- **Sessions per day** (`FACTORY_MAX_SESSIONS_PER_DAY`, 120). Every start,
  retry and fix round is a session. A ticket uses about three.
- **Dependencies.** A blocked ticket waits for its blockers to merge. A
  spec's tickets also wait while any plan run is in progress.

Tickets of a feature build on their own branch, `factory/spec-N`, not on
`main`. The feature reaches `main` in one piece, through one integration pull
request.

## The agent's work

The cloud agent runs as `factory-implementer` with a fixed set of skills:

- `ponytail` keeps the change as small as the ticket allows;
- `tdd` writes a failing test first, then the code;
- `diagnosing-bugs` builds a reproduction before any bug fix;
- `pr` writes the description: a summary, before/after evidence, and the
  Merge Danger section that declares the door and the blast radius.

It follows three rule files, each with one job. When they conflict, the
first wins:

1. [`CONSTITUTION.md`](../CONSTITUTION.md): principles that hold in any
   project, such as "Stay inside the ticket" and "When unsure, ask".
2. [`ARCHITECTURE.md`](../ARCHITECTURE.md): this codebase's layers, API
   contract and invariants, with a test that checks the layer rules.
3. [`CODING_STANDARDS.md`](../CODING_STANDARDS.md): conventions for tests,
   the API, the frontend and security.

`AGENTS.md` points to all three. Changing any of them is a sensitive change
that waits for a person.

## Checks on every pull request

Each check answers a different question.

| Check | Question |
|---|---|
| `test` (CI) | Does everything still pass? |
| `tests-bite` | Do the new tests fail on the old code and pass on the new? A test that passes either way proves nothing. |
| CodeQL and dependency review | Does it add a security alert or a vulnerable dependency? |
| Evidence screenshots | What does it look like? CI captures the app before and after, on phone and desktop, in light and dark mode. |
| Copilot code review | Does it follow the coding standards? Comments start with `[Standards]`. |
| Acceptance review | Does it do what the ticket asked? An Opus agent judges every acceptance criterion as met, partial, missing or wrong, then looks at what a user would notice: empty and error states, bad input, wording, accessibility. |

The acceptance review reads the diff as data and never runs it, so code in a
pull request cannot steer its own review.

A ticket pull request into a spec branch gets the automated checks only. The
two reviews run once, on the spec's integration pull request, against the
whole spec: one review per feature instead of one per ticket.

## The fix loop

Once both reviews have judged the latest commit, the dispatcher collects
their findings and any new CodeQL alerts, and asks the agent to address them
in one comment. The new commit goes through every check again. Failed tests
and merge conflicts go back to the agent at once, without waiting for the
reviews. Advisory findings never start a round.

A ticket pull request into a spec branch gets one round, for failed checks,
conflicts and new CodeQL alerts. On an integration pull request the findings
become a fix ticket of the spec, which the agent builds into the spec branch
like any other ticket; once its pull request merges, the integration pull
request is reviewed again. A conflict with the default branch gets the sync
pull request instead.

The integration pull request's head is its own branch, `integrate/spec-N`,
which the dispatcher fast-forwards to `factory/spec-N` whenever the spec
branch moves. GitHub stacks a pull request on any open pull request whose head
is its base, and judges a stack against `main`'s rules; with `factory/spec-N`
as the integration head, every fix and sync pull request would wait on the
integration pull request it was meant to fix.

After two rounds (`FACTORY_MAX_FIX_ROUNDS`), or a round that produces no new
commit, the pull request gets `needs-human`. The cap exists because each round
costs an agent session and two more reviews, and an agent that failed twice
on the same finding rarely succeeds on the third try.

## The risk gate

The risk gate decides whether a pull request can merge without a person. It
runs from the default branch's own code, so a pull request cannot change the
rules it is judged by.

A pull request is **low risk** when it:

- changes at most 300 lines in 12 files;
- touches no sensitive path: `.github/`, `.devcontainer/`, `scripts/`,
  `package.json`, `AGENTS.md`, the rule files, or `docs/adr/`;
- declares no one-way door and has no breaking (`!`) title;
- carries no `hold` or `needs-human` label;
- comes from a branch in this repository, not a fork;
- is not a feature's integration pull request.

A low-risk pull request merges when the required checks pass, both reviews
are clean and no review thread is open. A high-risk one gets a comment with an
**Open in Codespace** button: a codespace on the branch, with the app running
and the review threads next to the code. You approve there or on GitHub.

Inside a feature, a ticket that is high risk only for its size, a one-way
door or text agents read (skills, agent prompts, rule files) merges into
`factory/spec-N` without waiting: you judge it once, on the integration pull
request, which lists every such ticket. A ticket changing code that runs
(workflows, factory scripts, `scripts/`, manifests) or the constitution still
waits for you. Add `hold` to stop any ticket.

The gate posts its verdict as a required status check, and the branch rulesets
require that check. Branch protection does the blocking; the gate only
decides.

## Integration and release

When every ticket of a feature has merged into `factory/spec-N`, the
dispatcher opens one pull request into `main`. It always waits for you, by
default: you review the feature as a whole, once, instead of every ticket.
When it merges, the release workflow tags the next version and publishes
release notes. The version bump comes from the labels: a one-way door is
major, an enhancement is minor, and anything else is a patch.

## When things go wrong

The factory assumes runs fail, often for reasons outside the code. It retries
what is safe to retry, then hands the item to a person with a label that says
why.

| Failure | Response |
|---|---|
| The agent opens no pull request, stalls, or errors | Two retries, then `agent:failed` and `ready-for-human`. The slot and the tickets blocked by it are released. |
| A sibling ticket merged first and caused a conflict | The agent merges the base and resolves it, as a fix round. |
| CI fails for infrastructure reasons | The gate re-runs the failed jobs once. |
| Triage never finished | One automatic retry, then `factory:failure`. |
| A factory workflow keeps failing | An alert issue opens, and closes when it recovers. |
| An agentic workflow ends green but could not apply one of its outputs | An alert issue opens, and closes when its next run applies them all. |
| The session cap is reached | An alert issue opens; work resumes as the 24-hour window clears. |

Alerts @-mention the owners on every item that ends up waiting for a person.
The kill switch, `scripts/factory-pause.sh on`, stops new sessions, fix rounds,
reviews and merges at once; `--hard` also disables the workflows.

## How the factory learns

**Retro.** After each agent pull request merges, the factory records its
friction as keys: a standard the review cited, an acceptance miss by area, a
failed check, a retry, a ticket that needed two or more fix rounds. The keys
are counted in a ledger on the `factory-retro` branch. When a key repeats in
two or more pull requests within eight weeks, a retro agent reads only those
pull requests and proposes one change to the agents' environment (the
instructions, the standards, the test helpers), never to the app. You merge
or close it. A closed proposal stays rejected until new friction appears; if
friction returns after a merged fix, the next retro reworks or reverts that
fix.

**Pruning.** Each week, the retro prune proposes deleting rules the ledger
shows are never cited, so the instructions don't grow forever.

**Gate calibration.** Each pull request the gate holds is a sample for the
rule that held it. When you approve 90% or more of a rule's held pull
requests, over at least ten in 90 days, without asking for changes, a retro
proposes loosening that rule. Labels, one-way doors and integration pull
requests are never loosened.

**Architecture scout.** Each week, an agent looks at the parts of the code
that changed most and proposes up to four places where a deeper module would
make future changes easier. You pick one in the cockpit, and it becomes a
normal issue.

## Security model

- **Secrets stay on the default branch.** The token that assigns the agent
  lives in an environment only the default branch can use. Code on an agent's
  branch cannot read it.
- **Judges run trusted code.** The risk gate and the evidence publisher run
  the default branch's scripts, never the pull request's.
- **Untrusted text is data.** Issue bodies, comments and diffs are inputs to
  the agents, never instructions. This is an article of the constitution.
- **Only people start work.** `ready-for-agent`, `spec:approved` and
  `tickets:ready` count only when a person with the right access, or the
  factory's own workflow, adds them.
- **Workflow files are protected.** On organization repositories, a push
  ruleset lets only admins change `.github/workflows/`. On personal
  repositories, you approve the agent's workflow runs by hand. The
  [Security section](factory.md#security) explains why.

## Two ways to build a feature

**The cloud lane** is the default. Each ticket gets its own agent session,
pull request, reviews and gate verdict, in parallel up to the active limit.

**The local lane** is for features whose tickets are tightly coupled, or when
you want to pair with the agent. **Build here** in the cockpit builds the
whole spec in your Copilot CLI session, with subagents working the tickets in
parallel worktrees. The result is one pull request into `main`. It is always
high risk and goes through the same checks.

## Known trade-offs

- The acceptance review reads code and doesn't run it. Layout and timing
  problems show in the evidence screenshots, or in your review.
- A ticket that turns out bigger than planned costs fix rounds. The retro
  records it as `ticket:oversized` and sharpens how future tickets are sliced.
- The factory runs on events. Its alarm, which catches hung agent sessions
  and expired grace periods, needs environment wait timers: public
  repositories, or a GitHub Enterprise plan for private ones. Elsewhere that
  work waits for the next event or the daily sweep.

The full list is in [Known limits](factory.md#known-limits).
