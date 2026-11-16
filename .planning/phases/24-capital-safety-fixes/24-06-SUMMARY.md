---
phase: 24-capital-safety-fixes
plan: 06
subsystem: boot, crash containment, process exclusion, database probe and ownership
tags: [startMultiChainBot, unhandledRejection, runMain, staticNetwork, processLock, ProgramData, dbPath, csb-db-probe, db_meta, schema-v8, R9, fixedBug, revert-proof]

requires:
  - phase: 24-05
    provides: "rebuilt nonce lock (assertNonceLockBounds at boot), RPC_TIMEOUT_MS on every provider (buildHttpProvider), the wave-0 gate at 4011517"
  - phase: 24-03
    provides: "AUD-DB-015 confirmed on the real path, so D-08 applies"
  - phase: 24-02
    provides: "fixedBug, set-triage --phase 24, check-knownbug-flips, revert-proof (default and --pinned), check-real-db-migration (R9), wave-gate.sh, 24-BASELINE.json"
provides:
  - "boot order: the exit-monitor resume is awaited before the anti-rug resume; the watchdog is installed before any monitor (AUD-BUY-038, AUD-EXIT-019)"
  - "HTTP providers with a static network; checkRpcChainId reads eth_chainId (AUD-TX-028)"
  - "per-site containment of every un-awaited async entry point (contain/escalate), a 400 for a malformed upgrade Host (AUD-BUY-005, AUD-API-008)"
  - "D-01 backstop: one shared shutdown state, beginControlledShutdown, registerShutdownDrain, the unhandledRejection handler installed by identity at the start of startMultiChainBot; runMain observes the start (observeStart, escalateStartupFailure)"
  - "machine-wide process lock keyed by wallet with a fail-closed permission message (AUD-TX-026)"
  - "database probe copy beside the database with an owner-aware leftover sweep (AUD-DB-025)"
  - "schema version 8: db_meta owner_wallet; claimOrCheckDbOwner at boot before preflight; DB_REFUSED_OTHER_WALLET (AUD-DB-015, D-08); r9/schema-v8.json"
affects: [24-07, 24-08, 24-09, 24-10, 24-12, 24-13, 24-14, 24-17, 24-19, 24-21, 29]

actuals:
  tokens: 761105    # chars/4 over git diff c8020b8..4d6c277 (82 files; most of it the 20 golden masters re-recorded in Task 3)
  tasks: 10
  commits: 20
plan_head_before: c8020b89fb1a2db45f7692fa9f8f6c51cfac46f8
plan_head_after: 4d6c277aa45d48ab1e8173f141b50e419abc9f62

tech-stack:
  added: []
  patterns:
    - "contain(p, ctx, op, what, fields): every un-awaited async entry point escalates its own rejection (log with a dotted op and one alert)"
    - "one shared shutdown state for signals and the rejection handler; a resource registry the boot fills step by step; stages not yet created are skipped and logged"
    - "process-wide handlers installed by identity check; every in-process boot restores the listener list to its snapshot"
    - "constants-only machine-wide paths for process exclusion (no env, home folder or user name)"
    - "pid-named probe folders swept only when the owner is gone or the folder is stale"
    - "a boot-step entry point landed first as a behavior-neutral refactor so the converted test imports it at the fix's parent (section 3 step 3)"

key-files:
  created:
    - test/realpath/triage/AUD-TX-026.test.ts
    - test/realpath/triage/AUD-DB-025.test.ts
    - test/realpath/triage/fixtures/processLockChild.ts
    - test/realpath/triage/fixtures/dbProbeChild.ts
    - test/realpath/triage/fixtures/AUD-DB-015-bootChild.ts
    - test/realpath/globalRejection.test.ts
    - test/realpath/fixtures/globalRejectionChild.ts
    - test/integration/mainStartup.test.ts
    - test/integration/fixtures/startupFailureChild.ts
    - test/realpath/migrations/fixtures/schema-v8.json
    - .planning/phases/24-capital-safety-fixes/r9/schema-v8.json
  modified:
    - src/bot.ts
    - src/main.ts
    - src/utils/provider.ts
    - src/chainRegistry.ts
    - src/preflight.ts
    - scripts/preflight.ts
    - src/api/ws/handler.ts
    - src/utils/processLock.ts
    - src/utils/dbPath.ts
    - src/utils/dbSchema.ts
    - src/utils/db.ts
    - scripts/check-real-db-migration.ts
    - scripts/red-proof-conversions.ts
    - scripts/revert-proof.ts
    - test/realpath/ordering/boot.test.ts
    - test/realpath/harness/setup.ts
    - test/integration/processLock.test.ts
    - test/integration/dbGuards.test.ts
    - test/realpath/migrations/migrations.golden.test.ts
    - test/realpath/recordings/ (20 golden masters, Task 3)

