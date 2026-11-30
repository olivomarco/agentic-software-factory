# How the factory works

You describe what you want in a GitHub issue. The factory turns it into small,
tested pull requests that the Copilot cloud agent writes, and it merges the
safe ones itself. You make the product decisions and review the risky changes;
you no longer read every diff.

This page is the overview. [The deep dive](deep-dive.md) explains how each
stage works and why, and [the operator reference](factory.md) covers setup and
every setting.

## From idea to production

```mermaid
flowchart LR
    idea([Idea or bug]) --> triage[Triage]
    triage -->|small and clear| ticket[Ticket]
    triage -->|needs decisions| grill[Grilling with you]
    grill --> spec[Spec]
    spec -->|you approve| plan[Tickets with dependencies]
    plan --> ticket
    ticket --> agent[Cloud agent writes a PR]
    agent --> checks[Tests, reviews, risk gate]
    checks -->|low risk, or large inside a feature| merged([Merged])
    checks -->|high risk| you[You review]
    you --> merged
```

1. **Capture.** Open an issue, or type the idea in the cockpit. An agent
   triages it within minutes: it checks the code, looks for duplicates, and
   says what the issue needs next.
2. **Decide.** A small, clear request gets a brief for the agent straight
   away. A bigger one needs decisions only you can make, so the cockpit
   interviews you ("grilling") and records the answers. A feature then gets a
   written spec, which you approve.
3. **Plan.** The approved spec is split into small tickets, each with
   acceptance criteria and links to the tickets it depends on.
4. **Build.** The Copilot cloud agent takes up to ten tickets at once, in
   dependency order. Each ticket becomes one pull request with tests and
   before/after evidence.
5. **Check.** Every pull request goes through CI, a security scan, a check
   that the new tests actually catch the change, a code review against the
   coding standards, and an acceptance review against the ticket. When a
   review finds a problem, the agent fixes it, up to two rounds.
6. **Merge.** The risk gate merges small changes that stay away from sensitive
   files. Everything else waits for a person. A finished feature arrives as
   one integration pull request that you review as a whole.

## Where you decide

The factory runs on its own between these points. Everything else is
automatic.

| You decide | When |
|---|---|
| What gets built | You approve each spec. Small requests you opened start on their own after 3 hours unless you add `hold`; specs are written right after triage, once nothing blocks them. |
| Risky changes | Pull requests that are large, touch the factory's own files or rules, or declare a hard-to-undo change wait for your approval. Inside a feature only changes to code that runs wait; you judge the rest on the integration pull request. |
| Finished features | Each feature's integration pull request waits for your review. |
| When to stop | `hold` stops a single merge; `scripts/factory-pause.sh on` stops everything. |

When something needs you, the factory @-mentions you and the cockpit lists it
under **Needs attention**, oldest first.

## Why you can trust a merge you didn't read

A pull request merges without a person only when all of these hold:

- it changes at most 300 lines in 12 files;
- it touches no sensitive path: workflows, scripts, dependencies, or the rule
  files;
- its description doesn't declare a change that is hard to undo;
- the tests pass, and the new tests fail on the old code;
- CodeQL finds no new high-severity alert;
- the code review and the acceptance review have no open findings.

Every merged change is a squash commit that one revert undoes. The rule files
(`CONSTITUTION.md`, `ARCHITECTURE.md`, `CODING_STANDARDS.md`) tell every agent
how to work here, and a change to any of them always waits for a person.

## It improves with use

- **Friction becomes fixes.** When the same problem slows down two or more
  pull requests, a retro agent proposes a change to the instructions, the
  standards or the tests, as a pull request you accept or reject.
- **The gate learns from you.** If you keep approving a rule's held pull
  requests without changes, the factory proposes loosening that rule.
- **A weekly scorecard** shows merges, fix rounds, retries and lead time
  against the week before.

## Limits that keep cost in check

- At most 10 tickets build at once, and at most 120 agent sessions start a day.
- Each pull request gets at most two fix rounds before a person takes over;
  a ticket inside a feature gets one, and the reviews run once per feature.
- A failed agent session is retried twice, then handed to a person.

You can change all three in the repository variables.

## Where you work

- **The cockpit**, a canvas in Copilot CLI, is the control room: the idea box,
  triage verdicts, grilling, specs to approve, epics with their progress, and
  pull requests with their risk and review status. Start `copilot` in the
  repository and ask it to open the factory cockpit. See
  [its README](../.github/extensions/factory-cockpit/README.md).
- **GitHub** carries the state: issues, labels, pull requests and an optional
  Project board. Everything the cockpit does, you can also do with a label or
  a comment.

## Get started

1. Follow [Setup](factory.md#setup) to prepare a repository.
2. Open an issue that describes a small change, with what should be true when
   it is done.
3. Watch it in the cockpit: triage, then the agent's pull request, then the
   merge.
