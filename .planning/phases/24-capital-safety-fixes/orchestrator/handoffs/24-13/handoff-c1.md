# 24-13 hand-off from continuation 1 (the second agent on this plan)

Written 2026-11-18 by the second 24-13 executor. It stopped at a clean committed boundary to return a checkpoint (operator_rules 6, CONTINUATION 1 step 3: "If a test cannot keep its claim honest on any reachable path, STOP and return a checkpoint").

## Position

- Plan base: 31c5f34. Nothing pushed.
- On top of the orchestrator's c7e7cd4 this agent committed:
  - `bae865c` docs(24-13): record the operator's ruling D-70 (24-CONTEXT.md D-70 after D-69; `.planning/audit/reviews/DELIBERATE-HELD-REVIEW-01.json`, acknowledged []; `check.ts --stage triage` PASS fail 0 with it).
  - `efb3cd6` test(24-13): the setups that bought more of a held token reach the same code another way. Test-only, green before and after the refusal. Covers AUD-EXIT-018 (resume path), AUD-BUY-025 / AUD-TX-002 / AUD-EXIT-009 (`heldTAndDeliberatePublic` buys B), the AUD-TX-002 startup-step takeover case (T held on sushiswap-v2, B on uniswap-v2), the AUD-SCRIPTS-004 full-cap and override cases, and the `secondLaunch` fixture (it also accepts an ETH sushiswap-v2 scenario; uniswap-v2 callers get the same B as before). Each reworked setup was shown RED under a named mutation (listed in the commit body) and GREEN with and without the refusal. Gate on that tree: 12 files 103/103, 0 unhandled errors, both mock gates 0 violations.
- NOT committed (in the patch below): the D-70 refusal itself and its tests.
- `git status --porcelain src scripts dashboard` is empty. `.planning/config.json` and `.planning/state.json` are left modified and unstaged (the operator's).
- 24-13-SUMMARY.md, STATE.md and ROADMAP.md are NOT updated by this agent yet: they wait for the end of the D-70 work.

## Why stopped: AUD-BUY-020's claim has no reachable path after D-70

AUD-BUY-020 (S2, fixed by 24-10 a6baa0e, OD-27, D-12) has the claim `link-by-latest-pending-row`. Its fix replaced `getTradeIdForPendingToken` ("the latest pending buy row of this token", ORDER BY whole-second timestamp) with the id each buy's own insert returned. The fix changed exactly three sites: the V2 snipe, the V3 snipe and the deliberate buy. The bug can only show when a NEW buy of token X runs its bookkeeping while ANOTHER pending buy row of X exists on the chain, and that other row has a timestamp no older than the new one.

After D-70 no path reaches that state:
- Snipes refuse any trades row of the token (`isTokenSniped`, any row) and any unresolved intent of it (`refuseIfTokenHeld`, in the lock). They also hold the chain:token claim while running.
- The deliberate buy now refuses an open (pending) buy row of the token and an unresolved intent of it, both before the confirmation and in the lock.
- Between the in-lock check and the new buy's own row, nothing else can write a pending buy row of X. A snipe is refused by the deliberate intent row. The chain-truth recovery (`recordLandedIntent`) needs an unresolved intent of X, which would have refused the new buy. A second process is refused by the machine-wide lock (D-07).
- The resume / restart path (the one AUD-EXIT-018 now uses: an older database holding two open rows) runs no new-buy bookkeeping. `recordLandedIntent` already linked by its own id before a6baa0e (checked in `git show a6baa0e -- src/bot.ts`). So a restart-based AUD-BUY-020 test would PASS with the fix reversed and would guard nothing.

So no reachable production path keeps AUD-BUY-020's test honest (failing with its fix reversed). Its test still passes at HEAD (efb3cd6) because the refusal is not committed. Once the refusal lands, the test fails in its setup: the deliberate buy of the held token is refused, so there is no second row (seen in this agent's run: `expect(rows).toHaveLength(2)` never reached; the deliberate buy throws DeliberateBuyRefused).

## The options put to the operator (see the agent's return message for the plain-language version)

- **A (recommended): keep the test on the same bookkeeping code with a test-written second row.** The claim, its `correct`/`actual` text and the counterparts stay byte-identical. While the deliberate buy of the token is in flight (after its in-lock D-70 check passed, before its own trades row is written; for example with its private bundle held at the fake relay), the test writes a second pending buy row of the token into the test database (newer timestamp, or the clock stepped back as today). That row stands for one the refusal did not see. With AUD-BUY-020's fix reversed, the old lookup picks that row, so the claim fails on its label (prove with a named mutation and re-validate the record). Money: none, test only.
- **C: retire AUD-BUY-020's real-path test at HEAD as unreachable after D-70.** Its 24-10 proof stays valid at its own commit, and `test/realpath/deliberateHeld.test.ts` (no second buy of a held token can start) is named as the counterpart (AC-68). Cost: the wave gates' full run (AC-11) no longer exercises AUD-BUY-020's fix on the final tree. Money: none.
- Rejected, and not offered as a choice: moving the test to the restart path. It would pass with the fix reversed.

## The prepared refusal: `d70-refusal-c1.patch` (this folder)

