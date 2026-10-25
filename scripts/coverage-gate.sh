#!/usr/bin/env bash
# coverage-gate.sh PROFILE MIN
# Fails when the backend statement coverage in PROFILE is below MIN percent. Generated code
# (oapi-codegen's gen.go, sqlc's internal/db/gen) is left out: it is not written by hand and
# would hide the real number. Used by .github/workflows/ci.yml; run it locally the same way:
#   cd backend && go test ./... -coverpkg=./... -coverprofile=coverage.out && ../scripts/coverage-gate.sh coverage.out 80.0
set -euo pipefail
profile=${1:?profile}
min=${2:?minimum percent}
filtered=$(mktemp)
grep -v -E '/internal/db/gen/|/internal/api/gen\.go:' "$profile" > "$filtered"
total=$(go tool cover -func="$filtered" | awk '/^total:/ {gsub("%", "", $NF); print $NF}')
rm -f "$filtered"
echo "Backend statement coverage (generated code excluded): ${total}% (floor ${min}%)"
if awk -v t="$total" -v m="$min" 'BEGIN { exit !(t + 0 < m + 0) }'; then
  echo "::error::Backend coverage ${total}% is below the floor ${min}%. Add tests; do not lower the floor."
  exit 1
fi
