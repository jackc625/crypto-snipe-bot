---
phase: 26-toolchain-esm
plan: 12
subsystem: testing
tags: [wave-gate, w2, esm, typescript-7, typescript-6-alias, import-smoke, phase24-register, contracts]

requires:
  - phase: 26-toolchain-esm
    provides: "the W1 gate and its counts (26-08); the ES module root (26-09); plain-node test children and the two-ethers harness (26-10); types at zero and npm run check:smoke (26-11)"
provides:
  - "The wave gate on the ES module toolchain: node <file>.ts for every tool, npm run typecheck, npm run check:smoke, and the compiler check.ts loads recorded before the phase24 check"
  - "A passing W2 gate at 07a3ba10 on Node 26.15.0, first run"
  - "The SPEC's one-time facts: AC-16, AC-43, AC-61 (real Node 24.18.0), AC-38, D-14 and AC-30"
affects: [26-13, 26-14, 26-15, 26-16]

actuals:
  tokens: 2124
  tasks: 2
  commits: 1
plan_head_before: 91b02865854ba602584774110764c199f69dba7d
plan_head_after: 07a3ba101413c5ab97286049780e6938f8759f48

tech-stack:
  added: []
  patterns:
    - "The gate records which compiler package check.ts resolves, as its own step, before the phase24 check"

key-files:
  created: []
  modified:
    - .planning/phases/26-toolchain-esm/gate/wave-gate.sh

key-decisions:
  - "The gate resolves `typescript` from check.ts's own folder and records it as a step (phase24 compiler), because check.ts prints no compiler version"
  - "hardhat compile was also run with --force, through the same rails, because the plain run said Nothing to compile and so never started solc; the rebuilt outputs were byte-identical"

patterns-established:
  - "Running the gate with W1 now runs the ES module form; the W1 record stays 26-08's"

requirements-completed: [TOOL-01, TOOL-03, TOOL-04, TOOL-05]

coverage:
  - id: D1
    description: "W2 gate on the ES module tree: suite green and untouched, 158 of 158 recordings equal, census unchanged, phase24 PASS on the TypeScript 6 alias, smoke 36 of 36, 0 cycles"
    requirement: TOOL-05
    verification:
      - kind: other
        ref: "bash .planning/phases/26-toolchain-esm/gate/wave-gate.sh W2 at 07a3ba10: GATE_FAIL=0, 17 of 17 steps exit 0"
        status: pass
    human_judgment: false
  - id: D2
    description: "No test lost against W1: every file in both runs, per-project counts equal except two files that gained one case each in 26-10"
    requirement: TOOL-01
    verification:
      - kind: other
        ref: "per-file comparison of %TEMP%/26-W1/vitest.json and %TEMP%/26-W2/vitest.json: 477 files each, 2 differences, both traced"
        status: pass
    human_judgment: false
  - id: D3
    description: "AC-16: every tracked .ts file under src/, test/ and scripts/ is in the root program, with no exclude"
    requirement: TOOL-04
    verification:
      - kind: other
        ref: "typescript7 tsc -p tsconfig.json --listFilesOnly against git ls-files: 761 and 761, 0 differences"
        status: pass
    human_judgment: false
  - id: D4
    description: "AC-43: every instanceof in src/ has a built-in Error or a class declared in src/ on its right; none is from ethers or axios"
    requirement: TOOL-05
    verification:
      - kind: other
        ref: "type-aware census (TypeScript 6 checker over the root program): 132 expressions, 103 Error (lib.es5.d.ts), 29 against 13 src/ classes, 0 unresolved"
        status: pass
    human_judgment: false
  - id: D5
    description: "AC-61, AC-38, D-14 and AC-30: Node 24.18.0 refused naming 26.15.0; src/bot.ts refused; the deploy script printed its usage line and exited 1; contracts/ compiles and type-checks"
    requirement: TOOL-05
    verification:
      - kind: other
        ref: "the plan's Task 2 verify line (exit 0); railed children via spawnRailedChild from a script outside the repo; contracts tsc 5.8.3 --noEmit exit 0"
        status: pass
    human_judgment: false

duration: 22min
completed: 2026-12-15
status: complete
---

# Phase 26 Plan 12: The W2 Gate and the One-Time Checks Summary

**The ES module tree passed the full W2 gate on its first run: 2,702 tests green with `data/` untouched, all 158 recordings byte-equal, the census still 17 sites at floor 17, the Phase 24 register PASS on the TypeScript 6 alias, and all 36 entry points imported by real Node with nothing opened or connected**

## Performance

- **Duration:** 22 min
- **Started:** 2026-12-15T00:35:03Z
- **Completed:** 2026-12-15T00:57:39Z
- **Tasks:** 2
- **Files modified:** 1

