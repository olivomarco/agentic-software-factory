#!/usr/bin/env bash
# Prepares a GitHub repository for the factory: labels, the copilot-agent
# environment (holds the agent token, usable from the default branch only),
# the branch rulesets for the default branch and factory/**, a push ruleset
# keeping workflow files admin-only (organization repositories), a tag ruleset
# keeping release tags v* immutable and, optionally,
# the agent token, CODEOWNERS owner and a Project board.
# Safe to re-run (labels, rulesets and settings are updated in place).
#
# Usage: scripts/setup-repo.sh [--repo OWNER/REPO] [--owner @team] [--no-ruleset] [--admin-bypass] [--auto-merge-integration on|off] [--project TITLE]
#   --repo        target repository (default: the current directory's remote)
#   --owner       replace the placeholder owner in .github/CODEOWNERS (local edit, commit it yourself)
#   --no-ruleset  skip the rulesets
#   --admin-bypass let repository admins merge a pull request into the default
#                 branch past its ruleset (pull requests only, never direct
#                 pushes). For solo repositories, where the only code owner
#                 cannot approve their own pull request. Re-run without it to remove.
#   --auto-merge-integration on|off
#                 set FACTORY_AUTO_MERGE_INTEGRATION: with on, a spec's integration pull
#                 request is risk-rated like any other and can merge without a human
#                 (default off: a human approves every integration PR). When omitted, the variable keeps
#                 its value, or is created as false.
#   --project     create (or reuse) a user/org Project with this title, link it, give
#                 it the factory's Status stages, Kind and Risk fields and views, and
#                 backfill it (needs the 'project' scope: gh auth refresh -s project)
# Environment:
#   FACTORY_ALARM_MINUTES  the alarm's interval while work is in flight (default:
#                      the repository variable, else 15); the factory-alarm
#                      environment's wait timer
#   GH_AW_AGENT_TOKEN  if set, stored as a secret of the copilot-agent environment
#                      (a token allowed to assign the Copilot cloud agent)
#   FACTORY_PROJECT_TOKEN  if set, stored as a secret of the copilot-agent environment
#                      (classic token with the project scope; dispatch.yml syncs a user-owned
#                      board with it; an organization's board can use the agent token instead)
# Needs: gh (logged in, admin on the repository), python3, node (for --project).
set -euo pipefail

repo=""
owner=""
ruleset=true
workflows_locked=unknown
admin_bypass=false
project=""
auto_merge_integration=""
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) repo="$2"; shift 2 ;;
    --owner) owner="$2"; shift 2 ;;
    --no-ruleset) ruleset=false; shift ;;
    --admin-bypass) admin_bypass=true; shift ;;
    --auto-merge-integration)
      case "${2:-}" in on|off) auto_merge_integration="$2" ;; *) echo "--auto-merge-integration takes on or off" >&2; exit 2 ;; esac
      shift 2 ;;
    --project) project="$2"; shift 2 ;;
    -h|--help) sed -n '2,29p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

root="$(cd "$(dirname "$0")/.." && pwd)"
web="https://${GH_HOST:-github.com}"
gh auth status >/dev/null 2>&1 || { echo "Run 'gh auth login' first." >&2; exit 1; }
[ -n "$repo" ] || repo="$(cd "$root" && gh repo view --json nameWithOwner --jq .nameWithOwner)"
echo "Repository: $repo"

