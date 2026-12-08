#!/usr/bin/env bash
# .planning/phases/24-capital-safety-fixes/gate/wave-gate.sh
#
# Phase 24 wave gate (plan 24-02 Task 8; 24-FIX-PROTOCOL.md section 10). Usage:
#   bash .planning/phases/24-capital-safety-fixes/gate/wave-gate.sh <wave 0|A|B|C|D> <outdir>
# Runs on Node 22.16.0. Writes only to <outdir> (created first); commits nothing. Every step's exit
# code is checked; no step is non-blocking. The last line is GATE_FAIL=<0|1>.
#
# Steps: tsc --noEmit x3; the full railed suite (unit, integration, realpath) wrapped by
# verify-prod-untouched --manifest <the manifest named by 24-BASELINE.json> --require-ledger
# --expect-projects unit,integration,realpath --report <outdir>/vitest.json; check-recordings-compared
# --run-log; both mock gates; the signing census; red-proof-conversions --check-manifest;
# check-commit-taxonomy; check.ts --stage triage; check.ts --stage phase24 --through-wave <wave>;
# git status --porcelain src scripts dashboard empty. Then <outdir>/GATE-RESULT.json is written by
# write-gate-result.cjs from <outdir>/steps.tsv, the suite report and the rails run summary
# (review L197@0b6e6a0). The full suite passing at the gate head is the AC-11 check that every fix
# still holds (D-56). The R2 re-runs are NOT run here: the gate plan runs revert-proof.ts per entry.
#
# Wave 0 runs the same steps with check.ts --through-wave 0 (no entry judged): a non-committing
# integration check between plans; a GATE-RESULT.json for wave 0 is never committed.
set -u
WAVE="${1:-}"; OUT="${2:-}"
if [ -z "$WAVE" ] || [ -z "$OUT" ]; then echo "usage: wave-gate.sh <wave 0|A|B|C|D> <outdir>" >&2; echo "GATE_FAIL=1"; exit 2; fi
case "$WAVE" in 0|A|B|C|D) ;; *) echo "wave must be 0, A, B, C or D (got $WAVE)" >&2; echo "GATE_FAIL=1"; exit 2 ;; esac
mkdir -p "$OUT" || { echo "cannot create $OUT"; echo "GATE_FAIL=1"; exit 1; }
OUT=$(cd "$OUT" && pwd)
export PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH"
cd /c/Users/jackc/WebstormProjects/crypto-snipe-bot || { echo "GATE_FAIL=1"; exit 1; }
GATE_DIR=.planning/phases/24-capital-safety-fixes/gate
BASELINE=.planning/phases/24-capital-safety-fixes/24-BASELINE.json
TSN=node_modules/ts-node/dist/bin.js
STARTED=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
: > "$OUT/steps.tsv"
fail=0
echo "node $(node --version)  HEAD $(git rev-parse --short HEAD)  wave $WAVE  out $OUT"
# step <name> <log file> <command...>: runs the command, logs its output, records name/command/exit code.
step() {
  local name="$1" log="$2"; shift 2
  "$@" > "$log" 2>&1
  local rc=$?
  printf '%s\t%s\t%s\n' "$name" "$*" "$rc" >> "$OUT/steps.tsv"
  if [ $rc -eq 0 ]; then echo "  ok   $name"; else echo "  FAIL $name (exit $rc; $log)"; tail -15 "$log"; fail=1; fi
  return $rc
}

echo "== build gate: tsc --noEmit x3"
for c in tsconfig.json tsconfig.bot.json dashboard/tsconfig.json; do
  step "tsc $c" "$OUT/tsc-$(echo "$c" | tr '/.' '__').log" node node_modules/typescript/bin/tsc --noEmit -p "$c"
done

echo "== test gate: full railed suite under verify-prod-untouched --manifest (baseline from 24-BASELINE.json)"
MANIFEST=""
if [ -f "$BASELINE" ]; then
  MANIFEST=$(node -e "const b=require('./$BASELINE');if(typeof b.manifest!=='string'||!b.manifest)process.exit(1);process.stdout.write(b.manifest)") || MANIFEST=""
