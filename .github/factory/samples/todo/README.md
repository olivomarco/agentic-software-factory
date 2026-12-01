# Todo sample

A dependency-free Node 22 todo app (`app/`, the factory's original demo) and
18 issues that exercise every path of the factory. Use it to try the factory
on an empty repository, or to test the factory itself.

## Use it

- New repository: `scripts/new-project.sh you/my-app --sample todo`.
- A repository with the factory and no app yet: the cockpit's Foundations tab,
  **Start from a sample** (a `foundations/sample` pull request), or by hand:
  `cp -rn .github/factory/samples/todo/app/. .`, then commit.

Then work through the cockpit's Foundations tab. Create the issues with
`.github/factory/samples/todo/create-issues.sh` (`--dry-run` lists them first;
`GH_REPO=owner/name` targets another repository). Triage runs on every new
issue by itself; add the `triage` label to run it again.

## Issues

| Issue | What to do | What it exercises |
|---|---|---|
| Add a dark mode toggle | `ready-for-agent` | Happy path: low risk, merges itself after CI + Copilot review |
| Add a todo filter: all, active, completed | `ready-for-agent` | Frontend feature with pure logic and unit tests |
| Add a due date to todos | `ready-for-agent` | Backend + frontend: may exceed the size limit, expect `risk:high` |
| Rename the demo page heading to "My todos" | `ready-for-agent` | Smallest change, fastest end-to-end auto-merge |
| Make the app better | nothing | Triage should answer `needs-info` and write no brief |
| Support a dark theme | nothing | Duplicate of the dark mode toggle: expect `possible-duplicate` |
| Todos can be created with only spaces as the title | nothing | Bug: triage reproduces and writes a brief |
| Persist todos between server restarts | Grill here, then `/spec` | Design decision under the dependency-free constraint |
| Add drag and drop reordering of todos | Grill here | Larger change that overlaps with persistence |
| Show a count of remaining todos in the page title | `ready-for-agent` | Small change |
| Add keyboard shortcut to focus the new todo input | Grill here | Vague edge cases (typing in other fields) |
| Keep long todo titles readable on narrow screens | nothing | Shares a cause with the long URL issue |
| Check whether a long URL pushes todo controls off-screen | nothing | Expect a related-or-duplicate call |
| Keep keyboard focus predictable when deleting a todo | nothing | Investigation only |
| Make accidental todo deletion recoverable | nothing | "Do not implement" must be respected |
| Give the empty todo list a clear first action | nothing | Investigation of an empty state |
| Organise todos into lists | Grill here, `/spec`, `spec:approved` | Full spec path: sub-issues, blocked-by, `factory/spec-N`, integration PR |
| Undo for everything | Grill here, `/spec`, `spec:approved` | Spec path with a cross-cutting design (ADR candidate) |

Suggested first run: "Rename the demo page heading" end to end (watch it merge
itself), then "Organise todos into lists" through the whole spec path.
