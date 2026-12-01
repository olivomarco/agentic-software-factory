# Working on the factory

This repository is the factory itself, not an app: workflows, skills, the
policy scripts and the cockpit. It does not run the factory on itself (the
dispatcher is paused and `FACTORY_FOUNDATIONS` is off here).

## Layout

- `.github/`, `.devcontainer/`, `scripts/`, `docs/`: the factory, copied into
  every project. Keep them free of anything specific to one app.
- `.github/factory/samples/todo/`: the sample app and issues a project can start from.
- Root files and `dev/`: for developing the factory only.

## Commands

- `node --test ".github/factory/*.test.cjs" ".github/extensions/factory-cockpit/*.test.mjs"`: every test.
- `dev/reset-test-repo.sh <owner/repo>`: wipe a scratch repo and push the
  factory plus the todo sample, to test onboarding end to end.

## Rules

- Zero dependencies. Node 22 built-ins only.
- Add or update a test next to every behavior change.
- Workflow sources are the `.md` files; recompile `.lock.yml` with `gh aw compile`.
- PR bodies: the `pr` skill, with `**Door:** one-way|two-way`.
