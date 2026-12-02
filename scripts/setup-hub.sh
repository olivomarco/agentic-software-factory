#!/usr/bin/env bash
# Sets up this repository as the organization's factory hub, once: the GitHub
# App that creates and updates child repositories (manifest flow, one click in
# the browser), the provisioner environment holding its key and the agent token,
# the approvers team, the hub's labels and the custom properties children are
# tagged with. Then checks the organization's Actions and Copilot policies.
# Safe to re-run: what exists is kept. docs/hub.md walks through it.
#
# Usage: scripts/setup-hub.sh [--repo ORG/REPO] [--team SLUG] [--app-name NAME] [--yes]
#   --repo      the hub (default: the current directory's remote); must be in an organization
#   --team      the team whose members approve requests (default: factory-approvers;
#               created, with you in it, when missing)
#   --app-name  the GitHub App's name (default: ORG-factory); names are global on the host
#   --yes       allow the Copilot cloud agent for all repositories without asking
# Environment:
#   GH_HOST              the GHE.com host (e.g. acme.ghe.com); default github.com
#   FACTORY_AGENT_TOKEN  if set, stored (replacing the stored one) without prompting; see
#                        docs/hub.md, "The agent token"
# Needs: gh logged in as an organization owner (scopes: repo, admin:org), node 22.
set -euo pipefail
cd "$(dirname "$0")/.."

repo="" team="factory-approvers" app_name="" yes=false
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) repo="$2"; shift 2 ;;
    --team) team="$2"; shift 2 ;;
    --app-name) app_name="$2"; shift 2 ;;
    --yes) yes=true; shift ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

host="${GH_HOST:-github.com}"
web="https://$host"
gh auth status >/dev/null 2>&1 || { echo "Run 'gh auth login${GH_HOST:+ -h $GH_HOST}' first." >&2; exit 1; }
[ -n "$repo" ] || repo="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
org="${repo%%/*}"
[ "$(gh api "users/$org" --jq .type)" = Organization ] || { echo "$org is not an organization: the hub creates repositories in an organization. Pass --repo ORG/REPO, or run 'gh repo set-default ORG/REPO'." >&2; exit 1; }
[ "$(gh api "repos/$repo" --jq .permissions.admin)" = true ] || { echo "You need admin rights on $repo." >&2; exit 1; }
[ "$(gh api "repos/$repo/branches" --jq length)" != 0 ] || { echo "$repo is empty: push the factory first (git push -u origin main && git push origin --tags)." >&2; exit 1; }
me="$(gh api user --jq .login)"
default_branch="$(gh api "repos/$repo" --jq .default_branch)"
env_name=provisioner
todo=()
step() { printf '\n[%s] %s\n    %s\n' "$1" "$2" "$3"; }
ok() { echo "    OK    $*"; }

echo "Factory hub: $web/$repo"
echo "Organization $org, signed in as $me."

step 1/8 "Labels" "The request issues, and the labels approvers add to run them."
label() { gh label create "$1" --repo "$repo" --color "$2" --description "$3" --force >/dev/null && ok "$1"; }
label "factory:request"    0e8a16 "A New project or Update projects request for the hub"
label "provision:approved" 5319e7 "An approver: create the requested repository"
label "update:approved"    5319e7 "An approver: open the requested update pull requests"

step 2/8 "Approvers team" "Only its members' approval labels run a request; anyone else's are removed."
if ! gh api "orgs/$org/teams/$team" >/dev/null 2>&1; then
  gh api -X POST "orgs/$org/teams" -f name="$team" -f privacy=closed \
    -f description="Approves requests to the factory hub ($repo)" >/dev/null
  ok "created $team, with you as maintainer"
else
  ok "$team exists"
fi
gh variable set FACTORY_APPROVERS_TEAM --repo "$repo" --body "$team" >/dev/null
members="$(gh api "orgs/$org/teams/$team/members" --jq length 2>/dev/null || echo 0)"
if [ "$members" -le 1 ]; then
  todo+=("Add the people who approve requests to the $team team (one member so far; enough for a test): $web/orgs/$org/teams/$team/members")
else
  ok "$members members"
fi

step 3/8 "Environment $env_name" "Holds the app key and the agent token; only the hub's $default_branch branch can read them."
gh api -X PUT "repos/$repo/environments/$env_name" --input - >/dev/null <<JSON
{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}
JSON
if ! gh api "repos/$repo/environments/$env_name/deployment-branch-policies" \
    --jq '.branch_policies[].name' | grep -qx "$default_branch"; then
  gh api -X POST "repos/$repo/environments/$env_name/deployment-branch-policies" \
    -f name="$default_branch" -f type=branch >/dev/null
