#!/usr/bin/env bash
# One environment for humans, the cloud agent and CI: the dev container
# (postCreateCommand), copilot-setup-steps.yml and ci.yml all run this script.
# Keep it idempotent.
set -euo pipefail
cd "$(dirname "$0")/.."

python3 - <<'PY'
import sys
if sys.version_info < (3, 12):
    sys.exit(f"Python 3.12+ is required (found {sys.version.split()[0]})")
PY

python3 -m pip install --quiet --upgrade pip
if [ -f requirements.txt ]; then
  python3 -m pip install --quiet -r requirements.txt
fi
python3 -m pip install --quiet pytest

if [ "${FACTORY_INSTALL_COPILOT_CLI:-false}" = "true" ] && ! command -v copilot >/dev/null; then
  npm install -g @github/copilot --no-audit --no-fund
fi