## The W2 gate

Commit `07a3ba101413c5ab97286049780e6938f8759f48`, Node v26.15.0. Output in `%TEMP%\26-W2` (Git Bash `/tmp/26-W2`) and the log `%TEMP%\26-W2.log`. The last line is `GATE_FAIL=0`. It ran once, from 00:36:50Z to 00:55:07Z.

| Step | Exit | Result |
|---|---|---|
| `node --version` | 0 | v26.15.0 |
| `npm run typecheck` | 0 | TypeScript 7 root and dashboard, TypeScript 6 root |
| Full railed suite | 0 | 2,702 passed, 0 failed, 0 skipped; 431 s; verdict `untouched`, ledger ok, run `vpu-20261215T003704-26488-cb53e3` |
| Recordings compared | 0 | `match 158, written 0, differs 0, absent 0, error 0`; 158 of 158 tracked |
| Real-path mock gate | 0 | 95 vi uses in 421 files, both configs checked, 0 violations |
| `vi.mock` path gate | 0 | 654 calls in 625 files, 0 violations |
| Signing census | 0 | 17 sites (locked 15, unlocked 2, unknown 0, dead 0), floor 17, 0 problems |
| Census floor history | 0 | 13 commits, ends `154e85a82af4:17`, 0 problems |
| Commit taxonomy | 0 | `RESULT PASS` |
| `npm run check:smoke` | 0 | `PASS 36 of 36 entries`; ledger `worker-start=37 env-override=37` |
| `check.ts --stage triage` | 0 | `RESULT PASS stage=triage fail=0 pending=0 warn=0` |
| phase24 compiler | 0 | `@typescript/typescript6 6.0.2, compiler 6.0.3` at `node_modules/typescript/lib/typescript.js` |
| `check.ts --stage phase24 --through-wave D` | 0 | `RESULT PASS stage=phase24 through=D fail=0 pending=0 warn=0`, about 9 min 47 s |
| `npm run format:check` | 0 | all files formatted |
| `npm run knip` | 0 | clean |
| `npm run check:cycles` | 0 | 0 violations, 129 modules, 451 dependencies |
| Code folders clean | 0 | |

### Suite against W1 (`743b8a15`)

| Project | Files W1 | Files W2 | Tests W1 | Tests W2 |
|---|---|---|---|---|
| unit | 138 | 138 | 1,342 | 1,343 |
| integration | 37 | 37 | 287 | 287 |
| realpath | 302 | 302 | 1,071 | 1,072 |
| **Total** | **477** | **477** | **2,700** | **2,702** |

Every file is in both runs and none is empty. Two files differ by one case each, both added in 26-10:

| File | W1 | W2 | Cause |
|---|---|---|---|
| `test/unit/realpathMockGate.test.ts` | 10 | 11 | The config self-test cases now also run in-process (26-10 assertion 9) |
| `test/realpath/harness.test.ts` | 55 | 56 | New: `installSeams throws when either ethers copy lacks the fake transport` (26-10) |

The suite's rail ledger has the same counts by kind as W1's, and the same 25 triggering files: worker-start 727, net-allow 1,533, env-override 88, db-tripwire 24, data-access-blocked 24, env-read-blocked 19, fork-shell-key 18, net-deny 16, notifier-refused 9, dns-deny 2, udp-deny 2. Non-loopback allowed 0, Telegram allowed 0. The blocked entries come from the rails' own tests, as at W1.

### Recordings, census and Phase 24 records (AC-57, AC-58, AC-24)

- Recordings are compared byte for byte, so a path that became a `file://` URL would show as `differs`. None differs, and no file under `test/realpath/recordings/` contains `file://`.
- `git diff --stat 154e85a8 HEAD -- test/realpath/recordings .planning/phases/24-capital-safety-fixes/proofs` is empty. So is the same diff from `743b8a15` with `scripts/signing-census-exceptions.json` added.
- The census count and lock status are the same as at W1. Only the file count in its line changed, from scripts 36 to 37: 26-11 added `scripts/import-smoke.ts`.
- The phase24 check ran on the package `typescript`, which is the TypeScript 6 alias (compiler 6.0.3). No proof record or hash was changed.

### Existing gates and their fixture tests (AC-59, AC-39)

Each gate reported a non-zero scanned count (above). Each one's own self-test or fixture cases ran in this suite and passed:

