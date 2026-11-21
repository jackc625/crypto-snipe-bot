---
phase: 24-capital-safety-fixes
plan: 25
subsystem: buy path, boot, alerts, safety bank
tags: [buy-path, boot-order, shutdown, telegram, bytecode-gate, lock-apis, alpha-drop, kill-point, triage]
status: complete
requires:
  - phase: 24-22
    provides: the registered G4 findings (AUD-BUY-043..057, AUD-DB-027)
  - phase: 24-24
    provides: the 77-row phase24 baseline and the acknowledged anti-rug subscriptions
provides:
  - the deliberate buy's public leg and every snipe attempt re-check Stop, pause, the breaker and shutdown before signing; no buy is signed once a shutdown began; submitBuyTx needs its write-ahead intent
  - the boot contains each anti-rug resume and chain arm (alerted, retried each block), starts the DEX listeners after the resume and intent watchers, and installs the signal handlers at its start
  - acknowledged V3 Mint and factory WebSocket subscriptions (no unhandled ethers rejections)
  - a Markdown-refused Telegram alert is resent as plain text; error text in alerts is escaped
  - a landed buy with no recorded pool still gets its exit monitor; the fail-clean log carries the signed attempt count
  - the bytecode gate resolves EIP-1967, beacon and EIP-1167 proxies and refuses upgradeable ones; the known-bad check fails closed; the lock API reads are one bounded attempt
  - a dust V3 fee tier no longer blocks an alpha drop; a transient refusal leaves the alpha address retryable
  - T-24-11016 verified by a SIGKILL of a railed child
affects: [24-26, 24-27, 24-28, 24-29, 29]
actuals:
  tokens: 163244  # chars/4 over the src and test diff e4b36cbb..9bc87fac (includes the 21 re-recorded recordings)
  tasks: 7
  commits: 65  # git rev-list --count e4b36cbb..9bc87fac (includes the orchestrator's slice-note commits); this SUMMARY's docs commit follows
plan_head_before: e4b36cbb10fdc665b34c5c7a2bcdd8407e9797dd
plan_head_after: 9bc87fac5dbc56bfe621a6cee597ed17a85f1630
key-files:
  created:
    - test/realpath/triage/AUD-BUY-043.test.ts .. AUD-BUY-058.test.ts (sixteen files), AUD-DB-027.test.ts
    - test/realpath/triage/fixtures/AUD-BUY-053-intent.ts, test/realpath/triage/fixtures/goplusHeldAnswer.ts
    - src/utils/telegramMarkdown.ts
  modified:
    - src/bot.ts
    - src/main.ts (comments)
    - src/chainStop.ts
    - src/riskManager.ts (excludeIntentId)
    - src/utils/txManager.ts (escalatePrivateBuy isRefusal)
    - src/utils/notifier.ts
    - src/utils/boundedRequest.ts
    - src/anti-rug/detector.ts
    - src/utils/honeypot/bytecodeScan.ts
    - src/utils/safetyProviders/goplus.ts, mudra.ts, unicrypt.ts
    - src/utils/tokenSafety.ts
    - src/alphaDrop.ts, src/telegramListener.ts
    - test/realpath/buyIntentKillPoints.test.ts
    - 21 golden-master recordings (faffec27)
key-decisions:
  - "D-354..D-359 (slice 1), D-360..D-367 (slice 2), D-368..D-375 (slice 3), D-376..D-384 (slice 4), D-385..D-388 (slice 5): one line each below"
requirements-completed: [CAP-01, CAP-05, CAP-14, CAP-16, CAP-17]
duration: 5 slices
completed: 2026-11-21
---

# Phase 24 Plan 25: G4 buy path, boot and alert fixes Summary

All 16 planned G4 findings are fixed, each with a real-path failing test first. AUD-BUY-058, found during the work, was registered, placed and fixed too.
- No buy is signed after Pause, Stop, a breaker trip or a shutdown, in any leg or attempt.
- A failed anti-rug resume alerts and retries instead of killing the boot.
- The bot does not snipe before its boot has reconciled the intents.
- Telegram alerts are no longer lost to Markdown errors.
- Upgradeable and cloned proxies are scanned or refused.
- The safety checks fail closed and are time-bounded.
- Alpha drops are no longer lost to a dust pool or a transient refusal.
- T-24-11016's hard-kill variant passes.

## Findings fixed

