# Copilot instructions

Read `CONSTITUTION.md`, `AGENTS.md` (commands and conventions),
`CODING_STANDARDS.md` and `ARCHITECTURE.md` before changing or reviewing code.
When reviewing, cite violated rules by their heading: `[Constitution]
<article>` for the constitution, `[Standards] <heading>` for the others.

- Add or update a `*.test.js` next to every behavior change; `npm test` must pass.
- The project is dependency-free; do not add packages.
- Never modify `.github/` as part of a feature or review change, unless the
  ticket itself is about `.github/` (factory work); then review fixes may change
  it too. See `AGENTS.md` Boundaries.
