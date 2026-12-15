#!/usr/bin/env bash
# .planning/phases/26-toolchain-esm/gate/wave-gate.sh
#
# Phase 26 wave gate (D-01, D-02: the full gate once per gate-wave, nothing more), copied from Phase 25's.
# Run by 26-08 (W1) and 26-12 (W2). Usage:
#   bash .planning/phases/26-toolchain-esm/gate/wave-gate.sh <W1|W2> <outdir> [node dir]
#   <node dir>  defaults to /c/Users/jackc/AppData/Local/nvm/v26.15.0. It is put first on PATH; `nvm use`
#               is never used.
#   <outdir>    must resolve outside the repo; it is created and is the only place the gate writes.
# A missing or unknown argument prints the usage, then GATE_FAIL=1, and exits 2. Otherwise the last line
# printed is GATE_FAIL=<0|1> and the exit code is that value. Every step's name, command and exit code go
# to <outdir>/steps.tsv and its output to <outdir>/<step>.log; no step is non-blocking.
#
# W1 (26-08) ran the CommonJS form of this script at 743b8a15: every tool under ts-node and a tsc loop over
# tsconfig.json and dashboard/tsconfig.json. 26-12 moved it to the ES module toolchain: tools run as
# `node <file>.ts` (Node's type stripping), npm run typecheck replaces the tsc loop, and npm run check:smoke
# is a step. Running it with W1 now runs that new form; the W1 record is 26-08's.
#
# Steps, in order: node --version; npm run typecheck (TypeScript 7 on tsconfig.json and
# dashboard/tsconfig.json, the TypeScript 6 alias on tsconfig.json); the full railed suite (unit,
# integration, realpath) wrapped by scripts/verify-prod-untouched.ts --require-ledger --expect-projects
# unit,integration,realpath --report <outdir>/vitest.json (the wrapper hashes data/ raw bytes before and after
# the run and never opens it); check-recordings-compared --run-log on that run's log; check-realpath-mocks;
# check-vi-mock-paths; check-signing-census and check-signing-census --check-floor-history;
# check-commit-taxonomy; npm run check:smoke (real Node imports every entry point in a railed child);
# check.ts --stage triage; at W2 the compiler check.ts loads (package `typescript`, the TypeScript 6 alias),
# then check.ts --stage phase24 --through-wave D (at W1 both are recorded with exit null); npm run
# format:check, npm run knip and npm run check:cycles, each only when package.json defines it (otherwise
# recorded with exit null); finally git status --porcelain src scripts test dashboard contracts must be empty.
#
# <outdir>/GATE-RESULT.json has exactly these top-level keys:
#   wave (W1 or W2), head (40-hex HEAD), node (`node --version`), started, finished (ISO),
#   steps [{name, command, exit}], suite {files, tests, passed, failed, skipped} (from vitest.json),
#   census (the check-signing-census summary line), gate_fail (0 or 1).
set -u
USAGE='usage: wave-gate.sh <W1|W2> <outdir> [node dir]'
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
case "$WAVE" in W1|W2) ;; *) usage_fail "wave must be W1 or W2 (got $WAVE)" ;; esac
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
START=$(date +%s)
step "full railed suite" "$OUT/vitest.log" node scripts/verify-prod-untouched.ts --require-ledger --expect-projects unit,integration,realpath --report "$OUT/vitest.json" -- node node_modules/vitest/vitest.mjs run --project unit --project integration --project realpath --reporter=verbose --reporter=json --outputFile.json="$OUT/vitest.json"
echo "  wall $(( $(date +%s) - START ))s"
grep -E "Test Files|Tests |Errors|Unhandled|verdict:" "$OUT/vitest.log" | tail -8

echo "== recordings compared (AC-51): the run above, named by its own log"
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
# The compiler check.ts loads: `typescript` resolved from check.ts's own folder (the TypeScript 6 alias).
P24_TS_CMD="node -e <resolve typescript from .planning/audit/tools/check.ts; print package name, version, compiler version, path>"
if [ "$WAVE" = W2 ]; then
  step "phase24 compiler" "$OUT/check-phase24-compiler.log" node -e "const {createRequire}=require('module');const r=createRequire(require('path').resolve('.planning/audit/tools/check.ts'));const p=r.resolve('typescript');const j=r('typescript/package.json');console.log('check.ts loads typescript: '+j.name+' '+j.version+', compiler '+r(p).version+', '+p)"
  cat "$OUT/check-phase24-compiler.log"
  step "check.ts --stage phase24 --through-wave D" "$OUT/check-phase24.log" node .planning/audit/tools/check.ts --stage phase24 --through-wave D
  grep -E "^RESULT" "$OUT/check-phase24.log"
else
  record "phase24 compiler (W2 only)" "$P24_TS_CMD" "-"
  record "check.ts --stage phase24 --through-wave D (W2 only)" "node .planning/audit/tools/check.ts --stage phase24 --through-wave D" "-"
  echo "  --   check.ts --stage phase24 and its compiler: run at W2 only"
fi

echo "== format, knip and cycles (each once its package.json script exists)"
for s in format:check knip check:cycles; do
  log="$OUT/npm-$(echo "$s" | tr ':' '_').log"
  node -e "const s=require('./package.json').scripts||{};process.exit(Object.prototype.hasOwnProperty.call(s,process.argv[1])?0:3)" "$s" > "$log" 2>&1
  rc=$?
  if [ $rc -eq 0 ]; then
    step "npm run $s" "$log" npm run "$s"
  elif [ $rc -eq 3 ]; then
    record "npm run $s (not yet present)" "npm run $s" "-"
    echo "  --   npm run $s: not yet present (package.json defines no \"$s\" script)"
  else
    record "npm run $s (package.json read)" "node -e <read package.json scripts> $s" "$rc"
    echo "  FAIL npm run $s: could not read package.json scripts (exit $rc; $log)"; tail -15 "$log"; fail=1
  fi
done

echo "== src, scripts, test, dashboard, contracts clean"
CLEAN_CMD="git status --porcelain src scripts test dashboard contracts"
DIRTY=$(git status --porcelain src scripts test dashboard contracts 2> "$OUT/clean.log"); grc=$?
printf '%s\n' "$DIRTY" >> "$OUT/clean.log"
if [ $grc -eq 0 ] && [ -z "$DIRTY" ]; then record "src scripts test dashboard contracts clean" "$CLEAN_CMD" 0; echo "  ok   clean"
else record "src scripts test dashboard contracts clean" "$CLEAN_CMD" 1; echo "  FAIL dirty or git error (exit $grc): $DIRTY"; fail=1; fi

echo "== GATE-RESULT.json"
if [ ! -s "$OUT/vitest.json" ]; then echo "  FAIL no suite report $OUT/vitest.json (the full suite step did not complete)"; fail=1; fi
FINISHED=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
# Writes the record; forces gate_fail 1 if a recorded step failed or the suite report is unreadable; prints gate_fail.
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
