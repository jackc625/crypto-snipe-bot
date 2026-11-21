# 24-25 slice 4 hand-off (Tasks 5-6)

## Result

- Five findings fixed: AUD-BUY-046 (WR-01), -051 (WR-07), -055 (IN-06), -052 (WR-05), -056 (IN-07).
- Each has a RED test (set-triage confirmed in the same commit), a behavior fix with fixedBug, and set-triage fixed. `check.ts --stage triage` printed `RESULT PASS stage=triage fail=0 pending=0 warn=0` after every set-triage.
- No new finding, no STOP. The golden-master scenarios pass 22/22 with no recording change.

## Commits

- 160fe68c test(24-25): AUD-BUY-046 RED, an EIP-1167 clone with a mutable implementation and an EIP-1967 proxy with an upgrade admin both pass the bytecode gate and are bought
- b1c987d2 behavior(24-25): the bytecode gate resolves EIP-1967, beacon and EIP-1167 proxies and scans their implementation, refuses a proxy its owner can still upgrade (an EIP-1967 admin, a beacon, a UUPS implementation), and fails closed on a DELEGATECALL it cannot resolve (Fixes: AUD-BUY-046)
- 5709dfc5 docs(24-25): AUD-BUY-046 triage fixed (fix b1c987d2)
- 1c2a9183 test(24-25): AUD-BUY-055 RED, a launch whose known-bad getCode read fails is not refused there and is bought
- 87e09d0e test(24-25): AUD-BUY-055 RED claim judges the known-bad check's own verdict (D-379)
- aae34e5a behavior(24-25): the known-bad token check refuses the snipe when its getCode read fails, instead of answering not bad (Fixes: AUD-BUY-055)
- cf8a108b docs(24-25): AUD-BUY-055 triage fixed (fix aae34e5a)
- d89ce8c6 test(24-25): AUD-BUY-051 RED, a GoPlus lock answer held open keeps goplusLocks, and so the V2 safety bank, unsettled past 2 x RPC_TIMEOUT_MS
- 3fce18b8 behavior(24-25): the GoPlus, Mudra and Unicrypt lock reads make one attempt bounded by RPC_TIMEOUT_MS of wall-clock time (Fixes: AUD-BUY-051)
- a6aa878d docs(24-25): AUD-BUY-051 triage fixed (fix 3fce18b8)
- 2165ced9 test(24-25): AUD-BUY-052 RED, a dust 0.05% V3 pool stops an alpha drop with no-pair and the token's live 1% pool is never routed
- bd8de081 test(24-25): AUD-BUY-056 RED, an alpha drop the risk cooldown refused is marked processed and never routed again
- 8470dc88 behavior(24-25): a V3 alpha drop tries every fee tier and DEX past a pool below the minimum, and answers no-pair only after every candidate failed (Fixes: AUD-BUY-052)
- 9a92db52 docs(24-25): AUD-BUY-052 triage fixed (fix 8470dc88)
- c4f427fe behavior(24-25): the buy handlers report whether they judged the token, and a Telegram alpha drop they skipped for a held claim or a risk-gate refusal stays retryable (Fixes: AUD-BUY-056)
- abe87e36 docs(24-25): AUD-BUY-056 triage fixed (fix c4f427fe)
- (this file) docs(24-25)

## Findings fixed

- **AUD-BUY-046 (S2, LOSS), fix b1c987d2.** `isMutableTokenForChain` (src/utils/honeypot/bytecodeScan.ts):
  - It resolves the implementation from the EIP-1967 implementation slot. Failing that, it uses the EIP-1967 beacon slot and calls the beacon's `implementation()`. Failing that, it decodes an EIP-1167 clone (the standard form and the PUSH0 form). The implementation's code is then scanned as well.
  - Markers, each of which makes the token mutable:
    - `proxy-upgrade-admin`: the EIP-1967 admin slot is non-zero (D-256).
    - `beacon-proxy` (D-256).
    - `proxy-upgradeable-uups` (D-376).
    - `delegatecall-proxy-unscanned`: a reachable DELEGATECALL whose target is unresolved (D-377).
  - Fail-closed is unchanged: any read that throws, or a beacon answer that is not an address, gives `scan-failed`. An implementation with no code gives `proxy-implementation-empty`.
  - Acceptance check: `grep -c delegatecall-proxy-unscanned` = 5.
