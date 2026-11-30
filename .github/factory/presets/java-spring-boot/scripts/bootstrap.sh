#!/usr/bin/env bash
# One environment for humans, the cloud agent and CI: the dev container
# (postCreateCommand), copilot-setup-steps.yml and ci.yml all run this script.
# Keep it idempotent.
set -euo pipefail
cd "$(dirname "$0")/.."

if ! java_version=$(java -version 2>&1); then
  echo "Java 21+ is required (could not run java -version)" >&2
  exit 1
fi

java_major=$(sed -nE '1s/^[^"]*"([0-9]+)[^"]*".*/\1/p' <<<"$java_version")
first_line=${java_version%%$'\n'*}
if [[ ! "$java_major" =~ ^[0-9]+$ ]]; then
  echo "Could not parse Java version (found $first_line)" >&2
  exit 1
fi

if (( java_major < 21 )); then
  echo "Java 21+ is required (found $first_line)" >&2
  exit 1
fi

mvn -B install -DskipTests
