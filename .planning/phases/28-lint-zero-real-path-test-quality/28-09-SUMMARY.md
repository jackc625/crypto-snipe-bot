---
phase: 28-lint-zero-real-path-test-quality
plan: 09
subsystem: lint
tags: [eslint, typescript-eslint, promises, anti-rug, shutdown, telegram, dashboard]

requires:
  - phase: 28-08
    provides: OD-20 contract-result check (wave order)
provides:
  - "restrict-template-expressions number exception (allowNumber) with every other allow option written out"
  - "no-unlimited-disable for test/, scripts/, dashboard/src; no inline suppression comment in src/"
  - "the 30 src/ and dashboard/src promise sites fixed; 28-PROMISE-SITES.md lists all 75"
affects: [28-10, 28-11, 28-17, 28-18, 28-19, 28-21, 28-22, 28-37, 28-38, 28-39, 28-40, 28-41]

actuals:
  tokens: 12600
  tasks: 3
  commits: 5
plan_head_before: d7292aecca1415b5d5c2d663b7c9a40387e5e163
plan_head_after: b07bcdc5212b037e430afa74728c479c28c5cebb

tech-stack:
  added: []
  patterns:
    - "offBlockListener(provider, listener, chain, op): anti-rug off('block') ends in a .catch logging with an op"
    - "async block work + one stored synchronous listener named blockHandler for on and off; its .catch logs with an op and rethrows so the process-level handler sees a rejection as before"

key-files:
  created:
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PROMISE-SITES.md
  modified:
    - eslint.config.mjs
    - src/anti-rug/detectorLog.ts
    - src/anti-rug/eventState.ts
    - src/anti-rug/signals/evaluate.ts
    - src/anti-rug/signals/confirmGate.ts
    - src/anti-rug/rugEvents.ts
    - src/anti-rug/registry.ts
    - src/anti-rug/detector.ts
    - src/app/shutdown.ts
    - src/detection/telegramListener.ts
    - dashboard/src (10 files)

key-decisions:
  - "28-09: the confirm-gate and V3-grace block listeners rethrow after logging, so an unexpected rejection still reaches the process-level handler (BOT STOPPED, controlled shutdown) as before; a plain logging .catch would have kept the bot running, a money-path behavior change (D-STOP-THE-LINE)"
  - "28-09: the V3 pending entry keeps runTimeout beside blockHandler, so the rug-event closer's watcherFailed path still awaits the work under its own logTickerFailed catch"

requirements-completed: []

duration: 78min
completed: 2026-12-22
status: complete
---

# Phase 28 Plan 09: Number exception, src suppressions removed, 30 promise sites fixed Summary

**restrict-template-expressions now allows number and bigint only (AC-2..AC-4). src/ has no inline suppression. The 18 src/ and 12 dashboard promise sites are fixed so a rejection ends where it ended before. 28-PROMISE-SITES.md lists all 75 sites, each with its fix and the plan that fixes it.**

## Performance

- **Duration:** about 78 min
- **Started:** 2026-12-22T00:54:49Z
- **Completed:** 2026-12-22T01:12:08Z (code); SUMMARY after
- **Tasks:** 3
- **Files modified:** 25

## Accomplishments

- `eslint.config.mjs`: `@typescript-eslint/restrict-template-expressions` with `allowNumber: true`. Every other option is written out: `allowAny`, `allowArray`, `allowBoolean`, `allowNever`, `allowNullish` and `allowRegExp` are false, and `allow` keeps the rule's own default list. `@eslint-community/eslint-comments/no-unlimited-disable: 'error'` applies to test/, scripts/ and dashboard/src.
- The four inline suppression comments in src/ are deleted (`grep -rn eslint-disable src` prints nothing). The violations under them are left for 28-10/28-11.
- All 18 src/ promise messages are fixed with no await added. ethers' `off('block')` calls end in a `.catch` that logs with an op. Each async block handler is now an async work function plus one stored synchronous listener (`blockHandler`), and that same listener goes to both `on` and `off` (AC-6). The shutdown sites and the telegram handler end in a `.catch` that logs with an op.
- All 12 dashboard promise messages are fixed with `() => { void handle(); }`, so UI behavior is unchanged.
- `npm run lint` total after Task 1: 1040 files, 735 with problems, **6482 errors**, 0 warnings. 192 `restrict-template-expressions` errors remain.

## AC-4 demonstration (one-time)

