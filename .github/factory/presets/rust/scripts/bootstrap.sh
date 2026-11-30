#!/usr/bin/env bash
# One environment for humans, the cloud agent and CI: the dev container
# (postCreateCommand), copilot-setup-steps.yml and ci.yml all run this script.
# Keep it idempotent.
set -euo pipefail
cd "$(dirname "$0")/.."

if ! command -v cargo >/dev/null; then
  echo "A Rust toolchain (cargo) is required" >&2
  exit 1
fi

cargo fetch
