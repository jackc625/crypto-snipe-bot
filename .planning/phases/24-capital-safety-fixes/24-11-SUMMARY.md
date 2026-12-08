---
phase: 24-capital-safety-fixes
plan: 11
subsystem: buy-path
tags: [telegram-intake, minout-floor, v3-depth, refundETH, wrapped-native, factory-rescan, goplus, unicrypt, lp-lock-share, census, honeypot, bytecode-scan, realpath, revert-proof]
status: complete

requires:
  - phase: 24-10
    provides: claimBuy / reserveRiskBudget / submitBuyTx / writeLandedBuy buy pipeline, buy_intents (schema 12)
  - phase: 24-07
    provides: getLogsChunked (src/utils/logRange.ts), the chain WebSocket owner
  - phase: 24-05
    provides: RPC_TIMEOUT_MS bound (boundedRequest.ts rpcTimeoutMs), withNonceLock rebuild
provides:
  - "Telegram intake fail-closed: explicit TELEGRAM_ALLOW_MODE (sender | channel | both | either), empty list denies, boot refuses without it; per-address cooldown, processed only on a 'routed' outcome, in-flight claim, bounded LRU"
  - "src/utils/minOut.ts floorFromQuote / FloorRefused / pctToBps: every buy floor (V2, V3, deliberate private and public legs) in integer bps, never 0"
  - "V3 snipe multicall carries refundETH(); v3LiquidityGate (exported) measures real depth for the V3 handler and the alpha path"
  - "wrapped-native pair filter; factory HTTP poll rescan <PREFIX>_FACTORY_RESCAN_BLOCKS"
  - "GoPlus lock check asks about the token; Unicrypt bounded by RPC_TIMEOUT_MS; public-v2-buy re-recorded as a real base V2 buy"
  - "V2 lock gate: LP_LOCK_MIN_PCT (default 80) over computeLockedShare (src/utils/safetyProviders/lockShare.ts), active per-lock amounts, max across providers, on-chain custody cap, burns once"
  - "simulateSell / maybeApproveForChain deleted; census floor 22, zero unlocked src/ sites"
  - "anti-bot scan, blocklist and unused honeypot adapters removed; alerts say 'not checked'"
  - "mutability scan reads EIP-1967 implementations and matches PUSH4 operands only"
affects: [24-12, 24-13, 24-14, 24-15, 24-16, 24-18, 29]

actuals:
  tokens: 248528
  tasks: 13
  commits: 51
plan_head_before: ea2719b46c4cae2af69e43ffc9de99650c972b0c
plan_head_after: ab6c6d37d5095079979295302916e9fe80034a3f

tech-stack:
  added: []
  patterns:
    - "Normalized per-lock records (LockRecord) from every lock provider, judged by one pure rule (computeLockedShare); a field a provider does not report is null and counts 0"
    - "Measure first, land any buy, then the labelled fixedBug assertion: a reversed fix fails on the label with nothing left running"
    - "Deletion fixes proven through the TypeScript AST of src/ (test/helpers/sourceGraph.ts) plus the graph module's exports, never a source grep"

key-files:
  created:
    - src/utils/minOut.ts
    - src/utils/safetyProviders/lockShare.ts
    - test/unit/minOut.test.ts
    - test/unit/lockShare.test.ts
    - test/realpath/factoryRescan.test.ts
    - test/realpath/triage/AUD-BUY-013.test.ts
    - test/realpath/triage/AUD-BUY-016.test.ts
    - test/realpath/triage/AUD-BUY-017.test.ts
    - test/realpath/triage/AUD-BUY-019.test.ts
    - test/realpath/triage/AUD-BUY-021.test.ts
    - test/realpath/triage/AUD-BUY-032.test.ts
    - .planning/audit/findings/AUD-BUY-041.json
  modified:
    - src/bot.ts
    - src/telegramListener.ts
    - src/alphaDrop.ts
    - src/utils/envNumber.ts
    - src/utils/abis.ts
    - src/chainRegistry.ts
    - src/utils/tokenSafety.ts
    - src/utils/safetyProviders/goplus.ts
    - src/utils/safetyProviders/unicrypt.ts
    - src/utils/safetyProviders/mudra.ts
    - src/utils/honeypot/bytecodeScan.ts
    - scripts/signing-census-exceptions.json
    - .env.example
    - test/.env.test
    - test/realpath/harness/world.ts
    - test/realpath/harness.test.ts
    - test/realpath/scenarios/otherRoutes.test.ts
    - test/realpath/recordings/public-v2-buy.jsonl
  deleted:
    - src/utils/blocklist.ts
    - src/utils/safetyProviders/honeypotIs.ts
    - test/unit/safetyBank/isBlacklistedTokenForChain.test.ts
    - test/unit/safetyBank/checkHoneypotForChain.test.ts

