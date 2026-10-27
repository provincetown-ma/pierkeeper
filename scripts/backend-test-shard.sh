#!/usr/bin/env bash
# backend-test-shard.sh SHARD PROFILE
# Runs one part of the backend suite with coverage across every package, so CI can run the parts
# at the same time (.github/workflows/ci.yml, job "backend"). Run from backend/.
#
#   api-1, api-2   the tests of internal/api (about 260 s together), dealt out in name order
#   db             internal/db (about 120 s)
#   rest           every other package
#
# Together the shards run every test exactly once. Their profiles are concatenated into one
# coverage.out: a profile written with -coverpkg=./... already lists each block once per test
# binary, so `go tool cover` and diffcover merge the repeats (the merge happens anyway today).
set -euo pipefail
shard=${1:?shard: api-1, api-2, db or rest}
profile=${2:?coverage profile path}
api_shards=2
flags=(-count=1 -timeout 30m -coverpkg=./... -coverprofile="$profile")
module=$(go list -m)

case "$shard" in
  api-*)
    n=${shard#api-}
    if ! [[ "$n" =~ ^[0-9]+$ ]] || [ "$n" -lt 1 ] || [ "$n" -gt "$api_shards" ]; then
      echo "unknown shard $shard" >&2
      exit 2
    fi
    # -list uses the same flags as the run below, so the test binary is compiled once.
    mapfile -t names < <(go test -list '.*' -coverpkg=./... ./internal/api | grep -E '^(Test|Example|Fuzz)' | sort)
    mine=()
    for i in "${!names[@]}"; do
      if [ $((i % api_shards)) -eq $((n - 1)) ]; then mine+=("${names[i]}"); fi
    done
    if [ "${#mine[@]}" -eq 0 ]; then
      echo "shard $shard has no tests (found ${#names[@]} in internal/api)" >&2
      exit 1
    fi
    echo "shard $shard: ${#mine[@]} of ${#names[@]} tests in internal/api"
    pattern="^($(IFS='|'; echo "${mine[*]}"))\$"
    go test "${flags[@]}" -run "$pattern" ./internal/api
    ;;
  db)
    go test "${flags[@]}" ./internal/db
    ;;
  rest)
    mapfile -t pkgs < <(go list ./... | grep -vxE "$module/internal/(api|db)")
    go test "${flags[@]}" -p 2 "${pkgs[@]}"
    ;;
  *)
    echo "unknown shard $shard" >&2
    exit 2
    ;;
esac
