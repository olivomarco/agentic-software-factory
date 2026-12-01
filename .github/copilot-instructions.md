# Copilot instructions

Read `CONSTITUTION.md`, `AGENTS.md` (commands and conventions),
`CODING_STANDARDS.md` and `ARCHITECTURE.md` before changing or reviewing code.
When reviewing, cite violated rules by their heading: `[Constitution]
<article>` for the constitution, `[Standards] <heading>` for the others.

- Add or update a test next to every behavior change; the test command in
  `AGENTS.md` must pass.
- Never modify `.github/` as part of a feature or review change, unless the
  ticket itself is about `.github/` (factory work); then review fixes may change
  it too. See `AGENTS.md` Boundaries.
