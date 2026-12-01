// Tags a release when a feature ships: the merged pull request is a spec's
// integration PR (factory/spec-N) or a local-lane one (local/spec-N). Plain
// code, no model: the version comes from the PR labels and the tag is created
// with the workflow token. Ticket PRs merge into the spec branch, so they
// never reach this.

const { integrationSpec, isLocalSpecBranch } = require("./policy.cjs");

const SEMVER_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

function isReleasePr(pr, defaultBranch) {
  if (!pr.merged || pr.base.ref !== defaultBranch) return false;
  return integrationSpec(pr.head.ref) !== null || isLocalSpecBranch(pr.head.ref);
}

// door:one-way or a `!` title is major, enhancement is minor, the rest patch.
function bump(pr) {
  const labels = (pr.labels || []).map((l) => l.name);
  if (labels.includes("door:one-way") || /^\w+(\([^)]*\))?!:/.test(pr.title)) return "major";
  return labels.includes("enhancement") ? "minor" : "patch";
}

function latestVersion(tags) {
  const versions = tags
    .map((t) => SEMVER_TAG.exec(t))
    .filter(Boolean)
    .map((m) => m.slice(1).map(Number));
  return versions.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]).pop() || [0, 0, 0];
}

function nextTag(tags, level) {
  const [major, minor, patch] = latestVersion(tags);
  if (level === "major") return `v${major + 1}.0.0`;
  if (level === "minor") return `v${major}.${minor + 1}.0`;
  return `v${major}.${minor}.${patch + 1}`;
}

async function release({ github, context, core, paused }) {
  const { owner, repo } = context.repo;
  const pr = context.payload.pull_request;
  const defaultBranch = context.payload.repository.default_branch;
  if (!isReleasePr(pr, defaultBranch)) return;
  if (paused) return core.info("Factory paused: no release.");

  const tags = (await github.paginate(github.rest.repos.listTags, { owner, repo, per_page: 100 })).map((t) => t.name);
  const tag = nextTag(tags, bump(pr));
  const sha = pr.merge_commit_sha;
  await github.rest.repos.createRelease({
    owner,
    repo,
    tag_name: tag,
    target_commitish: sha,
    name: tag,
    generate_release_notes: true,
  });
  core.info(`Released ${tag} at ${sha} for #${pr.number}`);
}

module.exports = { release, isReleasePr, bump, nextTag };