fi
ok "$env_name, branch $default_branch"

step 4/8 "GitHub App" "Creates and updates the child repositories, so requesters need no admin rights."
app_id="$(gh variable list --repo "$repo" --env "$env_name" --json name,value --jq '.[] | select(.name=="FACTORY_APP_ID") | .value' 2>/dev/null || true)"
if [ -z "$app_id" ]; then
  out="$(mktemp)"
  trap 'rm -f "$out"' EXIT
  node scripts/create-app.cjs --org "$org" --hub "$repo" --host "$host" --out "$out" ${app_name:+--name "$app_name"}
  # JSON.parse, not require(): the temp file has no .json extension, and a
  # parse error must never echo the file (it holds the private key).
  field() { node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]]))' "$out" "$1" 2>/dev/null; }
  app_id="$(field id)" && slug="$(field slug)" || { echo "    could not read the new app from create-app.cjs" >&2; exit 1; }
  gh variable set FACTORY_APP_ID --repo "$repo" --env "$env_name" --body "$app_id" >/dev/null
  field pem | gh secret set FACTORY_APP_KEY --repo "$repo" --env "$env_name" >/dev/null
  rm -f "$out"
  ok "created $slug (id $app_id); its private key is stored in $env_name"
else
  slug="$(gh api "orgs/$org/installations" --jq ".installations[] | select(.app_id==$app_id) | .app_slug" 2>/dev/null || true)"
  ok "app id $app_id${slug:+ ($slug)}"
fi
installed() { gh api "orgs/$org/installations" --jq ".installations[] | select(.app_id==$app_id) | .repository_selection" 2>/dev/null; }
if [ -z "$(installed)" ] && [ -t 0 ]; then
  echo "    Install it now: open ${slug:+$web/apps/$slug/installations/new}, pick $org and choose \"All repositories\"."
  read -r -p "    Press Enter once installed... " _
fi
case "$(installed)" in
  all) ok "installed on all repositories" ;;
  selected) todo+=("Give the app All repositories (it can only update repositories it was given): $web/organizations/$org/settings/installations") ;;
  *) todo+=("Install the app on $org, All repositories (every request fails until then): ${slug:+$web/apps/$slug/installations/new}") ;;
esac

step 5/8 "Agent token" "Only a user's token can assign the Copilot cloud agent (an app's cannot). Each child's
    dispatcher uses it to hand tickets to the agent; the sessions use that user's Copilot licence."
agent_login="$(gh variable list --repo "$repo" --env "$env_name" --json name,value --jq '.[] | select(.name=="FACTORY_AGENT_LOGIN") | .value' 2>/dev/null || true)"
stored=false
gh secret list --repo "$repo" --env "$env_name" --json name --jq '.[].name' | grep -qx FACTORY_AGENT_TOKEN && stored=true
token="${FACTORY_AGENT_TOKEN:-}"
if $stored && [ -z "$token" ]; then
  ok "FACTORY_AGENT_TOKEN is stored${agent_login:+ (user $agent_login)}"
elif [ -z "$token" ] && [ -t 0 ]; then
  cat <<TEXT
    Use a service account (a user with a Copilot licence, not a person who may leave), or
    yourself for a test. Signed in as that user, create a fine-grained token at
      $web/settings/personal-access-tokens/new
    Resource owner: $org. Repository access: All repositories (this also covers repositories
    created later). Permissions: Actions, Contents, Issues, Pull requests: read and write.
    Skip it, and new repositories get everything except the agent; re-run this to store it.
TEXT
  read -r -s -p "    Paste the token (hidden; Enter to skip): " token
  echo
fi
if [ -n "$token" ]; then
  if agent_login="$(GH_TOKEN="$token" gh api user --jq .login 2>/dev/null)"; then
    printf %s "$token" | gh secret set FACTORY_AGENT_TOKEN --repo "$repo" --env "$env_name" >/dev/null
    gh variable set FACTORY_AGENT_LOGIN --repo "$repo" --env "$env_name" --body "$agent_login" >/dev/null
    stored=true
    ok "stored FACTORY_AGENT_TOKEN (user $agent_login)"
  else
    agent_login=""
    todo+=("GitHub rejected the agent token (mistyped or expired): create a new one and re-run this script.")
  fi
