#!/usr/bin/env bash
# Wall time of the Vetor hooks per call (#695). Run from the root of a Vetor worktree.
#   bash docs/investigations/vetor-overhead-and-cycle-length/hook-bench.sh [runs] [deno-binary]
# Pass the real Deno binary as the second argument to compare it with a version-manager shim.
set -euo pipefail
runs="${1:-20}"
deno_bin="${2:-deno}"
wt="$(pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

printf '{"tool_name":"Bash","tool_input":{"command":"git status"},"cwd":"%s"}' "$wt" >"$tmp/bash.json"
printf '{"tool_name":"Edit","tool_input":{"file_path":"%s/docs/x.md"},"cwd":"%s"}' "$wt" "$wt" >"$tmp/edit-md.json"
printf '{"tool_name":"Edit","tool_input":{"file_path":"%s/scripts/lib/guard.ts"},"cwd":"%s"}' "$wt" "$wt" >"$tmp/edit-ts.json"
: >"$tmp/empty.ts"
echo '{}' >"$tmp/empty.json"

bench() { # <label> <script> <payload>
  for _ in $(seq 1 "$runs"); do
    s=$(date +%s%N)
    "$deno_bin" run -A "$2" <"$3" >/dev/null 2>&1 || true
    e=$(date +%s%N)
    echo $(((e - s) / 1000000))
  done | sort -n | awk -v l="$1" '{a[NR]=$1} END {printf "%-26s n=%d median=%dms p90=%dms min=%dms max=%dms\n", l, NR, a[int((NR+1)/2)], a[int(NR*0.9)], a[1], a[NR]}'
}

bench "deno startup (empty)" "$tmp/empty.ts" "$tmp/empty.json"
bench "safety-check Bash" scripts/safety-check.ts "$tmp/bash.json"
bench "safety-check Edit .md" scripts/safety-check.ts "$tmp/edit-md.json"
bench "check-edit Edit .md" scripts/check-edit.ts "$tmp/edit-md.json"
bench "check-edit Edit .ts" scripts/check-edit.ts "$tmp/edit-ts.json"
