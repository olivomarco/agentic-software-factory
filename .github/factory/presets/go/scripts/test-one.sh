#!/usr/bin/env bash
set -euo pipefail

file=${1:?usage: bash scripts/test-one.sh <test-file>}
go test -count=1 "./$(dirname "$file")"
