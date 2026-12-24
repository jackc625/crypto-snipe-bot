#!/usr/bin/env bash
# .planning/phases/28-lint-zero-real-path-test-quality/gate/wave-gate.sh
#
# Phase 28 wave gate (the full gate once per gate-wave, nothing more), copied from Phase 27's
# (.planning/phases/27-domain-restructure-runtime-seams/gate/wave-gate.sh) by plan 28-04. Run by 28-13 (W1),
# 28-34 (W2), 28-45 (W3), 28-55 (W4) and, after a findings fix, once more as W4R. Usage:
#   bash .planning/phases/28-lint-zero-real-path-test-quality/gate/wave-gate.sh <W1|W2|W3|W4|W4R> <outdir> [node dir]
#   <node dir>  defaults to /c/Users/jackc/AppData/Local/nvm/v26.15.0. It is put first on PATH; `nvm use`
#               is never used.
#   <outdir>    must resolve outside the repo; it is created and is the only place the gate writes.
# A missing or unknown argument prints the usage, then GATE_FAIL=1, and exits 2. Otherwise the last line
# printed is GATE_FAIL=<0|1> and the exit code is that value. Every step's name, command and exit code go
# to <outdir>/steps.tsv and its output to <outdir>/<step>.log; no step is non-blocking. A step that cannot
# run yet (its script does not exist yet, or it belongs to W4/W4R only) is recorded with exit null ("-" in
# steps.tsv) and does not fail the gate.
#
# Steps, in order: node --version; npm run typecheck (TypeScript 7 on tsconfig.json and
# dashboard/tsconfig.json, the TypeScript 6 alias on tsconfig.json); the full railed suite (unit,
# integration, realpath) wrapped by scripts/verify-prod-untouched.ts --require-ledger --expect-projects
# unit,integration,realpath --report <outdir>/vitest.json (the wrapper hashes data/ raw bytes before and
# after the run and never opens it); at W4 and W4R that run also writes V8 coverage to <outdir>/coverage
# (--coverage --coverage.reporter=json); check-recordings-compared --run-log on that run's log;
# check-realpath-mocks; check-vi-mock-paths; check-signing-census and check-signing-census
# --check-floor-history; check-commit-taxonomy; npm run check:smoke; check.ts --stage triage; npm run
# check:deps; npm run check:sizes -- --files and -- --functions; npm run format:check; npm run lint (it
# blocks on a violation once 28-43 makes lint-report exit 1 on one); npm run check:type-coverage (exit null
# until package.json defines it, 28-44); at W4 and W4R only, node scripts/check-coverage-floors.ts
# <outdir>/coverage/coverage-final.json (exit null until the script exists); the checks CI blocks on that
# the steps above do not cover (npm run check:pins, the .todo test-stub ban, the root-level docs ban, tsc
# --noEmit in contracts/); finally git status --porcelain src scripts test dashboard contracts must be empty.
#
# <outdir>/GATE-RESULT.json has exactly these top-level keys:
#   wave (W1, W2, W3, W4 or W4R), head (40-hex HEAD), node (`node --version`), started, finished (ISO),
#   steps [{name, command, exit}], suite {files, tests, passed, failed, skipped} (from vitest.json),
#   census (the check-signing-census summary line), gate_fail (0 or 1).
set -u
USAGE='usage: wave-gate.sh <W1|W2|W3|W4|W4R> <outdir> [node dir]'
REPO=/c/Users/jackc/WebstormProjects/crypto-snipe-bot
DEFAULT_NODE_DIR=/c/Users/jackc/AppData/Local/nvm/v26.15.0
usage_fail() {
  if [ -n "${1:-}" ]; then echo "$1" >&2; fi
  echo "$USAGE" >&2
  echo "GATE_FAIL=1"
  exit 2
}
lc() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]'; }
# win_pwd <dir>: the absolute form of an existing directory (Windows form on Git Bash, so /tmp and /c/... compare).
win_pwd() { (cd "$1" 2>/dev/null && { pwd -W 2>/dev/null || pwd -P; }); }
# abs_path <path>: the absolute form of a path that may not exist yet, through its nearest existing ancestor.
abs_path() {
  local p="$1" rest="" base
  if command -v cygpath >/dev/null 2>&1; then p=$(cygpath -u "$p"); fi
  case "$p" in /*) ;; *) p="$PWD/$p" ;; esac
  while [ ! -d "$p" ]; do
    base=$(basename "$p")
    case "$base" in .|..) return 1 ;; esac
    rest="/$base$rest"
    p=$(dirname "$p")
  done
  local top; top=$(win_pwd "$p") || return 1
  printf '%s%s\n' "${top%/}" "$rest"
}
# inside_repo <absolute path>: exit 0 when the path is the repo or under it (case-insensitive, Windows paths).
inside_repo() {
  local a r
  a="$(lc "${1%/}")/"; r="$(lc "${REPO_ABS%/}")/"
  case "$a" in "$r"*) return 0 ;; esac
  return 1
}

[ $# -le 3 ] || usage_fail "too many arguments ($#)"
WAVE="${1:-}"; OUT="${2:-}"; NODE_DIR="${3:-$DEFAULT_NODE_DIR}"
if [ -z "$WAVE" ] || [ -z "$OUT" ]; then usage_fail; fi
case "$WAVE" in W1|W2|W3|W4|W4R) ;; *) usage_fail "wave must be W1, W2, W3, W4 or W4R (got $WAVE)" ;; esac
if [ -z "$NODE_DIR" ]; then usage_fail "the node dir is empty"; fi
if command -v cygpath >/dev/null 2>&1; then NODE_DIR=$(cygpath -u "$NODE_DIR"); fi
if [ ! -x "$NODE_DIR/node.exe" ] && [ ! -x "$NODE_DIR/node" ]; then usage_fail "no node executable in $NODE_DIR"; fi
REPO_ABS=$(win_pwd "$REPO") || usage_fail "repo $REPO not found"
OUT_ABS=$(abs_path "$OUT") || usage_fail "cannot resolve <outdir> $OUT (use a path without . or .. after its first missing folder)"
if inside_repo "$OUT_ABS"; then usage_fail "<outdir> $OUT_ABS is inside the repo; the gate writes only outside it"; fi
mkdir -p "$OUT" || usage_fail "cannot create $OUT"
OUT=$(cd "$OUT" && pwd) || usage_fail "cannot enter $OUT"
OUT_REAL=$(win_pwd "$OUT")
if inside_repo "$OUT_REAL"; then usage_fail "<outdir> $OUT_REAL resolves inside the repo; the gate writes only outside it"; fi

export PATH="$NODE_DIR:$PATH"
cd "$REPO" || { echo "cannot cd to $REPO"; echo "GATE_FAIL=1"; exit 1; }
STARTED=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
HEAD_SHA=$(git rev-parse HEAD)
: > "$OUT/steps.tsv"
fail=0
echo "wave $WAVE  HEAD $HEAD_SHA  node dir $NODE_DIR  out $OUT"

# record <name> <command text> <exit|->: one steps.tsv line ("-" = not run).
record() { printf '%s\t%s\t%s\n' "$1" "$2" "$3" >> "$OUT/steps.tsv"; }
# step <name> <log file> <command...>: runs the command, logs its output, records name/command/exit code.
step() {
  local name="$1" log="$2"; shift 2
  "$@" > "$log" 2>&1
  local rc=$?
  record "$name" "$*" "$rc"
  if [ $rc -eq 0 ]; then echo "  ok   $name"; else echo "  FAIL $name (exit $rc; $log)"; tail -15 "$log"; fail=1; fi
  return $rc
}

echo "== runtime"
step "node --version" "$OUT/node-version.log" node --version
NODE_VERSION=$(tr -d '\r\n' < "$OUT/node-version.log")
echo "  node $NODE_VERSION ($(command -v node))"

echo "== build gate: npm run typecheck (TypeScript 7 root and dashboard, TypeScript 6 root)"
step "npm run typecheck" "$OUT/typecheck.log" npm run typecheck

echo "== test gate: full railed suite (unit, integration, realpath) under verify-prod-untouched"
COVERAGE_ARGS=()
if [ "$WAVE" = W4 ] || [ "$WAVE" = W4R ]; then
  COVERAGE_ARGS=(--coverage --coverage.reporter=json --coverage.reportsDirectory="$OUT/coverage")
  echo "  (W4/W4R: with V8 coverage to $OUT/coverage)"
fi
START=$(date +%s)
step "full railed suite" "$OUT/vitest.log" node scripts/verify-prod-untouched.ts --require-ledger --expect-projects unit,integration,realpath --report "$OUT/vitest.json" -- node node_modules/vitest/vitest.mjs run --project unit --project integration --project realpath --reporter=verbose --reporter=json --outputFile.json="$OUT/vitest.json" "${COVERAGE_ARGS[@]}"
echo "  wall $(( $(date +%s) - START ))s"
grep -E "Test Files|Tests |Errors|Unhandled|verdict:" "$OUT/vitest.log" | tail -8

echo "== recordings compared: the run above, named by its own log"
step "check-recordings-compared --run-log" "$OUT/recordings-compared.log" node scripts/check-recordings-compared.ts --run-log "$OUT/vitest.log"

echo "== mock gates"
step "check-realpath-mocks" "$OUT/realpath-mocks.log" node scripts/check-realpath-mocks.ts
step "check-vi-mock-paths" "$OUT/vi-mock.log" node scripts/check-vi-mock-paths.ts

echo "== signing census and its floor history"
step "check-signing-census" "$OUT/census.log" node scripts/check-signing-census.ts
step "check-signing-census --check-floor-history" "$OUT/census-floor-history.log" node scripts/check-signing-census.ts --check-floor-history
CENSUS=$(grep -E '^check-signing-census: [0-9]+ transaction-signing sites' "$OUT/census.log" | tail -1 | tr -d '\r')
if [ -n "$CENSUS" ]; then echo "  $CENSUS"; else echo "  FAIL no census summary line in $OUT/census.log"; fail=1; fi
grep -E '^check-signing-census --check-floor-history:' "$OUT/census-floor-history.log" | tail -1

echo "== commit taxonomy"
step "check-commit-taxonomy" "$OUT/commits.log" node scripts/check-commit-taxonomy.ts

echo "== import smoke: real Node imports every entry point in its own railed child"
step "npm run check:smoke" "$OUT/smoke.log" npm run check:smoke
grep -E "^(import-smoke|PASS|FAIL)" "$OUT/smoke.log" | tail -3

echo "== register"
step "check.ts --stage triage" "$OUT/check-triage.log" node .planning/audit/tools/check.ts --stage triage
grep -E "^RESULT" "$OUT/check-triage.log"

echo "== dependency gate: npm run check:deps (refuses a zero-module or undersized cruise)"
step "npm run check:deps" "$OUT/deps.log" npm run check:deps
grep -E '^check-deps:' "$OUT/deps.log" | tail -1

echo "== size gate: files and functions"
step "npm run check:sizes -- --files" "$OUT/sizes-files.log" npm run check:sizes -- --files
grep -E '^check-sizes:' "$OUT/sizes-files.log" | tail -1
step "npm run check:sizes -- --functions" "$OUT/sizes-functions.log" npm run check:sizes -- --functions
grep -E '^check-sizes:' "$OUT/sizes-functions.log" | tail -1

echo "== format (QUAL-01) and lint"
step "npm run format:check" "$OUT/format-check.log" npm run format:check
step "npm run lint" "$OUT/lint.log" npm run lint
grep -E '^lint-report: (PASS|FAIL)' "$OUT/lint.log" | tail -1

echo "== type coverage (QUAL-06; once package.json defines check:type-coverage)"
TC_LOG="$OUT/type-coverage.log"
node -e "const s=require('./package.json').scripts||{};process.exit(Object.prototype.hasOwnProperty.call(s,process.argv[1])?0:3)" check:type-coverage > "$TC_LOG" 2>&1
rc=$?
if [ $rc -eq 0 ]; then
  step "npm run check:type-coverage" "$TC_LOG" npm run check:type-coverage
elif [ $rc -eq 3 ]; then
  record "npm run check:type-coverage (not yet present)" "npm run check:type-coverage" "-"
  echo "  --   npm run check:type-coverage: not yet present (package.json defines no \"check:type-coverage\" script)"
else
  record "npm run check:type-coverage (package.json read)" "node -e <read package.json scripts> check:type-coverage" "$rc"
  echo "  FAIL npm run check:type-coverage: could not read package.json scripts (exit $rc; $TC_LOG)"; tail -15 "$TC_LOG"; fail=1
fi

echo "== coverage floors: W4 and W4R only, once scripts/check-coverage-floors.ts exists"
FLOORS_CMD="node scripts/check-coverage-floors.ts $OUT/coverage/coverage-final.json"
if [ "$WAVE" != W4 ] && [ "$WAVE" != W4R ]; then
  record "check-coverage-floors (W4 and W4R only)" "$FLOORS_CMD" "-"
  echo "  --   check-coverage-floors: run at W4 and W4R only"
elif [ -f scripts/check-coverage-floors.ts ]; then
  step "check-coverage-floors" "$OUT/coverage-floors.log" node scripts/check-coverage-floors.ts "$OUT/coverage/coverage-final.json"
else
  record "check-coverage-floors (not yet present)" "$FLOORS_CMD" "-"
  echo "  --   check-coverage-floors: not yet present (scripts/check-coverage-floors.ts does not exist)"
fi

echo "== the other checks CI blocks on (.github/workflows/test.yml)"
step "npm run check:pins" "$OUT/pins.log" npm run check:pins
step "ban .todo test stubs" "$OUT/todo-ban.log" bash -c "! grep -rEn 'it\.todo\s*\(|test\.todo\s*\(|describe\.todo\s*\(' test/"
step "ban root-level operator-facing docs" "$OUT/root-docs-ban.log" bash -c "test ! -e GOING-LIVE.md && test ! -e HONEYPOT-SIM-BRIEFING.md"
step "contracts tsc --noEmit" "$OUT/contracts-tsc.log" bash -c "cd contracts && npx --no-install tsc --noEmit"

echo "== src, scripts, test, dashboard, contracts clean"
CLEAN_CMD="git status --porcelain src scripts test dashboard contracts"
DIRTY=$(git status --porcelain src scripts test dashboard contracts 2> "$OUT/clean.log"); grc=$?
printf '%s\n' "$DIRTY" >> "$OUT/clean.log"
if [ $grc -eq 0 ] && [ -z "$DIRTY" ]; then record "src scripts test dashboard contracts clean" "$CLEAN_CMD" 0; echo "  ok   clean"
else record "src scripts test dashboard contracts clean" "$CLEAN_CMD" 1; echo "  FAIL dirty or git error (exit $grc): $DIRTY"; fail=1; fi

echo "== GATE-RESULT.json"
if [ ! -s "$OUT/vitest.json" ]; then echo "  FAIL no suite report $OUT/vitest.json (the full suite step did not complete)"; fail=1; fi
FINISHED=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
# Writes the record; forces gate_fail 1 if a recorded step failed, the suite report is unreadable or the
# census line is missing; prints gate_fail.
GF=$(GR_OUT="$OUT" GR_WAVE="$WAVE" GR_HEAD="$HEAD_SHA" GR_NODE="$NODE_VERSION" GR_STARTED="$STARTED" GR_FINISHED="$FINISHED" GR_CENSUS="$CENSUS" GR_FAIL="$fail" node -e '
const fs = require("fs"), path = require("path"), e = process.env;
const steps = fs.readFileSync(path.join(e.GR_OUT, "steps.tsv"), "utf8").split(/\r?\n/).filter((l) => l.trim()).map((l) => {
  const p = l.split("\t"); const x = p[p.length - 1];
  return { name: p[0], command: p.slice(1, -1).join("\t"), exit: x === "-" ? null : Number(x) };
});
let suite = null;
try {
  const r = JSON.parse(fs.readFileSync(path.join(e.GR_OUT, "vitest.json"), "utf8"));
  const s = { files: r.testResults.length, tests: 0, passed: 0, failed: 0, skipped: 0 };
  for (const f of r.testResults) for (const a of Array.isArray(f.assertionResults) ? f.assertionResults : []) {
    s.tests++;
    if (a.status === "passed") s.passed++; else if (a.status === "failed") s.failed++; else s.skipped++;
  }
  suite = s;
} catch (err) { console.error("suite report unreadable: " + err.message); }
if (!/^[0-9a-f]{40}$/.test(e.GR_HEAD)) throw new Error("head is not a 40-hex SHA: " + e.GR_HEAD);
let gateFail = e.GR_FAIL === "0" ? 0 : 1;
if (steps.length === 0 || steps.some((s) => s.exit !== null && s.exit !== 0) || !suite || suite.failed > 0 || !e.GR_CENSUS) gateFail = 1;
const doc = { wave: e.GR_WAVE, head: e.GR_HEAD, node: e.GR_NODE, started: e.GR_STARTED, finished: e.GR_FINISHED, steps, suite, census: e.GR_CENSUS || null, gate_fail: gateFail };
fs.writeFileSync(path.join(e.GR_OUT, "GATE-RESULT.json"), JSON.stringify(doc, null, 2) + "\n");
process.stdout.write(String(gateFail));
' 2> "$OUT/gate-result.log")
W=$?
if [ $W -ne 0 ] || { [ "$GF" != 0 ] && [ "$GF" != 1 ]; }; then
  echo "  FAIL GATE-RESULT.json not written (exit $W; $OUT/gate-result.log)"; cat "$OUT/gate-result.log"; fail=1
else
  echo "  written $OUT/GATE-RESULT.json (gate_fail $GF)"
  if [ "$GF" = 1 ]; then fail=1; fi
fi
echo "GATE_FAIL=$fail"
exit $fail