key-decisions:
  - "24-11 V3 depth measure (AUD-BUY-015, UFV-07 agrees): QuoterV2 quoteExactOutputSingle(token->WETH, amount = <PREFIX>_MIN_LIQUIDITY wei) then quoteExactInputSingle with that input must deliver >= the threshold; in-range liquidity()/slot0 rejected (a narrow position inflates it) and exact-input 'did not revert' rejected; the exact-output revert-on-partial behavior of the deployed QuoterV2 is from its source, not fork-measured"
  - "24-11 the V2 lock gate asks every lock provider of the chain (its lock provider, plus GoPlus where GoPlus is its token-security provider: ETH Unicrypt+GoPlus, BSC Mudra+GoPlus, base/arb GoPlus) and passes only at LP_LOCK_MIN_PCT (80) of the LP supply locked (active per-lock amounts, max across providers per locker, capped at the locker's on-chain LP balance) or burned (0x0, 0x..dEaD, read on chain); this adds a GoPlus call to every ETH V2 snipe (bounded 10 s x retry; AUD-BUY-040's latency class)"
  - "24-11 Mudra names no locker contract and the registry holds no Mudra locker, so a Mudra lock record has locker null and counts 0 (fail closed); a BSC lock is counted only through GoPlus, which names the holder; the old Mudra-error fallback to GoPlus is subsumed"
  - "24-11 the Unicrypt locker whose LP balance caps a Unicrypt report is the registry's hardcoded V2 allowlist entry named 'Unicrypt '/'UNCX ' (ETH 0x59d7d55d...); not fork-verified; a wrong address fails closed to GoPlus-only"
  - "24-11 GoPlus lp_holders are read only when GoPlus's dex list names the pair being bought (safety.lock.goplus-pair-not-listed otherwise); is_locked accepted as '1' or 1"
  - "24-11 factory rescan cap 200 blocks, not the plan's 50 (Arbitrum's 36 s is 144 blocks); the WebSocket DEX listener has no rescan (registered as AUD-BUY-041, S3, owner Phase 29)"
  - "24-11 TELEGRAM_ALLOW_MODE has no default; telegramListenerConfigured (TELEGRAM_API_ID, _HASH, _SESSION all non-empty) lives in the dependency-free src/utils/envNumber.ts; src/config.ts still requires the three listener keys, so a real start always needs the mode"
  - "24-11 the mutability scan matches PUSH4 operands by an opcode walk and reads the EIP-1967 implementation slot; a slot read error is scan-failed and an empty implementation proxy-implementation-empty (both fail closed); beacon and other proxy layouts are not read"

patterns-established:
  - "Lock providers return LockRecord[]; only computeLockedShare turns reports into a share"
  - "A removed gate is reported, not hidden: alerts and skip lines carry 'not checked' where it was"

requirements-completed: [CAP-02, CAP-09, CAP-16, CAP-17]

coverage:
  - id: D1
    description: "Telegram intake fail-closed with explicit TELEGRAM_ALLOW_MODE; per-address cooldown, processed only on 'routed', in-flight claim, bounded LRU (AUD-BUY-006, AUD-BUY-021, AUD-BUY-017)"
    requirement: CAP-09
    verification:
      - { kind: e2e, ref: "test/realpath/triage/AUD-BUY-006.test.ts, AUD-BUY-021.test.ts, AUD-BUY-017.test.ts; R2 proofs proofs/wave-B/AUD-BUY-006.json, -021.json, -017.json PROOF VALID", status: pass }
    human_judgment: false
  - id: D2
    description: "No buy reaches the broadcaster without a real floor (V2, V3, deliberate private and public legs); V3 refundETH; real V3 depth gate (AUD-BUY-003, AUD-BUY-033, AUD-BUY-015)"
    requirement: CAP-02
    verification:
      - { kind: e2e, ref: "test/realpath/triage/AUD-BUY-003.test.ts, AUD-BUY-033.test.ts, AUD-BUY-015.test.ts; test/unit/minOut.test.ts; proofs/wave-B/AUD-BUY-003.json, -033.json, -015.json PROOF VALID", status: pass }
    human_judgment: false
  - id: D3
    description: "Gates measure what they claim: wrapped-native pairs, factory rescan, GoPlus token query and Unicrypt bound, 80 percent locked share, proxy-aware PUSH4 mutability scan (AUD-BUY-027, -019, -016, -028, -014)"
    requirement: CAP-02
    verification:
      - { kind: e2e, ref: "test/realpath/triage/AUD-BUY-027, -019, -016, -028, -014 tests, factoryRescan.test.ts, harness.test.ts route-public V2, scenarios/otherRoutes public-v2-buy; test/unit/lockShare.test.ts, bytecodeScan.test.ts; proofs PROOF VALID", status: pass }
    human_judgment: false
  - id: D4
    description: "Dead signing paths deleted (simulateSell, maybeApproveForChain), census floor 22 with zero unlocked src/ sites; dead gates removed with 'not checked' reporting (AUD-BUY-007, -013, -032)"
    requirement: CAP-16
    verification:
      - { kind: e2e, ref: "test/realpath/triage/AUD-BUY-007.test.ts, AUD-BUY-013.test.ts, AUD-BUY-032.test.ts; check-signing-census 0 problems, --check-floor-history 0 problems; proofs PROOF VALID", status: pass }
    human_judgment: false
  - id: D5
    description: "Operator .env gains TELEGRAM_ALLOW_MODE before the bot's next start"
    verification: []
    human_judgment: true
    rationale: "The real .env is the operator's; no agent reads or edits it. R10 preflight (24-14/24-21) names the key if missing."

