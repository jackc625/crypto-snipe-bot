#!/usr/bin/env bash
# Plan 28-47 (TEST-09, D-14): run Stryker over calculation modules in a throwaway clone of git-tracked files.
#   bash .planning/phases/28-lint-zero-real-path-test-quality/stryker/run.sh <module>...
# Modules: minOut amounts affordability gasMath strategyMath sellFloor. They run one after another (two runs in one
# folder break each other). Results: reports/<module>.final.report.json and reports/<module>.final.txt next to this
# file; the names without .final hold the first run (28-47).
# timeoutMS is 60000 in every module file: at Stryker's default of 5000 a mutant no test notices, which has to run every
# covering real-path test, was reported as Timeout (counted as detected) instead of Survived.
# Stryker is never added to package.json: it is installed in the clone only. The clone is of HEAD, so commit the
# source and test changes a run should see; this folder is copied in as it is on disk.
set -euo pipefail

export PATH="/c/Users/jackc/AppData/Local/nvm/v26.15.0:$PATH"
# CI=1: the property tests replay their fixed seed (a fresh one would make the results unrepeatable), and no mutant
# can write a real-path recording.
export CI=1

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(git -C "$HERE" rev-parse --show-toplevel)"

[ "$#" -gt 0 ] || { echo "usage: run.sh <module>..." >&2; exit 1; }

# The test files of a module, updated to the paths after the Phase 28 rewrites.
tests_for() {
    CSB_MUT_UNIT=''
    CSB_MUT_REAL=''
    case "$1" in
        minOut)
            CSB_MUT_UNIT='test/unit/minOut.test.ts,test/unit/properties/minOut.property.test.ts'
            ;;
        amounts)
            CSB_MUT_UNIT='test/unit/infra/amounts.test.ts'
            CSB_MUT_REAL='test/realpath/amountReaders.test.ts'
            CSB_MUT_REAL+=',test/realpath/triage/AUD-API-033.test.ts'
            CSB_MUT_REAL+=',test/realpath/triage/AUD-DB-002.test.ts'
            ;;
        affordability)
            CSB_MUT_REAL='test/realpath/modules/buy/deliberateBuyAffordability.test.ts'
            CSB_MUT_REAL+=',test/realpath/modules/preflight/exitAffordability.test.ts'
            CSB_MUT_REAL+=',test/realpath/scenarios/riskAndFees.test.ts'
            CSB_MUT_REAL+=',test/realpath/triage/AUD-TX-007.test.ts'
            CSB_MUT_REAL+=',test/realpath/triage/AUD-TX-027.test.ts'
            ;;
        gasMath)
            CSB_MUT_UNIT='test/unit/mevStrategies/inclusionReconciliationConfig.test.ts'
            CSB_MUT_UNIT+=',test/unit/mevStrategies/gasMath.test.ts'
            CSB_MUT_UNIT+=',test/unit/properties/feeCeiling.property.test.ts'
            CSB_MUT_REAL='test/realpath/modules/submission/gasPriceCeiling.test.ts'
            CSB_MUT_REAL+=',test/realpath/modules/submission/exitL1Fee.test.ts'
            CSB_MUT_REAL+=',test/realpath/modules/preflight/exitAffordability.test.ts'
            CSB_MUT_REAL+=',test/realpath/triage/AUD-BUY-029.test.ts'
            CSB_MUT_REAL+=',test/realpath/scenarios/riskAndFees.test.ts'
            CSB_MUT_REAL+=',test/realpath/triage/AUD-TX-007.test.ts'
            CSB_MUT_REAL+=',test/realpath/triage/AUD-TX-019.test.ts'
            CSB_MUT_REAL+=',test/realpath/triage/AUD-TX-021.test.ts'
            CSB_MUT_REAL+=',test/realpath/triage/AUD-TX-027.test.ts'
            CSB_MUT_REAL+=',test/realpath/triage/AUD-TX-049.test.ts'
            ;;
        strategyMath)
            CSB_MUT_UNIT='test/unit/exitEngine.test.ts'
            CSB_MUT_UNIT+=',test/unit/properties/priceMultiple.property.test.ts'
            CSB_MUT_REAL='test/realpath/modules/exit/exitEngineSell.test.ts'
            CSB_MUT_REAL+=',test/realpath/modules/exit/exitEngineZeroBalance.test.ts'
            CSB_MUT_REAL+=',test/realpath/triage/AUD-EXIT-016.test.ts'
            CSB_MUT_REAL+=',test/realpath/triage/AUD-EXIT-023.test.ts'
            CSB_MUT_REAL+=',test/realpath/triage/AUD-EXIT-025.test.ts'
            ;;
        sellFloor)
            CSB_MUT_REAL='test/realpath/contractResult.test.ts'
            CSB_MUT_REAL+=',test/realpath/modules/exit/sellFloor.test.ts'
            CSB_MUT_REAL+=',test/realpath/exitPricing.test.ts'
            CSB_MUT_REAL+=',test/realpath/triage/AUD-API-004.test.ts'
            CSB_MUT_REAL+=',test/realpath/triage/AUD-EXIT-001.test.ts'
            CSB_MUT_REAL+=',test/realpath/triage/AUD-EXIT-002.test.ts'
            CSB_MUT_REAL+=',test/realpath/triage/AUD-EXIT-007.test.ts'
            CSB_MUT_REAL+=',test/realpath/triage/AUD-EXIT-030.test.ts'
            CSB_MUT_REAL+=',test/realpath/triage/AUD-EXIT-031.test.ts'
            CSB_MUT_REAL+=',test/realpath/triage/AUD-EXIT-037.test.ts'
            CSB_MUT_REAL+=',test/realpath/triage/AUD-EXIT-045.test.ts'
            ;;
        *)
            echo "run.sh: unknown module '$1'" >&2
            return 1
            ;;
    esac
    export CSB_MUT_UNIT CSB_MUT_REAL
}
for m in "$@"; do tests_for "$m"; done

