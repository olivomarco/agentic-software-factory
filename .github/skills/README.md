# Skills

Except `ponytail`, vendored from [mattpocock/skills](https://github.com/mattpocock/skills) at
commit `6f7f7831a625f040a8e06a0e7954826b87ce775a`, MIT licence (see
`LICENSE-mattpocock-skills`). Copied unchanged, minus the `agents/` metadata,
except `code-review`, adapted so Copilot code review can run it on pull
requests (see the note at the top of its `SKILL.md`). `retro` and
`writing-for-agents` come from the later commit
`bbadaa631c37af594e5a05c9cefacd9956136b18`, copied unchanged.

`ponytail` is copied unchanged from
[DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail) at commit
`ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10`, MIT licence (see
`LICENSE-ponytail`). Coding agents load it automatically in `full` mode via
`AGENTS.md` and the `factory-implementer` instructions. It guides simplicity,
not exceptions to the factory's testing, review or PR evidence requirements.

`impeccable` is copied unchanged from
[pbakaus/impeccable](https://github.com/pbakaus/impeccable) at commit
`89dd7ea1627fa5a68fc528212293fa9e46ee8972` (skill 4.12.0), Apache 2.0 licence
(see `LICENSE-impeccable`). Its edit hook (`.github/hooks/impeccable.json`) is
vendored and does nothing without the engine. Its launcher downloads a checksum-verified engine binary on first run,
which a locked-down cloud agent may not reach; the skill then falls back to
reading `PRODUCT.md` and `DESIGN.md` directly.

`map-codebase` is adapted from `acquire-codebase-knowledge` in
[github/awesome-copilot](https://github.com/github/awesome-copilot) at commit
`67a90f3aeaee0d2bb5c71bb6cc173ae1e648e1e3`, MIT licence (see
`LICENSE-awesome-copilot`). It drafts `ARCHITECTURE.md`, `CODING_STANDARDS.md`
and `GLOSSARY.md` with a cited file behind every claim, instead of the
upstream seven knowledge docs, and drops the upstream scan script.

`humanize-content` comes from
[olivomarco/ai-dev-skills](https://github.com/olivomarco/ai-dev-skills) at commit
`945164c21d37d672e796022135c916f9373398e1`, without its `evals/`. It writes in
a fixed professional, direct voice instead of asking for one and saving it to
`TONE-OF-VOICE.md`.

| Skill | Used by |
| --- | --- |
| `ponytail` | coding agents, including `factory-implementer`, before implementation and review fixes; no manual activation |
| `grilling`, `grill-with-docs`, `domain-modeling` | the cockpit canvas session (Grill here) |
| `prototype` | offered by the cockpit's grilling and architecture review prompts when a state-model or UI question needs a throwaway prototype; the verdict feeds `to-spec` |
| `to-spec` | the cockpit canvas session and `/spec` |
| `to-tickets` | the `plan` workflow after `spec:approved` |
| `triage` | the cockpit canvas session and the `triage` workflow |
| `implement`, `tdd`, `pr` | the `factory-implementer` custom agent, one ticket per cloud agent session |
| `diagnosing-bugs` | the `factory-implementer` agent on bug tickets (feedback loop before the fix); `triage` names the loop in bug briefs |
| `code-review` | Copilot code review on every pull request; `implement` for its self-review |
| `improve-codebase-architecture` | the weekly `architecture-scout` workflow (report only) and the cockpit's Architecture review (report and grilling) |
| `codebase-design` | `tdd` and `improve-codebase-architecture`: deep modules, seams, the deletion test |
| `retro` | the `retro` workflow on friction that repeats across merged agent PRs, and the weekly `retro-prune` workflow (both open `retro` PRs); `/retro` in a local session after a hard run |
| `humanize-content` | any agent writing prose (docs, PR bodies, issue comments, UI copy), loaded through its description |
| `impeccable` | Loaded on tickets touching `frontend/`, refine and fix commands only (`polish`, `harden`, `clarify`, `adapt`, `onboard`); other commands only when named explicitly (`/impeccable shape`, `audit`, ...) |
| `writing-for-agents` | `retro`, when it writes a pointer, a standard or a skill change |
| `map-codebase` | the cockpit's Foundations panel, Map codebase item |
| `deployment-decision` | the Copilot CLI (a maintainer runs it) and the cockpit's Apply/Redo on the optional deployment Foundations item |
| `implement-spec` | the local fast lane: one Copilot CLI session (Codespace or laptop) builds a whole approved spec |

`implement`, `implement-spec`, `pr` and `improve-codebase-architecture` only
run when named explicitly; the custom agent, the workflows and the cockpit
name them.

The repo-specific configuration these skills read lives in `docs/agents/`.
To update, re-copy from the corresponding upstream and keep its commit hash above current.