echo "== Labels"
create_label() { gh label create "$1" --repo "$repo" --color "$2" --description "$3" --force >/dev/null && echo "  $1"; }
# Triage state machine (Matt Pocock's triage skill, see docs/agents/triage-labels.md)
create_label "bug"                d73a4a "Something is broken"
create_label "enhancement"        a2eeef "New feature or improvement"
create_label "needs-triage"       ededed "A maintainer needs to evaluate this"
create_label "needs-info"         d93f0b "Waiting on the reporter for more information"
create_label "ready-for-agent"    0e8a16 "Fully specified: the dispatcher hands it to the cloud agent"
create_label "ready-for-human"    1d76db "Needs human implementation"
create_label "wontfix"            ffffff "Will not be actioned"
create_label "possible-duplicate" cfd3d7 "Triage found a likely duplicate"
create_label "triage"             5319e7 "Re-run triage on this issue"
create_label "triage:agent"       0e8a8a "Triage: small and clear; starts on its own after the veto window unless held"
create_label "triage:grill"       8250df "Triage: open decisions; settle them in a grilling session"
create_label "triage:spec"        1f6feb "Triage: clear but needs a design; /spec it"
create_label "architecture"       1d76db "Architecture scout report: deepening candidates to review in the cockpit"
create_label "retro"              fbca04 "Retro proposal: a change to the agent's environment (retro.md, retro-prune.md)"
# Spec and delivery
create_label "spec"               c5def5 "The issue carries a spec (## Spec) waiting for approval"
create_label "epic"               5319e7 "Parent of several feature issues (sub-issues), set by a grilling session; never /spec'd itself"
create_label "spec:approved"      0e8a16 "Human gate: break the spec into tickets"
create_label "tickets:ready"      0e8a16 "plan published every ticket of this spec: the dispatcher may start them"
create_label "status:in-progress" fbca04 "The cloud agent is working on this"
# Failure recovery
create_label "agent:failed"       b60205 "The cloud agent failed or stalled, even after a retry: a human decides"
create_label "factory:failure"    d93f0b "A factory workflow failed on this (gh-aw failure report, triage that never finished)"
create_label "factory:scorecard"  5319e7 "Weekly factory scorecard (scorecard.yml)"
create_label "documentation"      0075ca "Docs, glossary or ADR"
# Risk gate
# Describe pull requests (risk gate + actions/labeler, grouped by .github/release.yml)
create_label "refactor"           d4c5f9 "Restructures code without changing behaviour"
create_label "tests"              bfd4f2 "Adds or changes tests"
create_label "ci"                 ededed "Workflows and automation"
create_label "dependencies"       0366d6 "Dependency or build changes"
create_label "factory"            5319e7 "Touches the factory itself (.github, scripts, devcontainer)"
create_label "door:one-way"       b60205 "Hard to roll back (Merge Danger): always reviewed by a human"
create_label "risk:low"           c2e0c6 "Small, no sensitive paths: merges automatically"
create_label "risk:high"          e99695 "Needs a human approval before merge"
create_label "hold"               b60205 "Never merge automatically"
create_label "human-approved"     0e8a16 "A human approved the current head (cleared on push)"
create_label "needs-human"        b60205 "The review fix loop gave up: a human resolves and approves"
create_label "lane:local"         5319e7 "Spec built locally with implement-spec; the dispatcher skips its tickets"
create_label "lane:session"       5319e7 "Spec built in one cloud agent session; the dispatcher skips its other tickets"

echo "== Repository settings"
gh repo edit "$repo" --enable-squash-merge --delete-branch-on-merge >/dev/null
echo "  squash merge on, delete head branches after merge"
# Workflows get a read-only GITHUB_TOKEN unless they ask for more, and Actions
# may not approve pull requests.
gh api -X PUT "repos/$repo/actions/permissions/workflow" \
  -f default_workflow_permissions=read -F can_approve_pull_request_reviews=false >/dev/null
echo "  default GITHUB_TOKEN permissions: read"
if [ "$(gh api "repos/$repo/actions/permissions" -q .enabled)" != "true" ]; then
  gh api -X PUT "repos/$repo/actions/permissions" -F enabled=true >/dev/null
  echo "  GitHub Actions turned on"
fi
# Free on public repositories; private ones need GitHub Secret Protection.
if gh api -X PATCH "repos/$repo" --input - >/dev/null 2>&1 <<'JSON'
{"security_and_analysis":{"secret_scanning":{"status":"enabled"},"secret_scanning_push_protection":{"status":"enabled"}}}
JSON
then
  echo "  secret scanning and push protection on"
else
  echo "  secret scanning not available here (needs GitHub Secret Protection on private repos)"
fi

if [ -n "$owner" ]; then
  echo "== CODEOWNERS"
  sed -i -E "s|^(\S+) @\S+|\1 $owner|" "$root/.github/CODEOWNERS"
  echo "  owner set to $owner (commit and push this change before enabling the ruleset)"
fi

echo "== Agent environment"
# Only workflows running on the default branch (dispatch) can read the token, so
# Copilot's PR branches cannot, even when their workflow runs need no approval.
env_name="copilot-agent"
default_branch="$(gh repo view "$repo" --json defaultBranchRef --jq .defaultBranchRef.name)"
gh api -X PUT "repos/$repo/environments/$env_name" --input - >/dev/null <<JSON
{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}
JSON
if ! gh api "repos/$repo/environments/$env_name/deployment-branch-policies" \
    --jq '.branch_policies[].name' | grep -qx "$default_branch"; then
  gh api -X POST "repos/$repo/environments/$env_name/deployment-branch-policies" \
    -f name="$default_branch" -f type=branch >/dev/null