| Gate | Test in this run |
|---|---|
| `check-realpath-mocks` | `realpathMockGate.test.ts` 11 of 11 (self-test of 26 cases, refusals included) |
| `check-vi-mock-paths` | `viMockGate.test.ts` 9 of 9 |
| `check-signing-census` | `signingCensusGate.test.ts` 1 of 1 (self-test 102 cases) |
| `check-commit-taxonomy` | `commitTaxonomyGate.test.ts` 1 of 1 |
| `check-recordings-compared` | `recordingsComparedGate.test.ts` 1 of 1 |
| spawn and source-text gates | `spawnSites.test.ts` 5 of 5, `sourceTextGate.test.ts` 7 of 7 |
| `check:cycles` | no fixture test exists, and none was built (operator rule). `.dependency-cruiser.cjs` sets `tsPreCompilationDeps: true`, so type-only imports count (AC-39) |

### The import smoke

All 36 entries passed with `listen=0 connect=0 rails=full`. `src/bot.ts` opened two databases, both `bot.db` in its temp folder, as at 26-11. `scripts/recover-sell-ladys.ts` was loaded only here (305 ms, databases 0).

## The one-time checks

Output in `%TEMP%\26-12-onetime`.

**1. AC-16.** `node node_modules/typescript7/bin/tsc -p tsconfig.json --listFilesOnly` (TypeScript 7.0.2) lists 761 files under `src/`, `test/` and `scripts/`. `git ls-files` lists 761 `.ts` files there, the same set. No file is outside the program, and `tsconfig.json` has no `exclude`. There are no `.mts`, `.cts` or `.tsx` files in those folders, and no untracked `.ts` files.

**2. AC-43.** This used a throwaway type-aware script, outside the repo, on the TypeScript 6 checker over the root program. It resolves each right-hand side through its import aliases to the file that declares it.
- 132 `instanceof` expressions in `src/`.
- `git grep` finds 134; the extra two are comments, `src/exitEngine.ts:4409` and `src/utils/withTimeout.ts:21`.
- None resolves to ethers, axios or any other package. No cross-copy check is left.

| Right-hand side | Count | Declared in |
|---|---|---|
| `Error` | 103 | built-in (`lib.es5.d.ts`) |
| `FloorRefused` | 7 | `src/utils/minOut.ts` |
| `EnvNumberError` | 5 | `src/utils/envNumber.ts` |
| `BuyGasAboveMaxError` | 4 | `src/utils/mevStrategies/types.ts` |
| `NonceLockError` | 2 | `src/utils/nonceAuthority.ts` |
| `ExitPreemptedByAntiRug` | 2 | `src/exitEngine.ts` |
| `DeliberateBuyRefused` | 2 | `src/bot.ts` |
| `ExitAbort` | 1 | `src/utils/exitAbort.ts` |
| `ReplacementBelowBumpError` | 1 | `src/utils/mevStrategies/types.ts` |
| `EscalationUpgradedError` | 1 | `src/utils/mevStrategies/types.ts` |
| `TakeoverLostRaceError` | 1 | `src/utils/mevStrategies/types.ts` |
| `FeeMarketUnavailableError` | 1 | `src/utils/mevStrategies/reconciliation.ts` |
| `EnvRuleError` | 1 | `src/utils/envNumber.ts` |
| `BuySkipError` | 1 | `src/bot.ts` |

**3. AC-61.** This is the plan's verify line, run as written: Node 24.18.0 by absolute path, an empty `mktemp -d` folder and `VITEST=true`.

```
Refusing to start: the bot requires Node 26.15.0 or newer (.nvmrc); this is Node v24.18.0.
```

Node exited 1 and the verify line exited 0. `MAIN_VITEST_SET` did not appear, which shows the floor ran first. The temp folder was still empty afterwards.

**4. AC-38, D-14 and AC-30.** These ran as railed children through `spawnRailedChild`, from a throwaway `.mts` script in the session scratch folder outside the repo. Each child had its own ledger run.

| Child | Exit | Output | Ledger |
|---|---|---|---|
| `src/bot.ts` (cwd: empty temp folder) | 1 | `Refusing to start: start the bot via src/main.ts (npm start), which takes the single-instance process lock first (SAFE-04).` | worker-start only |
| `contracts/node_modules/ts-node/dist/bin.js scripts/deploy-honeypot-checker.ts`, no chain argument (cwd `contracts/`) | 1 | see below | worker-start; env-read-blocked 1 (the repo `.env`) |
| `contracts/node_modules/hardhat/internal/cli/bootstrap.js compile` (cwd `contracts/`) | 0 | `Nothing to compile` / `No need to generate any newer typings.` | worker-start; net-deny 1 (`www.google-analytics.com:443`) |
| the same with `compile --force` | 0 | `Compiled 14 Solidity files successfully (evm target: paris).`; 70 typings | worker-start; net-deny 1 (`www.google-analytics.com:443`) |

