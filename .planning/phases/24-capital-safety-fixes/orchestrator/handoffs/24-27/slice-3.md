# 24-27 slice 3 hand-off: IN-11 (AUD-EXIT-044) and AUD-ANTIRUG-038 (D-453) fixed

No STOP. AUD-EXIT-044 is fixed from slice 2's patch, after the five railed launcher cases that ran on Base
were rebuilt on ETH. AUD-ANTIRUG-038 is placed in the register, RED, fixed per D-453, and triaged `fixed`.
Triage RESULT PASS. No new finding.

## Commits

- 425a1bd3 test(24-27): the five launcher cases of AUD-BUY-001 and AUD-SCRIPTS-004 run on eth, the bot process forwarding its Flashbots relay calls to the test's stand-in
- 5e52c53a behavior(24-27): the boot refuses any enabled chain whose MEV strategy is passthrough (Fixes: AUD-EXIT-044; slice 2's patch, with the conversion)
- 63054be2 docs(24-27): AUD-EXIT-044 triage fixed
- 3898f760 docs(24-27): place AUD-ANTIRUG-038 in the register (od_ref OD-47, additions row wave D S2, OD-47 findings)
- b6c20c09 test(24-27): AUD-ANTIRUG-038 RED (triage confirmed)
- 325a3117 behavior(24-27): the anti-rug retry window counts a block only while no escape attempt is running (Fixes: AUD-ANTIRUG-038; with the conversion)
- 9dfbd29a docs(24-27): AUD-ANTIRUG-038 triage fixed
- 357ed6ff test(24-27): the four boot fakes of the unit and integration suites give eth its real Flashbots strategy
- this hand-off (docs)

## Findings

- Fixed: AUD-EXIT-044 (fix 5e52c53a), AUD-ANTIRUG-038 (fix 325a3117).
- New: none.

## What the next slice needs

1. Slice 4 = Task 2 (CR-05, CR-06, WR-17) as planned. HEAD is this hand-off's commit.
2. Base and Arbitrum are now refused at boot. A realpath case that boots the bot (startMultiChainBot,
   src/main.ts, the launcher) must use eth or bsc; in-process scenarios on base or arb that do not boot are
   unaffected (all passed). Unit or integration boot fakes must give eth `mevStrategy: 'flashbots'` (357ed6ff).
3. The launcher worlds (test/realpath/triage/fixtures/deliberateLauncher.ts) are the pattern for any railed
   child that must reach the Flashbots relay from a grandchild process: deliberateLauncherEntry.ts appends
   one `--require` of a temp module that installs launcherForwardSeam.cjs after the rails entry on
   NODE_OPTIONS, and the parent serves buyKillParent.ts serveThirdParty.

## Decisions and deviations

- D-454: the launcher worlds reach the relay by a test entry (deliberateLauncherEntry.ts) that runs the real
  scripts/deliberate-buy.ts in the railed child after appending one `--require <temp module>` to
  NODE_OPTIONS, after the rails entry (checked first, fail closed), so the bot process the launcher starts
  loads the rails, the env overrides, then the forwarding seam. spawnRailedChild's nodeOptions limit is not
  changed (no rails edit); the seam is buyKillChild.ts's two library seams as plain CommonJS
  (launcherForwardSeam.cjs). buyKillChild.ts keeps its own copy (not refactored: it passes and is not in
  this slice).
- D-455: each launcher block (every 2 s, faster than eth's 12 s; it only shortens waits) holds the bundles
  the relay accepted for that block, each sender's next nonces in order; a block that cannot be mined is a
  world fault, and withLauncher throws after the child ended (never read as a claim value). AUD-BUY-001's
  launcher run now uses the shared fixture and also checks the landed buy is a relay bundle.
- D-456: AUD-ANTIRUG-038's register placement: od_ref OD-47 (OD-45 decides precedence and lock holds, not
  the retry window), additions row `{AUD-ANTIRUG-038, D-40, OD-47, D, S2}` (D-40 is OD-47's recorded
  ruling_id; D-453 refines it and is named in the recommendation), OD-47 `findings` entry.
- D-457: the escape's block listener is installed only when an attempt first fails, so a first attempt's
  blocks count only when another escape on the chain is already pending; every retry's blocks count. The
  RED is therefore built on a long retry: attempt 1 fails at once (relay simulation refused once, public
  sends refused), attempt 2 runs about 400 s (MEV_CONFIRM_WINDOW_MS 200 s for this case; all bundles miss,
  the fallback send refused) and fails, then the network works. Bug: RETRY EXHAUSTED on the next block.
  Fixed: retried on the next block and sold. The retry window stays the default 25 blocks of 12 s.
- D-458: the fix moves `pending.blocksSeen += 1` after the in-flight check in onEscapeBlock (defaults
  unchanged); the PendingEscape comment says the window measures the time between attempts.
- D-459: the fix of AUD-EXIT-044 failed nine unit and integration cases (midRunWalletCheck, pauseFlow,
  preflightInvocation, twoStageSigint): their registry fakes named eth with `mevStrategy: 'passthrough'`,
  which the real registry never produces; they now say 'flashbots' (357ed6ff). The slice 2 patch had not been
  run against unit and integration.
- Deviation: I started `check.ts --stage phase24` (not asked for) after placing AUD-ANTIRUG-038; it ran over
  20 minutes and I stopped it (taskkill on my own process tree). Nothing in the register came from it.
- Deviation: unit + integration ran twice (the first run found D-459).

## New and converted test files

- New: test/realpath/triage/AUD-ANTIRUG-038.test.ts (fixedBug: long-failed-attempt-not-retried),
  test/realpath/triage/fixtures/deliberateLauncherEntry.ts, test/realpath/triage/fixtures/launcherForwardSeam.cjs.
- Converted: test/realpath/triage/AUD-EXIT-044.test.ts (both claims), AUD-ANTIRUG-038.test.ts.
- Changed: test/realpath/triage/fixtures/deliberateLauncher.ts, AUD-BUY-001.test.ts, AUD-SCRIPTS-004.test.ts,
  test/integration/midRunWalletCheck.test.ts, pauseFlow.test.ts, preflightInvocation.test.ts,
  test/unit/bot/twoStageSigint.test.ts.

## Tests run (Node 22.16.0)

- Launcher worlds on ETH (before the fix): AUD-SCRIPTS-004 9/9, AUD-BUY-001 6/6.
- AUD-EXIT-044 with the fix: 2/2; envExampleSync 4/4; spawnSites 5/5.
- AUD-ANTIRUG-038: RED reproduced 1/1 (knownBug observed); fixed 1/1 with AUD-ANTIRUG-004 and -033 (3 files 5/5).
- After both fixes: AUD-BUY-001, AUD-SCRIPTS-004, buyIntentKillPoints, exitAttemptKillPoints, AUD-TX-002,
  AUD-ANTIRUG-004, -018, -029, -030, AUD-EXIT-044, AUD-ANTIRUG-038, ordering/boot: 12 files 74/74, 0 unhandled.
- test/realpath/scenarios alone: 4 files 22/22 (nothing re-recorded).
- unit + integration: first run 166 files 9 failed of 1521 (D-459); after 357ed6ff 166 files 1521/1521.
- Whole realpath project: 222 files 935/935, 0 unhandled (292 s).
- tsc on tsconfig.json, tsconfig.bot.json, tsconfig.fork24.json: 0 errors. check-realpath-mocks 0 violations;
  triage RESULT PASS. No background run of mine is left running.
