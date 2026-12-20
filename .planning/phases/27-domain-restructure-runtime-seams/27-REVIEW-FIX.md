---
phase: "27"
fixed_at: 2026-12-20T17:16:16Z
review_path: .planning/phases/27-domain-restructure-runtime-seams/27-REVIEW.md
iteration: 1
findings_in_scope: 7
fixed: 6
skipped: 1
status: partial
---

# Phase 27: Code Review Fix Report

**Fixed at:** 2026-12-20, by the gsd-code-fixer agent: `fe9ef95b..d5c24046` (19 commits) for the seven items, then `d5c24046..7d19d588` (7 commits) for the two additions below.
**Source review:** .planning/phases/27-domain-restructure-runtime-seams/27-REVIEW.md
**Iteration:** 1
**Scope:** all 6 review findings, plus the security audit's open item T-27-34. Operator's answer, 2026-12-20: "Fix all 7 now (Recommended)", recorded as D-50 to D-55 in 27-CONTEXT.md (`808d1c56`).

**Summary:**
- Findings in scope: 7. Fixed: 6. Undone: 1 (WR-03, by the operator's ruling D-62; see "Third review of the broadcast work"). All 7 were fixed first.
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
**Undone** by `94d14300` (D-62, 2026-12-20). AUD-TX-070 is confirmed again, owner Phase 29, fix before any live start; see "Third review of the broadcast work".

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
- **Undone** by `94d14300` (D-62). AUD-TX-071 is confirmed again, owner Phase 29.

### Whitespace-only auth keys and RPC URLs

**Files modified:** `src/chain/registry.ts`, `src/ops/preflight/checks/crossEnv.ts`
**Commits:** 170514d8 (failing test), eebc9723 (fix), 7d19d588 (closure). AUD-DB-050, OD-92, D-57.
**Applied fix:** `FLASHBOTS_AUTH_KEY` and the RPC URLs of bsc, base and arb are trimmed before the "is it set" checks, so the existing "missing" refusal appears at the preflight and at the boot. `BLOXROUTE_AUTH_HEADER` had the same form and is fixed too. No other read in the registry has it. No value is logged.

## Re-review of the fix diff

A review of `fe9ef95b..7d19d588` found five problems. Operator's answer, 2026-12-20: "Finish it properly (Recommended)", recorded as D-58 to D-60 in 27-CONTEXT.md (`5edfd410`). All five are fixed in `5edfd410..c3e9b1f8` (10 commits). They are not counted in the summary above.

### 1. Errors after which the node may hold the transaction were taken for a refusal

**Files modified:** `src/submission/broadcastAnswer.ts` (new), `src/submission/broadcastSigned.ts`
**Commits:** 8b56e7ae (failing test), 1a3158f2 (fix), 1701fbd0 (closure). AUD-TX-072, OD-93, D-58.
**Applied fix:** The rule is reversed. Only a JSON-RPC error answered to eth_sendRawTransaction about this transaction is thrown. "Already known" is a success. Every other failure means it may have landed: a socket error, a failed eth_blockNumber beside the send, a missing batch entry, a 200 that is not JSON, or a node answer that says nothing about the transaction. The file's header lists each shape. This corrects WR-03 and the approvals fix above, and passthrough's older rule.

### 2. An unanswered send that never reached the node was never sent again

**Files modified:** `src/submission/txSettle.steps.resend.ts` (new), `src/submission/txSettle.ts`, `txSettle.steps.ts`, `txSettle.steps.replace.ts`, `settleTakeover.ts`, `broadcastSigned.ts`
**Commits:** the same as problem 1 (one fix commit: the stricter rule holds the lock more often, so it needs the re-send). AUD-TX-073, OD-93, D-58.
**Applied fix:** The signed bytes go to the settle, which sends them again at each check while the nonce is pending, until they land or a replacement takes their place. A send the node answered makes the same calls as before.
- Not sent again while an anti-rug op waits or the exit was upgraded, nor once the nonce was lent. The last rule was the orchestrator's addition, not the operator's ruling, whose words were only "the bot keeps re-sending the same signed transaction until it lands or is replaced" (D-58, corrected). It stays for now because of AUD-TX-075 below.
- An accepted or unanswered replacement takes the place of the older bytes. A replacement the node refused replaced nothing, so the older bytes are still sent.
- No answer to a re-send releases the lock. The stuck alerts say the transaction is being sent again.
- **Left open:** AUD-TX-076, below.

**Problems 1 and 2 undone** by `94d14300` (D-62). AUD-TX-072 and AUD-TX-073 are confirmed again, owner Phase 29.

### 3 and 4. The undecided takeover: empty scans, and the time in its alert

**Files modified:** `src/submission/txSettle.steps.ts`, `src/submission/txSettle.ts`
**Commits:** c09f6335 (failing test), cf0ab623 (fix), aa643037 (closure). AUD-TX-074, OD-94, D-59.
**Applied fix:** Empty scans are not counted while a mined taker is undecided, and their count starts again after a reorg. The alert tells the time since the taker's transaction first could not be read. Both correct WR-02.

### 5. Whitespace-only Telegram settings

**Files modified:** `src/infra/notifier.ts`, `src/ops/preflight/checks/crossEnv.ts`
**Commits:** 971c2041 (failing test), 04bf8466 (fix), c3e9b1f8 (closure). AUD-DB-051, OD-95, D-60.
**Applied fix:** The alert sender and preflight rule 3 read blank as unset, with their existing messages.

**Checks:** run in the main checkout. Per fix: the fast checks, the new tests, and the related AUD-TX tests and pins, all passed. At the end: knip, check:cycles, check:realpath-mocks, check:commits, `check-restructure-commit.ts --phase 27` (541 commits judged, 0 failed) and `check.ts --stage triage` (fail=0), all passed. No recording changed. Not run: the full suite, the wave gate and the fork run.

### Open, owner Phase 29, fix before any live start

Operator's answer, 2026-12-20: "Phase 29 (Recommended)" (the label and wording were the orchestrator's), recorded as D-61. Both were found by reading, have no test yet, and are register candidates. Details are in `deferred-items.md`.

