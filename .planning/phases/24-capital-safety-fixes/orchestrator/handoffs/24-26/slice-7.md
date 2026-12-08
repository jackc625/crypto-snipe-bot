# 24-26 slice 7 hand-off (post-plan realpath fixes): all five fixed, no STOP

All five failures from the post-plan realpath run at f297b2aa are fixed. Each failed alone (not load),
and all five passed at 916f49fb. Each was bisected in a temporary worktree (removed; no stash).
No new finding was registered. The register is unchanged and triage RESULT PASS.

## Commits (d4236559..)

- 8c266d03 behavior: a private attempt budget of 0 sends no "exhausted 0 attempts" alert
  (Pinned-by: AUD-EXIT-007.test.ts)
- d3867e94 behavior: publicFeeOverrides logs `tx.public.tip-capped`; the deliberate buy's dead clamp is removed
  (Pinned-by: AUD-BUY-029.test.ts)
- 2dd636bc test: the AUD-API-004 (h) and AUD-EXIT-004 takeover cases read approve-at-buy's settled line
  (since c7e27299)
- f60cea5c test: the buyClaim "two chains" stand-in signs with its own key; driveChain takes `senders`
  (since 248eab01)
- this hand-off and the SUMMARY addendum (docs)

## Each failure

1. buyClaim "two chains". Cause: 248eab01 (one lock per chain, D-257). Class (a): a test artifact.
   - The stand-in shared the eth node, key and chain id.
   - Both chains signed the identical buy at nonce 0. One transaction landed and two trades rows were
     written, which a real chain cannot do.
2. and 3. AUD-API-004 (h) and AUD-EXIT-004 antirug-takeover-of-stuck-approve-at-buy. Cause: c7e27299
   (AUD-TX-047). Class (a).
   - The taker re-sends the approval unchanged, so approve-at-buy now logs `approval.at-buy.settled`
     with the taker's hash, plus one `tx.takeover.same-transaction`. Before, it logged preempted.
4. AUD-BUY-029. Cause: 06a42b80 (AUD-TX-049). Class (b).
   - The cap still held, but deliberatePublicBuyFees could no longer see a tip above the ceiling, so its
     log line was lost.
   - The log moved into publicFeeOverrides (every leg) and the dead function was removed.
5. AUD-EXIT-007 presign-throw. Cause: 44c73c11 (AUD-TX-046). Class (b/c).
   - The 5 extra alerts were "MEV submit exhausted 0 attempts ... raise the attempt budget", one per
     exit poll, at the helper's zero-attempt exit (MEV_SELL_FALLBACK_ATTEMPTS=0, a documented mode).
   - That exit now logs `mev.escalation.no-private-attempts` at info and sends no alert. It still throws.

## What the next slice needs

- New ops:
  - `tx.public.tip-capped` (info: chain, leg, suggestedTipWei, tipCeilingWei), logged by every public
    send whose node tip is above the leg's tip ceiling.
  - `mev.escalation.no-private-attempts` (info).
- `deliberate.public.tip-capped` no longer exists.
- `driveChain(sc, { ..., senders })`: drives each listed wallet's transactions in its own nonce space.
  Without the option it drives the scenario wallet only.
- A test with two chain names on one harness node needs a second key. Since D-257 the two chains'
  operations run at once.
- Observation, not registered: with a budget above 0, the helper's budget-exhausted or ceiling-hit alert
  is sent on every exit poll whose private leg fails. The exit's own failure alert is sent once per
  streak.
  - Each of these is a separate failed private sequence. AUD-TX-046 meant them to reach the operator, so
    they were left as they are.
  - Its text still says "resubmit manually" when the public fallback then sells. That wording predates
    this plan.
  - The orchestrator may want to relay this to the operator.

## Decisions and deviations

- D-436: buyClaim's stand-in second chain signs with its own key and takes its balance answer from its own
  mined buys. This keeps the case's two-buys measure. Serialising the two buys, or counting log lines
  instead of landed transactions, would have weakened what it measures.
- D-437: the tip-cap log is emitted at the one place that caps (publicFeeOverrides), for every leg, and
  the unreachable deliberate clamp is deleted. Keeping it would have left dead code with a log line that
  never fires.
- D-438: the zero-budget exit keeps its throw and its message. Only the alert is dropped and the log moves
  to its own info op. No caller matches the text, and budgets above 0 are unchanged.
- D-439: in AUD-API-004 (h) the same-transaction taker is `operator.emergency-approve` (the approval wrap's
  op), not `operator.emergency-sell`.
- Rule 3: test/realpath/triage/fixtures/AUD-API-001-dashboard-sell.ts (driveChain `senders`, additive;
  newest-per-nonce is now keyed by sender, which is the same as before for one sender). It is a fixture,
  not under test/realpath/harness/.

## New and converted test files

None new and none converted. Changed: test/realpath/buyClaim.test.ts,
test/realpath/triage/AUD-API-004.test.ts, AUD-EXIT-004.test.ts, AUD-BUY-029.test.ts and the driveChain
fixture. No fixedBug or knownBug claim changed.

## Tests run

Every run had 0 failed and 0 unhandled.
- Each failing file alone at HEAD before the fixes: 1, 1, 1, 1 and 1 failed, as reported.
- The five files at 916f49fb: 5 files, 54/54.
- Bisect points:
  - 06a42b80^ pass, 06a42b80 fail
  - EXIT-007 bisected to 44c73c11
  - c7e27299^ pass, c7e27299 fail (both files)
  - 248eab01^ pass, 248eab01 fail
- After each fix, that finding's file:
  - AUD-EXIT-007: 9/9
  - AUD-BUY-029 with AUD-TX-049: 3/3
  - AUD-API-004 with AUD-EXIT-004: 28/28
  - buyClaim: 16/16
- The five files together: 5 files, 54/54.
- The takeover and settle set: 22 files, 70/70. This was AUD-TX-002, -032, -036 to -051, -029, -018,
  txSettle and AUD-BUY-018.
- test/realpath/scenarios alone: 4 files, 22/22, no recording differed.
- Unit and integration: 166 files, 1521/1521. The 2 `notifier.telegram.failed` RAIL_NOTIFIER_REFUSED lines
  are the same as in slice 6 (the api auth tests' rail refusal).
- The whole realpath project, once: 218 files, 928/928 (306 s).
- Checks: tsc --noEmit passed on tsconfig.json, tsconfig.bot.json and tsconfig.fork24.json. check:census
  found 27 sites and 0 problems. The manifest check printed MANIFEST-OK (rows 36). Triage printed RESULT
  PASS. check:commits printed RESULT PASS.
