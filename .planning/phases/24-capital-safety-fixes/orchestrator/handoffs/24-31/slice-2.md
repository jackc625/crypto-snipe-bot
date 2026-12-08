# 24-31 slice 2 hand-off (Task 2: CR-27 per D-636 as AUD-SCRIPTS-020, IN-76 as AUD-DB-043, WR-101 / IN-86 / IN-87 as AUD-SCRIPTS-023..025, IN-75 plain, the R9 record)

Executor: sequential, main working tree, Node 22.16.0. Base 627b697f (the orchestrator's slice 2 notes). No STOP: D-636's exclusive-mode open works on this machine as written (the backup, the child-process hash and the upgrade all ran under the held connection; claim (d) proves a process started during the backup is refused BUSY while db:upgrade commits). No new S0/S1 bug. Nothing the bot buys or sells changed. No change under test/rails/**, test/unit/rails/** or test/realpath/harness/**.

## Commits (627b697f..)

- 47a4760d test(24-31): AUD-SCRIPTS-020 RED (registered S2, OD-74, wave D; triage confirmed; fixtures dbOpenHolder.ts, AUD-SCRIPTS-020-boot.ts, AUD-SCRIPTS-020-midbackup.ts)
- 4c401619 behavior(24-31): db:upgrade and the boot refuse while any other process has the database open or a schema-7 bot holds its per-user lock; db:upgrade keeps every other process out from its exclusive open to its commit (Fixes: AUD-SCRIPTS-020; the three spawners' homeOverride, the dbUpgrade.test.ts write-transaction text, mainEntry/startupFailureChild/mainStartup options, the mainArgs bootDbPath case, the red-proof-conversions cli-entry rows, the fixedBug conversion)
- feaa1f6a docs(24-31): record AUD-SCRIPTS-020 fixed
- 02169aaf docs(24-31): IN-75 plain (db-upgrade.ts header steps 4 and 7)
- 66adf563 test(24-31): AUD-SCRIPTS-020 claim (b) split into three tests (check.ts --stage triage: one fixedBug claim per test)
- 4de671bb test(24-31): AUD-DB-043 RED (registered S4, OD-74, wave D; triage confirmed)
- be109e10 behavior(24-31): db:upgrade reads its owner claim back and refuses, rolled back, another wallet's database or a missing owner row; the summary line names the owner (Fixes: AUD-DB-043)
- fdaed8ab docs(24-31): record AUD-DB-043 fixed
- 7e25b1e0 test(24-31): AUD-SCRIPTS-023, -024, -025 RED (registered S3 OD-75, S4 OD-74, S4 OD-74; wave D; triage confirmed)
- a1e7d9de behavior(24-31): R9 checks trades status and amount_in per row, compares against hashes with the 'mainnet' fold (and owner claim) applied, runs the owner claim with a fixture wallet (Fixes: AUD-SCRIPTS-023, -024, -025)
- d8e4c0bc docs(24-31): record AUD-SCRIPTS-023..025 fixed
- ca811ff7 docs(24-31): R9 record r9/24-31-7-to-current.json
- 4b457f15 docs(24-31): disposition ledger CR-27, IN-75, IN-76, WR-101, IN-86, IN-87; open 80 -> 74
- 1350f91e test(24-31): the deliberate-buy launcher closes its scenario database before the bot child boots and reopens it once the bot released it (D-636 boot probe; AUD-SCRIPTS-004 and AUD-BUY-001 were refused DB_OPEN_ELSEWHERE without it)
- this hand-off: docs(24-31)

## Findings

- AUD-SCRIPTS-020 (S2, LOSS; CR-27; D-54, OD-74; D-636), fixed 4c401619. Claims (all fixedBug, one per test): db-open-elsewhere-not-refused (a), legacy-lock-second-home-not-refused, legacy-lock-upgrade-home-not-refused, legacy-dirs-not-computed (b), killed-holders-block-or-boot-not-refused (c, AC-26), open-during-backup-not-refused (d).
- AUD-DB-043 (S4, none; IN-76; D-54, OD-74), fixed be109e10. Claim other-wallet-database-reported-upgraded.
- AUD-SCRIPTS-023 (S3, none; WR-101; D-120, OD-75), AUD-SCRIPTS-024 (S4, none; IN-86; D-54, OD-74), AUD-SCRIPTS-025 (S4, none; IN-87; D-54, OD-74), fixed a1e7d9de. Claims trades-status-and-amount-unchecked-per-row, single-step-mainnet-copy-refused, r9-db-meta-differs-from-db-upgrade.
- IN-75: plain commit 02169aaf (comments only).
- Register changes: 5 finding files, OD-74 (+020, 043, 024, 025) and OD-75 (+023) findings lists, 5 phase24 additions rows, their triage records. SEAL-24d (Task 26) covers them.

## D-636 as built (for Task 26 and the 24-SECURITY.md / STATE.md notes)

- src/utils/processLock.ts (the one repo module the boot entry loads; none of these takes a lock or pins anything, so the one-pin rule and its refusal stand):
  - `legacyPerUserLockDirs(): string[]`: the 3b7f30c1 folder (`<home>\AppData\Local\crypto-snipe-bot\locks` on Windows, `<home>/.local/state/crypto-snipe-bot/locks` elsewhere) for `os.homedir()` (USERPROFILE / HOME, the old build's own rule), then for `os.userInfo().homedir` (the OS user's profile, read from the OS), the second left out when it is the same folder (resolved, case-insensitive on Windows). Computes paths only. An unreadable or empty home refuses PROCESS_LOCK_MECHANISM.
  - `refuseIfLegacyPerUserLockHeld(dirs, address)`: per folder, `<dir>/<address lower-cased>.lock`; missing file: nothing opened; else read-only open, one read, close; busy (after the 1 s retry budget) PROCESS_LOCK_HELD naming the file ("A bot of an older build (from before the machine-wide lock of D-07) is running for wallet ..."); other failure PROCESS_LOCK_MECHANISM naming the file.
  - `openDatabaseExclusively(dbPath)`: `{ fileMustExist, timeout: 0 }`, `locking_mode = EXCLUSIVE`, one read; returns the handle; busy (1 s retry) new code DB_OPEN_ELSEWHERE ("Another process has the database <path> open (a bot of any build, user or home folder, or a program such as a database viewer). Stop it, then start again."); other failure PROCESS_LOCK_MECHANISM. `refuseIfDatabaseOpenElsewhere(dbPath)`: ':memory:' or a missing file returns; else open exclusively and close.
- src/main.ts: runMain options `legacyLockDirs` and `dbPath` (required; set only by tests); order acquireProcessLock, refuseIfLegacyPerUserLockHeld, refuseIfDatabaseOpenElsewhere, observeStart(startBot); refusalText lists DB_OPEN_ELSEWHERE. The entry passes `legacyPerUserLockDirs()` and `bootDbPath(env)` (exported, Node built-ins only; test/unit/mainArgs.test.ts pins it equal to resolveDbPath for unset, '', data/bot.db, a relative subfolder, an absolute temp path, ':memory:').
- scripts/db-upgrade.ts step 4: acquireProcessLock (still the one call), refuseIfLegacyPerUserLockHeld(legacyPerUserLockDirs(), wallet), `const db = openDatabaseExclusively(dbPath)` (no `new Database(` left; BUSY_TIMEOUT_MS removed); PROCESS_LOCK_HELD and DB_OPEN_ELSEWHERE refuse DB_UPGRADE_BOT_RUNNING with "<cause> The database was not touched and no backup was taken."; anything else is rethrown. changedSinceBackup hashes data/bot.db and its -wal in a child process (process.execPath -e). takeExclusive and the UpgradeBeginError busy refusal stay as fail-closed code with a comment (no route from another process while the lock is held).
- The two home folders on the operator's machine: `<os.homedir()>\AppData\Local\crypto-snipe-bot\locks` (normally `C:\Users\<user>\AppData\Local\crypto-snipe-bot\locks`) and the same under `os.userInfo().homedir` (the same folder unless USERPROFILE was changed, so normally one entry).
- The exact blind-spot line db:upgrade prints (after the checks pass, before BEGIN EXCLUSIVE):
  `Not checked: a bot of an older build started from another copy of the repo, on its own database, for this wallet; make sure none is running.`
- db:upgrade's summary line now ends `; owner: <wallet> (claimed | already)` (AUD-DB-043).
- Text for Task 26's STATE.md db:upgrade HOLD line:
  `db:upgrade HOLD (operator-run after 24-31): before running npm run db:upgrade -- --backup-root <folder>, confirm that no bot of any version is running for this wallet (D-636). db:upgrade and the boot refuse while any other process has data/bot.db open or a schema-7 bot holds its per-user lock in either home folder, but cannot see a bot of an older build started from another copy of the repo on its own database (the "Not checked:" line db:upgrade prints). Close any database viewer first: while db:upgrade runs nothing else can open data/bot.db, and the bot refuses to start while another program has it open.`

## R9 record (r9/24-31-7-to-current.json, ca811ff7)

`R9 PASS schema 7 -> 18 (expect 18); tables 12, rows equal true, risk facts equal false, kill switch unchanged true, second migration unchanged true, older build refused; trades rows with no dex_name 0 (0 still held); open positions 0; work folder removed true`; record: result pass, pre_user_version 7, failures [], owner_claim { fixture_wallet: true, claimed: true }, versions_asserted 8..18. verify-prod-untouched: `verdict: untouched`, child exit 0, manifest equal. No wallet address in the record. No r9-work folder left under the backup root.

## Operator profile

`%USERPROFILE%\AppData\Local\crypto-snipe-bot\` stayed absent after every run of this slice (checked with ls after each; AUD-SCRIPTS-020.test.ts's afterAll also asserts the legacy folder under os.userInfo().homedir was never created). Every db-upgrade child (the three existing spawners, AUD-SCRIPTS-020, AUD-DB-043) runs with a temp homeOverride; the second legacy folder (the real profile) is only checked with fs.existsSync.

## Decisions and deviations (one line each)

- D-644: Grades: AUD-SCRIPTS-020 S2/LOSS (an old bot upgraded under writes old units and statuses, and the new boot is a second signer); AUD-DB-043 S4/none (fails closed at the bot's start); AUD-SCRIPTS-023 S3/none (a units or status step defect on a row no sum covers passes R9); AUD-SCRIPTS-024 and -025 S4/none.
- D-645: Every AUD-SCRIPTS-020 holder and child uses the rails' sentinel wallet; a legacy lock is test/integration/fixtures/lockHolder.ts given a legacy folder as its <lockDir>; the boot fixture's machine-wide lock folder is a temp folder; db-upgrade children run inside withSentinelWalletMutex and remove the sentinel lock file after.
- D-646: Claim (b) was three fixedBug calls in one test; check.ts --stage triage requires one per test, so it became three tests (66adf563); no assertion changed.
- D-647: R9 claims an unclaimed copy for R9_OWNER_WALLET (0x9999...9999) and an already-claimed copy for its own owner, because the AUD-DB-043 read-back would refuse any other wallet (as db:upgrade does); entry 8 expects the fixture wallet; the report carries owner_claim { fixture_wallet, claimed } and no address.
- D-648: AUD-SCRIPTS-024's folded hashes also apply the owner claim, and the WR-55 rule now compares against them too; the 'mainnet' rewrite alone no longer declares trades changed (only a JSON import does), which is stricter.
- D-649: openDatabaseExclusively relies on the database being in WAL mode (src/utils/db.ts and 3b7f30c1's both set it); stated in the header, no refusal added for a non-WAL file.
- D-650: The dbUpgrade.test.ts write-transaction case now expects 'Another process has the database' (the DB_OPEN_ELSEWHERE text mapped to DB_UPGRADE_BOT_RUNNING) with one comment line on its narrowed meaning.
- D-651: The boot probe refused the deliberate-buy launcher children of AUD-SCRIPTS-004 and AUD-BUY-001 (their parent's scenario graph holds the temp database): withLauncher closes the graph's database before the child, waits until openDatabaseExclusively opens the file after the launcher ended (a first try reopened while the bot grandchild was still releasing it: SQLITE_IOERR, then EBUSY at disposal), then restartGraph (1350f91e). No other test boots src/main.ts as a child on a database its parent holds (grep of runMain/src/main.ts/deliberate-buy spawners).
- D-652: AUD-DB-043's summary `owner:` field is printed on every upgrade but asserted by no test (one test per bug; the spawner files were to change only by homeOverride).
- D-653: IN-75's step 4 sentence (BEGIN EXCLUSIVE in WAL mode refuses only a writer mid-transaction) went in the docs commit; the D-636 order of step 4 and step 6 went in the behavior commit.
- D-654: check.ts --stage phase24 (about 10 minutes per run here) ran after the first registration, after the first fix and at the end, not after every registration and fix; --stage triage ran at every step (see Tests run).
- No refusal by the secret-read hook; test/.env.test was not needed.

## New and converted test files

- New: test/realpath/triage/AUD-SCRIPTS-020.test.ts (6 tests), AUD-DB-043.test.ts (1), AUD-SCRIPTS-023.test.ts (1), AUD-SCRIPTS-024.test.ts (1), AUD-SCRIPTS-025.test.ts (1); fixtures test/realpath/triage/fixtures/dbOpenHolder.ts, AUD-SCRIPTS-020-boot.ts, AUD-SCRIPTS-020-midbackup.ts (none loads child_process).
- Changed: test/integration/dbUpgrade.test.ts, AUD-SCRIPTS-016.test.ts, AUD-DB-034.test.ts (homeOverride), test/unit/mainEntry.test.ts, test/unit/mainArgs.test.ts, test/integration/fixtures/startupFailureChild.ts, test/integration/mainStartup.test.ts, test/realpath/triage/fixtures/deliberateLauncher.ts.

## Tests run

All 0 failed, 0 unhandled errors unless stated.

- REDs, on the pre-fix source after each file's last edit: AUD-SCRIPTS-020 1 file 4 tests (knownBug, as recorded); AUD-DB-043 1 file 1 test; AUD-SCRIPTS-023/-024/-025 3 files 3 tests.
- Fixed, each finding's own files: AUD-SCRIPTS-020 1 file 6 tests (after the split); AUD-DB-043 with AUD-DB-034 and AUD-SCRIPTS-016 3 files 3 tests; AUD-SCRIPTS-023/-024/-025 with AUD-SCRIPTS-014, AUD-DB-040 and migrations.golden 6 files 37 tests.
- Task 2 verify, command 1: realpath files in the pinned run below; integration dbUpgrade, processLock, mainStartup 3 files 20 tests (dbUpgrade again after AUD-DB-043: 9 tests); unit mainEntry, mainArgs, rails/spawnSites 3 files 36 tests; check-real-db-migration --self-test PASS (25/25); red-proof-conversions --check-manifest `MANIFEST-OK rows 36 files 11 guards 1`.
- Task 2 verify, command 2: R9 PASS, verify-prod-untouched `verdict: untouched` (above).
- Pinned set: every test/realpath/triage/AUD-SCRIPTS-* and AUD-DB-* file plus AUD-TX-026, 45 files 89 tests: 86 passed, 3 failed, all in AUD-SCRIPTS-004 (the D-636 boot probe refused its launcher child, D-651); after 1350f91e AUD-SCRIPTS-004 and AUD-BUY-001 2 files 15 tests passed.
- check-realpath-mocks: 0 violations (400 files).
- unit + integration once, at 1350f91e: 165 files, 1521 tests passed, 0 unhandled.
- tsc: tsconfig.json, tsconfig.bot.json, dashboard/tsconfig.json clean.
- check-commit-taxonomy after each behavior commit: RESULT PASS, 0 violations. check-signing-census once: 27 sites (locked 15, unlocked 12, unknown 0), 0 problems.
- check.ts (deviation, D-654: the phase24 stage takes about 10 minutes here, so it ran at three points, not after every step): after AUD-SCRIPTS-020's registration it failed only on that ID's AC-02 and six AC-49 rules (as D-641); after its fix it failed only on claim (b)'s three-calls-in-one-test rule (fixed by 66adf563); after d8e4c0bc (all five fixed) --stage triage and --stage phase24 --through-wave D printed RESULT PASS fail=0. --stage triage ran after every registration and fix (PASS; one PENDING for AUD-DB-043's related AUD-SCRIPTS-025 until that ID existed). Final run at 1350f91e: `RESULT PASS stage=triage fail=0 pending=0 warn=0` and `RESULT PASS stage=phase24 through=D fail=0 pending=0 warn=0`.

## For slice 3

- Final HEAD: this hand-off's docs(24-31) commit, on 1350f91e.
- Next: Tasks 3-4.
- Gate run F should expect 5 more realpath files than gate run E from this slice (AUD-SCRIPTS-020, AUD-DB-043, AUD-SCRIPTS-023, -024, -025); AUD-SCRIPTS-020 takes about 20-30 s (four db-upgrade children with backups). The launcher tests (AUD-SCRIPTS-004, AUD-BUY-001) now wait for the bot to release the database before reopening it.
- No scenarios run: src/bot.ts did not change; src/main.ts changed, but no scenario starts it (scenarios load the bot's modules in process).
- Behaviour a later slice should know: runMain needs `legacyLockDirs` and `dbPath`; the bot refuses to start while any other process has its database open; db:upgrade's summary line ends with the owner; R9 runs the owner claim and checks trades per row.
- Disposition ledger: open is 74.