1. **AUD-TX-075** (S2, capital LOSS, OD-96), to be fixed first: an Emergency Sell All takeover that an anti-rug exit upgrades can send a second bundle on the lent nonce without recording it with the lender, which may then sign a replacement against it. It is older than Phase 27.
2. **AUD-TX-076** (S3, capital STRAND, OD-97): an unanswered send that never reached a node is not sent again once its nonce was lent. If no higher bid fits, the wallet lock is held until a later anti-rug op takes the nonce or the bot restarts.

## Third review of the broadcast work

A third review of the broadcast work (WR-03, the approvals, and problems 1 and 2 of the re-review) found 1 blocker, 3 warnings and 4 info items. Operator's answer, 2026-12-20: "Undo it, Phase 29 does it (Recommended)"; the label and wording were the orchestrator's. Recorded as D-62 in 27-CONTEXT.md. The option's description said that sends and approvals go back to exactly how they were before that day: a timeout releases the lock, which can cost gas and a false "failed exit"; no double buy or sale was found.

### The undo

| Commit | What |
|--------|------|
| `94d14300` | `behavior(27-findings)`, citing OD-89, OD-91 and OD-93: undoes `909ebf2d`, `cd3a2ceb` and `1a3158f2` in `src/` and nothing else |
| `c75252da` | `test(27-findings)`: AUD-TX-070 to AUD-TX-073 proved again as knownBugs of today's code |
| `33d69e1c` | `docs(27-findings)`: D-62, the register (cards and findings) and `deferred-items.md` |