key-decisions:
  - "AUD-TX-026 (D-07): defaultLockDir() is a frozen per-platform constant (Windows C:\\ProgramData\\crypto-snipe-bot\\locks, Linux /run/lock/crypto-snipe-bot, macOS /Users/Shared/crypto-snipe-bot/locks); an undefined platform refuses PROCESS_LOCK_MECHANISM; folders the bot creates on Linux/macOS get mode 1777 so another account can lock its own wallet but not write or remove this one's file; EACCES/EPERM/SQLITE_READONLY/SQLITE_CANTOPEN name 'belongs to another OS user'"
  - "AUD-TX-026 cross-account case: the lock file is made unwritable with fs.chmodSync(0o444) (the Windows read-only attribute), not icacls /deny: icacls needs child_process, which the 22-11 spawn gate allows in test/ only through the railed spawner for Node children, and changing its allow list is a rail change"
  - "AUD-DB-025 (D-51): the probe sweep removes a .csb-db-probe-<pid>-* folder only when its pid is not running (ESRCH; EPERM counts as alive) or it is older than 10 minutes; this process's own folders are left to the age rule (a worker thread of the same pid could be probing)"
  - "AUD-DB-015 (D-08): schema 8 db_meta(owner_wallet COLLATE NOCASE), one unclaimed row; claimOrCheckDbOwner claims in a BEGIN IMMEDIATE transaction with UPDATE ... WHERE owner_wallet IS NULL (two simultaneous starts cannot both claim), refuses DB_REFUSED_OTHER_WALLET naming both, fails closed on a missing row or malformed wallet, checkpoints a claim; startMultiChainBot runs it right after the chain registry, before preflight and any resume"
  - "R9_ASSERTIONS entries receive the pre-migration table facts; R9_ASSERTIONS[8] checks 'no other table changed' only when 8 is the last step run, so the multi-step final R9 (24-21) leaves later steps' changes to their own entries"

patterns-established:
  - "Probe and lock folders carry their owner pid in the name; a sweep never removes a live owner's folder"
  - "A boot refusal is proven by the real startMultiChainBot in a railed child, with zero network use asserted from its ledger"

requirements-completed: [CAP-05, CAP-18, CAP-17]

coverage:
  - id: D1
    description: "AUD-BUY-038: the boot awaits the exit-monitor resume before the anti-rug resume; a failed exit resume is escalated and the anti-rug resume still runs"
    requirement: CAP-05
    verification:
      - kind: e2e
        ref: "test/realpath/ordering/boot.test.ts#antirug-resume-before-exit-rearmed (fixedBug); revert-proof AUD-BUY-038 PROOF PASS + VALID provedAt 9997aee"
        status: pass
    human_judgment: false
  - id: D2
    description: "AUD-EXIT-019: the exit-worker watchdog is installed before any exit monitor"
    requirement: CAP-05
    verification:
      - kind: e2e
        ref: "test/realpath/ordering/boot.test.ts#watchdog-after-resume (fixedBug); revert-proof AUD-EXIT-019 PASS + VALID provedAt c60fab5"
        status: pass
    human_judgment: false
  - id: D3
    description: "AUD-TX-028: static-network HTTP providers; a wrong-chain RPC still fails the preflight chain-ID check"
    requirement: CAP-05
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-TX-028.test.ts#stalled-call-stalls-antirug-evaluation (fixedBug) + plain wrong-chain case; revert-proof PASS + VALID provedAt b83a6c1"
        status: pass
    human_judgment: false
  - id: D4
    description: "AUD-BUY-005 and AUD-API-008: per-site containment; a malformed upgrade Host is answered 400 and closed, no socket leak; both proven with no unhandledRejection listener at the trigger (AC-19)"
    requirement: CAP-05
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-BUY-005.test.ts (2 claims), test/realpath/triage/AUD-API-008.test.ts; proofs PASS + VALID provedAt c0369a9 and dc5b264"
        status: pass
    human_judgment: false
  - id: D5
    description: "D-01 backstop: global rejection handler (one alert, one controlled shutdown, AC-20) and runMain's startup escalation"
    requirement: CAP-05
    verification:
      - kind: e2e
        ref: "test/realpath/globalRejection.test.ts (4 cases); test/integration/mainStartup.test.ts (3 cases); pinned proofs 090b5bb and de3e87a PASS + VALID"
        status: pass
    human_judgment: false
  - id: D6
    description: "AUD-TX-026: one machine-wide lock keyed by wallet; a second process is refused whatever its user, home or folder; a killed holder's file is reacquired; another account's file fails closed"
    requirement: CAP-18
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-TX-026.test.ts (3 claims + 3 plain cases); test/integration/processLock.test.ts AC-23d; revert-proof AUD-TX-026 PASS + VALID provedAt 3599c0b"
        status: pass
    human_judgment: false
  - id: D7
    description: "AUD-DB-025: no probe copy is ever left in the OS temp folder; leftovers beside the database are swept; a live probe survives another process's sweep"
    requirement: CAP-18
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-DB-025.test.ts (3 claims + live-probe case); revert-proof AUD-DB-025 PASS + VALID provedAt c3b4801; full railed run left no csb-db-probe folder"
        status: pass
    human_judgment: false
  - id: D8
    description: "AUD-DB-015 (D-08): the database records its owner wallet; a bot on another wallet refuses to start; schema 8 proven on a real-DB copy (R9)"
    requirement: CAP-17
    verification:
      - kind: e2e
        ref: "test/realpath/triage/AUD-DB-015.test.ts (claim + real-boot refusal case); revert-proof AUD-DB-015 PASS + VALID provedAt c0fb39e; r9/schema-v8.json pass"
        status: pass
    human_judgment: false

