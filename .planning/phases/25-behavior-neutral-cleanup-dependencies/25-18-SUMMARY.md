---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 18
subsystem: telegram-alpha
tags: [dependency-cruiser, import-cycle, composition-root, telegram, alphaDrop, CLEAN-03, AC-12]

requires:
  - phase: 25-17
    provides: ".dependency-cruiser.cjs (D-09 no-circular rule); cycle 1 removed, so only the alphaDrop cycle was left"
provides:
  - "AlphaDropHandlers interface (src/alphaDrop.ts), with structural signatures and no import of ./bot"
  - "handleAlphaDropForChain(ctx, tokenAddress, handlers): the handlers parameter is required"
  - "TelegramListenerOptions.alphaDropHandlers, required (startTelegramListener(contexts, opts) has no default opts)"
  - "src/bot.ts passes { handleNewPairForChain, handleNewV3PoolForChain, v3LiquidityGate } at its startTelegramListener call"
  - "import cycle 2 (alphaDrop -> bot -> telegramListener) removed: depcruise reports 0 violations over src/ and scripts/"
  - "package.json script check:cycles (AC-12), a wave-gate step from W3 on"
  - "test/realpath/harness/telegram.ts botAlphaDropHandlers(graph): the graph's real bot handlers"
affects: [25-21, phase-27-layering, telegram, alphaDrop]

actuals:
  tokens: 10167
  tasks: 2
  commits: 2
plan_head_before: c957dca1a0865ee25cd9217cfe1d3cc930517ebc
plan_head_after: 228965393f1401f7553b2cb3ebe1745aceca95af

tech-stack:
  added: []
  patterns:
    - "Composition-root injection: a module that would close a cycle by importing its caller instead receives the caller's functions as a required option; the interface is declared structurally in the callee, so it needs no type import either"

key-files:
  created: []
  modified:
    - src/alphaDrop.ts
    - src/telegramListener.ts
    - src/bot.ts
    - package.json
    - test/realpath/harness/telegram.ts
    - test/realpath/buyClaim.test.ts
    - test/realpath/harnessTelegram.test.ts
    - test/realpath/triage/AUD-BUY-006.test.ts
    - test/realpath/triage/AUD-BUY-011.test.ts
    - test/realpath/triage/AUD-BUY-015.test.ts
    - test/realpath/triage/AUD-BUY-017.test.ts
    - test/realpath/triage/AUD-BUY-021.test.ts
    - test/realpath/triage/AUD-BUY-052.test.ts
    - test/realpath/triage/AUD-BUY-056.test.ts
    - test/unit/telegramListener.test.ts
    - test/integration/preflightInvocation.test.ts

key-decisions:
  - "AlphaDropHandlers is declared in alphaDrop.ts with structural signatures: the outcome is 'evaluated' | 'skipped-transient', the verdict is { pass, measured, reason? }, and the pool is { address, token, dex: DexConfigV3 }. No type import from ./bot, because tsPreCompilationDeps counts type-only imports. tsc checks that the bot's real exports are assignable to it at the bot's call"
  - "TelegramListenerOptions.alphaDropHandlers is required and startTelegramListener lost its `= {}` default, so a start without the handlers fails to compile and cannot silently skip routing (T-25-42)"
  - "Realpath tests pass the graph's real bot functions through one harness helper, botAlphaDropHandlers(graph), read at the call. These are the same function objects the old `await import('./bot')` returned, because the graph loads src/bot into the same module registry"
  - "The integration boot test (preflightInvocation, full start) asserts that the bot hands the listener its own exported handleNewPairForChain, handleNewV3PoolForChain and v3LiquidityGate (toBe identity). This is the runtime proof of the composition-root wiring"
  - "The tracer feedback gate did not re-run the suite: the Task 1 verify ran on exactly the committed content, and D-02 forbids repeat runs (25-17 precedent)"

patterns-established:
  - "Composition-root injection for cycle breaks: pass the owner's functions in as a required, structurally typed option; never a dynamic import"

requirements-completed: [CLEAN-03]