Apply with `git apply .planning/phases/24-capital-safety-fixes/orchestrator/handoffs/24-13/d70-refusal-c1.patch` (checked: applies cleanly at efb3cd6). Contents:
- `src/utils/db.ts`: `selectOpenBuyOfToken` (`lower(token) = lower(?) AND chain = ? AND action = 'buy' AND status = 'pending'`, oldest id), exported.
- `src/bot.ts`: `deliberateHeldReason(ctx, token)` is the one check: an open position first, then an unresolved intent, lowercase. `logDeliberateHeld` logs op `deliberate.skip.held` with `where` (before-confirmation | in-lock), `reason` (open-position | intent-unresolved), tradeId/intentId and detail, and alerts `*[DELIBERATE BUY REFUSED]*`. `refuseDeliberateIfHeld` (in the lock, before the intent row) uses it and throws DeliberateBuyRefused. `checkDeliberateBuyGuards` checks it before the claim and returns `refusals: ['held']` with `heldDetail`, not overridable. `confirmDeliberateBuy` writes the RESULT refused for 'held' before any banner, and its no-verdict default also evaluates the check. The old comment that said a held token is not refused is replaced.
- Inert `selectOpenBuyOfToken: { get: () => undefined }` stubs in the five mocked db modules: test/unit/bot/deliberateBuyAffordability, deliberateBuyArmMonitoring, noDoubleBuyReconcile, snipeFailClean, test/integration/anti-rug/botWiring.
- New `test/realpath/deliberateHeld.test.ts` (5 plain cases, plain string-literal titles). It is the `Pinned-by:` file.

Evidence this agent recorded (logs in the session scratchpad `c1/`):
- RED at efb3cd6 without the patch's src part: 4 failed / 1 passed. The four refusal cases fail on their assertions: `{ promptReads: 1, held: [] }`, `{ refusals: ['cooldown'], held: [] }` twice, and the direct call LANDED a second buy (`outcome: 0xbf8f…`). The closed-token case passes. No file-level error.
- GREEN with the patch: 5/5. Unit (5 files 42/42) and integration botWiring (10/10) green with the stubs.
- With the patch: realpath AUD-EXIT-018, AUD-TX-002 (24/24), AUD-SCRIPTS-004's reworked cases, AUD-BUY-001, AUD-SCRIPTS-002, AUD-TX-031, AUD-TX-027, AUD-BUY-003, AUD-BUY-030 and ordering/boot.test.ts are all green. AUD-BUY-020 is the only failure.
- tsc root + bot clean; `red-proof-conversions --check-manifest` MANIFEST-OK rows 36; census `24 transaction-signing sites (locked 12, unlocked 12, unknown 0, dead 0), floor 22` (unchanged; the floor does not move).

## What is left after the operator's answer

1. Apply the patch; rework AUD-BUY-020 per the answer (A: test-written second row during the flight; C: retire with the counterpart named, recorded per AC-68). Record the edit as a non-weakening test edit citing AUD-BUY-020, OD-27, D-12, D-70 and the answer.
2. ONE `behavior(24-13)` containment commit (no `Fixes:`: AUD-BUY-001's only fix commit is a833e59, and AUD-SCRIPTS-004's and AUD-BUY-030's fix commits follow it, so another `Fixes: AUD-BUY-001` commit would be non-consecutive, AC-14 / `FIX COMMITS NOT CONSECUTIVE`). Final trailer block: `Pinned-by: test/realpath/deliberateHeld.test.ts` directly above Co-Authored-By / Claude-Session. Cite D-70, OD-26, OD-69, DELIBERATE-HELD-REVIEW-01. Run its tests plus every test pinning the changed code (`grep -rln "checkDeliberateBuyGuards\|confirmDeliberateBuy\|refuseDeliberateIfHeld\|selectOpenBuyOfToken" test`).
3. Pinned proof: `revert-proof.ts --pinned <sha> --out .planning/phases/24-capital-safety-fixes/proofs/wave-B/pinned-<short sha>.json`, then `--validate <file>`, committed alone as a docs commit. The pinned file runs in about 3 s.
4. AUD-BUY-020: under A, its proof record `proofs/wave-B/AUD-BUY-020.json` stays valid (proofs run at their own last fix commit, a6baa0e). Re-validate it, and show the reworked test RED under a named mutation (the lookup by latest pending row restored).
5. ONE flip gate: `check-knownbug-flips.ts --head --since 31c5f34`. ONE end gate: `wave-gate.sh A <outdir>` (long-command pattern).
6. SUMMARY update (replace "Operator decision needed (D-70)" with the ruling and these commits; new file deliberateHeld.test.ts and the edited AUD-EXIT-018, AUD-TX-002, AUD-SCRIPTS-004, AUD-BUY-020 and fixture AUD-TX-003-second-launch go on the 24-15 AC-10 list; deviations; gates; census). Then STATE.md: replace the Blockers/Concerns line "Operator decision pending (plan 24-13, D-70)" with the ruling and its commit; keep the "No deliberate buy" Operating Notes rule. Roadmap progress is already recorded; do not double-count. Commit as docs(24-13).
