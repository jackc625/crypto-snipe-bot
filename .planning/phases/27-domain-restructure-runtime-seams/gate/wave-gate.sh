#!/usr/bin/env bash
# .planning/phases/27-domain-restructure-runtime-seams/gate/wave-gate.sh
#
# Phase 27 wave gate (CONTEXT D-02: the full gate once per gate-wave, nothing more), copied from Phase 26's
# (.planning/phases/26-toolchain-esm/gate/wave-gate.sh) by plan 27-02. Run by 27-09 (W1), 27-14 (W2),
# 27-22 (W3), 27-33 (W4) and 27-34 (W4R, the D-13 re-run after a findings fix). Usage:
#   bash .planning/phases/27-domain-restructure-runtime-seams/gate/wave-gate.sh <W1|W2|W3|W4|W4R> <outdir> [node dir]
#   <node dir>  defaults to /c/Users/jackc/AppData/Local/nvm/v26.15.0. It is put first on PATH; `nvm use`
#               is never used.
#   <outdir>    must resolve outside the repo; it is created and is the only place the gate writes.
# A missing or unknown argument prints the usage, then GATE_FAIL=1, and exits 2. Otherwise the last line
# printed is GATE_FAIL=<0|1> and the exit code is that value. Every step's name, command and exit code go
# to <outdir>/steps.tsv and its output to <outdir>/<step>.log; no step is non-blocking. A step that cannot
# run yet at this wave (its script does not exist yet, or it belongs to a later wave) is recorded with
# exit null ("-" in steps.tsv) and does not fail the gate.
#
# Steps, in order (every Phase 26 step is kept): node --version; npm run typecheck (TypeScript 7 on
# tsconfig.json and dashboard/tsconfig.json, the TypeScript 6 alias on tsconfig.json); the full railed
# suite (unit, integration, realpath) wrapped by scripts/verify-prod-untouched.ts --require-ledger
# --expect-projects unit,integration,realpath --report <outdir>/vitest.json (the wrapper hashes data/ raw
# bytes before and after the run and never opens it); invariant-tests (AC-47, AC-48: every file in
# 27-INVARIANT-BASELINE.json is in that run with its baseline test count, none skipped, todo or failed);
# check-recordings-compared --run-log on that run's log (AC-9); check-realpath-mocks; check-vi-mock-paths;
# check-signing-census and check-signing-census --check-floor-history (AC-49); check-commit-taxonomy
# (AC-9 check:commits); check-restructure-commit.ts --phase 27 (exit null while the script does not exist);
# npm run check:smoke (AC-9: real Node imports every entry point in a railed child); check.ts --stage
# triage; the compiler check.ts loads (package `typescript`, the TypeScript 6 alias), then check.ts --stage
# phase24 --through-wave D; npm run check:deps (dependency-cruiser through scripts/check-deps.ts, which
# refuses a zero-module or undersized cruise); at W4 and W4R only, npm run check:sizes -- --files and
# npm run check:sizes -- --functions (AC-11 to AC-14; exit null at W1 to W3); npm run format:check,
# npm run knip and npm run check:cycles, each only when package.json defines it (otherwise recorded with
# exit null); finally git status --porcelain src scripts test dashboard contracts must be empty.
#
# <outdir>/GATE-RESULT.json has exactly these top-level keys:
#   wave (W1, W2, W3, W4 or W4R), head (40-hex HEAD), node (`node --version`), started, finished (ISO),
#   steps [{name, command, exit}], suite {files, tests, passed, failed, skipped} (from vitest.json),
#   census (the check-signing-census summary line), invariant_tests (the invariant-tests step's record:
#   measured_at, files [{path, baseline_tests, run, problems}], ok, summary; null when it did not run),
#   gate_fail (0 or 1).
set -u
USAGE='usage: wave-gate.sh <W1|W2|W3|W4|W4R> <outdir> [node dir]'
REPO=/c/Users/jackc/WebstormProjects/crypto-snipe-bot
DEFAULT_NODE_DIR=/c/Users/jackc/AppData/Local/nvm/v26.15.0
BASELINE_REL=.planning/phases/27-domain-restructure-runtime-seams/27-INVARIANT-BASELINE.json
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
rm -f "$OUT/invariant-tests.json"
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