coverage:
  - id: D1
    description: "Import cycle 2 removed: alphaDrop.ts has no import of ./bot (no dynamic import, no type import), and depcruise no-circular over src/ and scripts/ reports 0 violations (AC-12)"
    requirement: CLEAN-03
    verification:
      - kind: other
        ref: "grep -cE \"import\\(['\\\"]\\./bot['\\\"]\\)|from ['\\\"]\\./bot['\\\"]\" src/alphaDrop.ts == 0; npx --no-install depcruise --config .dependency-cruiser.cjs src scripts -> no dependency violations found (125 modules, 432 dependencies)"
        status: pass
    human_judgment: false
  - id: D2
    description: "The bot passes its own handlers through the listener to handleAlphaDropForChain. Alpha-drop routing is unchanged: every unit, integration and realpath test that calls or mocks the listener or the alpha-drop handler passes in the move commit"
    requirement: CLEAN-03
    verification:
      - kind: integration
        ref: "vitest --project unit --project integration --project realpath <17 files from git grep -l -e handleAlphaDropForChain -e startTelegramListener -- 'test/*.test.ts'>: 17 files, 108 tests passed"
        status: pass
      - kind: integration
        ref: "test/integration/preflightInvocation.test.ts#proceeds to chain-context creation when preflight() resolves cleanly (asserts the listener receives the bot's own three exported functions)"
        status: pass
      - kind: other
        ref: "tsc --noEmit -p tsconfig.json; npm run check:vi-mock (0 violations); npm run check:realpath-mocks (0 violations); npm run check:census (17 sites, floor 17, 0 problems); prettier --check on every changed file"
        status: pass
    human_judgment: false
  - id: D3
    description: "package.json check:cycles script exits 0 (AC-12)"
    requirement: CLEAN-03
    verification:
      - kind: other
        ref: "npm run check:cycles -> no dependency violations found; tsc --noEmit -p tsconfig.bot.json; script text equals 'depcruise --config .dependency-cruiser.cjs src scripts'"
        status: pass
    human_judgment: false
  - id: D4
    description: "No alpha-drop scheduling change shows in recordings: removing the `await import` removes microtask turns before the handler call. None of the 17 moved test files compares a recording; the W3 gate's full run and check:recordings-compared compare every recording"
    verification: []
    human_judgment: true
    rationale: "Recording comparison is a gate step (25-21 full suite plus check:recordings-compared), not a per-plan run under D-02. A difference there is D-STOP-THE-LINE"

duration: 15min
completed: 2026-12-09
status: complete
---

# Phase 25 Plan 18: Alpha-drop handlers injected from the bot (import cycle 2) Summary

**src/bot.ts now passes its own handleNewPairForChain, handleNewV3PoolForChain and v3LiquidityGate to startTelegramListener as a required `alphaDropHandlers` option, and the listener hands them to handleAlphaDropForChain. alphaDrop.ts no longer imports the bot in any form, so dependency-cruiser reports 0 cycles over src/ and scripts/, and `npm run check:cycles` (AC-12) is in package.json.**

## Performance

- **Duration:** 15 min
- **Started:** 2026-12-09T21:06:14Z
- **Completed:** 2026-12-09T21:21:30Z
- **Tasks:** 2 (Task 1 tracer: injection plus every call site; Task 2: check:cycles)
- **Files modified:** 16

## Accomplishments

- `AlphaDropHandlers` in src/alphaDrop.ts: structural signatures for the three bot functions, with no `./bot` import. Both `await import('./bot')` sites now call `handlers.<fn>` with the same arguments and awaits. The stale "dynamic import to avoid circular dependency" comment is replaced.
- `TelegramListenerOptions.alphaDropHandlers` is required, `opts` is still the second parameter and has no default, and it is passed at the handleAlphaDropForChain call.
- bot.ts passes `{ alphaDropHandlers: { handleNewPairForChain, handleNewV3PoolForChain, v3LiquidityGate } }`. tsc checks that the real exports fit the interface.
- depcruise: before, 1 violation (alphaDrop → bot → telegramListener; 125 modules, 433 dependencies at 25-17). After, 0 violations (125 modules, 432 dependencies: the dynamic-import edge is gone).
- `check:cycles` script added; `npm run check:cycles` exits 0.

## Task Commits

1. **Task 1 (tracer): the bot passes its handlers in; alphaDrop stops importing the bot; every test and harness call site moves with it**: `ebee452c` (refactor)
2. **Task 2: check:cycles script at zero**: `22896539` (chore)

## Call-site seed list (step 1) and where each moved

`git grep -l -e handleAlphaDropForChain -e startTelegramListener -- test` gave 19 files, the same 19 as files_modified. No new ones turned up at execution time.

