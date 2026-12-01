#!/usr/bin/env bash
# Creates a repository with the software factory in it: the factory folders of
# this checkout's HEAD (.github/, .devcontainer/, scripts/, docs/), a starter
# README, optionally a sample app, then runs scripts/setup-repo.sh against it
# and asks for the agent token (hidden input, never echoed).
#
# Usage: scripts/new-project.sh <owner/name> [--public] [--sample NAME] [--owner @team]
#                               [--no-setup] [--reset --yes] [-- setup-repo.sh options]
#   --public    create a public repository (default private)
#   --sample    also add .github/factory/samples/NAME/app/ (e.g. todo)
#   --owner     CODEOWNERS owner, in the first commit (default: you, @<gh login>)
#   --no-setup  only push the code; run setup later (the cockpit's Run setup)
#   --reset     the repository exists: delete every issue, release, tag, branch,
#               label, variable, secret and environment in it, turn Actions off,
#               and force-push. For scratch repos that test onboarding; needs --yes.
#   --          the rest goes to scripts/setup-repo.sh (e.g. --no-ruleset, --project TITLE)
# Needs: gh logged in with admin rights on the target (and repo creation).
set -euo pipefail
cd "$(dirname "$0")/.."

usage() { sed -n '7,8p' "$0" | sed 's/^# //' >&2; exit 2; }
repo="${1:-}"; [[ "$repo" == */* ]] || usage
shift
visibility=--private sample="" owner="" setup=true reset=false yes=false setup_args=()
while [ $# -gt 0 ]; do
  case "$1" in
    --public) visibility=--public; shift ;;
    --sample) sample="${2:?--sample needs a name}"; shift 2 ;;
    --owner) owner="${2:?--owner needs a handle}"; shift 2 ;;
    --no-setup) setup=false; shift ;;
    --reset) reset=true; shift ;;
    --yes) yes=true; shift ;;
    --) shift; setup_args=("$@"); break ;;
    *) echo "unknown option: $1" >&2; usage ;;
  esac
done
app=".github/factory/samples/$sample/app"
[ -z "$sample" ] || [ -d "$app" ] || { echo "no sample '$sample' (looked in $app)" >&2; exit 2; }
[ -n "$owner" ] || owner="@$(gh api user -q .login)"

if $reset; then
  self="$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null || true)"
  if [ "${repo,,}" = "${self,,}" ]; then echo "refusing to reset this checkout's own repository ($self)" >&2; exit 1; fi
  $yes || { echo "--reset deletes everything in $repo; pass --yes" >&2; exit 1; }
  api() { gh api "$@" >/dev/null; }
  echo "Resetting $repo"
  api -X PUT "repos/$repo/actions/permissions" -F enabled=false
  for n in $(gh pr list -R "$repo" -s open -L 1000 --json number -q '.[].number'); do gh pr close "$n" -R "$repo" >/dev/null; done
  for n in $(gh issue list -R "$repo" -s all -L 1000 --json number -q '.[].number'); do gh issue delete "$n" -R "$repo" --yes >/dev/null; done
  for t in $(gh release list -R "$repo" -L 1000 --json tagName -q '.[].tagName'); do gh release delete "$t" -R "$repo" --yes --cleanup-tag >/dev/null; done
  gh api "repos/$repo/labels" --paginate -q '.[].name' | while IFS= read -r l; do gh label delete "$l" -R "$repo" --yes >/dev/null; done
  for v in $(gh variable list -R "$repo" --json name -q '.[].name'); do gh variable delete "$v" -R "$repo"; done
  for s in $(gh secret list -R "$repo" --json name -q '.[].name'); do gh secret delete "$s" -R "$repo"; done
  for e in $(gh api "repos/$repo/environments" -q '.environments[].name' 2>/dev/null); do api -X DELETE "repos/$repo/environments/$e"; done
else
  gh repo create "$repo" "$visibility" --description "Built with the agentic software factory" >/dev/null
  echo "Created https://github.com/$repo"
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
git archive HEAD .github .devcontainer scripts docs | tar -x -C "$tmp"
[ -z "$sample" ] || cp -r "$app/." "$tmp"
sed -i -E "s|^(\S+) @\S+|\1 $owner|" "$tmp/.github/CODEOWNERS"
cat > "$tmp/README.md" <<MD
# ${repo#*/}

Built with the agentic software factory.

1. Open the repository in a Codespace (Code > Codespaces), or clone it and
   install the Copilot CLI.
2. Run \`copilot\` and ask for the factory cockpit.
3. Work through its Foundations tab, from **Start here** down.

How the factory works: [docs/how-it-works.md](docs/how-it-works.md).
MD
git -C "$tmp" init -q -b main
git -C "$tmp" add -A
git -C "$tmp" -c user.name="$(git config user.name)" -c user.email="$(git config user.email)" \
  commit -qm "Factory $(git rev-parse --short HEAD)${sample:+ + $sample sample}"
git -C "$tmp" push -q $($reset && echo -f) "https://github.com/$repo.git" main
if $reset; then
  for b in $(gh api "repos/$repo/branches" --paginate -q '.[].name'); do [ "$b" = main ] || api -X DELETE "repos/$repo/git/refs/heads/$b"; done
  for t in $(gh api "repos/$repo/tags" --paginate -q '.[].name'); do api -X DELETE "repos/$repo/git/refs/tags/$t"; done
fi

if $setup; then
  "$tmp/scripts/setup-repo.sh" --repo "$repo" "${setup_args[@]}"
  if [ -z "${GH_AW_AGENT_TOKEN:-}" ] && [ -t 0 ] && ! gh secret list -R "$repo" --env copilot-agent -q '.[].name' --json name 2>/dev/null | grep -qx GH_AW_AGENT_TOKEN; then
    echo
    echo "The agent token: a fine-grained PAT of a user with a Copilot licence, for $repo only,"
    echo "read on Metadata, read/write on Actions, Contents, Issues and Pull requests (docs/factory.md, \"The agent token\")."
    read -r -p "Store it now? [y/N] " ok
    [[ "$ok" == [yY]* ]] && gh secret set GH_AW_AGENT_TOKEN -R "$repo" --env copilot-agent
  fi
fi
echo
echo "Next: https://codespaces.new/$repo?quickstart=1, run copilot, open the factory cockpit."
