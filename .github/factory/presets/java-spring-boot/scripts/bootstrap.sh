#!/usr/bin/env bash
# One environment for humans, the cloud agent and CI: the dev container
# (postCreateCommand), copilot-setup-steps.yml and ci.yml all run this script.
# Keep it idempotent.
set -euo pipefail
cd "$(dirname "$0")/.."

java_major=$(java -version 2>&1 | sed -n '1s/.*"\([0-9]*\).*/\1/p')
if [ "$java_major" -lt 21 ]; then
  echo "Java 21+ is required (found $(java -version 2>&1 | head -1))" >&2
  exit 1
fi

mvn -B install -DskipTests
