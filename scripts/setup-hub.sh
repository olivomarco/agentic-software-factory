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
#   FACTORY_AGENT_TOKEN  if set, stored without prompting (see docs/hub.md, "The agent token")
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
    -h|--help) sed -n '2,19p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

host="${GH_HOST:-github.com}"
web="https://$host"
gh auth status >/dev/null 2>&1 || { echo "Run 'gh auth login${GH_HOST:+ -h $GH_HOST}' first." >&2; exit 1; }
[ -n "$repo" ] || repo="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
org="${repo%%/*}"
[ "$(gh api "users/$org" --jq .type)" = Organization ] || { echo "$org is not an organization: the hub creates repositories in an organization." >&2; exit 1; }
[ "$(gh api "repos/$repo" --jq .permissions.admin)" = true ] || { echo "You need admin rights on $repo." >&2; exit 1; }
me="$(gh api user --jq .login)"
default_branch="$(gh api "repos/$repo" --jq .default_branch)"
env_name=provisioner
echo "Hub: $web/$repo (organization $org, as $me)"

echo "Labels"
label() { gh label create "$1" --repo "$repo" --color "$2" --description "$3" --force >/dev/null && echo "  $1"; }
label "factory:request"    0e8a16 "A New project or Update projects request for the hub"
label "provision:approved" 5319e7 "An approver: create the requested repository"
label "update:approved"    5319e7 "An approver: open the requested update pull requests"

echo "Approvers team"
if ! gh api "orgs/$org/teams/$team" >/dev/null 2>&1; then
  gh api -X POST "orgs/$org/teams" -f name="$team" -f privacy=closed \
    -f description="Approves requests to the factory hub ($repo)" >/dev/null
  echo "  created $team (you are its maintainer; add the other approvers: $web/orgs/$org/teams/$team/members)"
else
  echo "  $team exists"
fi
gh variable set FACTORY_APPROVERS_TEAM --repo "$repo" --body "$team" >/dev/null
echo "  FACTORY_APPROVERS_TEAM=$team"

echo "Environment $env_name (branch: $default_branch)"
gh api -X PUT "repos/$repo/environments/$env_name" --input - >/dev/null <<JSON
{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}
JSON
if ! gh api "repos/$repo/environments/$env_name/deployment-branch-policies" \
    --jq '.branch_policies[].name' | grep -qx "$default_branch"; then
  gh api -X POST "repos/$repo/environments/$env_name/deployment-branch-policies" \
    -f name="$default_branch" -f type=branch >/dev/null
fi

echo "GitHub App"
app_id="$(gh variable list --repo "$repo" --env "$env_name" --json name,value --jq '.[] | select(.name=="FACTORY_APP_ID") | .value' 2>/dev/null || true)"
if [ -z "$app_id" ]; then
  out="$(mktemp)"
  trap 'rm -f "$out"' EXIT
  node scripts/create-app.cjs --org "$org" --hub "$repo" --host "$host" --out "$out" ${app_name:+--name "$app_name"}
  app_id="$(node -e 'console.log(require(process.argv[1]).id)' "$out")"
  slug="$(node -e 'console.log(require(process.argv[1]).slug)' "$out")"
  gh variable set FACTORY_APP_ID --repo "$repo" --env "$env_name" --body "$app_id" >/dev/null
  node -e 'process.stdout.write(require(process.argv[1]).pem)' "$out" | gh secret set FACTORY_APP_KEY --repo "$repo" --env "$env_name" >/dev/null
  rm -f "$out"
  echo "  created $slug (id $app_id); its private key is in the $env_name environment"
else
  slug="$(gh api "orgs/$org/installations" --jq ".installations[] | select(.app_id==$app_id) | .app_slug" 2>/dev/null || true)"
  echo "  FACTORY_APP_ID=$app_id${slug:+ ($slug)}"
fi
installed() { gh api "orgs/$org/installations" --jq ".installations[] | select(.app_id==$app_id) | .repository_selection" 2>/dev/null; }
if [ -z "$(installed)" ]; then
  echo "  Install it on $org, All repositories: ${slug:+$web/apps/$slug/installations/new}"
  if [ -t 0 ]; then read -r -p "  Press Enter once installed... " _; fi