- **Back to `fe9ef95b`:** `publicFallbackV2.steps.ts`, `publicFallbackV3.steps.ts`, `deliberateBuy.steps.publicleg.ts`, `passthrough.steps.ts`, `privateApproval.ts`, `txSettle.steps.replace.ts`. Deleted: `broadcastSigned.ts`, `broadcastAnswer.ts`, `txSettle.steps.resend.ts`. `settleTakeover.ts` is as at `36e91c9c`. `txSettle.ts` and `txSettle.steps.ts` differ from `1a3158f2^` only by `cf0ab623` (AUD-TX-074, kept).
- **Kept:** CR-01, WR-01, WR-02, AUD-TX-074, the blank settings, the script and the comment moves.
- **Census:** 17 sites (15 locked, 2 unlocked), 0 unknown.
- **Tests:** each of AUD-TX-070 to AUD-TX-073 keeps a knownBug proof in its own triage file (D-43 convention, as AUD-BUY-069). AUD-TX-072 and AUD-TX-073 now go through the passthrough strategy, the one public send with a may-have-landed rule today. The three exitEngine unit stubs and the integration mevStrategies stub are back to their `fe9ef95b` form.
- **Removed test cases**, which tested only the undone re-send design: AUD-TX-070 "v2 fallback sell: a 502 from the gateway ... the settle resends it on its nonce"; and AUD-TX-073's ten cases (the V2 sell re-sent at a 50 gwei base fee, a reset socket re-sent, the block-number failure re-sent, an answered send never re-sent, a refused re-send keeps the lock, nothing re-sent once lent, an anti-rug op during a hanging re-send, an anti-rug op that waits, a replacement's bytes re-sent, a refused replacement's first bytes re-sent), replaced by one proof that an unanswered passthrough send is never sent again.
- **Register:** AUD-TX-070 to AUD-TX-073 are confirmed again (`set-triage.ts --phase 24`, the form AUD-BUY-069 has), owner Phase 29, tagged fix before any live start. Cards OD-89, OD-91 and OD-93 take `later-phase` with D-62 (`set-ruling.ts`).

### The findings (design input for Phase 29)

1. **BLOCKER 1** (`broadcastAnswer.ts:69-70`): an unrecognised JSON-RPC error answered to eth_sendRawTransaction still counted as a proven refusal, so the lock was released and passthrough called `withdrawSigned`. A probe classed refused: "Post ...: EOF", "unexpected EOF", "write: broken pipe", "http2: client connection lost", "backend returned an invalid response" (-32014), "backend offline", "no response", "failed to get response from node", "failed to forward transaction to sequencer". Pre-existing in kind. Fix direction: refuse only on an explicit refusal list (underpriced, intrinsic gas, block gas limit, fee cap below base fee, fee cap exceeded, invalid sender or signature, unsupported type, pool full, nonce too high, oversized data, already reserved, plus the three ethers codes); default unanswered.
2. **WARNING 1:** -32603 or -32005 with a clear refusal text ("intrinsic gas too low", "exceeds block gas limit") was held, possibly forever, because the code was checked before the text.
3. **WARNING 2:** while replacements were refused, the original bytes were not sent again (the refused hash was pushed before the broadcast, so the "no replacement this check" test failed); the new test started at 80 gwei and hid it.
4. **WARNING 3:** a hanging re-send delayed the settle's receipt check by up to RPC_TIMEOUT_MS; an anti-rug settle waited for it in full.
5. **INFO 1:** "a transaction with the same nonce is already in the pool" was read as "already known".
6. **INFO 4:** two "not re-sent" tests did not assert that a re-send could happen at all.

### Open, owner Phase 29 (code that stays)

- **INFO 2** (`cf0ab623`): `emptyScans` is reset on any nonce read that lags, not only after a reorg.
- **INFO 3:** a blank `TELEGRAM_API_ID` still counts as set in `src/ops/preflight/checks/crossEnv.ts:55`.

Both are in `deferred-items.md`, with AUD-TX-070 to AUD-TX-076. AUD-TX-076's re-send is gone with the undo, so until Phase 29 decides the re-send again its case is part of AUD-TX-073.

### Checks for the undo

Run once, in the main checkout (no worktree; `workflow.use_worktrees` is false), on the tree of `c75252da`: typecheck, check:vi-mock, check:census (17 sites, 0 unknown), check:deps, format:check, check:sizes `--files` and `--functions`; the triage files of AUD-TX-039, -041, -047, -048, -049, -054 and -068 to -074, the pins of `executePublicFallbackSell`, `executePublicFallbackSellV3`, `deliberateBuyBody`, `settleUnderLock` and `PassthroughMevStrategy.sendTransaction`, `test/unit/mevStrategies`, `test/unit/exitEngine` and `test/integration/mevStrategies.test.ts`: 45 files, 378/378. No recording changed. At the end, on `33d69e1c`: knip, check:cycles, check:realpath-mocks, check:commits, `check-restructure-commit.ts --phase 27` (546 commits judged, 0 failed) and `check.ts --stage triage` (fail=0), all passed. Not run: the full suite, the wave gate and the fork run.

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
