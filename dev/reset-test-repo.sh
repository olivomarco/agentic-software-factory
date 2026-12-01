#!/usr/bin/env bash
# Wipes a scratch repository back to "never set up" and pushes this checkout's
# factory (HEAD of .github/, .devcontainer/, scripts/, docs/) plus the todo
# sample app, so the cockpit's onboarding can be tested end to end.
# Deletes every issue, release, tag, branch, label, variable, secret and
# environment in the target, and turns Actions off. Needs admin on the target.
# Usage: dev/reset-test-repo.sh <owner/repo> --yes [--no-sample] [--issues]
set -euo pipefail
cd "$(dirname "$0")/.."

repo="${1:?usage: dev/reset-test-repo.sh <owner/repo> --yes [--no-sample] [--issues]}"
shift
yes=false sample=true issues=false
for a in "$@"; do
  case "$a" in
    --yes) yes=true ;;
    --no-sample) sample=false ;;
    --issues) issues=true ;;
    *) echo "unknown option: $a" >&2; exit 2 ;;
  esac
done
self="$(gh repo view --json nameWithOwner -q .nameWithOwner)"
if [ "${repo,,}" = "${self,,}" ]; then
  echo "refusing to reset the factory repository itself ($self)" >&2
  exit 1
fi
$yes || { echo "this deletes everything in $repo; pass --yes" >&2; exit 1; }

api() { gh api "$@" >/dev/null; }
echo "Actions off"
api -X PUT "repos/$repo/actions/permissions" -F enabled=false

echo "Pull requests, issues, releases"
for n in $(gh pr list -R "$repo" -s open -L 1000 --json number -q '.[].number'); do gh pr close "$n" -R "$repo" >/dev/null; done
for n in $(gh issue list -R "$repo" -s all -L 1000 --json number -q '.[].number'); do gh issue delete "$n" -R "$repo" --yes >/dev/null; done
for t in $(gh release list -R "$repo" -L 1000 --json tagName -q '.[].tagName'); do gh release delete "$t" -R "$repo" --yes --cleanup-tag >/dev/null; done

echo "Labels, variables, secrets, environments"
gh label list -R "$repo" -L 1000 --json name -q '.[].name' | while IFS= read -r l; do gh label delete "$l" -R "$repo" --yes >/dev/null; done
for v in $(gh variable list -R "$repo" --json name -q '.[].name'); do gh variable delete "$v" -R "$repo"; done
for s in $(gh secret list -R "$repo" --json name -q '.[].name'); do gh secret delete "$s" -R "$repo"; done
for e in $(gh api "repos/$repo/environments" -q '.environments[].name' 2>/dev/null); do api -X DELETE "repos/$repo/environments/$e"; done

echo "Code"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
git archive HEAD .github .devcontainer scripts docs | tar -x -C "$tmp"
$sample && cp -r .github/factory/samples/todo/app/. "$tmp"
git -C "$tmp" init -q -b main
git -C "$tmp" add -A
git -C "$tmp" -c user.name="$(git config user.name)" -c user.email="$(git config user.email)" \
  commit -qm "Factory $(git rev-parse --short HEAD)$($sample && echo ' + todo sample')"
git -C "$tmp" push -qf "https://github.com/$repo.git" main
for b in $(gh api "repos/$repo/branches" --paginate -q '.[].name'); do
  [ "$b" = main ] || api -X DELETE "repos/$repo/git/refs/heads/$b"
done
for t in $(gh api "repos/$repo/tags" --paginate -q '.[].name'); do api -X DELETE "repos/$repo/git/refs/tags/$t"; done

if $issues; then
  echo "Sample issues"
  GH_REPO="$repo" .github/factory/samples/todo/create-issues.sh
fi
echo "Done: https://github.com/$repo"