A virtual file `src/__ac4_demo__.ts` was linted through the ESLint API with `overrideConfigFile: eslint.config.mjs`. The only override let the parser accept the file (`allowDefaultProject`); the rule entry was not changed. Nothing was written into the repo. The script is at `C:/Users/jackc/AppData/Local/Temp/claude/s/908457974928/scratchpad/ac4-demo.mjs`.

```
number    line 10: passes
bigint    line 11: passes
undefined line 12: REPORTED  Invalid type "undefined" of template literal expression.
null      line 13: REPORTED  Invalid type "null" of template literal expression.
boolean   line 14: REPORTED  Invalid type "boolean" of template literal expression.
object    line 15: REPORTED  Invalid type "{ a: number; }" of template literal expression.
any       line 16: REPORTED  Invalid type "any" of template literal expression.
```

## Task Commits

1. **Task 1: number exception, src suppressions removed:** `31e8a8dd` (lint)
2. **Task 2: the 18 src/ promise sites:** `b35caa60` (anti-rug), `8add775e` (shutdown), `ea038990` (telegram) (lint)
3. **Task 3: dashboard sites and the 75-site list:** `b07bcdc5` (lint)

## Files Created/Modified

- `eslint.config.mjs`: the number exception, no-unlimited-disable, and a header line for 28-09.
- `src/anti-rug/detectorLog.ts`: `offBlockListener`.
- `src/anti-rug/eventState.ts`: `blockHandler` is typed `(block) => void`; new field `runTimeout`.
- `src/anti-rug/signals/evaluate.ts`, `confirmGate.ts`: the work function is split from the stored listener, and the listener's `.catch` logs with an op and then rethrows.
- `src/anti-rug/rugEvents.ts`, `registry.ts`, `detector.ts`: `off` goes through `offBlockListener`. The closer calls `runTimeout`.
- `src/app/shutdown.ts`: `.catch` with an op on `removeAllListeners`, `destroy` and the drains' continuation.
- `src/detection/telegramListener.ts`: `onNewMessage` plus a synchronous listener whose `.catch` logs with an op.
- `dashboard/src/...` (10 files): block-bodied handlers with `void`.
- `src/app/orchestrator.ts`, `src/app/periodicChecks.ts`, `src/safety/honeypot/checkerContract.ts`, `src/safety/honeypot/sanitize.ts`: suppression comment lines deleted.
- `28-PROMISE-SITES.md`: the 75 rows.

## Decisions Made

- **Rethrow in the two anti-rug listeners.** Today, if an async block handler rejects, ethers ignores the returned promise. The rejection then reaches `onUnhandledRejection`, which sends the BOT STOPPED alert and starts the controlled shutdown. A `.catch` that only logs would keep the bot running instead. That would change what a rejection does on a money path, which the plan forbids in a lint commit. So the `.catch` logs with its op and rethrows, and the outcome stays the same. Neither handler is expected to reject at all: the re-read, the escape and `evaluateV3MultiSignal` each catch their own errors. Whether these listeners should be contained with `contain()` instead (error log and alert, bot keeps running) is a behavior question for the operator. It is not decided here.
- **`off('block')` sites log only.** On ethers 6.17, `off('block')` cannot reject: `getSubscription('block')` returns at once, and the subscriber's `stop()` only clears a timer or detaches the unsubscribe. So the plan's logging `.catch` does not change any outcome that can actually happen. A hypothetical rejection would now be logged instead of stopping the bot. This is written in 28-PROMISE-SITES.md.
- **`Promise.resolve(...)` around `off`, `removeAllListeners` and `destroy`.** The anti-rug module already uses this form for `on`. It also keeps test fakes that return `undefined` from throwing on `.catch`.
- **The registered listener keeps the name `blockHandler`.** `scheduleConfirmBlocksGate.test.ts` finds the confirm gate's listener by `listener.name === 'blockHandler'`.

## Deviations from Plan

**1. [Rule 1 - Behavior preservation] The plan's "catches with an op log" became "logs with an op, then rethrows" for the two anti-rug block listeners**
- **Found during:** Task 2
- **Issue:** With a logging-only catch, a rejection would no longer reach the process-level shutdown. That is a money-path outcome change (plan Task 2 action, D-STOP-THE-LINE).
- **Fix:** The listener's `.catch` logs `antirug.confirm-gate.handler-failed` or `antirug.v3-grace.handler-failed` and rethrows.
- **Files modified:** src/anti-rug/signals/confirmGate.ts, src/anti-rug/signals/evaluate.ts
- **Committed in:** b35caa60