| Finding | Review | Fix commit | What changed |
| --- | --- | --- | --- |
| AUD-BUY-044 | CR-03 | 00d17657 | the deliberate buy's public leg re-runs Stop, pause, breaker and risk guards inside its lock before signing |
| AUD-BUY-048 | WR-03 | 00d17657 | a stopped chain refuses the deliberate buy at its guards and at signing |
| AUD-BUY-045 | CR-04 | 2be0ec81 | no new buy is signed once a shutdown began; the shutdown stops the chain and anti-rug HTTP pollers first |
| AUD-BUY-047 | WR-02 | 2be0ec81 | every buy attempt's build re-checks Stop, pause and shutdown; a sent attempt still settles from chain truth |
| AUD-BUY-053 | WR-08 | f762231e | submitBuyTx requires the write-ahead intent; the intent-less branch is deleted |
| AUD-BUY-054 | IN-04 | 39202f53 | the V3 Mint wait sends its own eth_subscribe and waits for the answer; a watch that cannot start drops the pool |
| AUD-BUY-043 | CR-01 | 19ee7da9 | each anti-rug resume and chain arm is contained (alerted, retried each block); a later boot failure alerts UNMONITORED and shuts down under control |
| AUD-BUY-050 | WR-06 | 19ee7da9 | DEX listeners start after the resume and intent watchers; signal handlers install at the boot's start |
| AUD-DB-027 | CR-02 | a3fa9134 | a Telegram HTTP 400 is resent once as plain text; raw error text is Markdown-escaped |
| AUD-BUY-049 | WR-04 | 5c4077bb | a landed buy with no recorded pool gets its exit monitor; anti-rug resolves the pool from the factory |
| AUD-BUY-057 | IN-08 | 26c639f0 | the fail-clean log reports the attempts actually signed |
| AUD-BUY-058 | (new, S2) | 84bf4105 | the WebSocket DEX listener sends its factory eth_subscribe itself and handles every answer (logged and alerted, never unhandled) |
| AUD-BUY-046 | WR-01 | b1c987d2 | the bytecode gate resolves EIP-1967, beacon and EIP-1167 proxies, scans the implementation, refuses upgradeable proxies (admin, beacon, UUPS) and fails closed on an unresolved DELEGATECALL |
| AUD-BUY-055 | IN-06 | aae34e5a | the known-bad check refuses when its getCode read fails |
| AUD-BUY-051 | WR-07 | 3fce18b8 | GoPlus, Mudra and Unicrypt lock reads make one attempt bounded by RPC_TIMEOUT_MS |
| AUD-BUY-052 | WR-05 | 8470dc88 | a V3 alpha drop tries every fee tier and DEX past a pool below the minimum |
| AUD-BUY-056 | IN-07 | c4f427fe | a held claim or a risk-gate refusal returns 'skipped-transient', so the alpha address stays retryable |

- Triage: after every set-triage, `RESULT PASS stage=triage fail=0 pending=0 warn=0`.
- `check.ts --stage phase24` at the end: `RESULT FAIL stage=phase24 through=D fail=61 pending=0 warn=0`.
  - This is exactly the expected count: 77 at the end of 24-24, minus the 16 planned fixes. AUD-BUY-058 was added and fixed.
  - None of the 61 is a 24-25 finding.
- Golden-master re-record (faffec27, slice 3): 21 recordings changed. Every changed line is attributed to a register fix: AUD-ANTIRUG-031, -032 and -033 from 24-24, and AUD-BUY-057. The classification table is in orchestrator/handoffs/24-25/slice-3.md.
  - No line changes what is bought or sold, or its price, size, gas or route.
  - One anti-rug exit runs 10 ms earlier, attributed by bisect to AUD-ANTIRUG-031.
- T-24-11016 (Task 7, 9bc87fac): `KP-closed-before-row (SIGKILL)` in test/realpath/buyIntentKillPoints.test.ts.
  - A railed child buys with every trades insert refused, is stop-loss sold under its intent identity, and is killed by SIGKILL (on Windows, taskkill /F, i.e. TerminateProcess) after the close and before its closed records are written.
  - The real boot on the same file then writes one sold buy row with its sell row linked. Nothing is armed, the loss counts in the daily loss, and nothing is bought again.

## Decisions