fi
case "$(installed)" in
  all) echo "  installed on all repositories" ;;
  selected) echo "  WARNING: installed on selected repositories only: it cannot update repositories it was not given. Choose All repositories." ;;
  *) echo "  WARNING: not installed yet; requests fail until it is." ;;
esac

echo "Agent token"
if gh secret list --repo "$repo" --env "$env_name" --json name --jq '.[].name' | grep -qx FACTORY_AGENT_TOKEN; then
  echo "  FACTORY_AGENT_TOKEN is set (copied into each new repository's copilot-agent environment)"
elif [ -n "${FACTORY_AGENT_TOKEN:-}" ]; then
  printf %s "$FACTORY_AGENT_TOKEN" | gh secret set FACTORY_AGENT_TOKEN --repo "$repo" --env "$env_name" >/dev/null
  echo "  stored FACTORY_AGENT_TOKEN"
elif [ -t 0 ]; then
  echo "  A fine-grained token of the factory's service account (a user with a Copilot licence): resource"
  echo "  owner $org, All repositories; read on Metadata, read and write on Actions, Contents, Issues and Pull requests."
  read -r -p "  Store it now (hidden input)? [y/N] " ok
  if [[ "$ok" == [yY]* ]]; then gh secret set FACTORY_AGENT_TOKEN --repo "$repo" --env "$env_name"; fi
else
  echo "  WARNING: FACTORY_AGENT_TOKEN is not set: new repositories get no agent token."
fi

echo "Custom properties"
for p in factory-version factory-stack; do
  desc="Set by the factory hub ($repo)"
  if gh api -X PUT "orgs/$org/properties/schema/$p" --input - >/dev/null 2>&1 <<JSON
{"value_type":"string","description":"$desc","values_editable_by":"org_and_repo_actors"}
JSON
  then echo "  $p"; else echo "  WARNING: could not define $p (needs an organization owner)"; fi
done

echo "Organization checks"
allowed="$(gh api "orgs/$org/actions/permissions" --jq .allowed_actions 2>/dev/null || echo unknown)"
case "$allowed" in
  all) echo "  Actions: all actions allowed" ;;
  selected) echo "  Actions: selected only. Allow actions by GitHub and github/gh-aw-actions/*: $web/organizations/$org/settings/actions" ;;
  *) echo "  Actions: $allowed. Check $web/organizations/$org/settings/actions" ;;
esac
agent="$(gh api "orgs/$org/copilot/coding-agent/permissions" --jq .enabled_repositories 2>/dev/null || echo unknown)"
if [ "$agent" = all ]; then
  echo "  Copilot cloud agent: all repositories"
elif [ "$agent" = unknown ]; then
  echo "  Copilot cloud agent: could not read the policy. Check $web/organizations/$org/settings/copilot/coding_agent"
else
  echo "  Copilot cloud agent: $agent. New repositories need it."
  ok=n
  if $yes; then ok=y; elif [ -t 0 ]; then read -r -p "  Allow it for all repositories? [y/N] " ok; fi
  if [[ "$ok" == [yY]* ]] && gh api -X PUT "orgs/$org/copilot/coding-agent/permissions" -f enabled_repositories=all >/dev/null 2>&1; then
    echo "  now all repositories"
  elif [ "$agent" = selected ]; then
    echo "  The app adds each new repository to the selected list."
  else
    echo "  WARNING: off. Enable it: $web/organizations/$org/settings/copilot/coding_agent"
  fi
fi
latest="$(gh api "repos/$repo/releases/latest" --jq .tag_name 2>/dev/null || true)"
echo "  Release: ${latest:-none; new repositories record a commit, not a release, until you publish one}"

cat <<EOF

Done. Still manual:
  - Add the approvers to $web/orgs/$org/teams/$team/members
  - The service account needs a Copilot licence and access to new repositories (the token's
    "All repositories" covers them). Expiry: renew the token, store it again here, then open
    an "Update factory projects" issue for "all" to copy it into every repository.
  - Copilot code review for the organization (enterprise or org policy), and per new repository
    the settings GitHub has no API for: each creation comment lists them.
  - Share the request links with your users (docs/getting-started.md):
      $web/$repo/issues/new?template=factory-new-project.yml
      $web/$repo/issues/new?template=factory-update-project.yml
EOF
