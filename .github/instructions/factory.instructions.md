---
applyTo: ".github/**,scripts/**,.devcontainer/**,docs/**"
---

# Working on the factory

The factory is `.github/`, `.devcontainer/`, `scripts/` and `docs/`: workflows,
skills, the policy scripts and the cockpit. Every project gets a copy, from the
template or `scripts/new-project.sh`. Keep it free of anything specific to one
app; the app's own rules live in its root files (`AGENTS.md`, `CONSTITUTION.md`, ...).

- Tests: `node --test ".github/factory/*.test.cjs" ".github/extensions/factory-cockpit/*.test.mjs"`.
- Zero dependencies, Node 22 built-ins only. Add or update a test next to every behavior change.
- Workflow sources are the `.md` files; recompile the `.lock.yml` files with `gh aw compile`.
- `.github/factory/samples/<name>/app/` is a sample app, copied to a project's root on request; it is not this repository's code.
- Onboarding test: `scripts/new-project.sh <scratch/repo> --reset --yes --sample todo --no-setup`, then open the cockpit on it.