# The clone: always a new one. The delete names the one literal folder, never a variable.
rm -rf -- /c/Users/jackc/AppData/Local/Temp/csb-28-stryker
git clone --quiet "$REPO" /c/Users/jackc/AppData/Local/Temp/csb-28-stryker
cd /c/Users/jackc/AppData/Local/Temp/csb-28-stryker

# AC-34: the working copy holds no .env and nothing from data/.
check_clean() {
    if [ -e .env ] || [ -e data ]; then
        echo "run.sh: .env or data/ exists in the clone (AC-34); nothing is run" >&2
        exit 1
    fi
    echo "AC-34: no .env and no data/ in $(pwd)"
}
check_clean

npm ci --no-audit --no-fund
npm ci --no-audit --no-fund --prefix dashboard
npm i --no-save --no-audit --no-fund -E @stryker-mutator/core@10.2.0 @stryker-mutator/vitest-runner@10.2.0
mkdir -p stryker
cp "$HERE"/*.json "$HERE"/vitest.config.ts stryker/
mkdir -p "$HERE/reports"

for m in "$@"; do
    check_clean
    tests_for "$m"
    echo "== $m: clone at $(git rev-parse --short HEAD), started $(date +%H:%M:%S)"
    node node_modules/@stryker-mutator/core/bin/stryker.js run "stryker/$m.json" >"stryker/$m.txt" 2>&1 || {
        tail -n 40 "stryker/$m.txt" >&2
        echo "run.sh: the $m run failed" >&2
        exit 1
    }
    # AC-32: a run that makes no breaks fails. Otherwise print the counts.
    node -e '
        const r = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
        const c = {};
        for (const f of Object.values(r.files)) for (const x of f.mutants) c[x.status] = (c[x.status] ?? 0) + 1;
        const n = Object.values(c).reduce((a, b) => a + b, 0);
        console.log(process.argv[2], n, "mutants", JSON.stringify(c));
        if (n === 0) { console.error("run.sh: no mutants made (AC-32)"); process.exit(1); }
    ' "stryker/$m.report.json" "$m"
    # Plan 28-49: the final run is kept beside the first one.
    cp "stryker/$m.report.json" "$HERE/reports/$m.final.report.json"
    cp "stryker/$m.txt" "$HERE/reports/$m.final.txt"
    echo "== $m: finished $(date +%H:%M:%S)"
done