duration: 2h57m (wall, both agents: 02:48Z to 05:45Z)
completed: 2026-11-16
status: complete
---

# Phase 24 Plan 06: Boot, containment, process exclusion, DB probe and DB owner Summary

**Eight findings fixed and each proven at its own commit (boot order, watchdog, static-network providers, per-site containment, the upgrade Host crash, the machine-wide wallet lock, the probe copy beside the database, and the schema-8 database owner check), plus the D-01 backstop (global rejection handler with one controlled shutdown, and runMain's startup escalation) with both containment commits proven pinned.**

## Performance

- **Duration:** 2h57m wall (agent 1 02:48Z-04:34Z, Tasks 1-7; agent 2 04:40Z-05:45Z, Tasks 8-10 and the close)
- **Started:** 2026-11-16T02:48:20Z
- **Completed:** 2026-11-16T05:45:14Z
- **Tasks:** 10 of 10
- **Files modified:** 82 (git diff c8020b8..4d6c277; 20 of them golden masters re-recorded in Task 3)
- **Commits:** 20 (measured: git rev-list --count c8020b8..4d6c277)

## Accomplishments

- A boot that resumes positions now finishes every exit monitor before anti-rug starts, and no exit (resumed or new) can run before the watchdog bounds it.
- One stalled RPC call no longer stalls every call of a chain (no shared eth_chainId probe), and the preflight chain-ID check still reads the real chain ID.
- One escaped rejection or one malformed request no longer kills the bot: every un-awaited entry point contains its own failure, and a process-level backstop alerts "positions UNMONITORED" and shuts down once, in order, if anything still escapes.
- A second bot for the same wallet is refused whatever OS user, HOME, USERPROFILE or working directory it starts from.
- No copy of the trade history is left in the OS temp folder, whatever happens to the probe.
- A bot started with another wallet refuses a database that belongs to a different wallet, before it can mark that wallet's positions failed.

## Task Commits

| # | SHA | Type | Task | Finding / ruling |
|---|-----|------|------|------------------|
| 1 | 9997aee | behavior | 1 | AUD-BUY-038 (D-52) `Fixes:` |
| 2 | c60fab5 | behavior | 2 | AUD-EXIT-019 (OD-38, D-33) `Fixes:` |
| 3 | b83a6c1 | behavior | 3 | AUD-TX-028 (D-52) `Fixes:` |
| 4 | e99b6d1 | test | 4 | AUD-BUY-005 trigger re-targeted (database fault), knownBug still reproducing |
| 5 | c0369a9 | behavior | 4 | AUD-BUY-005 (OD-6, D-01) `Fixes:` |
| 6 | dc5b264 | behavior | 5 | AUD-API-008 (D-52) `Fixes:` |
| 7 | 090b5bb | behavior | 6 | D-01 global handler, containment, `Pinned-by: test/realpath/globalRejection.test.ts` |
| 8 | de3e87a | behavior | 7 | D-01 startup escalation, containment, `Pinned-by: test/integration/mainStartup.test.ts` |
| 9 | 9e04337 | chore | deviation | revert-proof runs each test file in its own Vitest project |
| 10 | 372a868 | docs | deviation | ledger re-audit row for src/main.ts |
| 11 | d7b2ed7 | test | 8 | AUD-TX-026 RED (register confirmed) |
| 12 | 3599c0b | behavior | 8 | AUD-TX-026 (OD-71, D-07) `Fixes:` |
| 13 | 34ad655 | docs | 8 | ledger re-audit rows (processLock.ts, processLock.test.ts, lockHolder.ts) |
| 14 | 5830a65 | test | 9 | AUD-DB-025 RED (register confirmed) |
| 15 | c3b4801 | behavior | 9 | AUD-DB-025 (OD-73, D-51) `Fixes:` |
| 16 | c9a9ca6 | docs | 9 | ledger re-audit rows (dbPath.ts, dbGuards.test.ts) |
| 17 | da1309d | refactor | 10 | claimOrCheckDbOwner entry point, today's behavior (section 3 step 3) |
| 18 | c0fb39e | behavior | 10 | AUD-DB-015 (OD-59, D-08) `Fixes:`, schema version 8 |
| 19 | a0145ba | docs | 10 | R9 schema v8 report |
| 20 | 4d6c277 | docs | 10 | ledger re-audit rows (dbSchema.ts, dbGuards.test.ts, dbInit.test.ts) |

**Plan metadata:** the SUMMARY commit and `docs(24-06): record plan progress and decisions in STATE and ROADMAP` follow.

## Findings fixed and their proofs

Every proof was run once by its author, right after the finding's last fix commit, into the orchestrator's scratchpad (`scratchpad/proofs/<ID>.json`, not committed: the orchestrator commits them under the D-61 ruling). Every record also printed `PROOF VALID` under `revert-proof.ts --validate`.

| Finding | Fix commit (provedAt) | RED x2 (labelled claims) | GREEN x2 |
|---------|-----------------------|---------------------------|----------|
| AUD-BUY-038 | 9997aee | antirug-resume-before-exit-rearmed | pass |
| AUD-EXIT-019 | c60fab5 | watchdog-after-resume | pass |
| AUD-TX-028 | b83a6c1 | stalled-call-stalls-antirug-evaluation | pass |
| AUD-BUY-005 | c0369a9 | v3-listener-unhandled-rejection-exits, v2-listener-unhandled-rejection-exits | pass |
| AUD-API-008 | dc5b264 | malformed-host-upgrade-exits | pass |
| AUD-TX-026 | 3599c0b | lock-dir-follows-user-env, second-process-not-refused, killed-holder-lock-reacquired | 3/3 twice |
| AUD-DB-025 | c3b4801 | probe-copy-in-os-temp, probe-copy-beside-database, restart-sweeps-leftover-probe | 3/3 twice |
| AUD-DB-015 | c0fb39e | other-wallet-positions-marked-failed | 1/1 twice |
| pinned 090b5bb (D-01 handler) | 090b5bb | globalRejection.test.ts RED with the commit reversed | pass |
| pinned de3e87a (D-01 startup) | de3e87a | mainStartup.test.ts RED with the commit reversed | pass |

Every finding was registered `fixed` (proof path `proofs/wave-A/<ID>.json`) inside its own last fix commit; the RED tests of AUD-TX-026 and AUD-DB-025 were registered `confirmed` in their test commits. The flip gate printed `FLIPS OK named=<ID> flipped=` at each fix commit (no unnamed flip anywhere) and `FLIPS OK named= flipped=` at 090b5bb and de3e87a; under the operator's 2026-11-16 ruling, Tasks 8-10 ran one full flip-gate run each, after their fix commit.

## D-08 applied

AUD-DB-015 was confirmed by 24-03 (two OS processes on one temp-file database), so OD-59's ruling applied: schema version 8 with the owner record, the boot-time claim and refusal, the golden fixture and `R9_ASSERTIONS[8]` in the fix commit, and R9 right after it. D-08 is one-way (ruled by OD-59; no new checkpoint).

**R9 schema v8** (`r9/schema-v8.json`, a0145ba): run under `verify-prod-untouched --manifest C:/Users/jackc/crypto-snipe-bot-backups/2026-11-14/MANIFEST.json` (run vpu-20261116T053153-19792-aa2fdd): pass, schema 7 to 8 on a copy of the verified baseline backup built outside `data/`, 7 tables, row counts equal, every pre-existing table's content hash unchanged (db_meta new, one unclaimed row), risk facts equal, kill switch unchanged, second migration unchanged, `R9_ASSERTIONS[8]` ran with no failure, the version 7 build refuses the copy (`DB_REFUSED_NEWER_SCHEMA`), trades rows with no dex_name 0, open positions 0, work folder removed; verdict untouched, manifest equal. `r9/schema-v7.json` is byte-identical to 24-02's commit. The live database stays at schema 7 (AC-74). No R9 notice applies (the tier-storage and D-37 notices belong to 24-17; 0 rows without dex_name).

## Containment sites (AUD-BUY-005, c0369a9)

Old lines at 23a6461, then today's site:
- :1542 V3 WS listener -> `handleNewV3PoolForChain` (`dex.v3.pool-handler-failed`)
- :1583 V2 WS listener -> `handleNewPairForChain` (`dex.v2.pair-handler-failed`)
- :1644 V2 HTTP poll dispatch (`dex.v2.pair-handler-failed`); :1669 V3 HTTP poll dispatch (`dex.v3.pool-handler-failed`)
- :1531 un-awaited `startHttpPollingListener` (`dex.http-poller.start-failed`)
- :1552-1576 and :1593-1618 async V3/V2 WS close handlers, every registration through `onWsCloseV3` / `onWsClose` (`dex.ws.reconnect-failed`)
- :1740-1749 MEV health `setInterval` and :1774-1794 wallet-balance `setInterval`, per-chain try/catch (`mev.health-check.failed`, `wallet.mid-run-check.failed`)
- :1083 and :1188-1190 are covered by the listener and poll containment; :2360 (the entry) is now `src/main.ts` (Task 7)
- Siblings checked: `resumeMultiChainMonitoring` (awaited, Task 1), the Telegram disconnect (`.catch`), the detector's anti-rug HTTP poller, the api/server.ts broadcast interval, exitEngine.ts's two poll loops (all already in try/catch).
- `contain(p, ctx, op, what, fields)` escalates on rejection (error log with the op, one alert naming the chain and what stopped); a failing escalation goes to stderr. RED on the pre-fix bot.ts: both labels fail with `{ outcome: 'process-exited' }`.

## Boot steps and what the shutdown can clean up at each (Task 6, D-01)

`createBootShutdown` -> `buildChainRegistry` -> `assertNonceLockBounds` -> database owner step (Task 10, before preflight) -> preflight [stop check] -> `installExitWatchdog` -> per chain: `createChainContext` (contexts registered; WS provider) [stop check], MEV health check, DEX listeners -> periodic MEV and wallet intervals [stop check before] -> exit-monitor resume [stop check before and after] -> anti-rug resume [stop check after] -> `startApiServer` (registered) [stop check] -> `startTelegramListener` (registered) [stop check] -> `initMultiChainShutdownHandler` (signals). Before the first context only exit timers (none) and the database can be cleaned; after a context also its WS provider; after the API server also the server; after Telegram also its client.

## RED runs and named-mutation REDs (plain cases)

- **Task 1 / 2 / 3 / 4 / 5:** each claim fails on its labelled assertion on the pre-fix code (agent 1). Task 3 plain case "wrong-chain RPC still fails the preflight chain-ID check" goes RED under the named mutation "checkRpcChainId reads getNetwork()". Task 5 leak guard goes RED under "the 400 path answers but does not destroy the socket".
- **Task 6:** globalRejection.test.ts against the pre-handler bot.ts: all four fail; one, two and during-resume die on Node's crash (EXIT_STATE code 1, dbOpen true, wsDestroyed false, no alert); signal-then-rejection fails `bot.registerShutdownDrain is not a function`.
- **Task 7:** mainStartup.test.ts against the previous runMain: all three die with Node's crash report (exit 1, none of our line).
- **Task 8:** against the pre-fix processLock.ts the three claims fail on their labels (`{ changedBy: [ 'home' ] }`, `{ bAcquired: true, bRefusedWith: null }`, a different lockPath). Named mutations: "defaultLockDir reads os.homedir()" -> cross-account (1) fails `expected [ 'defaultLockDir: os.homedir' ] to deeply equal []`; "permission errors are not mapped" -> cross-account (2) fails `to contain 'belongs to another OS user'`.
- **Task 9:** against the pre-fix dbPath.ts the three claims fail on their labels (`copyInOsTemp: true`, `probeFilesInOsTemp: 1`). Named mutation "the sweep drops the owner check" -> the live-probe case fails `expected [] to deeply equal [ '.csb-db-probe-1780-zaFf0d' ]` (the live folder was swept).
- **Task 10:** at the refactor stub (the fix's parent) the claim fails on its label (`walletAPositionStillOpen: false`). Named mutation "the boot skips the owner check" -> the real-boot case fails (the child exits 1: the boot went on past the owner step).

## Red-proof rows and groups

- Rows updated with the same mutation (agent 1): `boot-resume-order` (Task 1, full `await ...` statements), `main-starts-before-lock` (Task 7, the lock line and the `observeStart` line). `red-proof-conversions.ts --check-manifest`: MANIFEST-OK rows 36 files 11 guards 1 at every commit since.
- Groups re-run because their guarded test files changed in this plan (foreground, clean tree): **sigint** RED-OK sigint-not-registered, sigterm-not-registered, grace-knob-ignored, second-signal-no-force (Test 2 and Test 4); **cli-lock** RED-OK lock-import-pause, lock-import-resume, lock-import-preflight-cli, lock-import-preflight-src, lock-import-main; **cli-entry** (agent 1) RED-OK main-starts-before-lock :: test/unit/mainEntry.test.ts :: SAFE-04 boot entry > (1) starts the bot exactly once, only after the lock is held; **red-proof-bot-wiring.ts** RED-OK boot-resume-order (Test 26) and 6 more, `RED-PROOF-BOT-WIRING-OK mutants 7 control 10 passed`.

## In-process boots and the unhandledRejection listener list (Task 6)

Restored to the pre-boot snapshot and asserted in: test/realpath/harness/setup.ts (beforeEach snapshot, removal and comparison first in afterEach), test/unit/bot/twoStageSigint.test.ts Test 4 (also asserts exactly one added), test/integration/anti-rug/botWiring.test.ts Test 26, test/integration/midRunWalletCheck.test.ts, pauseFlow.test.ts and preflightInvocation.test.ts (file-level hooks). test/fork/exitStatePersistence.fork.test.ts names startMultiChainBot only in a comment (unchanged).

## Process lock folder ACL (Task 8, the condition cross-account (2) relies on)

`icacls C:\ProgramData\crypto-snipe-bot\locks` (created by this account's test children):
```
NT AUTHORITY\SYSTEM:(I)(OI)(CI)(F)
BUILTIN\Administrators:(I)(OI)(CI)(F)
JACKSLAPTOP\jackc:(I)(F)
CREATOR OWNER:(I)(OI)(CI)(IO)(F)
BUILTIN\Users:(I)(OI)(CI)(RX)
BUILTIN\Users:(I)(CI)(WD,AD,WEA,WA)
```
A file created there gets `SYSTEM (F)`, `Administrators (F)`, its creator `(F)` and `BUILTIN\Users:(I)(RX)`: every user may create files in the folder (WD, AD), and another user can only read the creator's lock file, so its SQLite open falls back to read-only and the first write fails (`SQLITE_READONLY`), which the fix refuses as PROCESS_LOCK_MECHANISM with "belongs to another OS user". No test-wallet lock file remains in the folder after the test files ran (checked after each run).

## Decisions Made

See `key-decisions` above. Each is a choice inside the ruled option (D-07, D-51, D-08), not an alternative to it: the lock folder constants are 24-FIX-PROTOCOL.md section 11's; the 1777 mode only lets other accounts lock their own wallets; the probe sweep follows the plan's owner/age rule, keeping this process's own folders for the age rule; the owner claim is race-safe and fails closed.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] revert-proof selected only the realpath project** (agent 1)
- **Found during:** Task 7. **Issue:** the plan's pinned proof of de3e87a (Pinned-by an integration test) "ran no test". **Fix:** scripts/revert-proof.ts runs each test file in its own Vitest project (projectsOf); self-test 31/31. **Commit:** 9e04337.

**2. [Rule 3 - Blocking] ledger re-audit rows after each change to a post-base file**
- **Found during:** Tasks 7-10. **Issue:** `check.ts --stage phase24` FAILs until a changed post-base ledger file's audit reaches its last-change SHA. **Fix:** a reviewed re_audit row per changed file, after each finding's last fix commit (372a868, 34ad655, c9a9ca6, 4d6c277). **Verification:** phase24 --through-wave 0, triage, partial and consolidation PASS after each.

**3. [Rule 1 - Bug] Task 3 test timing the old network check had shaped** (agent 1)
- recordingsGuard AC-23 (the buy row now shares the inclusion's fake-clock time) and the AUD-TX-031 reorged-partial-sell setup (`MEV_BUY_TARGET_BLOCKS` 4; claim, correct and actual unchanged), in the fix commit b83a6c1.

**4. AUD-EXIT-019's claim lives in a new third boot test** (agent 1): one claim per test; the resume boot test already holds AUD-BUY-038's.

**5. The rejection handler waits for its own alert** (agent 1): bounded at 0.75 x grace before closing the database and exiting (D-ALERTS), passed as pending work, not a registered drain, so "nothing registers a drain yet" stays true.

**6. [Rule 3 - Blocking] AUD-TX-026's unwritable-file case uses fs.chmodSync(0o444), not icacls /deny**
- **Found during:** Task 8. **Issue:** icacls needs child_process, which test/unit/rails/spawnSites.test.ts (the 22-11 spawn gate) forbids in every test file except the railed spawner; widening its allow list is a rail change (a STOP). **Fix:** the read-only attribute (Windows) or mode bits (POSIX) make the file unwritable for this account, which is what another account's file is; the folder ACL was recorded with icacls from my shell instead (above). **Commit:** 3599c0b.

**7. [Rule 3 - Blocking] AUD-TX-026's static case finds the lock module by its export**
- **Issue:** the AC-37 source-text gate (test/unit/sourceTextGate.test.ts) forbids reading src/utils/processLock.ts by name. **Fix:** `moduleExporting(loadRepoModules(['src']), 'defaultLockDir')` from test/helpers/sourceGraph.ts (the sanctioned path-agnostic walk). **Commit:** 3599c0b.

**8. AC-23d's "not under home" assertion scans the whole home folder**: the plan's verify forbids the per-user path literal in processLock.test.ts; a recursive search for the wallet's lock file anywhere under the child's home is stricter than checking the two old folders.

**9. AUD-DB-025's throw and hang modes use no seam in src/**: the plan suggested a parameter of an exported test entry. Throw mode probes a file whose header says WAL mode with page size 7 (a real read fault before and after the fix); hang mode wraps the child's own fs module object's copyFileSync (the real copy, then a block until killed). Nothing in src/ changed for the test.

**10. [Rule 2 - Missing critical] dbGuards.test.ts WR-04 made stricter and self-cleaning** (the 24-05 hand-off): it forced one leftover copy per full run into the OS temp folder and never removed it; it now asserts the leftover is beside the database, that the OS temp folder gained no csb-db-probe entry, and removes its folder. **Commit:** c3b4801.

**11. AUD-DB-015: both wallets go through the boot step, and the step landed first as a refactor**
- **Issue:** the claim test's child resumes as wallet B by calling resumeMultiChainMonitoring directly (the rails pin PRIVATE_KEY to wallet A's sentinel, so it cannot run startMultiChainBot as B), and the parent's wallet A never runs startMultiChainBot either, so a check only in startMultiChainBot is off the test's path. **Fix:** the boot step is the exported `claimOrCheckDbOwner`, landed first as `refactor(24-06)` da1309d with today's behavior (section 3 step 3, Pitfall 6); the converted test runs it for A before its snipe and for B before its resume (and awaits the resume, async since Task 1); a new plain case proves the real startMultiChainBot refuses (railed child, no network). **Commit:** da1309d, c0fb39e.

**12. [Rule 3 - Blocking] five in-process boot tests' db mocks gained claimOrCheckDbOwner** (midRunWalletCheck, pauseFlow x2, preflightInvocation, botWiring, twoStageSigint), and their getWallet mocks became plain functions returning an address: vitest.config's mockReset wipes a vi.fn return value after the first test, and the boot now reads the signing wallet's address. No assertion of these tests changed. **Commit:** c0fb39e.

**13. R9_ASSERTIONS signature**: entries receive the pre-migration table facts as a third argument (the only way to check "no other table changed"); the self-test gained a live-entry case (8/8). **Commit:** c0fb39e.

**14. Operator-rule slips (no effect):** agent 1 ran one string-edit `node -e` without the Node 22 PATH export (it threw before writing; redone with the Edit tool); agent 2 ran one `node -e` that tried to read a deleted temp report without the export (it changed nothing). Every test and tool command used Node 22.16.0.

---

**Total deviations:** 14 (Rule 1: 1, Rule 2: 1, Rule 3: 6, recorded facts and choices: 6). **Impact:** each keeps a ruling's text, a rail or a proof valid; no scope beyond the plan's findings.

## Severity changes and new registrations

None. No finding was regraded, no new finding was found or registered, and no knownBug of a finding outside this plan flipped.

## Issues Encountered

- The end-of-plan gate run was moved to the background by the harness after 180 s; I waited for its log to show `GATE_FAIL=` without starting other work, and it completed with GATE_FAIL=0.
- Warning and error lines this plan's tests produce are forced on purpose: the containment escalations of the crash tests, `api.ws.upgrade-rejected`, the controlled shutdowns, the lock refusals (PROCESS_LOCK_HELD / PROCESS_LOCK_MECHANISM), the probe's forced read fault, `db.owner.refused`. 0 unhandled errors in the full run.
- The flip gate prints `[recordings] VITEST_CSB_UPDATE_RECORDINGS is set but is not a live update token`: recordingsGuard.test.ts's WR-36 cases set a dead switch value on purpose (24-05 SUMMARY); expected, not caused by this plan.
- **csb-db-probe leftovers (AUD-DB-025):** the full railed run at 4d6c277 left none (103 csb-db-probe-* folders in the OS temp folder before it, 103 after; every earlier full run added one through dbGuards WR-04). The 103 earlier leftovers (2026-11-09 onwards, copies of test databases from railed runs; 24-02 checked they are not copies of the real database) still exist: the fix sweeps beside each database, not the OS temp folder, so it does not remove them, and I did not delete them. They can be removed by hand; nothing reads them.

## Gates run (Node 22.16.0)

- **End-of-plan full railed run** (`gate/wave-gate.sh 0` into scratchpad/gate-24-06-end, HEAD 4d6c277): **GATE_FAIL=0**. tsc x3 clean (tsconfig.json, tsconfig.bot.json, dashboard/tsconfig.json); full railed suite under verify-prod-untouched --manifest: **249 files, 1845/1845 passed, 0 failed, 0 skipped** (unit 1108, integration 267, realpath 470), wall 239 s, **verdict untouched, manifest equal, ledger ok, run vpu-20261116T053515-16344-c75eda, nonLoopbackAllowed 0, telegramAllowed 0**; check-recordings-compared ok; check-realpath-mocks and check-vi-mock-paths 0 violations; census 24 sites (10 locked, 13 unlocked, 0 unknown, 1 dead), floor 24, 0 problems; MANIFEST-OK; check:commits PASS; check.ts triage PASS; phase24 --through-wave 0 PASS (pending 110); src/scripts/dashboard clean. Every commit after it is docs-only.
- **Flip gate:** one full realpath run per task for Tasks 8, 9, 10: `FLIPS OK named=AUD-TX-026 flipped=`, `FLIPS OK named=AUD-DB-025 flipped=`, `FLIPS OK named=AUD-DB-015 flipped=` (each: realpath child exit 0, verdict untouched, ledger ok).
- **AC-10 repeatability:** the 12 new or converted test files (realpath: AUD-TX-026, AUD-DB-025, AUD-DB-015, AUD-TX-028, AUD-BUY-005, AUD-API-008, ordering/boot, globalRejection, migrations golden; integration: mainStartup, processLock, dbGuards) ran three times with the JSON reporter: 73 tests each run, all passed, 13 fixedBug and 0 knownBug records, identical digest b6df8dce98dcd670 all three times.
- **Timing:** no test of this plan uses more than half its limit in the full run. The plan's new tests carry their own limits (120 s, or 60 s for two): AUD-TX-026 at most 6.5 s, AUD-DB-025 at most 9.2 s, AUD-DB-015 7.6 s and 6.1 s, globalRejection at most 8.8 s, AUD-BUY-005 at most 17.7 s; mainStartup at most 1.7 s against the 15 s default; processLock AC-23d 37.0 s against its 300 s.
- R9 self-test 8/8; check-real-db-migration R9 pass (above). check.ts triage, partial and consolidation PASS at HEAD.

## Hand-offs

- **For 24-07:** startMultiChainBot's order is now registry -> nonce bounds -> owner step -> preflight -> watchdog -> contexts and listeners -> intervals -> exit resume (awaited) -> anti-rug resume -> API -> Telegram -> signals, with a stop check between steps; the WebSocket owner slots into the per-chain step. Every in-process boot must restore the unhandledRejection listener list (harness setup does it for realpath).
- **For 24-08 (wave A gate):** re-run the eight proofs above and the two pinned proofs (090b5bb, de3e87a) from a clean checkout; AUD-TX-026 and AUD-DB-025's children need no chain; AUD-TX-026 writes into C:\ProgramData\crypto-snipe-bot\locks and deletes its per-run lock files.
- **For 24-09 / 24-10 / 24-17 / 24-19 (later schema steps):** CURRENT_SCHEMA_VERSION is 8; the next step is 9; regenerate the golden recording as schema-v<N>.json (schema-v8.json stays), and add the step's R9_ASSERTIONS entry, which now receives (db, pre, preTables). R9_ASSERTIONS[8]'s "no other table changed" check runs only when 8 is the last step.
- **For 24-14:** the probe folder now lives beside the database (inside data/ for the live database during a real preflight, removed in finally; a leftover would show in verify-prod-untouched's listing); the owner step is a write at boot (a real start claims an unclaimed database), not at preflight.
- **For 24-21:** the final R9 from schema 7 runs R9_ASSERTIONS[8] with its table-hash check skipped (8 is not the last step).
- **For the operator:** the old per-user lock files under %LOCALAPPDATA%\crypto-snipe-bot\locks are unused and harmless. A real start on the live database (after Phase 24) claims it for the configured wallet on its first start.

## STATE.md lines this plan changes

- Blockers/Concerns "Phase 24 item (found by the 22 security audit after the seal)": AUD-DB-025 is now fixed (c3b4801, proof provedAt c3b4801), so the line says so; the rest of the line is kept.
- No Operating Notes line states a fact this plan changes (the deliberate-buy rule waits for AUD-BUY-001 and AUD-ANTIRUG-025). Decisions and metrics are added through the state tools.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

Ready for 24-07 (WebSocket owner). Wave A continues with 24-07; 24-08 gates it. No blocker.

---
*Phase: 24-capital-safety-fixes*
*Completed: 2026-11-16*

## Self-Check: PASSED

- Created files present: test/realpath/triage/AUD-TX-026.test.ts, AUD-DB-025.test.ts, fixtures/processLockChild.ts, fixtures/dbProbeChild.ts, fixtures/AUD-DB-015-bootChild.ts, test/realpath/migrations/fixtures/schema-v8.json, .planning/phases/24-capital-safety-fixes/r9/schema-v8.json (and agent 1's globalRejection.test.ts, fixtures/globalRejectionChild.ts, test/integration/mainStartup.test.ts, fixtures/startupFailureChild.ts).
- All 20 commits are ancestors of HEAD 4d6c277 (git log c8020b8..HEAD).
- Acceptance criteria of Tasks 8-10 re-checked: processLock.ts has the ProgramData constant and no os.homedir (grep gates 0 and 0); AUD-TX-026.test.ts has three fixedBug claims each in its own test plus the two cross-account cases; AC-23d asserts the lock under defaultLockDir() and its absence under the home; dbPath.ts readSchemaFactsNoTouch has no os.tmpdir() (count 0) and the file has exactly one (resolveDbPath, unchanged); AUD-DB-025.test.ts has its three claims and the live-probe case; AUD-DB-015.test.ts uses fixedBug; r9/schema-v8.json exists with result pass and user_version 8; r9/schema-v7.json unchanged.
