#!/usr/bin/env bash
# Orchestrator post-plan gate for phase 24 (sequential mode; execute-phase step 5.6).
# Usage: bash post-plan-gate.sh <plan-id e.g. 24-05> <outdir> [through-wave 0|A|B|C|D]
# Runs on Node 22.16.0. Read-only for src/, scripts/, dashboard/ and the register; writes only
# to <outdir> (the orchestrator's scratchpad). Adapted from the Phase 23 orchestrator wave gate.
# This is NOT the Phase 24 wave gate (gate/wave-gate.sh, plans 24-08/15/20/21); it is the
# orchestrator's own integration check after each plan returns.
set -u
PLAN="$1"; OUT="$2"; TW="${3:-}"; mkdir -p "$OUT"
export PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH"
cd /c/Users/jackc/WebstormProjects/crypto-snipe-bot || exit 1
TS="node node_modules/ts-node/dist/bin.js"
echo "node $(node --version)  HEAD $(git rev-parse --short HEAD)  after $PLAN  through-wave ${TW:-n/a}"
fail=0
echo "== build gate: tsc --noEmit x3"
for c in tsconfig.json tsconfig.bot.json dashboard/tsconfig.json; do
  L="$OUT/tsc-$(echo $c | tr '/.' '__').log"
  if node node_modules/typescript/bin/tsc --noEmit -p "$c" > "$L" 2>&1; then echo "  ok   $c"; else echo "  FAIL $c"; tail -20 "$L"; fail=1; fi
done
if [ -f tsconfig.fork24.json ]; then
  if node node_modules/typescript/bin/tsc -p tsconfig.fork24.json > "$OUT/tsc-fork24.log" 2>&1; then echo "  ok   tsconfig.fork24.json"; else echo "  FAIL tsconfig.fork24.json"; tail -20 "$OUT/tsc-fork24.log"; fail=1; fi
fi
echo "== test gate: full railed suite (unit + integration + realpath), JSON report"
START=$(date +%s)
node node_modules/vitest/vitest.mjs run --project unit --project integration --project realpath --reporter=verbose --reporter=json --outputFile.json="$OUT/vitest.json" > "$OUT/vitest.log" 2>&1
TEST_EXIT=$?
echo "  exit $TEST_EXIT  wall $(( $(date +%s) - START ))s"
grep -E "Test Files|Tests |Errors|Unhandled|nonLoopbackAllowed|telegramAllowed" "$OUT/vitest.log" | tail -12
[ $TEST_EXIT -eq 0 ] || fail=1
echo "== recordings compared (AUDIT-06): the run above, named by its own log"
$TS scripts/check-recordings-compared.ts --run-log "$OUT/vitest.log" > "$OUT/recordings-compared.log" 2>&1; R0=$?
grep -E "^(check-recordings-compared|tracked recordings|compared paths|NEVER COMPARED|NOT TRACKED|CASE VARIANT|RESULT)" "$OUT/recordings-compared.log" | tail -8; echo "  check:recordings-compared exit $R0"
[ $R0 -eq 0 ] || fail=1
echo "== mock gates"
$TS scripts/check-realpath-mocks.ts > "$OUT/realpath-mocks.log" 2>&1; R1=$?; tail -2 "$OUT/realpath-mocks.log"; echo "  check:realpath-mocks exit $R1"
$TS scripts/check-vi-mock-paths.ts > "$OUT/vi-mock.log" 2>&1; R2=$?; tail -2 "$OUT/vi-mock.log"; echo "  check:vi-mock exit $R2"
[ $R1 -eq 0 ] && [ $R2 -eq 0 ] || fail=1
echo "== signing census, mutant manifest, commit taxonomy"
$TS scripts/check-signing-census.ts > "$OUT/census.log" 2>&1; R3=$?; tail -2 "$OUT/census.log"; echo "  check:census exit $R3"
$TS scripts/red-proof-conversions.ts --check-manifest > "$OUT/manifest.log" 2>&1; R4=$?; tail -1 "$OUT/manifest.log"; echo "  --check-manifest exit $R4"
$TS scripts/check-commit-taxonomy.ts > "$OUT/commits.log" 2>&1; R5=$?; tail -2 "$OUT/commits.log"; echo "  check:commits exit $R5"
[ $R3 -eq 0 ] && [ $R4 -eq 0 ] && [ $R5 -eq 0 ] || fail=1
if [ -f scripts/check-knownbug-flips.ts ]; then
  $TS scripts/check-knownbug-flips.ts --head > "$OUT/flips.log" 2>&1; R6=$?; tail -2 "$OUT/flips.log"; echo "  flip gate --head exit $R6"
  [ $R6 -eq 0 ] || fail=1
fi
echo "== register"
for st in partial consolidation triage; do
  $TS .planning/audit/tools/check.ts --stage $st > "$OUT/check-$st.log" 2>&1; rc=$?
  echo "  --stage $st exit $rc :: $(grep -iE 'PASS|FAIL' "$OUT/check-$st.log" | tail -1)"
  [ $rc -eq 0 ] || fail=1
done
if [ -n "$TW" ] && [ -f .planning/audit/inputs/phase24-population.json ]; then
  $TS .planning/audit/tools/check.ts --stage phase24 --through-wave "$TW" > "$OUT/check-phase24.log" 2>&1; rc=$?
  echo "  --stage phase24 --through-wave $TW exit $rc :: $(grep -iE 'PASS|FAIL' "$OUT/check-phase24.log" | tail -1)"
  [ $rc -eq 0 ] || fail=1
fi
echo "== tree clean (src scripts dashboard test)"
S=$(git status --porcelain src scripts dashboard test); [ -z "$S" ] && echo "  clean" || { echo "  DIRTY: $S"; fail=1; }
echo "GATE_FAIL=$fail TEST_EXIT=$TEST_EXIT"