- **AUD-BUY-055 (S2, EXPOSURE), fix aae34e5a.** `isKnownBadTokenForChain` returns true (refuse) when its getCode read fails.
- **AUD-BUY-051 (S3), fix 3fce18b8.** These lock reads each make one attempt, bounded by RPC_TIMEOUT_MS (withTimeout plus axios' timeout): GoPlus (`fetchGoPlusTokenSecurity`), Mudra (`mudraLocks`) and their sibling Unicrypt (`unicryptLocks`, D-380). `retry` is gone from all three.
- **AUD-BUY-052 (S3), fix 8470dc88.** In `handleAlphaDropForChain`, a V3 pool below the minimum is logged (`alpha.v3.liquidity-low`, once per pool) and the loop continues to the next fee tier and DEX. 'no-pair' comes only after every candidate failed, and the low-liquidity alert is sent once at that point (D-383).
- **AUD-BUY-056 (S3), fix c4f427fe.**
  - `handleNewPairForChain` and `handleNewV3PoolForChain` return `BuyHandlerOutcome` (`'evaluated' | 'skipped-transient'`). The outcome is 'skipped-transient' on a held D-13 claim or a risk-gate refusal (D-382).
  - `AlphaRoutingOutcome` gains 'skipped-transient'. alphaDrop answers 'routed' only for 'evaluated'.
  - The listener still marks only 'routed' as processed.

## For the next slice

- New exports:
  - src/bot.ts: `BuyHandlerOutcome`.
  - src/utils/honeypot/bytecodeScan.ts: `EIP1967_ADMIN_SLOT`, `EIP1967_BEACON_SLOT`, `UUPS_UPGRADE_SELECTORS`, `eip1167Implementation`, `hasDelegatecall`.
  - .planning/intel/API-SURFACE.md was not staged (card rule); the orchestrator should regenerate it.
- Changes a test may read:
  - The bytecode scan reads the admin slot (EIP-1967 proxy) or the beacon slot (otherwise) with eth_getStorageAt. Its info line is now 'Proxy: implementation scanned too' (was 'EIP-1967 proxy: implementation scanned too').
  - `mutableHits` may carry the four markers after the selectors.
  - Each lock provider makes exactly one HTTP request per check.
  - `telegram.routing.outcome` may log 'skipped-transient'.
  - A Telegram routing refused by the risk gate (for example MAX_OPEN_POSITIONS=0) no longer marks the address processed.
- `check:recordings-compared` still needs a full realpath run (not run, D-120).

## Decisions

- D-376: an EIP-1967 proxy whose implementation has upgradeTo(address) or upgradeToAndCall(address,bytes) (UUPS) is refused (`proxy-upgradeable-uups`).
  - D-256's main clause covers it: "a proxy whose owner can still upgrade it ... is refused".
  - Its parenthetical names only the admin slot and the beacon. A UUPS proxy keeps its admin slot empty and would pass with a clean implementation: the same attack.
  - The orchestrator should mention it to the operator, as one more refused token kind.
- D-377: DELEGATECALL is detected by a walk that tracks reachability. After STOP, JUMP, RETURN, REVERT, INVALID or SELFDESTRUCT, bytes are dead until the next JUMPDEST, which is the EVM's own rule.
  - So the hash bytes of the CBOR metadata, which comes after an INVALID, are not read as DELEGATECALL.
  - CBOR-length stripping was rejected because a crafted tail could hide a reachable DELEGATECALL from it.
  - A reachable DELEGATECALL in an implementation's code also fails closed, because its target is unresolved.
- D-378: a beacon proxy is refused, and its implementation is still scanned. EIP-1167 is decoded only in its exact standard form and its PUSH0 (ERC-7511) form; any other clone falls to the DELEGATECALL fail-closed.
- D-379: the AUD-BUY-055 RED was rewritten before the fix (87e09d0e) and re-measured on the unfixed code.
  - Without the hold, the unfixed bot does not buy. ethers' 250 ms identical-request cache (AbstractProvider cacheTimeout, read in node_modules) hands the failed getCode to the bank's scan, and the scan fails closed.
  - The first version (1c2a9183) held the honeypot round trip for 1 s. On the unfixed code that version measured `bought: true`.
  - That hold never parks once the fix refuses first, and an unparked hold fails the test. So the claim now judges the check's own verdict, with nothing bought as a plain assertion.
- D-380: the Unicrypt lock read, the sibling site of WR-07, is one bounded attempt too.
  - Before, it was 4 bounded attempts plus 7 s of backoff, about 67 s at the default.
  - Money effect: a single failed answer from any lock API now counts no lock from that provider, so the gate is fail-closed, where the old code retried late.
- D-381: AUD-BUY-051 is proven in a railed child (fixtures/goplusHeldAnswer.ts) with real axios and a loopback server that never answers.
  - It cannot run in-process: the in-process harness mocks axios, so axios' idle timeout cannot be modelled there.
  - The child runs `goplusLocks`, a member of the lock gate's and the bank's Promise.all. That link is established by reading the code, not measured. RPC_TIMEOUT_MS is 1000 in the child; the bound is 2 x RPC_TIMEOUT_MS.
- D-382: 'skipped-transient' covers a held D-13 claim and every risk-gate refusal, all reasons included: each judges the bot's state, not the token.
  - Everything else is 'evaluated': not wrapped-native, already sniped, known bad, honeypot, the bank, liquidity, the CP1/CP2 pause aborts, the in-lock risk recheck, and a failed buy.
  - A V2 'skipped-transient' returns at once and tries no other DEX.
- D-383: the V3 low-liquidity alert is sent once per routing, when only low pools were found. Before, it was sent at the first low pool, which ended the routing.
- D-384: only the cases the tasks name are tested. There is no Mudra, beacon, UUPS or unscanned-DELEGATECALL test; those paths are fixed and typechecked, and their unit pins pass.

## Deviations

- [Rule 1] Pins that encoded the old behaviour were updated in each fix commit. No claim changed.
  - test/unit/bytecodeScan.test.ts Test 9: the storage stub answered the implementation address for every slot. It is now slot-specific (no admin).
  - AUD-BUY-016.test.ts: `held.parked()` 4 to 1, and the Mudra request count 4 to 1 (comments updated).
  - test/unit/thirdPartyHttpFence.test.ts: the refused list went from 8 hosts to 2 (one per provider).
  - AUD-BUY-021.test.ts: `intakeScenario` used MAX_OPEN_POSITIONS=0, a risk refusal that is now 'skipped-transient'. That made its processed-set cases fail or pass vacuously. The routing now judges the token and is refused at the honeypot gate (checkV2 reverts).
  - test/integration/anti-rug/botWiring.test.ts Test 25: `resolves.toBeUndefined()` became `resolves.toBe('evaluated')` (V2 and V3).
- The root-pin guard ran from scratchpad/pin4.sh: the card's bash block extracted verbatim, plus `echo PIN OK`. It ran before the first edit and before every commit, and printed PIN OK each time.
- For the 055 RED rewrite, the fix was kept in a scratchpad copy and two single files were restored with `git checkout --`. No stash.
- No temporary worktree was created.
- test/fork/helpers/thirdPartyHttpFence.ts still says "retry() (4 attempts)". That is a historical account of the 24-04 fork run, so it was left as is.

## New and converted test files

- New, each fixedBug with `// closes-finding: <ID>` directly inside its `it`:
  - test/realpath/triage/AUD-BUY-046.test.ts (eip1167-clone-not-scanned, upgradeable-proxy-clean-implementation)
  - AUD-BUY-051.test.ts (goplus-lock-read-unbounded), with the new fixture test/realpath/triage/fixtures/goplusHeldAnswer.ts
  - AUD-BUY-052.test.ts (dust-tier-hides-pool)
  - AUD-BUY-055.test.ts (known-bad-read-fails-open)
  - AUD-BUY-056.test.ts (transient-refusal-marked-processed)
- Updated pins: test/unit/bytecodeScan.test.ts, test/realpath/triage/AUD-BUY-016.test.ts, test/unit/thirdPartyHttpFence.test.ts, test/realpath/triage/AUD-BUY-021.test.ts, test/integration/anti-rug/botWiring.test.ts.

## Tests run

- REDs, each on the unfixed code, knownBug matched:
  - 046: 2 tests.
  - 055: 1 test, both versions.
  - 051: 1 test (child: request reached the held server, not settled at 2 s).
  - 052: 1 test.
  - 056: 1 test.
- Green, the five triage files together: 5 files, 6 tests, 0 failed, 0 unhandled.
- Pins after each fix:
  - 046: AUD-BUY-046 + -014: 2 files, 4 tests, 0 failed. The bytecode-scan unit and integration pins (bytecodeScan, v2/v3HoneypotIntegration, botWiring, killswitchCheckpoints, pauseFlow, exitFailedHeldResume, snipeFailClean, inclusionReconciliation): 9 files, 72 tests, 1 failed (Test 9, fixed above), then 13/13.
  - 055: the known-bad pins (the same integration and unit files, plus AUD-BUY-013 and tokenSafety.test.ts): 10 files, 74 tests, 0 failed.
  - 051: the lock pins (safetyBank/*, lockShare, tokenSafety, thirdPartyHttpFence, snipeFailClean, killswitchCheckpoints, pauseFlow, v2HoneypotIntegration, botWiring, AUD-BUY-016, -028, -032, harness.test): 17 files, 142 tests, 3 failed. All three were the retry-count pins above; after the update, 3 files, 7 tests, 0 failed.
  - 052: AUD-BUY-052, -017, -021, -006, -011, -015, buyClaim, harnessTelegram: 8 files, 44 tests, 0 failed. telegramListener unit, botWiring, pauseFlow: 3 files, 27 tests, 0 failed.
  - 056: the same 8 realpath files plus AUD-BUY-056: 9 files, 45 tests, 2 failed (AUD-BUY-021's two plain cases, fixed above), then AUD-BUY-021 5/5.
  - 056, unit and integration: telegramListener, botWiring, pauseFlow, midRunWalletCheck, preflightInvocation, exitFailedHeldResume, twoStageSigint, inclusionReconciliation, snipeFailClean, buyNonceLock: 10 files, 68 tests, 1 failed (botWiring Test 25, fixed above), then 10/10.
- Gates:
  - typecheck: tsconfig.json, tsconfig.bot.json and tsconfig.fork24.json are clean, after each of 046, 051 and 056.
  - check-realpath-mocks: 0 violations.
  - check:commits: RESULT PASS (0 violations).
  - check.ts --stage triage: RESULT PASS.
- Unit+integration once: 166 files, 1521 tests, 0 failed, 0 unhandled, exit 0. The only error-level lines are the known `No "selectPendingDryRunEvents" export` (9), as in slices 2 and 3.
- Last, test/realpath/scenarios alone, with no other Vitest run: 4 files, 22 tests, 0 failed, exit 0. No recording changed.