fi
SUMMARY=""
if [ -z "$MANIFEST" ] || [ ! -f "$MANIFEST" ]; then
  echo "  FAIL full suite: no baseline manifest ($BASELINE missing, unreadable, or its manifest file is absent); plan 24-02 Task 11 writes it"
  printf '%s\t%s\t%s\n' "full railed suite" "verify-prod-untouched --manifest <24-BASELINE.json manifest: missing>" "1" >> "$OUT/steps.tsv"
  fail=1
else
  START=$(date +%s)
  step "full railed suite" "$OUT/vitest.log" node "$TSN" scripts/verify-prod-untouched.ts --manifest "$MANIFEST" --require-ledger --expect-projects unit,integration,realpath --report "$OUT/vitest.json" -- node node_modules/vitest/vitest.mjs run --project unit --project integration --project realpath --reporter=verbose --reporter=json --outputFile.json="$OUT/vitest.json"
  echo "  wall $(( $(date +%s) - START ))s"
  grep -E "Test Files|Tests |Errors|Unhandled|verdict:" "$OUT/vitest.log" | tail -8
  SUMMARY=$(grep -E "^verify-prod-untouched: verdict: " "$OUT/vitest.log" | tail -1 | sed -E 's/.*\| summary (.+)$/\1/')
fi

echo "== recordings compared (AUDIT-06): the run above, named by its own log"
step "check-recordings-compared --run-log" "$OUT/recordings-compared.log" node "$TSN" scripts/check-recordings-compared.ts --run-log "$OUT/vitest.log"
echo "== mock gates"
step "check-realpath-mocks" "$OUT/realpath-mocks.log" node "$TSN" scripts/check-realpath-mocks.ts
step "check-vi-mock-paths" "$OUT/vi-mock.log" node "$TSN" scripts/check-vi-mock-paths.ts
echo "== signing census and mutant manifest"
step "check-signing-census" "$OUT/census.log" node "$TSN" scripts/check-signing-census.ts
step "red-proof-conversions --check-manifest" "$OUT/manifest.log" node "$TSN" scripts/red-proof-conversions.ts --check-manifest
echo "== commit taxonomy"
step "check-commit-taxonomy" "$OUT/commits.log" node "$TSN" scripts/check-commit-taxonomy.ts
echo "== register"
step "check.ts --stage triage" "$OUT/check-triage.log" node "$TSN" .planning/audit/tools/check.ts --stage triage
step "check.ts --stage phase24 --through-wave $WAVE" "$OUT/check-phase24.log" node "$TSN" .planning/audit/tools/check.ts --stage phase24 --through-wave "$WAVE"
grep -E "^RESULT" "$OUT/check-triage.log" "$OUT/check-phase24.log"
echo "== src, scripts, dashboard clean"
DIRTY=$(git status --porcelain src scripts dashboard)
if [ -z "$DIRTY" ]; then printf '%s\t%s\t%s\n' "src scripts dashboard clean" "git status --porcelain src scripts dashboard" "0" >> "$OUT/steps.tsv"; echo "  ok   clean"
else printf '%s\t%s\t%s\n' "src scripts dashboard clean" "git status --porcelain src scripts dashboard" "1" >> "$OUT/steps.tsv"; echo "  FAIL dirty: $DIRTY"; fail=1; fi

echo "== GATE-RESULT.json"
if [ -n "$SUMMARY" ] && [ -f "$OUT/vitest.json" ]; then
  node "$GATE_DIR/write-gate-result.cjs" --wave "$WAVE" --outdir "$OUT" --steps "$OUT/steps.tsv" --report "$OUT/vitest.json" --summary "$SUMMARY" --started "$STARTED"
  W=$?
  [ $W -eq 0 ] || { echo "  FAIL write-gate-result.cjs exit $W"; fail=1; }
else
  echo "  FAIL no suite report or rails run summary to record (the full suite step did not complete)"
  fail=1
fi
echo "GATE_FAIL=$fail"
