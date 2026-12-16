---
phase: 27-domain-restructure-runtime-seams
plan: 03
subsystem: tooling
tags: [typescript-ast, git-plumbing, codemod, restructure-gate, d-04, d-14]

requires:
  - phase: 27-02
    provides: "27-INVARIANT-BASELINE.json (the AC-47 file list) and gate/wave-gate.sh, which calls check-restructure-commit.ts --phase 27"
provides:
  - "scripts/check-restructure-commit.ts: the mechanical judge for move(, split( and Break-up commits plus the AC-47 invariant-file rule (--rev, --range, --plan, --phase, --repo)"
  - "scripts/move-module.ts: the move codemod (git mv + every reference form rewritten, --dry-run)"
  - "check-vi-mock-paths.ts resolver usable against a git tree (optional root and host)"
affects: [27-04, 27-09, 27-18, 27-22, 27-33, every later move/split/break-up plan in Phase 27]

actuals:
  tokens: 24000
  tasks: 3
  commits: 3
plan_head_before: 43d46982f4875f477aecff21e4f82bdc1fe662a4
plan_head_after: c2e23bc351a024830d6f6150f59e30a469eb2628

tech-stack:
  added: []
  patterns:
    - "Token-stream comparison (TypeScript leaves, whitespace dropped, comments kept) instead of git rename detection or line diffs"
    - "Literals normalized to the repository file they resolve to, resolved against each commit's own git tree (TreeResolver host over git ls-tree)"
    - "Commit subject type picks the rule: move( / split( / Break-up: trailer; the invariant rule runs on every commit"

key-files:
  created:
    - scripts/check-restructure-commit.ts
    - scripts/move-module.ts
  modified:
    - scripts/check-vi-mock-paths.ts

key-decisions:
  - "The judge resolves every literal against the judged commit's own git tree (parent and commit), never the working tree, so --phase 27 re-judges an old move correctly after later moves or deletions"
  - "Break-up after-count = the broken-up function plus the new helpers it reaches by calls; a new function no broken-up function reaches fails, so a dropped helper call cannot balance the D-04 count"
  - "Text that embeds a moved path inside a longer string or template (red-proof find/replace code, helper calls like src('utils/logger')) is listed by the codemod as a manual check and edited in a follow-up commit; the pure-move judge rejects such an edit inside the move commit"
  - "The pure-move judge also fails an unchanged file that still names a deleted path (AC-7), found by git grep on the deleted names and decided by the same reference finder"

patterns-established:
  - "Restructure commit subjects: move(27-NN), split(27-NN), test(27-NN) for harness commits, refactor(27-NN) with one `Break-up: <path>#<function>` trailer per broken-up function"
  - "A move is produced by `node scripts/move-module.ts <from> <to> --dry-run`, then without --dry-run on a clean tree, then judged by `node scripts/check-restructure-commit.ts --rev HEAD`"

requirements-completed: [STRUCT-03, STRUCT-06]

coverage:
  - id: D1
    description: "Pure-move judge rejects a move that edits a statement (AC-5), a move that leaves a re-export shim (AC-7, D-ROLLBACK) and a move whose test changes an assertion literal (NAC-1)"
    requirement: STRUCT-03
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --repo $TEMP/27-03-demo --rev <demo-1|demo-2|demo-3> (output below)"
        status: pass
    human_judgment: false
  - id: D2
    description: "Invariant-file rule accepts D-14's init line plus its initForTest import in a test( commit and rejects any other change to an AC-47 file"
    requirement: STRUCT-03
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --repo $TEMP/27-03-demo --rev <demo-8a|demo-8b> (output below)"
        status: pass
    human_judgment: false
  - id: D3
    description: "Split judge rejects a dropped duplicate statement (AC-6 counts), an added comment (NAC-3) and a source file left with only imports (AC-8)"
    requirement: STRUCT-03
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --repo $TEMP/27-03-demo --rev <demo-4|demo-5|demo-6> (output below)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Break-up judge prints the D-04 await counts, rejects an extra await in a helper and accepts a balanced break-up"
    requirement: STRUCT-06
    verification:
      - kind: other
        ref: "node scripts/check-restructure-commit.ts --repo $TEMP/27-03-demo --rev <demo-7a|demo-7b> (output below)"
        status: pass
    human_judgment: false
  - id: D5
    description: "Move codemod dry run on the logger rewrites 140 references in 123 files and writes nothing; --plan 27-99 exits 2; typecheck green"
    requirement: STRUCT-03
    verification:
      - kind: other
        ref: "node scripts/move-module.ts src/utils/logger.ts src/infra/logger.ts --dry-run; git status --porcelain -- src test scripts .planning/audit (empty); npm run typecheck"
        status: pass
    human_judgment: false

