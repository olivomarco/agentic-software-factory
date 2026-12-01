# Contributor instructions

Demo todo app that exercises the SDLC factory. Node 22, zero dependencies.

## Read first

- `CONSTITUTION.md`: the principles behind every rule; decide by it when no rule covers a case.
- `CODING_STANDARDS.md`: before writing or reviewing code.
- `ARCHITECTURE.md`: before adding a module, route, file or dependency.
- `GLOSSARY.md` and `docs/adr/`: before naming a concept or making a lasting decision (see `docs/agents/domain.md`).

## Commands

- `npm start`: http://localhost:3000 (`PORT` overrides)
- `npm test`: every test

## Boundaries

- Feature and review changes stay in app code and docs. Changes to `.github/`, `.devcontainer/`, `scripts/` and the rule files above go in their own pull request; the risk gate (and `CODEOWNERS`, for code that runs) holds them for a human. The exception is a ticket that is itself about those paths (factory work): its implementation and review fixes may change them, and the risk gate still holds the pull request for a human.
- Environment setup: `scripts/bootstrap.sh` (dev container, cloud agent, CI).

## Skills

Before implementing code or addressing review feedback, load `.github/skills/ponytail/SKILL.md` in `full` mode, without announcing it. The constitution wins over it.

- Tickets: GitHub issues with sub-issues and blocked-by edges, see `docs/agents/issue-tracker.md`.
- Labels: `docs/agents/triage-labels.md`.
- PR bodies: the `pr` skill, with `**Door:** one-way|two-way`.
- Which skill does what in the factory: `.github/skills/README.md`.
