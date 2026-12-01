#!/usr/bin/env bash
# One environment for humans, the cloud agent and CI: the dev container
# (postCreateCommand), copilot-setup-steps.yml and ci.yml all run this script.
# Keep it idempotent.
set -euo pipefail
cd "$(dirname "$0")/.."

dotnet_major=$(dotnet --version | cut -d. -f1)
if [ "$dotnet_major" -lt 9 ]; then
  echo ".NET 9+ is required (found $(dotnet --version))" >&2
  exit 1
fi

dotnet restore