Slice 1:
- D-354: The public leg re-runs the whole refuseDeliberateAtSign. `excludeIntentId` stops the buy's own intent from counting against it.
- D-355: The per-attempt deliberate check covers shutdown, Stop, pause and the breaker. Pause and the breaker respect the authorization's overrides. The risk caps are not re-checked per attempt.
- D-356: escalatePrivateBuy takes an `isRefusal` predicate. A deliberate refusal is rethrown and decided from chain truth; it never reaches the public leg.
- D-357: The snipe refusal check runs after the builder's await, the last point the bot controls before the strategy signs.
- D-358: settleSnipeAfterError returns early on a BuySkipError only when nothing was signed.
- D-359: A null deliberate claim is not logged a second time; confirmDeliberateBuy already alerts it.

Slice 2:
- D-360: AUD-BUY-054 is fixed by an acknowledged subscription, not `.on().catch()`. The rejection comes from inside ethers.
- D-361: AUD-BUY-043's REDs use a damaged lp_baseline row and a SQLite trigger on chain_state.
- D-362: AUD-BUY-050's RED holds the boot at its first allowlist eth_getCode.
- D-363: Raw error text in alerts is escaped (escapeTelegramMarkdown), not passed through sanitizeReason.
- D-364: The start resolves after a post-resume boot failure, so main.ts's process.exit cannot cut the drain short.
- D-365: A whole-resume anti-rug failure is escalated per chain, and the boot goes on.
- D-366: armUnderIntent treats a failed factory pool read like a failed baseline read. The exit monitor runs either way.
- D-367: IN-08 counts the signed attempts from the intent's signed_hashes, takeovers excluded.

Slice 3:
- D-368: AUD-BUY-058 is placed on OD-6 (D-01), like its sibling AUD-BUY-054.
- D-369: The DEX listener's attach does not await the subscribe answer. The answer is bounded by RPC_TIMEOUT_MS, so the boot and the owner's queue never wait on a silent node.
- D-370: AUD-BUY-058's RED claims were rewritten before the fix to judge the listener's own report.
- D-371: A refused factory subscription is logged and alerted, not retried until the next reconnect. The effect is a missed launch, with no capital effect.
- D-372: The listening line and the reconnect alert move to the node's acknowledgement.
- D-373: withinRpcTimeout is shared from boundedRequest.ts.
- D-374: The AUD-BUY-037 sentinel in riskAndFees pins attempts 0, in its own test commit.
- D-375: The re-record names the four scenario files with Pinned-by: and cites each explaining ID.

Slice 4:
- D-376: A UUPS proxy (upgradeTo or upgradeToAndCall in its implementation, empty admin slot) is refused, under D-256's main clause. This needs operator confirmation (User Setup 1).
- D-377: DELEGATECALL is detected by a reachability walk, so CBOR metadata is not misread. A reachable, unresolved DELEGATECALL fails closed.
- D-378: A beacon proxy is refused, and its implementation is still scanned. EIP-1167 is decoded only in its standard and PUSH0 forms.
- D-379: The AUD-BUY-055 RED was rewritten to judge the check's own verdict, because ethers' 250 ms request cache otherwise hid the bug.
- D-380: The Unicrypt lock read is one bounded attempt too (User Setup 2).
- D-381: AUD-BUY-051 is proven in a railed child, with real axios and a loopback server that never answers.
- D-382: 'skipped-transient' means a held D-13 claim or any risk-gate refusal. Everything else is 'evaluated'.
- D-383: The V3 low-liquidity alert is sent once per routing, after every candidate failed.
- D-384: Only the cases the tasks name are tested. The Mudra, beacon, UUPS and DELEGATECALL paths are typechecked, and their unit pins pass.

Slice 5:
- D-385: T-24-11016's expected result is 24-10's design: one sold buy row with its sell row linked, and nothing armed. "Armed" in the verification text cannot apply to a position sold before the kill (User Setup 3).
- D-386: The kill is not placed on a held request. The trades trigger keeps the writer failing, so killing after its first logged failure gives the same state as a crash anywhere in that window.
- D-387: The price dump waits for the monitor's first poll. A dump before then becomes the monitor's entry price; this was a test race, not a bot fault.
- D-388: The case is a plain test, with no finding and no claim. It also checks the daily loss, the harm T-24-11016 names.

## Deviations from Plan

Existing tests were updated where they pinned the old behaviour. These are Rule 1 changes, each in the fix commit or in its own test commit. No claim changed.
- Slice 1:
  - boot.test.ts arm-order pin: pre-existing; 24-24 logs `antirug.listener.subscribed` only after the acknowledgement (a7217875).
  - WR-08 removed the intent-less path that strategyOnSigned, AUD-TX-010, AUD-TX-019, buyNonceLock and inclusionReconciliation used. They now pass an intent or call the strategy under the lock (b986f39b).
