---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 24
subsystem: infra
tags: [node-26, nvmrc, engines, packageManager, setup-node, ts-node, vitest, rails, db-upgrade]

requires:
  - phase: 25-behavior-neutral-cleanup-dependencies
    provides: "better-sqlite3 13.2.0 N-API (25-22, 5fd187c8); SAFE-02 DB tripwire accepts the prebuilt addon (25-23, 3597da58)"
provides:
  - "scripts/lib/nodeFloor.ts: NODE_FLOOR_MAJOR = 26, nodeMajor, isAtNodeFloor, nodeFloorRefusal, assertNodeFloor(tool, { code?, exitCode? })"
  - "All 32 ABI-127 guards (21 scripts, 11 audit tools) replaced in one commit; every gate tool runs on Node 26"
  - ".nvmrc 26.15.0; package.json engines.node >=26.15.0, packageManager npm@11.21.3"
  - "CI: all four setup-node steps read node-version-file: '.nvmrc'"
  - "Tests: test/unit/nodeFloor.test.ts, test/unit/manifest.test.ts, test/integration/dbUpgradeNodeFloor.test.ts"
affects: [25-25, 25-26, gate/wave-gate.sh, phase-26]

actuals:
  tokens: 17543
  tasks: 3
  commits: 2
plan_head_before: e0584cab959fa12fc0a27ea28441a9c4cb0220cc
plan_head_after: 5f9d852df7324cf6e910226cef1c323dc374e8cd

tech-stack:
  added: ["Node 26.15.0 (LTS Lithium) by absolute path", "npm 11.21.3 (bundled)"]
  patterns:
    - "One shared Node-floor helper imported first by each tool; the call sits before the tool's other imports (CommonJS keeps statement order)"
    - "Entry points whose first import is the env loader (db-init, db-upgrade) call the floor right after it"

key-files:
  created:
    - scripts/lib/nodeFloor.ts
    - .nvmrc
    - test/unit/nodeFloor.test.ts
    - test/unit/manifest.test.ts
    - test/integration/dbUpgradeNodeFloor.test.ts
  modified:
    - package.json
    - package-lock.json
    - .github/workflows/test.yml
    - scripts/db-upgrade.ts
    - scripts/db-init.ts
    - "19 other scripts/*.ts (guard + usage text)"
    - "11 .planning/audit/tools/*.ts (guard) and signing-census.ts (usage header)"
    - .planning/STATE.md

key-decisions:
  - "25-24: Node 26.15.0, not the planned 26.14.0: the operator installed the newer LTS security release (2026-12-07) under D-10's 'current Node 26 LTS' (operator ruling 2026-12-10); .nvmrc, engines.node, the PATH prefix and the STATE run note use 26.15.0; packageManager npm@11.21.3 is unchanged (26.15.0 ships it)"
  - "25-24: the floor is the Node major (26), not an exact version or ABI; refusal line '<tool>: refused: [<CODE>: ]requires Node 26 or newer (.nvmrc); this is Node v<x>', each tool keeping its prefix, code and exit code (scripts 1 or 2, audit tools 2, fixture-check 1)"
  - "25-24: db-init and db-upgrade call the floor at top level right after the env loader (was inside main()'s assertRuntime), so it runs before any other module loads (AC-13 order kept)"

patterns-established:
  - "Node-floor pattern: import { assertNodeFloor } from './lib/nodeFloor'; assertNodeFloor('<tool>', { code?, exitCode? }) before the tool's other imports"

requirements-completed: [HYG-02, DEPS-04]

