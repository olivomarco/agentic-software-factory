# Triage labels

The skills speak in terms of five canonical triage roles. This repo uses the
same strings.

| Role in mattpocock/skills | Label in this repo | Meaning |
| --- | --- | --- |
| `needs-triage` | `needs-triage` | A maintainer needs to evaluate this issue |
| `needs-info` | `needs-info` | Waiting on the reporter for facts only they have (open decisions get `triage:grill` instead) |
| `ready-for-agent` | `ready-for-agent` | Fully specified; the factory assigns the Copilot cloud agent |
| `ready-for-human` | `ready-for-human` | Needs a human implementer |
| `wontfix` | `wontfix` | Will not be actioned |

Category labels: `bug`, `enhancement`.

Factory labels (set by workflows or maintainers, never by the triage skill):

| Label | Set by | Meaning |
| --- | --- | --- |
| `spec` | `/spec` | The issue body holds a spec waiting for approval |
| `spec:approved` | a maintainer | Human gate: break the spec into tickets and build it |
| `tickets:ready` | plan | Every ticket of the spec is published; until then dispatch starts none of them |
| `status:in-progress` | dispatch | The cloud agent is working on this ticket |
| `possible-duplicate` | triage | Triage found a likely duplicate |
| `triage:agent` | triage | With `needs-triage`: small and clear, with a brief; a maintainer approves it (`ready-for-agent`), or the dispatcher does after `FACTORY_AUTO_READY_HOURS` when a writer opened the issue and nobody added `hold` |
| `triage:grill` | triage | With `needs-triage`: open decisions to settle in a grilling session |
| `triage:spec` | triage | With `needs-triage`: clear what and why, needs a design; `/spec` it, or the dispatcher does at its next sweep once nothing blocks it, when a writer opened the issue and nobody added `hold` |
| `risk:low` / `risk:high` | risk gate | Result of the merge risk policy on a PR |
| `hold` | a maintainer | Force human review on a PR, whatever its risk; on a `triage:agent` issue, stop the automatic approval |
| `human-approved` | a maintainer | Human sign-off on a high-risk PR (counts as approval) |
| `needs-human` | dispatch | The review fix loop gave up on a PR; a human resolves and approves |
| `architecture` | architecture scout | Weekly report of deepening candidates; pick one in the cockpit, triage skips it |
| `retro` | retro, retro prune | PR changing the agent's environment after repeated friction, or pruning it. Test files and `docs/agents/` only: the risk gate may merge it; otherwise merge or close it (closed = rejected) |
| `lane:local` | the cockpit's Build here | The spec is built locally with `implement-spec`; dispatch skips its tickets |
| `lane:session` | dispatch | One cloud agent session builds all the spec's tickets in one PR into its spec branch; dispatch skips the others until it merges or fails |
| `epic` | a cockpit grilling session | Parent of several feature issues (sub-issues), each grilled or `/spec`'d on its own; the epic itself is never `/spec`'d, the queue hides it and a maintainer closes it |

Only a maintainer adds `ready-for-agent` to a standalone issue; the plan
workflow adds it to tickets cut from an approved spec, and those tickets start
only once the spec has `tickets:ready`.