**2. [Rule 1 - Behavior preservation] A `runTimeout` field on the V3 pending entry**
- **Found during:** Task 2
- **Issue:** `closeCompleteRugEvents` (rugEvents.ts:72) chains `p.blockHandler(block)` for a watcher that could not be installed, and catches the result with `logTickerFailed`. A synchronous listener would cut that chain, and the closer path would lose its own catch.
- **Fix:** The entry stores both `blockHandler` (the listener for on/off) and `runTimeout` (the work). The closer calls `runTimeout`.
- **Files modified:** src/anti-rug/eventState.ts, src/anti-rug/rugEvents.ts, src/anti-rug/signals/evaluate.ts
- **Committed in:** b35caa60

**3. [Rule 3 - Blocking] AC-4 demonstration file location**
- **Found during:** Task 1
- **Issue:** The config's `files` globs do not cover a file outside the lint folders, and typed linting needs a file the project service knows.
- **Fix:** A virtual `src/` path was linted through the API with `allowDefaultProject`. The rule entry was used as written, and no file was written into the repo.

**4. Task 2 committed as three area commits (anti-rug, shutdown, telegram), as the plan's `<area>` subject implies.** The src rows of 28-PROMISE-SITES.md went into the Task 3 commit with the rest of the list.

**Total deviations:** 4 (2 behavior preservation, 1 blocking, 1 commit layout). No scope added or cut.

## Checks run

- Task 1: `npm run lint` passed (the lint run is sound, 6482 errors). The `grep` for `eslint-disable` in src printed nothing. `npm run typecheck` passed. ESLint on the 5 changed files showed only the pre-existing violations under the deleted comments. `npm run lint` ran twice because the first run's output tail cut off the totals.
- Task 2: `npm run typecheck` passed. realpath: sameBlock, wsOwner, globalRejection, shutdownTimers, harnessTelegram and characterization/dispatchAntiRugExit gave 6 files, 27 tests, all passed. scheduleConfirmBlocksGate and antiRugArmUnbound gave 2 files, 7 tests, all passed. `triage/AUD-ANTIRUG-*` gave 29 files, 62 tests, all passed. integration `wsReconnectBackfill.test.ts` gave 9 tests, all passed (it is on the W1 allowed-failure list but passed). The plan's no-promise-message check gave 0 in 28 files. The ESLint messages left in the changed files are on lines this plan did not write.
- Task 3: `npm run typecheck` passed. ESLint on dashboard/src showed 0 promise messages, and the messages left in the changed files are on lines this plan did not write. realpath `triage/AUD-API-033` and `AUD-DASH-012..027` (11 files, 14 tests) passed. unit `dashboard/anti-rug/displayComponents`, `interactiveComponents` and `pauseBanner` (3 files, 93 tests) passed. 28-PROMISE-SITES.md has 75 site rows.
- `git diff a745c2bf..HEAD` on sameBlock.test.ts and wsReconnectBackfill.test.ts printed nothing (assertions unchanged).
- No signing call was touched (withNonceLock scopes unchanged).

## Issues Encountered

- The 75 test-site rows came from one `eslint --format json test` run. Of the files with test sites, these are on the W1 list: detectorEvaluator (28-21) and wsReconnectBackfill (28-22). Both await their block listeners or use async mock implementations. A note at the end of 28-PROMISE-SITES.md tells the rewrite plans that awaiting a captured listener no longer waits for the evaluation.

## Next Phase Readiness

- 28-10/28-11 fix the violations under the four deleted src comments: `no-explicit-any` at orchestrator.ts:177, periodicChecks.ts:100 and checkerContract.ts:111, and the control-character regex at sanitize.ts:56 per D-11.
- The test/ promise sites are assigned to 28-17, 28-18, 28-19, 28-21, 28-22 and 28-37 to 28-39.

---
*Phase: 28-lint-zero-real-path-test-quality*
*Completed: 2026-12-22*

## Self-Check: PASSED

Commits 31e8a8dd, b35caa60, 8add775e, ea038990, b07bcdc5 are ancestors of HEAD; 28-PROMISE-SITES.md, 28-09-SUMMARY.md and src/anti-rug/detectorLog.ts exist.