duration: 4h02m (wall, two agents)
completed: 2026-11-17
---

# Phase 24 Plan 11: Buy intake, floors and safety gates Summary

**Fourteen buy-path findings fixed and proven at their own commits: explicit Telegram allow mode, integer-bps floors on every buy leg, refundETH and a real depth check on V3, wrapped-native pairs and a factory rescan, GoPlus asked about the token with a bounded Unicrypt, an 80 percent locked-or-burned LP share, the signing dead code gone (census floor 22), and gates that could not fire replaced by "not checked".**

## Performance

- **Duration:** 4h02m wall clock, two agents (the first ran Tasks 1-8, this continuation Tasks 9-13 and close-out)
- **Started:** 2026-11-17T07:59:49Z
- **Completed:** 2026-11-17T12:02:05Z
- **Tasks:** 13 of 13
- **Files changed:** 113 (81 outside .planning/), plan range ea2719b..ab6c6d3, 51 commits

## Accomplishments

- AUD-BUY-006 (S1): TELEGRAM_ALLOW_MODE (sender | channel | both | either) is required when the Telegram listener is configured; an empty list the mode uses denies everyone; a missing, empty or unknown mode refuses boot naming the key.
- AUD-BUY-021, AUD-BUY-017 (S3): per-address cooldown; an address is processed only after a 'routed' outcome (handleAlphaDropForChain returns AlphaRoutingOutcome), with an in-flight claim and a bounded LRU (10 000); a V3 alpha drop is judged on the pool's current depth through the shared v3LiquidityGate.
- AUD-BUY-003 (S1, two adjacent commits): every snipe and deliberate-leg floor comes from floorFromQuote (integer bps, rounded down, never 0); a failed or zero quote skips (buy.skip.no-floor) or refuses (DeliberateBuyRefused, buy.fallback.floor-refused).
- AUD-BUY-033 (S1): the V3 snipe sends multicall(deadline, [exactInputSingle, refundETH()]).
- AUD-BUY-015 (S1): v3LiquidityGate measures real depth against <PREFIX>_MIN_LIQUIDITY (reason liquidity-v3-depth).
- AUD-BUY-027 (S1): non-wrapped-native pairs and pools are skipped before any safety read (pair-not-wrapped-native).
- AUD-BUY-019 (S3): every factory HTTP poll also rescans the last <PREFIX>_FACTORY_RESCAN_BLOCKS blocks, each pair evaluated once.
- AUD-BUY-016 (S3): GoPlus is asked about the token and reads lp_holders for the pair being bought; each Unicrypt attempt is bounded by RPC_TIMEOUT_MS; public-v2-buy now records a real base V2 buy on route public.
- AUD-BUY-028 (S1): the V2 lock gate passes only when LP_LOCK_MIN_PCT (80) of the LP supply is in active locks or burned, summed across providers by computeLockedShare (active per-lock amounts, max across providers per locker, on-chain custody cap, burns once, unreported fields count 0).
- AUD-BUY-007 (S1): tokenSafety.simulateSell and bot.ts maybeApproveForChain deleted; three census rows removed; floor 22; census 23 sites, zero unlocked src/ sites.
- AUD-BUY-013 (S2), AUD-BUY-032 (S4): the anti-bot selector scan, the always-empty blocklist (src/utils/blocklist.ts) and the unused honeypot adapters (goplusHoneypotCheck, safetyProviders/honeypotIs.ts, checkHoneypotForChain, legacy checkHoneypot) are deleted; alerts and skip lines say "Antibot: not checked" and "Blocklist: not checked".
- AUD-BUY-014 (S2, confirmed by 24-03): the mutability scan reads an EIP-1967 proxy's implementation and matches selectors only as PUSH4 operands.
- Registered AUD-BUY-041 (S3, owner Phase 29), the WebSocket-path sibling of AUD-BUY-019 the first agent observed.

