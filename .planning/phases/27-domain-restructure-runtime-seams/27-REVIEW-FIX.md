---
phase: "27"
fixed_at: 2026-12-20T17:16:16Z
review_path: .planning/phases/27-domain-restructure-runtime-seams/27-REVIEW.md
iteration: 1
findings_in_scope: 7
fixed: 7
skipped: 0
status: all_fixed
---

# Phase 27: Code Review Fix Report

**Fixed at:** 2026-12-20, by the gsd-code-fixer agent: `fe9ef95b..d5c24046` (19 commits) for the seven items, then `d5c24046..7d19d588` (7 commits) for the two additions below.
**Source review:** .planning/phases/27-domain-restructure-runtime-seams/27-REVIEW.md
**Iteration:** 1
**Scope:** all 6 review findings, plus the security audit's open item T-27-34. Operator's answer, 2026-12-20: "Fix all 7 now (Recommended)", recorded as D-50 to D-55 in 27-CONTEXT.md (`808d1c56`).

**Summary:**
- Findings in scope: 7. Fixed: 7. Skipped: 0.
- Two more fixes outside the review, ruled the same day, are under "Additions outside the review". They are not counted above.
- The five `src/` bugs are registered as AUD-BUY-071, AUD-BUY-072, AUD-TX-069, AUD-TX-070 and AUD-DB-049, with cards OD-86 to OD-90. Each has a failing test commit, then the fix, then its closure record.
- No recording changed. None of the protected invariant test files was touched.
- The recorded fork run predates these commits, so it no longer covers the final code.

## Fixed Issues

### CR-01: The buy gate passes an EIP-7702 delegated account as an immutable token

**Files modified:** `src/safety/honeypot/bytecodeScan.ts`
**Commits:** 5efc19fb (failing test), 83d42eaf (fix), 21081ec0 (closure). AUD-BUY-071, OD-86, D-50.
**Applied fix:** The gate refuses a token whose code is exactly `0xef0100` and 20 bytes, and a proxy or clone whose implementation's code is. The hit is `eip7702-delegated-account`, with its own log line. It is added only when nothing else refused the token, so every existing refusal keeps its exact hits. (The review's suggested early return would have replaced some of them.)
**Proof:** Two real ETH launches through the harness were bought on the old code, and are refused now.

### WR-01: The V2 snipe break-up lost `submittedHash = realHash`

**Files modified:** `src/execution/snipeV2.ts`
**Commits:** 34ef76be (failing test), 035d242b (fix), af70738c (closure). AUD-BUY-072, OD-87, D-51.
**Applied fix:** The assignment is back, as V3 has it. No V3 test covered both failed reads, so the test file has a V3 twin, which passed before the fix too.

### WR-02: An undecided anti-rug takeover can hold the wallet lock without limit

**Files modified:** `src/submission/txSettle.ts`, `src/submission/txSettle.steps.ts`, `src/submission/settleTakeover.ts`
**Commits:** 09b94b4a (failing test), 36e91c9c (fix), 4355e427 (closure, with the correction in AUD-TX-068). AUD-TX-069, OD-88, D-52.
**Applied fix:** The undecided state is bounded by PUBLIC_TX_WAIT_MS from when the nonce was first seen consumed. Then the settle ends `preempted-by-antirug`, sends one TAKEN OVER alert that says the taker's transaction could not be read, and releases the lock.
- Both ways in are covered: the main receipt check and the consumed-nonce scan.
- If the receipt is hidden again when the deadline comes, the outcome is the same takeover. It used to be `nonce-consumed` with no hash and no alert.
- A reorg that un-mines the nonce restarts the clock.
- One failed read is still decided at the next check (AUD-TX-068).

**Caller check (by reading; D-52 has the list):** A taker signs only an approval or a sell, so only an approval can be re-sent unchanged. Approve-at-buy reads the allowance again. An exit's approval ends that exit uncounted, and the next poll reads the allowance again. Buys and the bloXroute cancel can never equal a taker's transaction.

### WR-03: Three public sends release the nonce lock when their broadcast times out

**Files modified:** `src/submission/broadcastSigned.ts` (new), `src/submission/mev/passthrough.steps.ts`, `src/exit/publicFallbackV2.steps.ts`, `src/exit/publicFallbackV3.steps.ts`, `src/execution/deliberateBuy.steps.publicleg.ts`
**Commits:** ceb94471 (failing test), 909ebf2d (fix), 0b89b250 (closure). AUD-TX-070, OD-89, D-53.
**Applied fix:** Passthrough's rule for a broadcast with no answer is now one shared helper, used by the three sends as well. Such a transaction goes on to its settle with the lock held. A refusal the node answered is still thrown. Passthrough's behavior and log lines are the same, and bloXroute is not touched.
**Not covered here:** the approvals, fixed afterwards (see Additions outside the review).