duration: 23min
completed: 2026-12-16
status: complete
---

# Phase 27 Plan 03: Restructure-Commit Judge and Move Codemod Summary

**A token-stream judge for move/split/break-up commits and AC-47 invariant files, resolving every literal against the judged commit's own git tree, plus a `git mv` codemod that rewrites all 140 logger references across 123 files in one command.**

## Performance

- **Duration:** 23 min
- **Started:** 2026-12-16T05:21:24Z
- **Completed:** 2026-12-16T05:44:30Z
- **Tasks:** 3
- **Files modified:** 3 (2 created, 1 modified)

## Accomplishments

- `scripts/check-restructure-commit.ts` (`--rev`, `--range`, `--plan`, `--phase`, `--repo`):
  - **Pure-move rule:** pairs deleted and added files by normalized token stream, so small files below git's 50% similarity still pair. Only literals naming a moved file may change. It also rejects shims, stale references left in unchanged files, ledger edits other than deleted-path rows, and package.json edits other than moved-path tokens in `scripts`.
  - **Split rule:** compares the statement-hash multiset with counts and the comment multiset. A file emptied by the split must be deleted, and only an `index.ts` barrel may contain nothing but re-exports. Test files may regroup imports and re-target specifiers only, and a `// restructure-composition-list` list may change only for the modules the commit changes, adds or deletes.
  - **Break-up rule:** applies the D-04 await count per `Break-up:` trailer and prints the counts.
  - **Invariant-file rule:** runs on every commit and allows the D-14 init-line exception.