## Task Commits

First agent (Tasks 1-8, 29 commits ea2719b..346aaa2; its hand-off lists every message):

1. **Task 1 AUD-BUY-006** - `c8661f0` (behavior), proof `c6e864a`
2. **Task 2 AUD-BUY-021** - RED `e9d90ba`, confirmed `2376ad2`, fix `df94c02`, proof `833c03c`
3. **Task 3 AUD-BUY-017** - RED `9e151a3`, confirmed `f9d7c2d`, fix `4be45c8`, proof `a3f1a5f`
4. **Task 4 AUD-BUY-003** - refactor minOut.ts `66f303b`, RED `fd5bbfd`, confirmed `187a41f`, fix A `07431e8` + fix B `a9a4ccb` (adjacent), proof `b61c54a`
5. **Task 5 AUD-BUY-033** - harness refundETH `ce7980d` (test), fix `65dfd34`, proof `a65ce9d`
6. **Task 6 AUD-BUY-015** - harness quoteExactOutputSingle `5c7b421` (test), fix `eadd8ce`, proof `723f8f3`, unit repair `ca17252` (test)
7. **Task 7 AUD-BUY-027** - fix `276e315`, proof `fac0ba0`
8. **Task 8 AUD-BUY-019** - RED `ef2ffa5`, confirmed `3675909`, fix `13cafb3`, proof `346aaa2`

Continuation (Tasks 9-13, 22 commits 346aaa2..ab6c6d3):

9. **Task 9 AUD-BUY-016** - RED `3929ad4`, confirmed `a7a19cc`, fix `aecd83b`, proof `860bf1d`, test naming `8dc69a7`; ledger re-audit rows `53572d6` (docs); AUD-BUY-041 registration `fcf2a92` (docs)
10. **Task 10 AUD-BUY-028** - refactor lockShare.ts `5cb1b77`, harness LP custody `f4dce38` (test), fix `0214732`, proof `eb6e80c`, ledger row `6ec3719` (docs)
11. **Task 11 AUD-BUY-007** - fix `15e04e6`, proof `caf3626`
12. **Task 12 AUD-BUY-013, AUD-BUY-032** - RED `b286c25`, confirmed `859cbbd`, fix `f6bb53b` (AUD-BUY-013), fix `0e59693` (AUD-BUY-032), proofs `f87eeca`, `5187ac8`
13. **Task 13 AUD-BUY-014** - fix `978361f`, proof `ab6c6d3`

**Fixed findings, counted from the Fixes: trailers of ea2719b..ab6c6d3:** 15 trailers over 14 findings (AUD-BUY-003 carries two): AUD-BUY-006, -021, -017, -003, -033, -015, -027, -019, -016, -028, -007, -013, -032, -014.

## R2 proofs (proofs/wave-B/, each validated PROOF VALID again at ab6c6d3; D-61 (f): validated, not re-run)

| Finding | Sev | Fix commits | provedAt | RED x2 labelled claims | GREEN x2 |
|---------|-----|-------------|----------|------------------------|----------|
| AUD-BUY-006 | S1 | c8661f0 | c8661f0 | empty-lists-accept-any-source, sender-only-list-accepts-any-sender | 2/2 |
| AUD-BUY-021 | S3 | df94c02 | df94c02 | global-cooldown-drops-other-address, processed-before-routing, processed-set-unbounded | 3/3 |
| AUD-BUY-017 | S3 | 4be45c8 | 4be45c8 | v3-alpha-drop-block-zero | 1/1 |
| AUD-BUY-003 | S1 | 07431e8 + a9a4ccb | a9a4ccb | v2-quote-failure-sends-zero-amount-out-min, v3-quote-failure-sends-zero-amount-out-minimum, deliberate-private-leg-minout-zero, deliberate-public-leg-zero-quote | 4/4 |
| AUD-BUY-033 | S1 | 65dfd34 | 65dfd34 | v3-multicall-has-no-refund | 1/1 |
| AUD-BUY-015 | S1 | eadd8ce | eadd8ce | thin-pool-passes-min-liquidity-gate | 1/1 |
| AUD-BUY-027 | S1 | 276e315 | 276e315 | non-native-pair-checked-and-bought, non-native-v3-pool-processed | 2/2 |
| AUD-BUY-019 | S3 | 13cafb3 | 13cafb3 | factory-log-only-in-rescan-range-missed | 1/1 |
| AUD-BUY-016 | S3 | aecd83b | aecd83b | goplus-asked-about-pair (base, arb), base-arb-v2-launch-skipped, unicrypt-call-unbounded, mudra-fallback-asks-goplus-about-pair | 57/57 (file tests) |
| AUD-BUY-028 | S1 | 0214732 | 0214732 | unicrypt-one-percent-lock-passes, mudra-one-percent-lock-passes, double-reported-lock-counted-twice, expired-allocations-counted-as-locked | 4/4 |
| AUD-BUY-007 | S1 | 15e04e6 | 15e04e6 | simulate-sell-signs-approve-outside-nonce-lock, dead-signing-functions-still-defined | 2/2 |
| AUD-BUY-013 | S2 | f6bb53b | f6bb53b | antibot-scan-never-fires, blocklist-always-empty | 2/2 |
| AUD-BUY-032 | S4 | 0e59693 | 0e59693 | partial-honeypot-response-read-as-safe | 1/1 |
| AUD-BUY-014 | S2 | 978361f | 978361f | proxy-implementation-not-scanned, selector-substring-false-match | 2/2 |