coverage:
  - id: D1
    description: "Shared Node-floor helper replaces all 32 ABI-127 guards; Node 22/24 refused, 26+ accepted"
    requirement: HYG-02
    verification:
      - kind: unit
        ref: "test/unit/nodeFloor.test.ts (5 tests)"
        status: pass
      - kind: other
        ref: "git grep -e '22\\.16' -e 'ABI 127' -e \"modules !== '127'\" -- src scripts package.json .github -> no match"
        status: pass
    human_judgment: false
  - id: D2
    description: "db-upgrade accepts Node 26 and refuses older versions with DB_UPGRADE_BAD_RUNTIME (AC-41)"
    requirement: DEPS-04
    verification:
      - kind: integration
        ref: "test/integration/dbUpgradeNodeFloor.test.ts (2 tests)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Manifest: no main, name/version, engines >=26.15.0, packageManager npm@11.21.3, .nvmrc 26.15.0, no audited unused dev deps, @types/express dev-only (AC-38, AC-39)"
    requirement: HYG-02
    verification:
      - kind: unit
        ref: "test/unit/manifest.test.ts (5 tests)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Node 26 smoke: ts-node script, a railed Vitest file and check.ts --stage triage run on Node 26.15.0 (Pitfall 11)"
    requirement: DEPS-04
    verification:
      - kind: other
        ref: "node node_modules/ts-node/dist/bin.js scripts/check-vi-mock-paths.ts; vitest run --project unit test/unit/env/loadEnv.test.ts; check.ts --stage triage (RESULT PASS)"
        status: pass
    human_judgment: false
  - id: D5
    description: "CI reads the Node version from .nvmrc in all four jobs (AC-40 CI part)"
    requirement: DEPS-04
    verification:
      - kind: other
        ref: "grep -c \"node-version-file: '.nvmrc'\" .github/workflows/test.yml = 4; node-version: '22' = 0"
        status: pass
    human_judgment: true
    rationale: "The Linux CI run on Node 26.15.0 is observed only at the phase push (plan must-have); locally only the workflow text is checked"

duration: 14min
completed: 2026-12-10
status: complete
---

# Phase 25 Plan 24: Node 26 switch Summary

**The project now runs on Node 26.15.0: one shared floor helper (scripts/lib/nodeFloor.ts, major 26) replaced all 32 ABI-127 guards in a single commit, .nvmrc/engines/packageManager were added, CI reads .nvmrc, and ts-node, the rails, Vitest and the audit check.ts all ran on Node 26 before anything else.**

## Performance