echo "== invariant tests (AC-47, AC-48): every baseline file in the run above, same test count, none skipped or todo"
# The checker is written into <outdir> (the only place the gate writes) and run from the repo root.
cat > "$OUT/invariant-tests.cjs" <<'INVARIANT_JS'
const fs = require("fs"), path = require("path");
const [reportPath, baselinePath, outPath] = process.argv.slice(2);
const stop = (m) => { console.log("invariant-tests: " + m); process.exit(1); };
let baseline, report;
try { baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8")); } catch (e) { stop("baseline unreadable: " + e.message); }
if (!baseline || !/^[0-9a-f]{40}$/.test(String(baseline.measured_at)) || !Array.isArray(baseline.files) || baseline.files.length === 0) stop("baseline has no 40-hex measured_at or no files");
for (const b of baseline.files) {
  if (typeof b.path !== "string" || !(Number.isInteger(b.tests) && b.tests > 0) || b.skipped !== 0 || b.todo !== 0) stop("baseline entry is not {path, tests > 0, skipped 0, todo 0}: " + JSON.stringify(b));
}
try { report = JSON.parse(fs.readFileSync(reportPath, "utf8")); } catch (e) { stop("suite report unreadable: " + e.message); }
const runs = new Map();
for (const f of Array.isArray(report.testResults) ? report.testResults : []) {
  const rel = path.relative(process.cwd(), f.name).split(path.sep).join("/");
  const c = { tests: 0, passed: 0, failed: 0, skipped: 0, todo: 0 };
  for (const a of Array.isArray(f.assertionResults) ? f.assertionResults : []) {
    c.tests++;
    if (a.status === "passed") c.passed++; else if (a.status === "failed") c.failed++; else if (a.status === "todo") c.todo++; else c.skipped++;
  }
  runs.set(rel, c);
}
const files = baseline.files.map((b) => {
  const r = runs.get(b.path) || null, problems = [];
  if (!r) problems.push("missing from the run");
  else {
    if (r.tests !== b.tests) problems.push(r.tests + " tests, baseline " + b.tests);
    if (r.skipped) problems.push(r.skipped + " skipped");
    if (r.todo) problems.push(r.todo + " todo");
    if (r.failed) problems.push(r.failed + " failed");
  }
  return { path: b.path, baseline_tests: b.tests, run: r, problems };
});
const bad = files.filter((f) => f.problems.length > 0);
for (const f of bad) console.log(f.path + ": " + f.problems.join("; "));
const total = files.reduce((s, f) => s + f.baseline_tests, 0);
const summary = "invariant-tests: " + files.length + " baseline files (" + total + " tests, measured at " + baseline.measured_at.slice(0, 8) + "), " + bad.length + " with a problem";
fs.writeFileSync(outPath, JSON.stringify({ measured_at: baseline.measured_at, files, ok: bad.length === 0, summary }, null, 2) + "\n");
console.log(summary);
process.exit(bad.length === 0 ? 0 : 1);
INVARIANT_JS
step "invariant-tests" "$OUT/invariant-tests.log" node "$OUT/invariant-tests.cjs" "$OUT/vitest.json" "$BASELINE_REL" "$OUT/invariant-tests.json"
grep -E '^invariant-tests:' "$OUT/invariant-tests.log" | tail -1

echo "== recordings compared (AC-9): the run above, named by its own log"
step "check-recordings-compared --run-log" "$OUT/recordings-compared.log" node scripts/check-recordings-compared.ts --run-log "$OUT/vitest.log"

echo "== mock gates"
step "check-realpath-mocks" "$OUT/realpath-mocks.log" node scripts/check-realpath-mocks.ts
step "check-vi-mock-paths" "$OUT/vi-mock.log" node scripts/check-vi-mock-paths.ts

echo "== signing census and its floor history (AC-49)"
step "check-signing-census" "$OUT/census.log" node scripts/check-signing-census.ts
step "check-signing-census --check-floor-history" "$OUT/census-floor-history.log" node scripts/check-signing-census.ts --check-floor-history
CENSUS=$(grep -E '^check-signing-census: [0-9]+ transaction-signing sites' "$OUT/census.log" | tail -1 | tr -d '\r')
if [ -n "$CENSUS" ]; then echo "  $CENSUS"; else echo "  FAIL no census summary line in $OUT/census.log"; fail=1; fi
grep -E '^check-signing-census --check-floor-history:' "$OUT/census-floor-history.log" | tail -1

echo "== commit taxonomy (AC-9) and the Phase 27 restructure-commit check"
step "check-commit-taxonomy" "$OUT/commits.log" node scripts/check-commit-taxonomy.ts
RESTRUCTURE_CMD="node scripts/check-restructure-commit.ts --phase 27"
if [ -f scripts/check-restructure-commit.ts ]; then
  step "check-restructure-commit --phase 27" "$OUT/restructure-commit.log" node scripts/check-restructure-commit.ts --phase 27
else
  record "check-restructure-commit --phase 27 (not yet present)" "$RESTRUCTURE_CMD" "-"
  echo "  --   check-restructure-commit --phase 27: not yet present (scripts/check-restructure-commit.ts does not exist)"
fi

echo "== import smoke (AC-9): real Node imports every entry point in its own railed child"
step "npm run check:smoke" "$OUT/smoke.log" npm run check:smoke
grep -E "^(import-smoke|PASS|FAIL)" "$OUT/smoke.log" | tail -3

echo "== register"
step "check.ts --stage triage" "$OUT/check-triage.log" node .planning/audit/tools/check.ts --stage triage
grep -E "^RESULT" "$OUT/check-triage.log"
# The compiler check.ts loads: `typescript` resolved from check.ts's own folder (the TypeScript 6 alias).
step "phase24 compiler" "$OUT/check-phase24-compiler.log" node -e "const {createRequire}=require('module');const r=createRequire(require('path').resolve('.planning/audit/tools/check.ts'));const p=r.resolve('typescript');const j=r('typescript/package.json');console.log('check.ts loads typescript: '+j.name+' '+j.version+', compiler '+r(p).version+', '+p)"
cat "$OUT/check-phase24-compiler.log"
step "check.ts --stage phase24 --through-wave D" "$OUT/check-phase24.log" node .planning/audit/tools/check.ts --stage phase24 --through-wave D
grep -E "^RESULT" "$OUT/check-phase24.log"

echo "== dependency gate: npm run check:deps (refuses a zero-module or undersized cruise)"
step "npm run check:deps" "$OUT/deps.log" npm run check:deps
grep -E '^check-deps:' "$OUT/deps.log" | tail -1

echo "== size gate (AC-11 to AC-14): W4 and W4R only"
if [ "$WAVE" = W4 ] || [ "$WAVE" = W4R ]; then
  step "npm run check:sizes -- --files" "$OUT/sizes-files.log" npm run check:sizes -- --files
  grep -E '^check-sizes:' "$OUT/sizes-files.log" | tail -1
  step "npm run check:sizes -- --functions" "$OUT/sizes-functions.log" npm run check:sizes -- --functions
  grep -E '^check-sizes:' "$OUT/sizes-functions.log" | tail -1
else
  record "npm run check:sizes -- --files (W4 and W4R only)" "npm run check:sizes -- --files" "-"
  record "npm run check:sizes -- --functions (W4 and W4R only)" "npm run check:sizes -- --functions" "-"
  echo "  --   check:sizes --files and --functions: run at W4 and W4R only"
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
# Writes the record; forces gate_fail 1 if a recorded step failed, the suite report is unreadable, the census
# line is missing or the invariant-test record is missing or not ok; prints gate_fail.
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
let invariantTests = null;
try { invariantTests = JSON.parse(fs.readFileSync(path.join(e.GR_OUT, "invariant-tests.json"), "utf8")); } catch (err) { console.error("invariant-test record unreadable: " + err.message); }
if (!/^[0-9a-f]{40}$/.test(e.GR_HEAD)) throw new Error("head is not a 40-hex SHA: " + e.GR_HEAD);
let gateFail = e.GR_FAIL === "0" ? 0 : 1;
if (steps.length === 0 || steps.some((s) => s.exit !== null && s.exit !== 0) || !suite || suite.failed > 0 || !e.GR_CENSUS) gateFail = 1;
if (!invariantTests || invariantTests.ok !== true) gateFail = 1;
const doc = { wave: e.GR_WAVE, head: e.GR_HEAD, node: e.GR_NODE, started: e.GR_STARTED, finished: e.GR_FINISHED, steps, suite, census: e.GR_CENSUS || null, invariant_tests: invariantTests, gate_fail: gateFail };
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
