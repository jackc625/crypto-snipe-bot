#!/usr/bin/env bash
# Orchestrator post-plan gate for phase 24 (sequential mode; execute-phase step 5.6).
# Usage: bash post-plan-gate.sh <plan-id e.g. 24-05> <outdir> <through-wave 0|A|B|C|D>
# Read-only for the repo; writes only to <outdir> (the orchestrator's scratchpad).
# From 24-02 on it runs the Phase 24 wave gate (gate/wave-gate.sh <W> <outdir>: tsc x3, the full
# railed suite under verify-prod-untouched --manifest --require-ledger, recordings-compared,
# mock gates, census, mutant manifest, commit taxonomy, check.ts triage + phase24 --through-wave,
# src/scripts/dashboard clean, GATE-RESULT.json in <outdir>) as a NON-COMMITTING integration
# check, then the steps that script does not run: check.ts partial and consolidation, the AC-06
# flip gate at HEAD, and a test/ clean check. 24-02's SUMMARY confirmed W=0 until 24-08 passes,
# then A until 24-15, B until 24-20, C after.
# This is NOT a gate plan's run: nothing here is committed or counts for AC-15.
set -u
PLAN="$1"; OUT="$2"; TW="${3:?through-wave required}"; mkdir -p "$OUT"
export PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH"
cd /c/Users/jackc/WebstormProjects/crypto-snipe-bot || exit 1
TS="node node_modules/ts-node/dist/bin.js"
echo "orchestrator post-plan gate after $PLAN  HEAD $(git rev-parse --short HEAD)  through-wave $TW"
fail=0
bash .planning/phases/24-capital-safety-fixes/gate/wave-gate.sh "$TW" "$OUT/wave-gate" > "$OUT/wave-gate.log" 2>&1
WG=$?
sed 's/\x1b\[[0-9;]*m//g' "$OUT/wave-gate.log" | grep -vE "^ *(✓|×) " | grep -E "^==|ok |FAIL|exit|Test Files|Tests |RESULT|violations|MANIFEST|census|clean|DIRTY|GATE_FAIL|stage|verdict|nonLoopback|telegram|prod" | tail -45
WG_LAST=$(tail -1 "$OUT/wave-gate.log")
echo "  wave-gate.sh exit $WG, last line: $WG_LAST"
[ "$WG" -eq 0 ] && [ "$WG_LAST" = "GATE_FAIL=0" ] || fail=1
echo "== extra steps (not in wave-gate.sh)"
for st in partial consolidation; do
  $TS .planning/audit/tools/check.ts --stage $st > "$OUT/check-$st.log" 2>&1; rc=$?
  echo "  --stage $st exit $rc :: $(grep -iE 'RESULT' "$OUT/check-$st.log" | tail -1)"
  [ $rc -eq 0 ] || fail=1
done
$TS scripts/check-knownbug-flips.ts --head > "$OUT/flips.log" 2>&1; R6=$?; echo "  flip gate --head exit $R6 :: $(tail -1 "$OUT/flips.log")"
[ $R6 -eq 0 ] || fail=1
S=$(git status --porcelain test); [ -z "$S" ] && echo "  test/ clean" || { echo "  test/ DIRTY: $S"; fail=1; }
echo "GATE_FAIL=$fail"
