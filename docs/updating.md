# Factory updates

This repository was created by a factory hub. `.github/factory/version.json`
records the hub (`source`, `host`), the factory release (`ref`, `sha`) and the
request that created or last updated it.

## Asking for an update

The cockpit's Foundations tab shows **Factory update** when the hub has a
newer release; **Request update** opens the hub's form, pre-filled. Or open
the hub's **Update factory projects** form yourself. After an approver adds
`update:approved`, the hub opens a pull request here from
`factory/update-<release>`.

## What the pull request changes

The hub compares its two releases and applies each change to this
repository's copy of the file, three-way, so your edits stay:

- A file you never touched is replaced by the new version.
- A file you edited gets the factory's change merged in. Where both changed
  the same lines, the file has conflict markers
  (`<<<<<<< this repository` ... `>>>>>>> factory after`) and the pull
  request gets `hold`. Resolve them on the branch, then remove `hold`.
- A file the factory removed is deleted only if you never changed it.
- A file you deleted is not added back.
- Files that came from your stack preset follow the preset's changes, not the
  factory's own versions of them.

These are never touched; they belong to this repository after creation:
`.github/CODEOWNERS`, `.github/factory/stack.json`,
`.github/factory/models.json` and your root files (`README.md`,
`CONSTITUTION.md`, `AGENTS.md`, ...). The pull request lists them under "Not
changed" when the factory changed its own copies, so you can port what you
want. `.github/factory/version.json` moves to the new release.

The hub also re-runs `scripts/setup-repo.sh --no-ruleset` (labels, variables,
the agent token). If the rulesets changed, the pull request says so: after
merging, a repository admin runs `scripts/setup-repo.sh` to apply them.

The pull request touches workflows, so the risk gate rates it high and a human
reviews it. Its body has the changelog.

## Repositories created before the hub

Without `version.json`, fill **Current version** in the update form with the
factory release the repository was copied from. The first update writes
`version.json`.