Every RED run had zero unlabelled failures; every run's wrapper verdict untouched, ledger ok.

## Gates

- **Flip gates (one per task, D-61 (b)), each FLIPS OK with nothing flipped unnamed, nonLoopbackAllowed 0, telegramAllowed 0:** T1-T8 as the first agent recorded (runs in its hand-off); T9 --since 346aaa2 named AUD-BUY-016 (vpu-20261117T100730-18592-c4379c); section 3 step 3 full realpath after the T10 refactor and harness commits --since fcf2a92, none named, none flipped (vpu-20261117T103144-10068-ca7da0); T10 --since fcf2a92 named AUD-BUY-028 (vpu-20261117T105219-1924-ff6748); T11 --since 6ec3719 named AUD-BUY-007 (vpu-20261117T110515-4756-205aa9); T12 --since caf3626 named AUD-BUY-013, AUD-BUY-032 (vpu-20261117T112801-18704-61f738); T13 --since 5187ac8 named AUD-BUY-014 (vpu-20261117T114307-11628-4b4823).
- **End gate (the one full railed run, D-61 (e)):** `bash .planning/phases/24-capital-safety-fixes/gate/wave-gate.sh A C:/Users/jackc/AppData/Local/Temp/claude/6e5f7d5f059d8da4/540dfbd5-6a66-4ebc-bd15-f39195003696/scratchpad/p11/gate-A`, foreground (moved to the background by the harness after 180 s; waited for its output, nothing else started) at HEAD ab6c6d3: **GATE_FAIL=0**; tsc x3 ok; full railed suite 278 files, 2049/2049 passed (unit 1167, integration 267, realpath 615), 0 failed, 0 skipped, no "Vitest caught" line; wrapper verdict untouched, manifest equal, ledger ok, report ok; run vpu-20261117T115333-5940-fba56d, nonLoopbackAllowed 0, telegramAllowed 0; check-recordings-compared --run-log ok; both mock gates ok; census ok; red-proof-conversions --check-manifest ok; check-commit-taxonomy ok; check.ts --stage triage RESULT PASS fail=0 pending=0; --stage phase24 --through-wave A RESULT PASS fail=0 pending=53; src/scripts/dashboard clean; GATE-RESULT.json verdict pass, wave A, head ab6c6d37d509, report sha256 67872b4d...ad66d. Only this SUMMARY and the STATE/ROADMAP commit follow it (docs only).
- **AC-10 repeatability:** the plan's new or converted realpath files (triage AUD-BUY-006, -021, -017, -003, -033, -015, -027, -019, -016, -028, -007, -013, -032, -014, factoryRescan.test.ts, harness.test.ts, scenarios/otherRoutes.test.ts) run three times with the JSON reporter: 17 files, 101 tests, 101 passed each time, 31 fixedBug records, identical test lists, statuses and records (AC-10 IDENTICAL).
- **Timing:** the slowest test of this plan's files in the gate run is AUD-BUY-007 dead-signing-functions-still-defined at 2.6 s (realpath limit 15 s; the behavioral AUD-BUY-007 case keeps its existing explicit 60 s limit); every other plan test is under 2.4 s, so none needed a new { timeout }.
- **Register:** check.ts --stage partial, consolidation, triage PASS (fail 0, pending 0) after the AUD-BUY-041 registration; census `23 transaction-signing sites (locked 11, unlocked 12, unknown 0, dead 0), floor 22`, all 12 unlocked in scripts/; --check-floor-history 0 problems.

## Named-mutation and pre-commit REDs (plain cases and mechanisms the fixes create)