fi
echo "  $env_name (branch: $default_branch)"

# The factory's only clock (alarm.yml) waits on this environment's wait timer.
# GitHub offers none on private repositories of Free, Pro and Team plans: the
# alarm is then off, and only events and the daily sweep move the factory.
alarm_minutes="${FACTORY_ALARM_MINUTES:-$(gh variable get FACTORY_ALARM_MINUTES --repo "$repo" 2>/dev/null || echo 15)}"
if gh api -X PUT "repos/$repo/environments/factory-alarm" --input - >/dev/null 2>&1 <<JSON
{"wait_timer":$alarm_minutes,"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}
JSON
then
  echo "  factory-alarm (wait timer: $alarm_minutes minutes)"
  if [ "$(gh variable get FACTORY_ALARM --repo "$repo" 2>/dev/null || true)" = off ]; then
    gh variable delete FACTORY_ALARM --repo "$repo" >/dev/null
  fi
else
  gh api -X PUT "repos/$repo/environments/factory-alarm" --input - >/dev/null <<JSON
{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}
JSON
  gh variable set FACTORY_ALARM --repo "$repo" --body off >/dev/null
  echo "  factory-alarm: no wait timers on this plan, so FACTORY_ALARM=off: a stalled"
  echo "    agent session or an expired grace period waits for the next event or the daily sweep"
fi
if ! gh api "repos/$repo/environments/factory-alarm/deployment-branch-policies" \
    --jq '.branch_policies[].name' | grep -qx "$default_branch"; then
  gh api -X POST "repos/$repo/environments/factory-alarm/deployment-branch-policies" \
    -f name="$default_branch" -f type=branch >/dev/null
fi
if [ -n "${FACTORY_ALARM_MINUTES:-}" ]; then
  gh variable set FACTORY_ALARM_MINUTES --repo "$repo" --body "$alarm_minutes" >/dev/null
fi

if [ -n "${GH_AW_AGENT_TOKEN:-}" ]; then
  gh secret set GH_AW_AGENT_TOKEN --repo "$repo" --env "$env_name" --body "$GH_AW_AGENT_TOKEN" >/dev/null
  echo "  GH_AW_AGENT_TOKEN stored in $env_name"
elif ! gh secret list --repo "$repo" --env "$env_name" --json name --jq '.[].name' | grep -qx GH_AW_AGENT_TOKEN; then
  echo "  GH_AW_AGENT_TOKEN missing: assigning the cloud agent will fail until you run"
  echo "    gh secret set GH_AW_AGENT_TOKEN --repo $repo --env $env_name"
fi
if gh secret list --repo "$repo" --json name --jq '.[].name' | grep -qx GH_AW_AGENT_TOKEN; then
  echo "  WARNING: GH_AW_AGENT_TOKEN is also a repository secret, readable from any branch."
  echo "    Delete it once the environment secret is set: gh secret delete GH_AW_AGENT_TOKEN --repo $repo"
fi
if gh secret list --repo "$repo" --json name --jq '.[].name' | grep -qx GH_AW_CI_TRIGGER_TOKEN; then
  echo "  GH_AW_CI_TRIGGER_TOKEN is no longer used (the agent token starts CI): gh secret delete GH_AW_CI_TRIGGER_TOKEN --repo $repo"
fi

# CodeQL and dependency review need GitHub Code Security on private repositories;
# without it their checks can never pass, so nothing may require them and their workflows go off.
code_security="$(gh api "repos/$repo" --jq '.visibility == "public" or .security_and_analysis.code_security.status == "enabled" or .security_and_analysis.advanced_security.status == "enabled"')"
for w in codeql.yml dependency-review.yml; do
  if $code_security; then gh workflow enable "$w" --repo "$repo" >/dev/null 2>&1 || true
  elif gh workflow disable "$w" --repo "$repo" >/dev/null 2>&1; then
    echo "  $w turned off: no Code Security on this private repository (turn it on, then re-run setup)"
  fi
done

if $ruleset; then
  echo "== Branch rulesets"
  err="$(mktemp)"
  prepared="$(mktemp)"
  fallback="$(mktemp)"
  trap 'rm -f "$err" "$prepared" "$fallback"' EXIT
  if ! all="$(gh api "repos/$repo/rulesets" --jq '.[] | "\(.id) \(.name)"' 2>"$err")"; then
    cat "$err" >&2
    echo "  Rulesets are unavailable for $repo (private repo on a free plan, or no admin rights)." >&2
    echo "  Make the repository public, upgrade the plan, or re-run with --no-ruleset." >&2
    exit 1
  fi

  for file in "$root/docs/ruleset-main.json" "$root/docs/ruleset-factory.json"; do
    name="$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["name"])' "$file")"
    existing="$(printf '%s\n' "$all" | while read -r id n; do [ "$n" = "$name" ] && echo "$id"; done || true)"
    apply() {
      if [ -n "$existing" ]; then
        gh api -X PUT "repos/$repo/rulesets/$existing" --input "$1" >/dev/null
      else
        gh api -X POST "repos/$repo/rulesets" --input "$1" >/dev/null
      fi
    }
    # Admins (role id 5) may bypass the default branch's ruleset through a pull
    # request only; every other ruleset, and every run without the flag, has none.
    python3 - "$file" "$prepared" "$admin_bypass" "$code_security" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
main = "~DEFAULT_BRANCH" in d["conditions"]["ref_name"]["include"]
d["bypass_actors"] = (
    [{"actor_id": 5, "actor_type": "RepositoryRole", "bypass_mode": "pull_request"}]
    if sys.argv[3] == "true" and main
    else []
)
if sys.argv[4] != "true":
    d["rules"] = [r for r in d["rules"] if r["type"] != "code_scanning"]
    for r in d["rules"]:
        if r["type"] == "required_status_checks":
            p = r["parameters"]
            p["required_status_checks"] = [c for c in p["required_status_checks"] if c["context"] not in ("analyze", "dependency-review")]
json.dump(d, open(sys.argv[2], "w"))
PY
    if apply "$prepared" 2>"$err"; then
      $admin_bypass && [ "$file" = "$root/docs/ruleset-main.json" ] && bypass_note=" (admins may bypass via pull request)" || bypass_note=""
      echo "  '$name' applied$bypass_note"
      continue
    fi
    $code_security || echo "  no Code Security here: '$name' leaves out code_scanning, analyze and dependency-review"
    # The copilot_code_review rule is not available on every plan.
    python3 - "$prepared" "$fallback" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
d["rules"] = [r for r in d["rules"] if r["type"] != "copilot_code_review"]
json.dump(d, open(sys.argv[2], "w"))
PY
    if apply "$fallback" 2>>"$err"; then
      echo "  '$name' applied WITHOUT copilot_code_review (not accepted here)."
      echo "  Enable automatic Copilot code review in the repository settings."
    else
      cat "$err" >&2
      echo "  Could not apply '$name'. You need admin rights on $repo." >&2
      exit 1
    fi
  done

  # Only admins may push changes to workflow files, so a workflow run on the
  # agent's branch is always the default branch's definition. GitHub accepts
  # push rulesets on organization-owned repositories only.
  file="$root/docs/ruleset-workflows.json"
  name="$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["name"])' "$file")"
  existing="$(printf '%s\n' "$all" | while read -r id n; do [ "$n" = "$name" ] && echo "$id"; done || true)"
  if [ -n "$existing" ]; then
    gh api -X PUT "repos/$repo/rulesets/$existing" --input "$file" >/dev/null 2>"$err" && ok=true || ok=false
  else
    gh api -X POST "repos/$repo/rulesets" --input "$file" >/dev/null 2>"$err" && ok=true || ok=false
  fi
  workflows_locked=$ok
  if $ok; then
    echo "  '$name' applied: you can turn off Copilot's 'Require approval for workflow runs'"
  else
    echo "  '$name' not applied (push rulesets need an organization-owned repository):"
    sed 's/^/    /' "$err"
    echo "  Keep Copilot's 'Require approval for workflow runs' ON (see docs/factory.md, Security)."
  fi

  # Release tags (release.yml) cannot be moved or deleted; admins can fix a bad one.
  file="$root/docs/ruleset-tags.json"
  name="$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["name"])' "$file")"
  existing="$(printf '%s\n' "$all" | while read -r id n; do [ "$n" = "$name" ] && echo "$id"; done || true)"
  if [ -n "$existing" ]; then
    gh api -X PUT "repos/$repo/rulesets/$existing" --input "$file" >/dev/null
  else
    gh api -X POST "repos/$repo/rulesets" --input "$file" >/dev/null
  fi
  echo "  '$name' applied"
fi

echo "== Copilot workflow approval"
# GitHub only lets us read this setting (no write API), so report it loudly.
approval_url="$web/$repo/settings/copilot"
approval="$(gh api "repos/$repo/copilot/cloud-agent/configuration" \
  --jq .require_actions_workflow_approval 2>/dev/null || echo unknown)"
case "$approval/$workflows_locked" in
  true/true)
    echo "  !! 'Require approval for workflow runs' is ON. Every run Copilot triggers waits for a"
    echo "     human click: CI and gates on its PRs, and Dispatch on"
    echo "     $default_branch (chained after its runs). The factory stalls until approved."
    echo "     The workflows push ruleset applied, so turning it off is safe: $approval_url" ;;
  true/*)
    echo "  !! 'Require approval for workflow runs' is ON and must stay ON here: no push ruleset"
    echo "     stops the agent from editing a workflow (personal repository or --no-ruleset)."
    echo "     Expect every run Copilot triggers to wait for 'Approve and run workflows': CI and"
    echo "     gates on its PRs, and Dispatch on $default_branch."
    echo "     Approve them after checking the diff leaves .github/workflows/ alone." ;;
  false/true)
    echo "  'Require approval for workflow runs' is off: Copilot-triggered runs start on their own" ;;
  false/*)
    echo "  !! 'Require approval for workflow runs' is OFF without the workflows push ruleset:"
    echo "     an agent branch can edit a workflow and run it with write access. Turn it on:"
    echo "     $approval_url" ;;
  *)
    echo "  could not read the setting (needs the Copilot cloud agent enabled); check it at"
    echo "  $approval_url (see 'Still manual' below)" ;;
esac
# Not in the API at all: same page, same rule as the setting above.
if [ "$workflows_locked" = true ]; then
  echo "  Also turn off 'Require approval for workflows on automation pull requests' (GitHub"
  echo "  does not report it): otherwise every agent PR's checks wait for a click. $approval_url"
else
  echo "  Keep 'Require approval for workflows on automation pull requests' on (no workflows"
  echo "  ruleset): agent PRs' checks wait for 'Approve and run workflows'. $approval_url"
fi

echo "== Variables"
# Every tunable gets a visible value; one that already exists is never overwritten.
existing="$(gh variable list --repo "$repo" --json name --jq '.[].name')"
seed_var() {
  if printf '%s\n' "$existing" | grep -qx "$1"; then echo "  $1 (kept)"; return; fi
  gh variable set "$1" --repo "$repo" --body "$2" >/dev/null && echo "  $1=$2"
}
seed_var FACTORY_MAX_ACTIVE 10
seed_var FACTORY_MAX_SESSIONS_PER_DAY 120
seed_var FACTORY_MAX_FIX_ROUNDS 2
if $code_security; then
  seed_var FACTORY_REQUIRED_CHECKS "test,tests-bite,analyze,dependency-review,CodeQL"
else
  seed_var FACTORY_REQUIRED_CHECKS "test,tests-bite"
fi
seed_var FACTORY_START_CMD "npm start"
seed_var FACTORY_EVIDENCE_PATHS "/"
seed_var FACTORY_TEST_CMD "node --test"
seed_var FACTORY_REQUIRE_COPILOT_REVIEW true
seed_var FACTORY_AUTO_MERGE_DEFAULT_BRANCH true
seed_var FACTORY_AUTO_MERGE_INTEGRATION false
seed_var FACTORY_MAX_AGENT_RETRIES 2
seed_var FACTORY_AUTO_READY_HOURS 3
seed_var FACTORY_SPEC_SESSION_TICKETS 4
seed_var FACTORY_FOUNDATIONS on
seed_var FACTORY_AGENT_NO_PR_MINUTES 30
seed_var FACTORY_AGENT_SESSION_MINUTES 90
if [ -n "$auto_merge_integration" ]; then
  [ "$auto_merge_integration" = on ] && value=true || value=false
  gh variable set FACTORY_AUTO_MERGE_INTEGRATION --repo "$repo" --body "$value" >/dev/null
  echo "  FACTORY_AUTO_MERGE_INTEGRATION=$value (set by --auto-merge-integration)"
fi

if [ -n "$project" ]; then
  echo "== Project board"
  powner="${repo%%/*}"
  number="$(gh project list --owner "$powner" --format json --jq ".projects[] | select(.title==\"$project\") | .number" | head -1)"
  if [ -z "$number" ]; then
    number="$(gh project create --owner "$powner" --title "$project" --format json --jq .number)"
    echo "  created '$project' (#$number)"
  fi
  gh project link "$number" --owner "$powner" --repo "$repo" >/dev/null 2>&1 || true
  project_url="$(gh project view "$number" --owner "$powner" --format json --jq .url)"
  gh variable set FACTORY_PROJECT_URL --repo "$repo" --body "$project_url" >/dev/null
  echo "  '$project' (#$number) linked; URL stored in the FACTORY_PROJECT_URL variable"
  # New projects are private: give the board the repository's visibility.
  visibility="$(gh repo view "$repo" --json visibility --jq .visibility)"
  [ "$visibility" = PUBLIC ] || visibility=PRIVATE
  gh project edit "$number" --owner "$powner" --visibility "$visibility" >/dev/null
  echo "  board visibility: $visibility (same as the repository)"
  node "$root/scripts/setup-project.cjs" "$powner" "$number"
  if [ -n "${FACTORY_PROJECT_TOKEN:-}" ]; then
    gh secret set FACTORY_PROJECT_TOKEN --repo "$repo" --env "$env_name" --body "$FACTORY_PROJECT_TOKEN" >/dev/null
    echo "  FACTORY_PROJECT_TOKEN stored in $env_name"
  fi
  board_tokens=FACTORY_PROJECT_TOKEN
  if [ "$(gh api "users/$powner" --jq .type)" = Organization ]; then
    board_tokens='FACTORY_PROJECT_TOKEN|GH_AW_AGENT_TOKEN'
    echo "  board token: the agent token, once it has the organization's Projects read and write permission"
    echo "    (or a separate FACTORY_PROJECT_TOKEN in $env_name)"
  fi
  if ! gh secret list --repo "$repo" --env "$env_name" --json name --jq '.[].name' | grep -qxE "$board_tokens"; then
    echo "  board token missing: a user-owned board needs FACTORY_PROJECT_TOKEN, a classic token with the"
    echo "  'project' scope ('repo' too for a private repository); then run"
    echo "    gh secret set FACTORY_PROJECT_TOKEN --repo $repo --env $env_name"
  elif gh workflow run dispatch.yml --repo "$repo" -f backfill=true >/dev/null 2>&1; then
    echo "  backfill started (Dispatch workflow, Board sync step)"
  else
    echo "  run 'gh workflow run dispatch.yml --repo $repo -f backfill=true' once the workflow is on the default branch"
  fi
fi

cat <<EOF

Still manual:
${project_url:+  - Project default repository (no API for it): $project_url/settings: set the
    Default repository to $repo, so issues created on the board land there.
}  - Enable the Copilot cloud agent and decide on "Require approval for workflow runs":
    $web/$repo/settings/copilot
    Turn it off only where the 'workflows: admins only' push ruleset applied above
    (organization repositories): otherwise an agent branch could edit a workflow and
    run it with write access. The agent token is out of reach either way: only
    $default_branch can use the $env_name environment.
  - Push the compiled workflows (.github/workflows/*.lock.yml) to the default branch.
  - Copilot code review ($web/$repo/settings/copilot): review effort
    "Adaptive", maximum review effort "Balanced" (Max averages about 7x the cost
    of Balanced, and the acceptance review already checks the spec). It reads .github/skills/code-review; open a test PR and check its
    [Spec] comments quote the ticket. If they do not, add the GitHub MCP server
    under Copilot > MCP servers so the review can read issues.
  - Codespaces prebuilds ($web/$repo/settings/codespaces): add a
    configuration for $default_branch with .devcontainer/devcontainer.json, and
    set an idle timeout and a 2-core machine limit in your codespaces policies.
  - Replace the placeholder owner in .github/CODEOWNERS if you did not pass --owner.
  - Repository variables (Settings > Secrets and variables > Actions > Variables):
    the tunables in docs/factory.md were created with their defaults (an existing value is
    kept): edit them there. FACTORY_OWNERS and FACTORY_PAUSED stay unset on purpose.
EOF