- **Harness:** test/realpath/harness/telegram.ts gains `botAlphaDropHandlers(graph)`, which returns `{ handleNewPairForChain, handleNewV3PoolForChain, v3LiquidityGate }` from `graph.bot`. Its "no handler registered" error text now names the option. test/realpath/harness/setup.ts mentions startTelegramListener only in a comment and calls nothing, so it is unchanged.
- **Real bot path, with the graph's real handlers via `botAlphaDropHandlers(sc.graph)`:** test/realpath/harnessTelegram (4 starts); triage/AUD-BUY-006 (4), -011 (1, `graph` from the scenario), -015 (1), -017 (2), -021 (5, with the stale `processedCap` cast removed), -052 (1), -056 (1); test/realpath/buyClaim (the direct handleAlphaDropForChain call).
- **Unit, alphaDrop mocked:** test/unit/telegramListener uses one `HANDLERS` object of `vi.fn()` fakes, never called because alphaDrop is mocked, at all 8 starts. Its routing test asserts `toHaveBeenCalledWith(ethCtx, <address>, HANDLERS)` plus `toBe(HANDLERS)` identity, because it asserts call arguments.
- **Mocks of startTelegramListener that assert no call arguments, unchanged per the plan:** test/integration/anti-rug/botWiring, midRunWalletCheck, pauseFlow; test/unit/bot/exitFailedHeldResume, twoStageSigint; test/unit/mevStrategies/inclusionReconciliation.
- **test/integration/preflightInvocation:** its mock now asserts the call arguments; see Deviations.

## Decisions Made

See key-decisions in the frontmatter. The ones that matter for behaviour:
- The handlers are the bot module's own function declarations, never reassigned, so they are the same objects the dynamic import returned. Only the scheduling differs: the old code spent extra microtask turns awaiting `import('./bot')` before the handler call. The W3 gate compares recordings, and a difference there is D-STOP-THE-LINE.
- Required option, no default: a missing wiring fails to compile rather than leaving drops unrouted (T-25-42).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] Runtime pin of the composition-root wiring**
- **Found during:** Task 1
- **Issue:** Test files are outside every tsconfig (tsconfig.json includes only src/), and every bot-boot test mocks the listener without looking at its arguments. Only tsc enforced that the bot passes the right handlers, and no test checked the plan's truth that "the handlers are the same function objects".
- **Fix:** the full-boot case in test/integration/preflightInvocation.test.ts asserts that the listener mock got `alphaDropHandlers` with exactly the three keys, each `toBe` the bot's exported function.
- **Files modified:** test/integration/preflightInvocation.test.ts
- **Verification:** passes in the Task 1 run.
- **Committed in:** ebee452c

**2. [Rule 1 - Bug] Stale cast in AUD-BUY-021**
- **Found during:** Task 1
- **Issue:** the processed-cap case cast startTelegramListener to `(c, o?: { processedCap?: number })`. With the new required option that cast would describe the signature wrongly.
- **Fix:** a plain call with `{ processedCap: 3, alphaDropHandlers: botAlphaDropHandlers(sc.graph) }`.
- **Committed in:** ebee452c

---

**Total deviations:** 2 auto-fixed (1 missing critical, 1 bug). **Impact on plan:** none on behaviour. The plan's line references were stale (the bot's listener call is at bot.ts:4746, not ~4177), so it was located by name.

## Issues Encountered

- **check.ts `--stage phase24 --through-wave D` after the triage edits: RESULT FAIL fail=1, the known 25-17 baseline only.** It reports `AUD-ANTIRUG-008 allowlist-rpc-failure-inconsistent: assertion changed after its proof at 150873f`. No proven assertion in the seven AUD-BUY triage files I edited changed: every listener call sits outside the `fixedBug` calls, and check.ts reports nothing else. So there is no new assertion-edit claim for the W3 gate. AUD-ANTIRUG-008 still needs the independent W3 reviewer's record described in 25-17-SUMMARY.md.
- Rails ledger for the Task 1 run: net-allow 31 and worker-start 17 only, with no refusals.

## Known Stubs

None.

## Threat Flags

None. No new endpoint, auth path, file access or schema change. T-25-42 is mitigated by the required option (compile error) and the preflightInvocation identity pin. T-25-43: the telegram and alpha realpath tests pass, and the recording comparison is at the W3 gate (25-21).

## User Setup Required

None.

## Next Phase Readiness

- AC-12 holds: `npm run check:cycles` reports 0. It is a gate step from W3 (25-21) on.
- Still open for the W3 gate: the AUD-ANTIRUG-008 assertion-edit record from 25-17. Nothing new from this plan.

## Self-Check: PASSED

- FOUND: every key-files.modified path exists; commits ebee452c and 22896539 are on this branch (git log, ledger count 2 from c957dca1).
- Task acceptance re-checked: imports of ./bot in alphaDrop.ts = 0; depcruise and `npm run check:cycles` show 0 violations; all 17 seeded test files passed in the move commit (108 tests); the check:cycles script text matches; tsc clean on tsconfig.json and tsconfig.bot.json; census 17 / floor 17 / 0 problems.

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-09*
