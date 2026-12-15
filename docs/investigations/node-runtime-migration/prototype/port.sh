#!/usr/bin/env bash
# Prototype for issue #692: materialize the Node port of the five representative scripts.
#
#   bash port.sh <repo-root> <out-dir>
#
# Copies each entry script plus its local import closure (resolved with `deno info`, while Deno
# is still available) into <out-dir>/scripts, copies runtime/ next to it, and runs the API
# codemod so no `Deno.*` call is left. Nothing here is wired to hooks, tasks or CI.
set -euo pipefail

repo="$(cd "$1" && pwd)"
out="$2"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
entries=(safety-check check-status check-edit skill-budget session-check)

rm -rf "$out"
mkdir -p "$out/scripts"
cp -r "$here/runtime" "$out/runtime"
printf '{ "type": "module", "private": true }\n' > "$out/package.json"

for entry in "${entries[@]}"; do
  deno info --json "$repo/scripts/$entry.ts" |
    node -e 'let s="";process.stdin.on("data",(c)=>s+=c).on("end",()=>{for(const m of JSON.parse(s).modules)if(m.local)console.info(m.local)})'
done | sort -u | while read -r file; do
  rel="${file#"$repo"/}"
  mkdir -p "$out/$(dirname "$rel")"
  cp "$file" "$out/$rel"
done

# skill-budget.ts reads its baseline next to itself and resolves the repository as the parent of
# scripts/, so the port gets the baseline file and links to the real skills/ and agents/.
cp "$repo/scripts/skill-budget.json" "$out/scripts/"
ln -s "$repo/skills" "$out/skills"
ln -s "$repo/agents" "$out/agents"

mapfile -t files < <(cd "$out" && find scripts -name '*.ts' | sort)
(cd "$out" && node "$here/codemod/codemod.ts" api runtime "${files[@]}")

if grep -rn 'Deno\.' "$out/scripts" --include=*.ts | grep -v '^\S*:\s*//' | grep -v '// ' ; then
  echo "WARN: Deno references left in the port (listed above)" >&2
fi