The deploy script printed two lines:
```
[dotenv@17.2.0] injecting env (0) from ..\.env (tip: ...)
{"level":60,...,"module":"deploy-honeypot-checker","valid":["eth","bsc","base","arb"],"msg":"Usage: ts-node scripts/deploy-honeypot-checker.ts <chain>"}
```
- The first line comes from `dotenv.config()` on line 48, at module scope, before the usage check.
- The rails blocked that read of the real `.env` (the ledger's `env-read-blocked`), so dotenv injected 0 variables.
- After that the script printed the usage line and exited 1. It never reached `DEPLOY_PRIVATE_KEY`, spawned nothing and made no network attempt.
- I ran it once and did not try it again with any other argument.

Hardhat compile:
- The plain `compile` loaded `hardhat.config.ts` under the rails, which skips `.env`, and found its cache up to date. Its only write was the timestamp of `cache/solidity-files-cache.json`.
- A forced compile was then run through the same rails, so solc actually ran. The solc 0.8.28 in the cache was used, with no download.
- The 107 files under `artifacts/` and `typechain-types/` hash the same before and after. All of them are gitignored.
- Each run's one network attempt was Hardhat's telemetry call to Google Analytics, which the rails refused.

Contracts type check: `node node_modules/typescript/bin/tsc --noEmit` in `contracts/`, on contracts' own TypeScript 5.8.3, exit 0 with no output. The deploy script is in that program. `git status --porcelain` was empty afterwards.

## Task Commits

1. **Task 1 (tracer): the W2 gate** - `07a3ba10` (chore)
2. **Task 2: the one-time checks** - no commit; the results are in this SUMMARY, and the plan names no file

The tracer gate: the gate's own verify (`grep -x 'GATE_FAIL=0'`) passed before Task 2 step 4 started. Steps 1 to 3 are read-only and ran while the phase24 check was running, after the suite had finished.

## Files Created/Modified

- `.planning/phases/26-toolchain-esm/gate/wave-gate.sh` - tools as `node <file>.ts`, `npm run typecheck` instead of the tsc loop, `npm run check:smoke` as a step, and the phase24 compiler step at W2

## Decisions Made

See key-decisions above.

## Deviations from Plan

### Additions

**1. The gate records the compiler check.ts loads**
- **Why:** The operator asked for the phase24 check's compiler version, and check.ts prints none.
- **What:** A W2 step resolves `typescript` from `.planning/audit/tools/check.ts` and prints the package name, its version and the compiler version. At W1 it is recorded with exit null, like the phase24 step.
- **Committed in:** `07a3ba10`

**2. `hardhat compile --force` after the plain compile**
- **Why:** The plain run found nothing to compile and never started solc.
- **What:** The forced run went through the same rails. The outputs were hashed before and after, and they were byte-identical.

**3. Commit taxonomy was run once before the gate**
- **Why:** The gate commit is a new `chore(26-12)` commit, and this was a cheap check before the long gate. It passed.

**Total deviations:** 3 additions, none auto-fixed. No bug was found.
**Impact on plan:** None on scope. No test, assertion, recording, census floor, proof record or hash changed.

## Issues Encountered

- The deploy script's dotenv line is described above.
- Hardhat's telemetry call to Google Analytics was refused by the rails in both compile runs. Nothing else in `contracts/` tried the network.
- The suite log still shows the `getBlockNumber is not a function` lines from the stub providers in `gasMultiplier.test.ts`, as at W1.
- The phase24 check took about 9 min 47 s, under the 11 to 29 minutes estimated.

## Findings

None. No bug was found in `src/`. No money-path outcome changed, and every recording matched.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- The red stretch is over: W2 passed at `07a3ba10`.
- **For any later gate run:** `wave-gate.sh` is now the ES module form only. `bash .planning/phases/26-toolchain-esm/gate/wave-gate.sh W2 <outdir>` runs the phase24 check as well.
- **For 26-15:** CI should run `npm run check:smoke` as a blocking step, and `npm run typecheck` is the type-check command. `.github/workflows/test.yml` line 54 still says the realpath project may carry the ethers alias (26-10's note).
- **For 26-16:**
  - The fork run should show 19 files and 66 cases (26-08).
  - AC-49's ts-node search will also find the deploy command lines (D-14) and the four refusal inputs in `childRails.test.ts` (26-11).
  - The deploy script's dotenv line is how it behaves under the rails. Phase 30 owns that file.
- **For the D-11 batch at phase end:** no finding ID was raised here.
- TOOL-01 stays open until 26-16 finishes, as 26-08 noted.

---
*Phase: 26-toolchain-esm*
*Completed: 2026-12-15*

## Self-Check: PASSED