fi
unset token
if [ -n "$agent_login" ]; then
  if gh api "orgs/$org/members/$agent_login" >/dev/null 2>&1; then ok "$agent_login is a member of $org"; else todo+=("Make $agent_login, the agent token's user, a member of $org."); fi
  if gh api "orgs/$org/members/$agent_login/copilot" >/dev/null 2>&1; then
    ok "$agent_login has a Copilot seat in $org"
  else
    todo+=("Give $agent_login a Copilot seat; $org lists none (a seat assigned by the enterprise may not show here): $web/organizations/$org/settings/copilot/seat_management")
  fi
elif ! $stored; then
  todo+=("Store the agent token: re-run this script. Until then new repositories cannot assign the agent.")
fi

step 6/8 "Custom properties" "Tag each child with the factory release and stack it runs, for updates."
for p in factory-version factory-stack; do
  desc="Set by the factory hub ($repo)"
  if gh api -X PUT "orgs/$org/properties/schema/$p" --input - >/dev/null 2>&1 <<JSON
{"value_type":"string","description":"$desc","values_editable_by":"org_and_repo_actors"}
JSON
  then ok "$p"; else todo+=("Re-run this script as an organization owner: it could not define the custom property $p."); fi
done

step 7/8 "Organization policies" "What the factory's workflows and Copilot need from $org."
allowed="$(gh api "orgs/$org/actions/permissions" --jq .allowed_actions 2>/dev/null || echo unknown)"
case "$allowed" in
  all) ok "Actions: all actions allowed" ;;
  selected) todo+=("Allow actions created by GitHub and github/gh-aw-actions/* (only selected actions may run): $web/organizations/$org/settings/actions") ;;
  *) todo+=("Check that Actions may run GitHub's actions and github/gh-aw-actions/*: $web/organizations/$org/settings/actions") ;;
esac
agent="$(gh api "orgs/$org/copilot/coding-agent/permissions" --jq .enabled_repositories 2>/dev/null || echo unknown)"
if [ "$agent" = all ]; then
  ok "Copilot cloud agent: allowed in all repositories"
elif [ "$agent" = unknown ]; then
  todo+=("Check that the Copilot cloud agent is allowed in all repositories: $web/organizations/$org/settings/copilot/coding_agent")
else
  answer=n
  if $yes; then answer=y; elif [ -t 0 ]; then read -r -p "    The Copilot cloud agent is allowed in $agent repositories. Allow it in all? [y/N] " answer; fi
  if [[ "$answer" == [yY]* ]] && gh api -X PUT "orgs/$org/copilot/coding-agent/permissions" -f enabled_repositories=all >/dev/null 2>&1; then
    ok "Copilot cloud agent: now allowed in all repositories"
  elif [ "$agent" = selected ]; then
    ok "Copilot cloud agent: selected repositories (the app adds each new one)"
  else
    todo+=("Turn on the Copilot cloud agent for the organization: $web/organizations/$org/settings/copilot/coding_agent")
  fi
fi
todo+=("Check that Copilot code review is allowed (no API can read it): $web/organizations/$org/settings/copilot/policies, \"Copilot code review\". If your enterprise sets the policy, an enterprise owner turns it on there. Without it, pull requests wait for reviews that never come.")

step 8/8 "Release" "Each new repository records the hub release it came from; updates move it to a newer one."
latest="$(gh api "repos/$repo/releases/latest" --jq .tag_name 2>/dev/null)" || latest=""
if [ -n "$latest" ]; then
  ok "latest release $latest"
else
  last_tag="$(git tag --list 'v*' --sort=-v:refname | head -1)"
  todo+=("Publish a release of the hub (newer than ${last_tag:-any tag}): gh release create vX.Y.Z -R $repo --target $default_branch --generate-notes")
fi

echo
echo "What you still do"
i=1
for t in "${todo[@]}"; do printf '%4d. %s\n' "$i" "$t"; i=$((i + 1)); done
cat <<TEXT

Then try it: open $web/$repo/issues/new?template=factory-new-project.yml, wait for
the "Ready for approval" comment, and add the provision:approved label. The run
comments the new repository's link and closes the issue.

In each new repository, an admin changes three settings GitHub has no API for (the
hub's comment links each one):
  - Settings > Copilot > Cloud agent: "Require approval for workflow runs" off. Otherwise
    every CI run on the agent's pull requests waits for a click.
  - Settings > Actions > General: "Require approval for workflows on automation pull
    requests" off, for the same reason.
  - Settings > Copilot > Code review: effort Adaptive, at most Balanced (faster, cheaper).

For your users: docs/getting-started.md and the two request forms,
  $web/$repo/issues/new?template=factory-new-project.yml
  $web/$repo/issues/new?template=factory-update-project.yml
The agent token expires. Re-run this script to store a new one, then open an
"Update factory projects" request for "all" to copy it into every repository.
TEXT