- T1: telegramListenerConfigured written as the bot-token-and-chat check -> envExampleSpecs alerts-only, listener-without-alerts and one-listener-key-empty cases fail (3).
- T2: processed mark ignoring the outcome -> the no-pair plain case and processed-before-routing fail; in-flight check removed -> the duplicate case fails.
- T3: alpha path ignoring the gate's refusal -> the liquidity-low plain case fails.
- T5 / T6 harness self-tests RED before their world.ts changes; T6 alpha plain case RED on the parent's src.
- T8: evaluated-set check removed -> factoryRescan.test.ts "expected 3 to be 1".
- T10: ">= minBps" written ">" -> the 80 percent case fails; the minimum written "x 100 - 100" -> the 79 percent case fails; the harness LP-custody self-test RED before the world.ts change.
- T11, T12: each new or converted claim checked RED before committing, with the parent's src restored: AUD-BUY-007 (both claims, one signed approve; three declarations), AUD-BUY-032 (stricter correct, label).
- T13: matching restored to a substring test -> unit test 7 (selector only in PUSH32 data) fails.

## Decisions Made

Carried from the first agent (Tasks 1-8):
- T1: envRuleProblems / assertEnvRules / readTelegramAllowMode / EnvRuleError (ENV_RULE_INVALID) live in src/utils/envNumber.ts; boot calls assertEnvRules() right after assertEnvNumbers(), before preflight and any resume; blank listener keys count as not configured; an invalid set value is refused even when the listener is not configured; test/.env.test sets TELEGRAM_ALLOW_MODE=either; rejected sources log op telegram.rejected with the mode.
- T2: processed is keyed chain:address; startTelegramListener(contexts, { processedCap }) is a function-parameter seam (default 10 000).
- T3: handleNewV3PoolForChain's 8th parameter liquidity 'mint-wait' | 'present'; a liquidity-low alpha skip returns 'no-pair' (retryable), op alpha.v3.liquidity-low.
- T4: the `|| 5` slippage fallback is gone (0 percent now refuses); rounding down makes every recorded buy amountOutMin 1 wei lower (18 recordings re-recorded and decoded); computePublicMinOut stays only for the exit paths until 24-16; DeliberateBuyRefused exported from bot.ts.
- T5: UFV-08 agrees; the wrap-only-what-is-consumed alternative was already recorded (D-52, STATE 23-05), so no AC-47 stop; the shared fixture triage/fixtures/AUD-EXIT-002-position.ts V3_ROUTER gained the refundETH fragment (decoding only).
- T6 (the V3 depth measure, required by Task 13): quoteExactOutputSingle(token -> WETH, amount = <PREFIX>_MIN_LIQUIDITY wei, no price limit), then quoteExactInputSingle(token -> WETH, that input) must deliver at least the threshold; measured = the WETH delivered; any failure refuses with reason liquidity-v3-depth (op buy.skip.liquidity-v3-depth). Rejected: in-range liquidity()/slot0 (a narrow position at the current tick inflates in-range liquidity with almost no capital) and exact-input "did not revert" (UFV-07). checkMinLiquidity removed. Caveat: the exact-output revert-on-partial behavior of the deployed QuoterV2 is from its source, not fork-measured; the exact-input re-check covers a quoter that answered a partial fill.
- T7: no alert on the pair-not-wrapped-native skip (routine).
- T8: FACTORY_RESCAN_BLOCKS max 200 instead of the plan's 50 (Arbitrum's 36 s = 144 blocks; one getLogs call either way); the WebSocket listener has no rescan (registered as AUD-BUY-041).

