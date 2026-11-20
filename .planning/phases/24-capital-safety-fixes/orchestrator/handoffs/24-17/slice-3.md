# 24-17 slice 3 hand-off (Task 10, AUD-EXIT-017), under D-120

## Commits

- 6ce7f8d docs(24-17): ledger re-audit row for src/utils/dbSchema.ts schema steps 13 and 14 (a57eb94..d56adbb)
- ba85d7b test(24-17): AUD-EXIT-002 fixedBug calls move into their it callbacks (claims, correct and actual unchanged)
- f935d48 behavior(24-17): every exit sell has a durable record before it is broadcast ... (Fixes: AUD-EXIT-017)
- 16fa631 docs(24-17): AUD-EXIT-017 recorded fixed (fix commit f935d48)
- 1733818 docs(24-17): R9 schema v15 (exit attempts)
- 8c43a2b behavior(24-17): a repriced fallback sell the settle reports as mined resolves its exit attempt landed, and
  an attempt whose nonce another landed attempt consumed resolves not-landed (Pinned-by: AUD-EXIT-010.test.ts)
- this hand-off (docs(24-17))

The three pre-anchor register failures are fixed first: `check.ts --stage triage` printed RESULT PASS fail=0 before
Task 10 started, and again after 16fa631.

## Findings fixed

- AUD-EXIT-017 (fix f935d48; set-triage fixed; the three claims are fixedBug, each in its own test).

## What the next slice needs

- KP-E-takeover is NOT written (the plan's sixth kill point, D-57 durability). The code paths are in place and
  untested by a kill point: the lender's attempt gets the takeover hash through settleExitSend's settleUnderLock
  onSigned (tagged takeover) and resolves preempted-by-antirug live in fullSellLocked's ExitPreemptedByAntiRug catch;
  a taker records the lender's hashes as contested (submitPrivateSell's new onTakeover, the fallbacks' contest());
  decideExitAttempt resolves takeover receipts preempted-by-antirug (or as the attempt's own sale when the receipt
  sold this position's token), contested receipts not-landed lost-race. Suggested shape: in process like 24-12's
  KP-takeover in buyIntentKillPoints.test.ts (D-68 item 4 precedent), base V3, two positions.
- Task 11, the carry item and the SUMMARY (unchanged from handoff-c1.md "## Remaining" items 2 and 3).
- Schema is 15. Census: 28 sites, 16 locked, 12 unlocked, 0 unknown (floor 24).
- Not run under D-120: revert proofs, the kill points' RED run (before f935d48 there is no exit_attempts table, so
  every kill point fails at its first attempt read), red-proof-conversions --check-manifest, the flip gate.

## Decisions (D-121 onward) and deviations

- D-121: an attempt row is inserted synchronously with its FIRST signed hash (inside the strategies' onSigned, before
  any send), not in a separate step before signing: an attempt that signs nothing writes no row by construction.
  Approvals are not exit sells and get no row (a takeover of an exit's approval leaves no attempt to resolve).
- D-122: a write failure of the attempt row stops a partial (take-profit) sell before anything is sent; a protective
  sell (stop-loss, trailing, urgency, anti-rug, their fallback) is still sent, logged exit.attempt.write-failed and
  alerted once (an unrecorded sale is safer than a stop-loss or rug exit that does not run).
- D-123: a full sell that leaves the position held above dust is recorded as action 'partial_sell' (status 'sold'),
  never 'sell'; trades.status allows only pending/sold/failed and no reader filters sell-side rows by status; the buy
  row is set 'sold' only by the close.
- D-124: when the ladder goes to the public fallback the private attempt is not resolved live; chain truth decides it
  (another attempt at its nonce landed, or its window passed). A takeover-tagged receipt that sold this position's
  token is the attempt's own sale (an upgraded exit's sendDueTakeover).
- D-125: no partial sell is sent while any exit attempt of the position is unresolved (executePartialSell guard,
  op exit.partial.attempt-unresolved); full and anti-rug sells are never blocked by one.
- D-126: the resume does not close a zero-balance position with the placeholder while one of its sells is unresolved
  (op resume.zero-balance.exit-attempt-unresolved); the attempt's per-block re-check records the landed sale.
- D-127: the public fallbacks (V2 and V3) sign their swap inline inside the nonce-locked body (populate, sign, record,
  broadcast: the wallet's own steps); a wrapping contract runner left three census sites unknown.
- D-128: created_block is read with getBlockNumber before the attempt's sends (0 when the read fails, never blocking
  a sell); every element without a bundle target block gets deadlineTs = now + the leg's deadline + 60 s.
- D-129: the kill points kill a real railed child (fixtures/exitKillChild.ts, which runs reconcileExitAttempts then the
  resume) and restart in process in the boot's order (restartGraph, reconcileExitAttempts, resume).
- D-130: the live full-sell record attributes a settle-reported hash it did not sign (our own repriced copy) to the
  step that returned it (the fallback, else the private sell); an attempt whose nonce another LANDED attempt of ours
  consumed resolves not-landed (nonce-used-by-attempt). Found by the exit triage run (AUD-EXIT-010).
- Deviation: test/realpath/triage/AUD-EXIT-010.test.ts sellRowHash reads both sell-side actions (D-123: its balance
  model reads the position as still held after the repriced copy mined, so the row is partial_sell).
- Deviation: 12 exit scenario recordings re-recorded in f935d48; each adds the attempt insert, its exit.attempt.recorded
  line and its resolution, the sell row insert now runs inside the transaction (inTransaction true), and later lines
  shift 0-30 ms; every other line is unchanged (checked line by line).
- Deviation: every unit/integration db mock gained the exit-attempt stubs (recordLandedExitSell delegates to the mock's
  insertTrade), the plain exitEngine mocks gained reconcileExitAttempts, and two fallback unit tests stub the wallet's
  populate/sign/broadcast (the broadcast calls the swap mock with the populated arguments).

## Tests run

- test/realpath/exitAttemptKillPoints.test.ts: 5 tests, 0 failed (KP-E1, KP-E2, KP-E2-lag, KP-E3, KP-E4).
- AUD-EXIT-017, AUD-EXIT-025, test/realpath/migrations, buyIntentKillPoints, AUD-BUY-002: 5 files, 53 tests, 0 failed.
- unit + integration: 165 files, 1513 tests, 0 failed, 0 unhandled (run after f935d48's last change and again after 8c43a2b).
- scenarios after the re-record: 3 files, 16 tests, 0 failed.
- exit triage files (AUD-EXIT-0*): 24 files, 74 tests, 1 failed (AUD-EXIT-010, fixed by D-130 and the helper change);
  after 8c43a2b: AUD-EXIT-010 2 tests 0 failed; exitAttemptKillPoints + AUD-EXIT-017 8 tests 0 failed.
- R9 schema 15: pass (r9/schema-v15.json).

## New and converted test files

- New: test/realpath/exitAttemptKillPoints.test.ts, test/realpath/fixtures/exitKillChild.ts,
  test/realpath/migrations/fixtures/schema-v15.json.
- Converted: test/realpath/triage/AUD-EXIT-017.test.ts (three claims knownBug -> fixedBug; restarts in the boot order).
- Changed: test/realpath/triage/AUD-EXIT-002.test.ts (fixedBug placement), AUD-EXIT-010.test.ts (D-130 pin).