### IN-01: Two doc comments sit on the wrong function

**Files modified:** `src/exit/liveState.ts`, `src/exit/pollStrategy.ts`
**Commit:** b64934e4. D-55.
**Applied fix:** Both comments moved above their own functions, text unchanged.

### IN-02: A whitespace-only `*_WS_URL` is "unset" to the schema but not to the registry

**Files modified:** `src/chain/registry.ts`
**Commits:** fdd1b2e1 (failing test), b6e4ae26 (fix), 9c73dd4b (closure). AUD-DB-049, OD-90, D-54.
**Applied fix:** Both reads trim before their fallback.

### T-27-34: A script reads ETH_RPC_URL directly (security audit)

**Files modified:** `scripts/audit-honeypot-checker.ts`, `test/unit/config/od63Rules.test.ts`
**Commits:** 01c60097 (failing invariant), d5c24046 (fix). D-55.
**Applied fix:** The script uses `resolveEthRpcUrl()`. The invariant now lists every direct read of ETH_RPC_URL outside `src/config/` by file and line; the script was the only hit.

## Additions outside the review

These are the two items the fixes above had left open in `deferred-items.md`. Operator's answer, 2026-12-20: "Fix both now (Recommended)", recorded as D-56 and D-57 in 27-CONTEXT.md (`69b6883e`). Both entries are marked resolved.

### Approvals whose broadcast got no answer

**Files modified:** `src/submission/broadcastSigned.ts`, `src/submission/privateApproval.ts`, `src/exit/publicFallbackV2.steps.ts`, `src/exit/publicFallbackV3.steps.ts`
**Commits:** c174c3a5 (failing test), cd3a2ceb (fix), 50c2ee1a (closure). AUD-TX-071, OD-91, D-56.
**Applied fix:** The four fallback approvals and the public approval in `privateApproval.ts` are signed first, then broadcast through the shared helper. One with no answer goes on to the same settle with the lock held. A refusal the node answered is still thrown.
- **Same calls and bytes:** the full RPC log (methods, parameters, order) and the signed transactions of the five sends were compared before and after in one scratch run, and are identical.
- **Census:** unchanged at 17 sites (15 locked, 2 unlocked scripts, 0 unknown). No signer-set or exceptions row changed.
- **Test stubs:** three exitEngine unit files model the signed-first send too. No assertion changed.
- **Base only:** the send in `privateApproval.ts` runs only on a passthrough chain, so its test uses Base, which the harness can drive and the boot refuses.

### Whitespace-only auth keys and RPC URLs

**Files modified:** `src/chain/registry.ts`, `src/ops/preflight/checks/crossEnv.ts`
**Commits:** 170514d8 (failing test), eebc9723 (fix), 7d19d588 (closure). AUD-DB-050, OD-92, D-57.
**Applied fix:** `FLASHBOTS_AUTH_KEY` and the RPC URLs of bsc, base and arb are trimmed before the "is it set" checks, so the existing "missing" refusal appears at the preflight and at the boot. `BLOXROUTE_AUTH_HEADER` had the same form and is fixed too. No other read in the registry has it. No value is logged.

## Open item (deferred-items.md, for the operator)

- **Whitespace-only Telegram settings count as set** (not capital). The preflight's Telegram rule and the alert sender test `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` without trimming. Found by reading, not tested.

## Verification

All checks ran in the main checkout; no worktree was used (`workflow.use_worktrees` is false).

- **Per fix:** typecheck, check:vi-mock, check:census, check:deps, format:check, check:sizes `--files` and `--functions`, the finding's own tests, and the pins of each money-path function changed. All passed.
- **At the end, on `d5c24046` and again on `7d19d588`:** knip, check:cycles, check:realpath-mocks, check:commits, `check-restructure-commit.ts --phase 27` (524, then 531 commits judged, 0 failed) and `check.ts --stage triage` (fail=0). All passed.
- **Recordings:** none changed. The `otherRoutes` recordings, which hold a public approval, were compared once after the approvals fix and are equal.
- **Not run:** the full suite, the wave gate and the fork run.
- **Limit of WR-01's fix:** ethers keeps an answer for 250 ms, a failed one too. If the retry comes within 250 ms of the failed gas read, it gets the same failure and the gas stays empty. This has the same cause as H1 and H2, which Phase 29 owns.

---

_Fixed: 2026-12-20T17:16:16Z_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
