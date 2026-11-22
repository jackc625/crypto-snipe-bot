#!/usr/bin/env bash
# Orchestrator light post-plan check (D-61/D-120/D-260: no per-plan full suite; 24-29 runs the one full suite).
# Usage: bash post-plan-light.sh <outdir>
set -u
OUT="$1"; mkdir -p "$OUT"
export PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH"
cd /c/Users/jackc/WebstormProjects/crypto-snipe-bot || exit 1
TS="node node_modules/ts-node/dist/bin.js"
fail=0
echo "HEAD $(git rev-parse --short HEAD)"
for c in tsconfig.json tsconfig.bot.json dashboard/tsconfig.json; do
  node node_modules/typescript/bin/tsc --noEmit -p "$c" > "$OUT/tsc-$(echo "$c" | tr '/.' '__').log" 2>&1; rc=$?
  echo "  tsc $c exit $rc"; [ $rc -eq 0 ] || { fail=1; head -20 "$OUT/tsc-$(echo "$c" | tr '/.' '__').log"; }
done
$TS .planning/audit/tools/check.ts --stage triage > "$OUT/triage.log" 2>&1; rc=$?
echo "  check.ts triage exit $rc :: $(grep -E '^RESULT' "$OUT/triage.log" | tail -1)"; [ $rc -eq 0 ] || fail=1
$TS scripts/red-proof-conversions.ts --check-manifest > "$OUT/manifest.log" 2>&1; rc=$?
echo "  mutant manifest exit $rc :: $(tail -1 "$OUT/manifest.log" | cut -c1-160)"; [ $rc -eq 0 ] || fail=1
$TS scripts/check-signing-census.ts > "$OUT/census.log" 2>&1; rc=$?
echo "  signing census exit $rc :: $(tail -1 "$OUT/census.log" | cut -c1-160)"; [ $rc -eq 0 ] || fail=1
$TS scripts/check-commit-taxonomy.ts > "$OUT/commits.log" 2>&1; rc=$?
echo "  check:commits exit $rc :: $(tail -1 "$OUT/commits.log")"; [ $rc -eq 0 ] || fail=1
node node_modules/vitest/vitest.mjs run --project realpath > "$OUT/realpath.log" 2>&1; rc=$?
RP=$(sed 's/\x1b\[[0-9;]*m//g' "$OUT/realpath.log")
echo "  realpath exit $rc :: $(echo "$RP" | grep -E '^ +Test Files' | tail -1) :: $(echo "$RP" | grep -E '^ +Tests ' | tail -1) :: $(echo "$RP" | grep -E '^ +Errors' | tail -1)"
[ $rc -eq 0 ] || { fail=1; echo "$RP" | grep -E '^ FAIL ' | sed -E 's/^ FAIL +realpath +//; s/ > .*//' | sort | uniq -c; }
$TS scripts/check-recordings-compared.ts --run-log "$OUT/realpath.log" > "$OUT/rec-compared.log" 2>&1; rc=$?
echo "  check:recordings-compared exit $rc :: $(tail -1 "$OUT/rec-compared.log")"; [ $rc -eq 0 ] || fail=1
S=$(git status --porcelain -- src test scripts dashboard/src); [ -z "$S" ] && echo "  src/test/scripts/dashboard clean" || { echo "  DIRTY: $S"; fail=1; }
echo "LIGHT_FAIL=$fail"