- **Duration:** about 14 min
- **Started:** 2026-12-10T01:42:04Z
- **Completed:** 2026-12-10T01:56Z
- **Tasks:** 3 (Task 1 the operator's install, verified here)
- **Files modified:** 42 in the two task commits, plus STATE.md

## Accomplishments

- **Task 1 verified:** `C:/Users/jackc/AppData/Local/nvm/v26.15.0/node.exe -v` prints v26.15.0 (ABI 147), its npm prints 11.21.3, and the default `node -v` is still v24.18.0. Nothing was switched.
- **One floor for every tool:** `assertNodeFloor(tool, { code?, exitCode? })` writes `<tool>: refused: [<CODE>: ]requires Node 26 or newer (.nvmrc); this is Node v<x>` to fd 2 and exits with the tool's own code. It replaced 21 script guards and 11 audit-tool guards in one commit (Pitfall 10). db-upgrade keeps `DB_UPGRADE_BAD_RUNTIME`. Node 22.16.0 is refused (checked once: check-vi-mock-paths, exit 2).
- **No Node 22.16 / ABI 127 reference is left** in src/, scripts/, package.json or .github/ (80 lines before; AC-41). The audit tools' usage headers were reworded too.
- **Manifest and CI:** `.nvmrc` holds 26.15.0. package.json has `engines.node ">=26.15.0"` and `packageManager "npm@11.21.3"`, and the lock root gained the same engines field (what npm 11.21.3 writes, no dependency change). All four setup-node steps read `node-version-file: '.nvmrc'`, with cache and timeouts unchanged.
- **Node 26 smoke (Pitfall 11, RESEARCH A3 holds):** `ts-node scripts/check-vi-mock-paths.ts` gave 664 calls and 0 violations. `test/unit/env/loadEnv.test.ts` passed 5/5 with the rails installed (the ledger recorded worker-start). `check.ts --stage triage` gave RESULT PASS. ts-node, the rails and Vitest needed no change, so nothing reached for the Phase 26 runner change.
- **Gates for touched files:** format:check, knip and check:cycles are green. The signing census is unchanged: 17 sites, floor 17, 0 problems, and it ran on Node 26. spawnSites and entryEnvFirst pass 11/11. tsc passes over every changed .ts file.

## Task Commits

1. **Task 1: operator installs Node 26 alongside:** no commit (machine install, verified)
2. **Task 2 (tracer): one Node 26 commit:** `1bfb61e2` (build). The body lists every guard site. The tracer verify was re-run end to end after the commit and passed.
3. **Task 3: floor, db-upgrade and manifest tests:** `5f9d852d` (test), ending `Fixes: AUD-ROOT-007`

**Plan metadata:** the docs commit that follows this SUMMARY

## Files Created/Modified

- `scripts/lib/nodeFloor.ts`: the floor helper (Node built-ins only, no side effect at import)
- `.nvmrc`: `26.15.0`
- `package.json` / `package-lock.json`: engines and packageManager (lock: root engines only)
- `.github/workflows/test.yml`: four setup-node steps read `.nvmrc`. The line-12 comment no longer names Node 22.16.0.
- `scripts/db-upgrade.ts`, `scripts/db-init.ts`: the guard moved from main()'s `assertRuntime()` to top level, right after the env loader (AC-13 order kept)
- 19 other `scripts/*.ts` and 11 `.planning/audit/tools/*.ts`: the guard became an `assertNodeFloor` call before the other imports, and the usage text now says Node 26 (`N26=/c/Users/jackc/AppData/Local/nvm/v$(cat .nvmrc)`)
- `test/unit/nodeFloor.test.ts`, `test/unit/manifest.test.ts`, `test/integration/dbUpgradeNodeFloor.test.ts`: the AC-38/39/41 tests
- `.planning/STATE.md`: the Operating Notes Node-runtime line now names Node 26.15.0 by absolute path

## Decisions Made

- The floor is the Node major (26), not an exact version or ABI. better-sqlite3 13 is N-API, so the ABI no longer decides anything. The exact version lives in `.nvmrc`, which CI reads, and engines sets the floor at it. test/unit/nodeFloor.test.ts pins all three together.
- Tools that had no refusal code now print `<tool>: refused: requires Node 26 ...`, which is db-init's existing format. Prefixes and exit codes are unchanged.

## Deviations from Plan

### Operator ruling

**1. Node 26.15.0 instead of 26.14.0 (operator ruling 2026-12-10, under D-10)**
- **Found during:** Task 1
- **Issue:** The plan names 26.14.0. The operator installed 26.15.0, the newer LTS security release (2026-12-07, LTS Lithium, npm 11.21.3), under D-10's "current Node 26 LTS".
- **Fix:** 26.15.0 is used everywhere the plan says 26.14.0: `.nvmrc`, `engines.node ">=26.15.0"`, the PATH prefix `/c/Users/jackc/AppData/Local/nvm/v26.15.0`, the STATE run note, and the CI (which reads `.nvmrc`). packageManager `npm@11.21.3` is unchanged. Task 2's verify ran with 26.15.0 substituted, and the manifest test pins `.nvmrc` to `26.15.0\n`.
- **Committed in:** 1bfb61e2, 5f9d852d

### Auto-fixed Issues

**2. [Rule 3 - Blocking] knip would flag the helper's test-only exports in the build commit**
- **Found during:** Task 2
- **Issue:** NODE_FLOOR_MAJOR, nodeMajor, isAtNodeFloor and nodeFloorRefusal are used only by the Task 3 tests, so knip failed with 4 unused exports at the Task 2 commit.
- **Fix:** In 1bfb61e2 they are module-private and only `assertNodeFloor` is exported. 5f9d852d adds the `export` keywords together with the tests that import them. The final API is the one the plan lists, and knip is green at both commits.
- **Verification:** `npm run knip` exit 0 after each commit. Before the exports were added, the unit test failed with `isAtNodeFloor is not a function`; with them it passes.

**3. [Rule 2 - Missing Critical] Lock root kept in sync with the new engines field**
- **Found during:** Task 2
- **Issue:** package.json gained `engines`, and npm records that in the package-lock root, so the next install would leave a stray diff.
- **Fix:** In a scratch copy, `npm install --package-lock-only --ignore-scripts` (npm 11.21.3) changed only the root `engines` field, and that lock was adopted. No package was installed or changed.
- **Committed in:** 1bfb61e2

**4. [Rule 1 - Bug] The helper's own header comment named Node 22.16.0**
- **Found during:** Task 2 tracer verify (the AC-41 grep now saw the tracked new file)
- **Fix:** The comment was reworded, and the change was folded into the unpushed Task 2 commit (amend), so the Node 26 change stays one commit.
- **Committed in:** 1bfb61e2

**5. Audit-tool usage headers reworded (beyond AC-41's scope)**
- Comments only: check, relay-probe-tx006, render, seal-verify, set-ruling, set-triage, signing-census, slice-files and fixture-check had headers saying to run on Node 22.16.0. They now say Node 26. `.planning/audit/tools/betterleaks/FIXTURES.json` `"node": "v22.16.0"` is a recorded fact and stays as is.

---

**Total deviations:** 1 operator ruling, 4 auto-fixed or minor (1 blocking, 1 missing critical, 1 bug, 1 comment scope)
**Impact on plan:** None on behaviour. The guards refuse the same way with a new predicate. No recording, money path, Ignition record or bytecode was touched.

## Issues Encountered

None. ts-node 10.9.2, the rails and Vitest 4.1.1 run unchanged on Node 26.15.0 (A3 holds).

## Later plans that still hard-code 26.14.0 (for the orchestrator; not edited here)

- `25-25-PLAN.md`: lines 25, 77, 79, 85, 96, 98, 99 and 105 (the PATH prefix `v26.14.0` in its verify commands, "npm ci on Node 26.14.0", OD-13 option text, and "STATE.md Operating Notes name C:/Users/jackc/AppData/Local/nvm/v26.14.0/node.exe"; STATE now names v26.15.0).
- `25-26-PLAN.md`: lines 24, 44, 111, 116 and 150 (AC-40 "Node 26.14.0", the gate node dir `/c/Users/jackc/AppData/Local/nvm/v26.14.0`, the PATH prefixes, "GATE_FAIL=0 on Node v26.14.0"), and its fork line at 128 may contain it too.
- `gate/wave-gate.sh`: the line-8 comment says to pass `/c/Users/jackc/AppData/Local/nvm/v26.14.0` after 25-24. `DEFAULT_NODE_DIR` (line 33) is still `/c/Users/jackc/AppData/Local/nvm/v22.16.0`, which every tool now refuses. 25-26 must pass `/c/Users/jackc/AppData/Local/nvm/v26.15.0` as the third argument, or the default must change.

## User Setup Required

None. Node 26.15.0 is installed, and the global default (24.18.0) is untouched.

## Next Phase Readiness

- Ready for 25-25 (allowScripts, clean install, `.npmrc` legacy-peer-deps removal) on Node 26.15.0 with `export PATH="/c/Users/jackc/AppData/Local/nvm/v26.15.0:$PATH"`.
- AC-40's CI half (the Linux run on 26.15.0 via `.nvmrc`) is observed at the phase push. The contracts jobs (Hardhat 2.26 in contracts/) also move to Node 26 there.
- AC-53: the better-sqlite3 13 commit 5fd187c8 is an ancestor of 1bfb61e2.

## Self-Check: PASSED

- FOUND: scripts/lib/nodeFloor.ts, .nvmrc, test/unit/nodeFloor.test.ts, test/unit/manifest.test.ts, test/integration/dbUpgradeNodeFloor.test.ts
- FOUND: 1bfb61e2, 5f9d852d (ancestors of HEAD)
- Task 2 acceptance: 0 Node 22.16 / ABI 127 lines; 4 jobs read `.nvmrc`; 0 pin Node 22; the smoke and check.ts pass on 26.15.0
- Task 3 acceptance: 3 files pass on 26.15.0 (unit 10/10, integration 2/2); the commit carries `Fixes: AUD-ROOT-007`

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-10*