- The wave gate's existing call, `node scripts/check-restructure-commit.ts --phase 27` (gate/wave-gate.sh line 189), now finds the script. On the real repository it judges 11 commits and fails 0 (measured after the Task 3 commit).
- `scripts/move-module.ts` covers every reference form in RESEARCH Pattern 1, including the `?realpath-second-copy` template imports, `path.join` segment runs (with or without an extension) and the moved file's own imports.
  - Each literal keeps its original form.
  - Every rewrite is re-resolved against the tree after the move before anything is written.
  - It also updates `package.json` `scripts` tokens (for example `start`'s `src/main.ts`) and removes the ledger rows of paths added after the audit base.
  - It runs prettier on the files it changes and refuses a dirty tree for a real run.
- Each SPEC-named rejection, and both accepting shapes, was shown once on a throwaway repository (output below). Neither tool has a permanent test or a self-test mode.

## Task Commits

1. **Task 1 (tracer): pure-move judge and invariant-file rule** - `c1dcaee3` (feat). Tracer gate: the automated verify was re-run green before expanding (end-of-phase mode, automated-only verify).
2. **Task 2: split and break-up judges with the D-04 await count** - `cae6d175` (feat)
3. **Task 3: move codemod for every reference form** - `c2e23bc3` (feat)

## Demonstration output (CONTEXT D-02 'Spelled out'; one run on `$TEMP/27-03-demo`, the full `$TEMP/27-03-demo.txt`)

```
$ node scripts/check-restructure-commit.ts --repo "$TEMP/27-03-demo" --rev d15b19c
FAIL move d15b19c "move(27-99): demo-1 moves math.ts to src/core and edits a statement in it" src/utils/math.ts: deleted, and no added file is token-identical to it (a move renames files only); src/core/math.ts: added, and no deleted file is token-identical to it; src/service.ts: changes more than references to moved files, at line 1 (parent line 1); test/service.test.ts: changes more than references to moved files, at line 2 (parent line 2)
check-restructure-commit: 1 commits judged, 1 failed

$ node scripts/check-restructure-commit.ts --repo "$TEMP/27-03-demo" --rev 241c531
FAIL move 241c531 "move(27-99): demo-2 moves math.ts and leaves a re-export at the old path" src/core/math.ts: added, and no deleted file is token-identical to it; src/service.ts: changes more than references to moved files, at line 1 (parent line 1); src/utils/math.ts: changes more than references to moved files, at line 1 (parent line 1); test/service.test.ts: changes more than references to moved files, at line 2 (parent line 2); src/utils/math.ts: re-exports src/core/math.ts, a shim at an old path (AC-7, D-ROLLBACK)
check-restructure-commit: 1 commits judged, 1 failed

$ node scripts/check-restructure-commit.ts --repo "$TEMP/27-03-demo" --rev ff40571
FAIL move ff40571 "move(27-99): demo-3 moves math.ts and changes an assertion literal in the test" test/service.test.ts: changes more than references to moved files, at line 9 (parent line 9)
check-restructure-commit: 1 commits judged, 1 failed

$ node scripts/check-restructure-commit.ts --repo "$TEMP/27-03-demo" --rev 2a465bd
PASS invariant 2a465bd "test(27-99): demo-8a adds D-14's init line after the re-import in an invariant test file"
check-restructure-commit: 1 commits judged, 0 failed

$ node scripts/check-restructure-commit.ts --repo "$TEMP/27-03-demo" --rev b8812bb
FAIL invariant b8812bb "test(27-99): demo-8b adds the init line and also changes an expect( line" test/service.test.ts: invariant test file changes more than D-14's init lines, first at line 10 (parent line 8) (AC-47, D-14)
check-restructure-commit: 1 commits judged, 1 failed

$ node scripts/check-restructure-commit.ts --repo "$TEMP/27-03-demo" --rev 4414ff1
FAIL split 4414ff1 "split(27-99): demo-4 moves upper and lower to src/case.ts and drops one of two identical statements" statement "seen . push ( 'init' ) ;" (first at src/text.ts:3) appears 1 time(s) fewer after the commit
check-restructure-commit: 1 commits judged, 1 failed

$ node scripts/check-restructure-commit.ts --repo "$TEMP/27-03-demo" --rev 56c3b44
FAIL split 56c3b44 "split(27-99): demo-5 moves upper and lower to src/case.ts and adds a header comment to it" comment "// Case helpers." (first at src/case.ts:1) appears 1 time(s) more after the commit
check-restructure-commit: 1 commits judged, 1 failed

$ node scripts/check-restructure-commit.ts --repo "$TEMP/27-03-demo" --rev ffa6a34
FAIL split ffa6a34 "split(27-99): demo-6 moves every statement to src/case.ts and leaves src/text.ts holding only an import" src/text.ts: holds no statement of its own after the split; an emptied file is deleted in the same commit, and only an index.ts barrel may only re-export (AC-8)
check-restructure-commit: 1 commits judged, 1 failed

$ node scripts/check-restructure-commit.ts --repo "$TEMP/27-03-demo" --rev 48f3be1
break-up src/flow.ts#f: awaits before=3 after=6 awaited-helper-calls=2
FAIL break-up 48f3be1 "refactor(27-99): demo-7a breaks f into g and h with one extra await inside g" Break-up src/flow.ts#f: awaits after - before = 3, but 2 awaited helper call(s) were added (D-04)
check-restructure-commit: 1 commits judged, 1 failed

$ node scripts/check-restructure-commit.ts --repo "$TEMP/27-03-demo" --rev 1a14946
break-up src/flow.ts#f: awaits before=3 after=5 awaited-helper-calls=2
PASS break-up 1a14946 "refactor(27-99): demo-7b breaks f into g and h with the awaits unchanged"
check-restructure-commit: 1 commits judged, 0 failed
```

Every rejection names the intended cause. In demo-1 and demo-2 the importer lines are knock-on effects: once the moved file cannot pair, its new path is not a recognised move. demo-2 still names the shim.

Real repository: `node scripts/check-restructure-commit.ts --plan 27-99` printed `check-restructure-commit: --plan 27-99: no commit to judge` and exited 2. `--phase 27` judged 11 commits and failed 0.

## Codemod dry run on the logger (Task 3 verify; the full output)

The demo repository's move commits were made by hand. The demos judge commits and do not exercise the codemod.

```
git mv src/utils/logger.ts src/infra/logger.ts
scripts/capture-launch.ts:64 '../src/utils/logger.ts' -> '../src/infra/logger.ts'
scripts/check-realpath-mocks.ts:164 './src/utils/logger.ts' -> './src/infra/logger.ts'
scripts/pause.ts:34 '../src/utils/logger.ts' -> '../src/infra/logger.ts'
scripts/preflight.ts:49 '../src/utils/logger.ts' -> '../src/infra/logger.ts'
scripts/preflight.ts:157 '../src/utils/logger.ts' -> '../src/infra/logger.ts'
scripts/resume.ts:31 '../src/utils/logger.ts' -> '../src/infra/logger.ts'
src/alphaDrop.ts:10 './utils/logger.ts' -> './infra/logger.ts'
src/anti-rug/allowlist.ts:44 '../utils/logger.ts' -> '../infra/logger.ts'
src/anti-rug/circuitBreaker.ts:71 '../utils/logger.ts' -> '../infra/logger.ts'
src/anti-rug/detector.ts:89 '../utils/logger.ts' -> '../infra/logger.ts'
src/anti-rug/dryRunOutcomes.ts:29 '../utils/logger.ts' -> '../infra/logger.ts'
src/anti-rug/exitTrigger.ts:64 '../utils/logger.ts' -> '../infra/logger.ts'
src/anti-rug/lpBaseline.ts:57 '../utils/logger.ts' -> '../infra/logger.ts'
src/anti-rug/registry.ts:24 '../utils/logger.ts' -> '../infra/logger.ts'
src/api/emergencyJob.ts:34 '../utils/logger.ts' -> '../infra/logger.ts'
src/api/middleware/auth.ts:7 '../../utils/logger.ts' -> '../../infra/logger.ts'
src/api/middleware/errorHandler.ts:5 '../../utils/logger.ts' -> '../../infra/logger.ts'
src/api/routes/antiRug.ts:47 '../../utils/logger.ts' -> '../../infra/logger.ts'
src/api/routes/chains.ts:13 '../../utils/logger.ts' -> '../../infra/logger.ts'
src/api/routes/controls.ts:14 '../../utils/logger.ts' -> '../../infra/logger.ts'
src/api/server.ts:27 '../utils/logger.ts' -> '../infra/logger.ts'
src/api/ws/handler.ts:10 '../../utils/logger.ts' -> '../../infra/logger.ts'
src/bot.ts:87 './utils/logger.ts' -> './infra/logger.ts'
src/chainRegistry.ts:6 './utils/logger.ts' -> './infra/logger.ts'
src/chainStop.ts:31 './utils/logger.ts' -> './infra/logger.ts'
src/config.ts:2 './utils/logger.ts' -> './infra/logger.ts'
src/exitEngine.ts:11 './utils/logger.ts' -> './infra/logger.ts'
src/preflight.ts:46 './utils/logger.ts' -> './infra/logger.ts'
src/riskManager.ts:11 './utils/logger.ts' -> './infra/logger.ts'
src/telegramListener.ts:11 './utils/logger.ts' -> './infra/logger.ts'
src/utils/db.ts:7 './logger.ts' -> '../infra/logger.ts'
src/utils/dbSchema.ts:12 './logger.ts' -> '../infra/logger.ts'
src/utils/exitManager.ts:1 './logger.ts' -> '../infra/logger.ts'
src/utils/mevStrategies/bloxroute.ts:40 '../logger.ts' -> '../../infra/logger.ts'
src/utils/mevStrategies/flashbots.ts:39 '../logger.ts' -> '../../infra/logger.ts'
src/utils/mevStrategies/passthrough.ts:38 '../logger.ts' -> '../../infra/logger.ts'
src/utils/mevStrategies/reconciliation.ts:40 '../logger.ts' -> '../../infra/logger.ts'
src/utils/nonceAuthority.ts:65 './logger.ts' -> '../infra/logger.ts'
src/utils/notifier.ts:2 './logger.ts' -> '../infra/logger.ts'
src/utils/positionDex.ts:14 './logger.ts' -> '../infra/logger.ts'
src/utils/provider.ts:48 './logger.ts' -> '../infra/logger.ts'
src/utils/receiptDecoder.ts:18 './logger.ts' -> '../infra/logger.ts'
src/utils/safetyProviders/goplus.ts:8 '../logger.ts' -> '../../infra/logger.ts'
src/utils/txSettle.ts:68 './logger.ts' -> '../infra/logger.ts'
test/fork/antiRugDetector.fork.test.ts:59 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/integration/anti-rug/botWiring.test.ts:148 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/integration/anti-rug/multiSignalEnd2End.test.ts:61 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/integration/anti-rug/wsReconnectBackfill.test.ts:199 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/integration/api/chains.test.ts:30 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/integration/api/controls.test.ts:57 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/integration/api/wsPush.test.ts:102 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/integration/exitMonitor.test.ts:17 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/integration/exitMonitor.test.ts:193 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/integration/exitMonitor.test.ts:447 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/integration/exitMonitor.test.ts:555 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/integration/exitMonitor.test.ts:667 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/integration/exitMonitor.test.ts:756 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/integration/mevStrategies.test.ts:14 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/integration/pauseCli.test.ts:76 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/integration/pauseFlow.test.ts:251 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/integration/txManager.test.ts:55 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/integration/txManager.test.ts:270 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/integration/v2HoneypotIntegration.test.ts:217 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/integration/v3HoneypotIntegration.test.ts:233 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/integration/v3LiquidityWait.test.ts:35 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/integration/wsReconnect.test.ts:27 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/realpath/harness/setup.ts:29 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/realpath/harnessCapture.test.ts:40 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/realpath/harnessRestart.test.ts:216 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/realpath/harnessRestart.test.ts:282 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/realpath/preflightKeys.test.ts:168 'src/utils/logger.ts' -> 'src/infra/logger.ts'
test/realpath/triage/fixtures/goplusHeldAnswer.ts:57 '../../../../src/utils/logger.ts' -> '../../../../src/infra/logger.ts'
test/realpath/triage/fixtures/goplusHeldAnswer.ts:60 '../../../../src/utils/logger.ts' -> '../../../../src/infra/logger.ts'
test/realpath/triage/fixtures/logLevelOrder.ts:44 '../../../../src/utils/logger.ts' -> '../../../../src/infra/logger.ts'
test/realpath/triage/fixtures/mudraHeldAnswer.ts:57 '../../../../src/utils/logger.ts' -> '../../../../src/infra/logger.ts'
test/realpath/triage/fixtures/mudraHeldAnswer.ts:60 '../../../../src/utils/logger.ts' -> '../../../../src/infra/logger.ts'
test/unit/anti-rug/allowlist.test.ts:38 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/anti-rug/circuitBreaker.test.ts:43 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/anti-rug/detectorEvaluator.test.ts:88 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/anti-rug/detectorRegistry.test.ts:74 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/anti-rug/dryRunTimestamp.test.ts:113 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/anti-rug/exitTrigger.test.ts:41 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/anti-rug/lpBaseline.test.ts:38 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/api/antiRug.test.ts:55 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/bot/buyNonceLock.test.ts:43 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/bot/deliberateBuyAffordability.test.ts:162 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/bot/deliberateBuyArmMonitoring.test.ts:156 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/bot/exitFailedHeldResume.test.ts:66 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/bot/noDoubleBuyReconcile.test.ts:171 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/bot/twoStageSigint.test.ts:297 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/bot/twoStageSigint.test.ts:421 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/bot/watchdog.test.ts:191 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/chainRegistry.test.ts:9 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/unit/chainRegistry/antiRugConfig.test.ts:47 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/chainRegistry/antiRugConfig.test.ts:450 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/configEnvVar.test.ts:6 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/unit/configEnvVar.test.ts:15 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/unit/exitEngine.test.ts:43 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/unit/exitEngine/antiRugBounded.test.ts:54 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/exitEngine/antiRugReason.test.ts:118 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/exitEngine/attemptBudget.test.ts:53 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/exitEngine/exitInclusionLadder.test.ts:100 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/exitEngine/exitWorker.test.ts:74 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/exitEngine/exitWorkerRealPath.test.ts:112 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/exitEngine/failedExitBalanceTruth.test.ts:127 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/exitEngine/noDoubleSellReconcile.test.ts:120 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/exitEngine/opEnrichment.test.ts:92 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/exitEngine/partialSellDecoupled.test.ts:71 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/exitEngine/pollTelemetry.test.ts:68 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/exitEngine/sellNonceLock.test.ts:74 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/exitEngineSell.test.ts:57 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/unit/exitEngineZeroBalance.test.ts:74 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/unit/exitEngineZeroBalance.test.ts:285 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/unit/guards/singleton.test.ts:153 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/guards/singleton.test.ts:157 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/mevStrategies/flashbotsBundleHash.test.ts:55 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/mevStrategies/flashbotsMultiBuilder.test.ts:122 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/mevStrategies/inclusionReconciliation.test.ts:134 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/mevStrategies/inclusionReconciliationConfig.test.ts:36 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/preflight/antiRugLiveGate.test.ts:6 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/preflight/crossEnvRules.test.ts:8 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/preflight/exitAffordability.test.ts:35 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/preflight/honeypotCheckerCode.test.ts:5 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/preflight/mevHealth.test.ts:6 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/preflight/rpcHealth.test.ts:6 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/preflight/staleData.test.ts:7 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/preflight/walletBalance.test.ts:23 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/rails/notifierRefusal.test.ts:29 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/realpathMockGate.test.ts:94 'src', 'utils', 'logger' -> 'src', 'infra', 'logger'
test/unit/realpathMockGate.test.ts:105 './src/utils/logger.ts' -> './src/infra/logger.ts'
test/unit/receiptDecoder.test.ts:18 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/unit/riskManager.test.ts:70 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/unit/riskManager.test.ts:191 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/unit/safetyBank/checkTokenMetadataForChain.test.ts:17 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/safetyBank/hasMaxWalletOrTxLimitsForChain.test.ts:17 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/safetyBank/isLiquidityLockedForChain.test.ts:33 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/safetyBank/isLiquiditySufficientForChain.test.ts:19 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/safetyBank/simulateSwapForChain.test.ts:21 '../../../src/utils/logger.ts' -> '../../../src/infra/logger.ts'
test/unit/telegramListener.test.ts:38 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
test/unit/v3Abis.test.ts:12 '../../src/utils/logger.ts' -> '../../src/infra/logger.ts'
manual check: scripts/check-realpath-mocks.ts:796 holds "utils/logger" inside longer text; edit it by hand if it names a moved file
manual check: scripts/red-proof-conversions.ts:276 holds "utils/logger" inside longer text; edit it by hand if it names a moved file
manual check: scripts/red-proof-conversions.ts:277 holds "utils/logger" inside longer text; edit it by hand if it names a moved file
manual check: test/realpath/triage/fixtures/logLevelOrder.ts:47 holds "utils/logger" inside longer text; edit it by hand if it names a moved file
move-module: 140 references rewritten in 123 files (dry run; nothing written)
```

Both acceptance sites are in the list: `scripts/check-realpath-mocks.ts:164` and `test/realpath/harness/setup.ts:29`. Afterwards, `git status --porcelain -- src test scripts .planning/audit` was empty. Further dry runs (output not kept) covered other forms:
- `src/utils/exitManager.ts -> src/exit/exitManager.ts` rewrites `identity.test.ts:59`'s `` `../../../src/utils/exitManager.ts?realpath-second-copy` `` form with its query kept.
- `src/main.ts -> src/app/main.ts` rewrites the `start` script (`package.json:12 'src/main.ts' -> 'src/app/main.ts'`), `importProbe.ts:62`, and main.ts's own four relative imports. It also removes main.ts's `BUY.json` ledger row, because the file was added after the audit base.

## Files Created/Modified

- `scripts/check-restructure-commit.ts` - the judge. It covers the move, split, break-up and invariant-file rules, `--rev/--range/--plan/--phase/--repo`, and exports the git, resolver, reference and token helpers the codemod reuses.
- `scripts/move-module.ts` - the move codemod (`--dry-run`).
- `scripts/check-vi-mock-paths.ts` - `loadResolverOptions(root?)` and `resolveSpecifier(..., host?)`, with default behavior unchanged.

## Decisions Made

- **Resolution against the commit's tree.** The judge resolves every literal against the parent's and the commit's own git trees, using `TreeResolver`, a `ts.ModuleResolutionHost` over `git ls-tree`. It never uses the working tree.
  - Without this, `--phase 27` at a later wave would wrongly fail an early move whose targets later moved again.
  - The resolver is `resolveSpecifier` from check:vi-mock, so both use the same resolution.
  - Paths are case-sensitive, as on CI.
- **Split statement hashes use Task 1's normalization in full.** Every literal that names a file becomes that file. A literal in a specifier position that names a src module the commit changes, adds or deletes becomes one placeholder.
  - So a statement moved to a folder at another depth keeps its hash when its `import()` names an unchanged module.
  - The plan's placeholder-only wording would have failed that verbatim split.
- **`--plan`/`--phase` scope matching.** The scope must be exactly `(27-NN)` for `--plan` and start with `27-` for `--phase`. Commits are taken from the first such commit in HEAD's topological history onwards, with merges excluded.
- **Codemod style rules.**
  - `.js`, extensionless and folder-index specifier forms are kept, as are `./` on root-relative literals, quote characters and `?query`.
  - A form it cannot keep stops the run, so the literal is moved by hand.
  - A real run requires a clean working tree.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Extended the shared resolver in scripts/check-vi-mock-paths.ts (a file not listed in files_modified)**
- **Found during:** Task 1
- **Issue:** The plan needs two things the resolver did not offer: tsconfig read from `--repo`, and resolution "the same as check:vi-mock" against a historical commit's tree. `loadResolverOptions()` always read the real repository, and `resolveSpecifier` only ever looked at the working-tree filesystem.
- **Fix:** Added an optional `root` to `loadResolverOptions` and an optional `host` to `resolveSpecifier`. With a host, file existence comes only from the host and the `createRequire` step is skipped. Without one, behavior is unchanged.
- **Files modified:** scripts/check-vi-mock-paths.ts
- **Verification:** `npm run check:vi-mock` printed `654 mock calls checked in 628 files, 0 violations`, and typecheck was green.
- **Committed in:** c1dcaee3

**2. [Rule 2 - Missing critical] AC-7 stale-reference scan in the judge**
- **Found during:** Task 1
- **Issue:** The plan's move rule compares only the files a commit changes. An importer the commit forgot to update is unchanged, so the move would pass. AC-7 requires every importer and vi.mock specifier to be updated in the same commit.
- **Fix:** For move and split commits, `git grep` on the parent's tree looks for the deleted files' names. The shared reference finder then fails any unchanged file that still resolves to a deleted path.
- **Verification:** During development, a scratch move that left the test importer unchanged failed with `test/service.test.ts:2 still names src/utils/math.ts, which this commit deletes (AC-7)`.
- **Committed in:** c1dcaee3

**3. [Rule 2 - Missing critical] Break-up count closes the dropped-call bypass**
- **Found during:** Task 2
- **Issue:** The plan counts the function plus "every function newly added by the commit". A helper that holds code moved out of `f`, but whose call `f` dropped, then balances the count: after - before = 0 = added. The dropped awaits go unnoticed.
- **Fix:** The after-count covers the function plus the new helpers it reaches by calls (transitively). A new function that no broken-up function reaches fails the commit (D-04).
- **Verification:** demo-7a/demo-7b output above.
- **Committed in:** cae6d175

**4. [Rule 2 - Missing critical] Malformed or misplaced Break-up trailers fail**
- **Found during:** Task 2
- **Issue:** A mistyped trailer (for example `break-up:` or one without `#`) would silently skip the D-04 count.
- **Fix:** Any `break-up:`-shaped line that is not exact fails. So does a Break-up trailer on a move or split commit.
- **Committed in:** cae6d175

**5. [Rule 2 - Missing critical] Codemod lists text that embeds a moved path**
- **Found during:** Task 3 (cross-check of the logger dry run against `git grep`)
- **Issue:** Some literals carry a path inside longer text: the find/replace code strings in `scripts/red-proof-conversions.ts:276-277`, and `src('utils/logger')` inside a template in `scripts/check-realpath-mocks.ts:796`. These are not references the codemod can resolve safely, and they were silently left stale.
- **Fix:** Such text is printed as `manual check:` lines and never rewritten. The decision recorded above says those hand edits go in a follow-up commit.
- **Committed in:** c2e23bc3

**6. [Rule 1 - Bug] Extensionless segment runs were not references**
- **Found during:** Task 3 (same cross-check)
- **Issue:** `test/unit/realpathMockGate.test.ts:94` `path.join(REPO_ROOT, 'src', 'utils', 'logger')` names the logger by its stem. Neither the codemod nor the judge saw it.
- **Fix:** `resolveRun` also tries the code extensions when a run has none. The codemod keeps the stem form (`'src', 'infra', 'logger'`). The judge now treats such a run as a reference too, which makes it stricter.
- **Committed in:** c2e23bc3

---

**Total deviations:** 6 auto-fixed (1 blocking, 4 missing-critical, 1 bug).
**Impact on plan:** Each fix makes the judge stricter or the codemod safer. No scope was added beyond STRUCT-03 and STRUCT-06.

## Issues Encountered

- **demo-2 shim reason.** On the first run, demo-2 failed but did not name the shim: the shim check only looked at new paths that had paired with a deleted file, and in a shim commit nothing pairs. The check now covers every path the commit adds. The demo repository was rebuilt and every demo rerun once, so all demo output comes from the committed code.
- **Known limitations, for later plans to plan around.**
  - **Join/resolve runs in temporary folders.** A `path.join`/`resolve` literal run is treated as naming a repository file whenever the joined path exists, even when its first argument is a temporary folder. A move would therefore rewrite such a run. The dry run shows every such rewrite before anything is written.
  - **References built through helper functions.** References built from a base other than a file's own folder or the repository root, such as `SRC_DIR` joined with `'utils', 'x.ts'` or `src('utils/logger')`, are neither rewritten nor seen by the stale-reference scan. Text inside longer strings is flagged as a manual check; helper-built paths are not. typecheck, check:vi-mock and the tests remain the backstop.

## Known Stubs

None.

## User Setup Required

None. No external service configuration is required.

## Next Phase Readiness

- Every later move can be produced with `node scripts/move-module.ts <from> <to>` (dry run first) and judged with `node scripts/check-restructure-commit.ts --rev HEAD`. Splits and break-ups are judged the same way. The wave gate's `--phase 27` step now runs instead of printing "not yet present".
- 27-18 (D-14 init lines) must add `test/rails/initSetup.ts` in the same commit as the first `initForTest` import, or before it: the invariant rule resolves that import in the commit's own tree.

## Self-Check: PASSED

- FOUND: scripts/check-restructure-commit.ts
- FOUND: scripts/move-module.ts
- FOUND: c1dcaee3, cae6d175, c2e23bc3 (ancestors of HEAD)
- No permanent test of either tool: `git ls-files test/unit/restructureCommitGate.test.ts test/unit/moveModuleCodemod.test.ts` prints nothing.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-16*