- Slice 2:
  - boot.test.ts, wsOwner, AUD-API-002, AUD-BUY-045 and globalRejectionChild now follow the new boot order and let the subscription traffic settle (de24077b).
  - snipeFailClean `attempts` went from 4 to 0, its true count under the mocked send (e5789657).
- Slice 3:
  - boot.test.ts LISTENING_LINES, and the wsOwner AC-42 listener counts (74a5ecc2).
  - The riskAndFees AUD-BUY-037 sentinel (2cfdb064).
  - The 21 recordings (faffec27).
- Slice 4:
  - The bytecodeScan Test 9 storage stub is now slot-specific.
  - AUD-BUY-016: one Mudra request instead of 4.
  - thirdPartyHttpFence: 2 refused hosts instead of 8.
  - AUD-BUY-021's scenario: its MAX_OPEN_POSITIONS=0 refusal is now 'skipped-transient', so the honeypot gate refuses instead.
  - botWiring Test 25: resolves 'evaluated'.
- Slice 5: none to existing tests. The new case first raced the monitor's entry price (D-387); this was fixed before its commit.
- AUD-BUY-058 was outside the plan. It was found in slice 2, registered, placed on OD-6 (D-368) and fixed in slice 3.

## New and converted test files

- New triage tests, each fixedBug with `// closes-finding:` directly inside its `it`, all under test/realpath/triage/:
  - AUD-BUY-043.test.ts through AUD-BUY-058.test.ts (sixteen files);
  - AUD-DB-027.test.ts.
- New fixtures: test/realpath/triage/fixtures/AUD-BUY-053-intent.ts, goplusHeldAnswer.ts.
- New case: test/realpath/buyIntentKillPoints.test.ts `KP-closed-before-row (SIGKILL)` (T-24-11016).
- Converted (an existing knownBug changed to fixedBug): none. No 24-25 finding had a Phase 23 test.

## Tests run (slice 5, the plan's end)

- buyIntentKillPoints.test.ts with `--reporter=verbose` (the plan's verify): 1 file, 12 tests, 0 failed, 0 unhandled. The SIGKILL case is listed.
- Unit+integration once: 166 files, 1521 tests, 0 failed, 0 unhandled, exit 0. The only error-level lines are the known `No "selectPendingDryRunEvents" export` (9).
- test/realpath/scenarios alone, last: 4 files, 22 tests, 0 failed, 0 unhandled, exit 0; no recording changed.
- check.ts --stage triage: RESULT PASS stage=triage fail=0 pending=0 warn=0. check:commits: RESULT PASS (0 violations).
- check-realpath-mocks: 0 violations. check.ts --stage phase24: fail=61, as expected.

## User Setup Required

Operator items to confirm at 24-29:
1. **D-376, UUPS proxies.** The bytecode gate now refuses a UUPS proxy: its implementation has an upgrade function and its admin slot is empty.
   - This extends ruling D-256, which named only the admin slot and the beacon. D-256's main clause covers it: a token its owner can still upgrade is refused.
   - Money effect: one more kind of token is never bought.
   - Please confirm.
2. **AUD-BUY-051 and D-380, lock APIs.** GoPlus, Mudra and Unicrypt each get one attempt, bounded by RPC_TIMEOUT_MS. Before, Unicrypt had 4 attempts plus backoff, about 67 s.
   - Money effect: a lock API that fails once counts no lock from that provider. The lock gate can then refuse the buy where the old code retried late.
   - This is fail-closed: it may skip some launches when an API is flaky.
3. **T-24-11016 result.** Verified: a hard kill (SIGKILL) after a position closed under its buy intent, before its closed records were written, restarts to one sold position with its sell row, its loss counted and no second buy.
   - The verification text said the position would be "armed". It is not, by design (D-385): its tokens were sold, so there is nothing to protect.
   - The behavior_unverified item in 24-VERIFICATION.md can be closed.

## Self-Check: PASSED

- Every fix commit in the table, the re-record faffec27 and the Task 7 case 9bc87fac are ancestors of HEAD.
- The sixteen AUD-BUY-043..058 triage files, AUD-DB-027.test.ts and both fixtures exist.
