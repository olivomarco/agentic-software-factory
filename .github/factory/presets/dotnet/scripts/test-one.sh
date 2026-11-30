#!/usr/bin/env bash
set -euo pipefail

file="${1:?Pass a test file}"
if [[ ! "$file" =~ ^tests/([^/]+\.Tests)/([A-Za-z0-9_-]+/)*([A-Za-z_][A-Za-z0-9_]*)\.cs$ ]]; then
  echo "Expected tests/<Project>.Tests/.../<TestClass>.cs" >&2
  exit 1
fi

project="tests/${BASH_REMATCH[1]}"
class="${BASH_REMATCH[3]}"
dotnet test "$project" --filter "FullyQualifiedName~.$class." -- RunConfiguration.TreatNoTestsAsError=true
