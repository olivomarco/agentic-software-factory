#!/usr/bin/env bash
set -euo pipefail

file=${1##*/}
target=${file%.rs}
exec cargo test --test "$target"