This continuation (Tasks 9-13):
- T9: GoPlus lp_holders are read only when GoPlus's dex list names the pair being bought; is_locked read with goplusFlagSet (String(v) === '1'); percent typed string | number; the Unicrypt bound is axios' timeout plus withTimeout (the bloXroute relay pattern); the legacy single-chain isLiquidityLocked (dead) got the same bound; its dead hard-coded chainId is left for the Phase 25 dead-code wave.
- T10: the lock-gate design in key-decisions (multi-provider, custody cap, Mudra locker null, Unicrypt locker from the registry allowlist, burns read on chain, the old >90 percent burn fallback absorbed into the 80 percent rule); a refusal logs op safety.lock.share-low with the share, minimum, providers, counted lockers, burns and every ignored lock; a pass logs the same fields without an op, so no recording changes.
- T11: no real alternative to deletion (AC-47): both functions were unreachable. No Phase 23 mutant row targeted the deleted code (nothing retired).
- T12: the legacy checkHoneypot (dead, the finding's sibling with the same shape) is deleted with the adapters; AUD-BUY-032's converted correct is made stricter to require it absent. ctx.chain.safetyApis.honeypot and CONFIG.honeypotCheckURL stay as configuration with no reader.
- T13: a selector counts only as a PUSH4 operand found by walking the opcodes (PUSH data skipped); a non-zero EIP-1967 implementation slot makes the implementation's code scanned too; slot-read error and empty implementation fail closed.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Reference reading (first agent)** - The first agent did not read checkpoints.md, worktree-path-safety.md, executor-examples.md or the summary template in full (context budget); this continuation read all of them, and the summary template, in full before work and before this SUMMARY.

**2. [Rule 3 - Blocking] Additive, self-tested harness capabilities, each in its own test commit (24-FIX-PROTOCOL.md section 4)** - ce7980d (SwapRouter02 refundETH in multicall), 5c7b421 (QuoterV2 quoteExactOutputSingle), f4dce38 (the V2 pair answers LP balanceOf for sc.lpLockCustodian, the registry UNCX locker; the GoPlus token answer names it with the exact LP supply). No rail file or rail allow-list changed.

**3. [Rule 1 - Bug] A unit test left red between commits (first agent)** - eadd8ce (AUD-BUY-015) left test/unit/mevStrategies/inclusionReconciliation.test.ts failing (its ethers mock lacked quoteExactOutputSingle) because only part of the unit suite ran; found in Task 7 by the whole unit run, repaired test-only in ca17252. This continuation ran the whole unit and integration projects (and, from Task 10, the whole realpath project) on the working tree before every fix commit.

**4. [Rule 3 - Blocking] check.ts --stage phase24 FAILed on the TESTI ledger (found in Task 9)** - Tasks 1 and 8 changed test/.env.test without its post-base ledger re-audit row; 53572d6 added the two rows (c8661f0, 13cafb3) and 6ec3719 the LP_LOCK_MIN_PCT one, each reviewed in full, findings none.

**5. [Rule 2 - Missing critical] Task 9 acceptance text** - the converted harness and scenario tests first named the Vitest context testCtx (the scenario's ChainContext is ctx there), and a comment quoted the old "looks fixed" message the Task 9 gate counts; 8dc69a7 renamed (fixedBug(ctx, ...), the chain context chainCtx) and reworded, test-only, the fixedBug expressions byte-unchanged.

**6. [Rule 2 - Missing critical] BSC Mudra-only locks count 0** - the plan names "the locker contract" as each Unicrypt and Mudra record's locker; Mudra's answer names none and the registry has no Mudra locker address, so per the plan's own rule ("a field the provider does not report is null, never guessed") the record's locker is null and it counts 0 (fail closed). BSC locks count through GoPlus, which the gate now asks on every chain whose token-security provider it is. BSC is not enabled.

**7. [Rule 2 - Missing critical] The gate asks GoPlus on ETH and BSC as well** - D-15's "summed across lock providers" and the plan's double-reported-lock claim (GoPlus and Unicrypt reporting one lock) need both providers asked; ETH V2 snipes now make one bounded GoPlus call more (10 s per attempt, retry() 3 times; the AUD-BUY-040 latency class, Phase 29).

**8. [Rule 1 - Bug] Tests pinning deleted code** - test/unit/tokenSafety.test.ts lost the 2 legacy isBlacklistedToken and 4 legacy checkHoneypot tests (notes in their place), test/unit/safetyBank/isBlacklistedTokenForChain.test.ts and checkHoneypotForChain.test.ts were deleted with their functions, test/unit/thirdPartyHttpFence.test.ts drives the new lock gate (Unicrypt and GoPlus refused 4 attempts each, decided from the burned LP), test/unit/safetyBank/isLiquidityLockedForChain.test.ts covers the new gate, and the vi.mock / vi.doMock of the deleted src/utils/blocklist were removed from six test files (a mock of a missing module is the AUD-TESTQ-002 defect class). AUD-BUY-028's launchAndDecide helper reads c.isBlacklisted !== true after AUD-BUY-013 removed the field (its fixedBug expressions unchanged; a fix must flip only its own finding's tests).

**9. [Rule 3 - Blocking] Heredocs mangle backticks on this machine** - edits with backticks went through Write-tool scripts in the scratchpad.

---

**Total deviations:** 9 (5 Rule 2/3 blocking or missing-critical in this continuation, 3 carried from the first agent, 1 tooling). **Impact:** each keeps the plan's rules (fail closed, never guessed, one proof per finding); no scope added beyond the findings' own sibling sites.

## Severity changes and new registrations (operator standing instruction 2026-11-11, "All the bugs are going to get fixed. The S1, 2 or whatever doesn't matter. Don't interrupt sessions to ask me about upgrading or downgrading")

- **AUD-BUY-041 registered (S3, capital none, classes C08 and C10, owner Phase 29, no card), fcf2a92:** on a WebSocket chain (ETH, as the operator runs it) a factory log the live subscription never delivers while the socket stays open is never evaluated; the AUD-BUY-019 rescan runs only in the HTTP pollers and the WebSocket listener replays missed blocks only after a reconnect. Checked against the register first: AUD-BUY-019 covers the pollers, AUD-BUY-008 / AUD-ANTIRUG-001 a dropped socket; none covers this. S3, so not a D-STOP-THE-LINE stop; its recommendation names OD-33 / D-16 should the operator want it in Phase 24. A code reading: the harness cannot withhold one log from an open subscription today.
- No severity of an existing finding was changed.

## Harness limits relied on

AUD-BUY-016 (every landed V2 buy on base and Arbitrum failed the lock check) until this plan's Task 9 fixed it; from aecd83b the base and Arbitrum V2 buys land in the harness (harness.test.ts route-public V2, public-v2-buy). AUD-ANTIRUG-025 and AUD-TX-028 are fixed; no test here holds an RPC read.

## Issues Encountered

- A full-suite command and a validation loop were moved to the background by the harness after 180 s (the gate, one proof, one validate loop); each was waited for to completion with nothing else started, and each completed with exit 0.

## User Setup Required

**The operator's real .env must gain `TELEGRAM_ALLOW_MODE` before the bot's next start.** src/config.ts requires TELEGRAM_API_ID, TELEGRAM_API_HASH and TELEGRAM_SESSION, so the Telegram listener is always configured on a real start, and boot now refuses without the mode ("TELEGRAM_ALLOW_MODE is required: set it to sender, channel, both or either (see .env.example)"). There is no default (ruling D-10). Allowed values:
- `sender`: a message is accepted only when TELEGRAM_ALLOWED_SENDERS contains its sender id.
- `channel`: only when TELEGRAM_ALLOWED_CHANNELS contains its chat id.
- `both`: only when both lists contain them (sender in the sender list AND chat in the channel list).
- `either`: when one list contains its value.
A list the chosen mode uses that is empty allows no one (before, "empty" meant allow all). .env.example documents the key with these values (line 54-55). LP_LOCK_MIN_PCT (default 80) and the four <PREFIX>_FACTORY_RESCAN_BLOCKS keys are optional with documented defaults. The R10 preflight (24-14 / 24-21) names any missing required key.

## Next Phase Readiness

- 24-12: the buy pipeline keeps 24-10's claim, reservation and intent handling; the V3 snipe batch is multicall with refundETH; floors come from src/utils/minOut.ts floorFromQuote. The `preempted-by-antirug` reason and `takeover` tag stay reserved for 24-12.
- 24-13 inherits: executeDeliberateBuy's two legs already floor through floorFromQuote and refuse with DeliberateBuyRefused / buy.fallback.floor-refused; the deliberate buy still has no intent row or claim (24-13 moves it into the main bot).
- 24-14: the R10 preflight reads the shared env rule evaluator (envRuleProblems, ENV_RULE_KEYS with TELEGRAM_ALLOW_MODE's requiredWhen: telegramListenerConfigured) from the dependency-free src/utils/envNumber.ts.
- 24-15 (Wave B gate): 14 author records to validate in proofs/wave-B for this plan; the census floor ratchets to the measured 23; render the register (AUD-BUY-041 is new).
- 24-16: computePublicMinOut is still used by the exit paths; floorFromQuote is ready for them.
- Phase 29: AUD-BUY-041 (WebSocket factory rescan), AUD-BUY-040 (retry schedule, now also on the ETH GoPlus lock call), the EIP-1967 beacon / other proxy layouts the mutability scan does not read, and a fork check of the registry's Unicrypt locker address.

## Self-Check: PASSED

- Created files present: src/utils/minOut.ts, src/utils/safetyProviders/lockShare.ts, test/unit/minOut.test.ts, test/unit/lockShare.test.ts, test/realpath/factoryRescan.test.ts, test/realpath/triage/AUD-BUY-013.test.ts, -016, -017, -019, -021, -032, .planning/audit/findings/AUD-BUY-041.json, the 14 proof records in proofs/wave-B/ (FOUND, checked with test -f).
- Deleted files absent: src/utils/blocklist.ts, src/utils/safetyProviders/honeypotIs.ts.
- All 51 commits of ea2719b..ab6c6d3 are ancestors of HEAD (git merge-base --is-ancestor for each fix and proof commit listed above: FOUND).
- Acceptance checks re-run at ab6c6d3: .env.example has TELEGRAM_ALLOW_MODE with [REQUIRED and the four values, LP_LOCK_MIN_PCT=80, ETH_FACTORY_RESCAN_BLOCKS=3; no "empty = allow all"; goplus.ts has no `is_locked !== 1`; the "AUD-BUY-016 looks fixed" count in harness.test.ts and otherRoutes.test.ts is 0; no SUSPECT tag names AUD-BUY-033 or AUD-BUY-016; scripts/signing-census-exceptions.json has "floor": 22 and no simulateSell / maybeApproveForChain row; no non-comment src reference to simulateSell or maybeApproveForChain; the two AUD-BUY-003 fix commits adjacent.

---
*Phase: 24-capital-safety-fixes*
*Completed: 2026-11-17*
