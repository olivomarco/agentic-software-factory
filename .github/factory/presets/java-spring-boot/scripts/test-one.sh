#!/usr/bin/env bash
set -euo pipefail

file=${1:?A Java or Kotlin test file path is required}
case "$file" in
  *src/test/java/*.java)
    test_class=${file#*src/test/java/}
    test_class=${test_class%.java}
    ;;
  *src/test/kotlin/*.kt)
    test_class=${file#*src/test/kotlin/}
    test_class=${test_class%.kt}
    ;;
  *)
    echo "Expected a Java or Kotlin test under src/test/java or src/test/kotlin" >&2
    exit 2
    ;;
esac
test_class=${test_class//\//.}
if [[ -z "$test_class" ]]; then
  echo "Could not derive a test class from $file" >&2
  exit 2
fi

exec mvn -B test "-Dtest=$test_class"
