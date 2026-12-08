# 24-12 running hand-off (executor 7 = continuation 6). Read handoff-c5.md first (and earlier hand-offs for SUMMARY items).

Plan base 4634e75. All commits below are UNPUSHED. Tree clean except the never-staged files
(.planning/config.json, .planning/state.json, orchestrator/notes/*).

## Executor 7 commits on top of 57cb7bb (verify: `git log --oneline 57cb7bb..HEAD`)
- 136a6de behavior(24-12) AUD-TX-002 fix 2 (the D-57/D-58 takeover): the D-69 redo of 52ff220. `git diff 52ff220 136a6de`
  is ONE line (the passthrough-wait-holds-wallet-lock it() title made a plain literal, same words). Message identical.
  52ff220 is gone from the branch (never pushed). Fixes: AUD-TX-002.
- 2d324d8 docs(24-12): D-69 recorded (24-CONTEXT.md after D-68; .planning/audit/reviews/TX002-REDO-REVIEW-01.json,
  acknowledged [] like EXIT017-REVIEW-01, since it is a test-structure ruling, not a new-finding acknowledgment).
- b316477 docs(24-12): R2 proof record for AUD-TX-002 (proofs/wave-B/AUD-TX-002.json). provedAt 136a6de. RED x2: exit 1,
  labelled = the 6 AUD-TX-002 claims, unlabelled []; GREEN x2 6/6; wrapper untouched, ledger ok; --validate PROOF VALID.
  Log p12/c6-proof.log.
- 39e746d test(24-12): two test gaps the mutation REDs found in the new txSettle takeover cases (see Mutation REDs):
  (1) the lend case queued its waiter before the settle slept and bounded the lend at < 15 s (> one 12 s eth poll), so
  it passed with the wake removed; now 3 s of fake time first, bound < 2 s. (2) NEW case "lost race after signing" (a
  taker's priorHashes receipt -> lost-race, never mined): with that receipt read as the taker's own landing ALL 31
  settle/takeover tests passed (an anti-rug exit would have taken the buy's receipt for its landed sell). txSettle 18/18.
- ff0bd35 test(24-12): AUD-BUY-025 / AUD-EXIT-009 window claim titles plain literals (CONTINUATION 6 step 3), the
  now-unused WINDOW_TEXT const removed. 6/6 (the window claims still knownBug + controls). No rewrite needed later.
- 076a0a6 docs(24-12): AUD-TESTI-036 registered (the AUD-BUY-001 anomaly, CONTINUATION 4 step 3): candidate, S3,
  capital none, owner Phase 29 (graded under the 2026-11-11 standing instruction). Narrowed fact: at 58264ff the only
  step between the exit's balanceOf read and its allowance read is the approval's withNonceLock acquisition
  (exitEngine 1456-1491, ensureApproval 441-447 @58264ff), so the exit did not get the wallet lock in the window;
  holder not established. Same commit adds the sweep cell test x C07 rows (AC-34) for AUD-TESTI-036 AND AUD-TESTI-035
  (035 was registered in bd4f39e without one: check.ts --stage consolidation failed on it). After it:
  check.ts --stage partial / consolidation / triage PASS; --stage phase24 --through-wave A PASS (fail 0, pending 43).
  (check.ts syntax: `.planning/audit/tools/check.ts --stage <s> [--through-wave A]`.)

## Mutation REDs (all done; mutate2.cjs + specs + full logs in p12/mut-c6/, summary p12/mut-c6/RESULTS.txt)
txSettle takeover cases (realpath, txSettle.test.ts): TS-M1 lend wait next-block only RED (after 39e746d: 9250 ms vs
< 2000; before it NOT RED); TS-M2 lost race reads preempted RED; TS-M3 unused grant reads preempted RED; TS-M4 eligible
accepts every op RED; TS-M5 antirug-sell leg check dropped RED; TS-M6 wait-bound gate dropped RED; TS-M7 upgrade read
only at ceiling RED; TS-M8 eligible set differs RED; TS-M9 taker reads prior-hash receipt as own landing RED (new case).
AUD-TX-002 plain cases: X-P1 (handoff-c5's named mutation "the taker treats a receipt for a prior hash as its own
landing") NOT RED for "lost race through the real exit path", because that case takes the PRE-sign path (its parked
uncached nonce read); X-P1b "the taker skips the consumed-nonce check" (exitEngine sendAsTakeover `latest >
t.grant.nonce`) RED: that is the code the case guards; the post-sign path is now guarded by TS-M9's new case.
X-P2 wait-bound gate dropped RED (healthy-antirug-settle-not-blocked); X-P3 grant read only for call-time anti-rug RED
(promoted-routine-exit-takes-settling-buy). KP-M1 reconcileBuyIntents ignores the takeover tag RED (KP-takeover).
D58-M1 takeover only at ceiling (branch + sendReplacement re-check): RED, both below-ceiling claims fail, the three
ceiling-stuck claims pass. PRE (the 8 src files at 57cb7bb, tests at HEAD): RED, the 5 takeover claims fail on their
labels ("AUD-TX-002 <claim>: correct behavior"), passthrough claim + 3 controls + healthy pass, lost-race and promoted
plain cases fail; 0 unhandled.

## Still to do (executor 8)
1. Task 11 (AUD-BUY-025) per the plan (24-12-PLAN.md line 401). NOTE: executor 5's decision (b): Flashbots and
   bloXroute takers are NOT wired (tx.takeover.not-wired leaves the grant unsettled). Task 11's labelled claim
   antirug-waits-behind-ceiling-stuck-deliberate-buy needs the FLASHBOTS taker (bundle tx signed on the stuck public
   nonce, bid floor from the grant, recordSigned before submit) plus the missed-bundle plain case ("a not-landed private
   takeover attempt settles the grant taken" mutation). The deliberate public buy calls settleUnderLock itself (bot.ts),
   so it lends on ETH even though ETH's strategy is Flashbots. Convert deliberate-public-wait-holds-wallet-lock (its
   title is already plain). Plus the stuck-then-replaced deliberate public buy plain case. Proof once, record fixed.
2. Task 12 (AUD-EXIT-009, AUD-EXIT-010) per the plan (line 422): every exit wait inside withNonceLock through
   settleUnderLock, the D-57 outcome mapping, the bloXroute taker (antirug-bloxroute-takes-settling-fallback-legacy),
   AUD-EXIT-010 (RED and confirmed earlier: bbd3498, a4c4cbd). Proofs once.
3. ONE flip gate `check-knownbug-flips.ts --head --since 4634e75`; ONE end gate `wave-gate.sh A <outdir>`.
   The harness moves any command past 180 s to the background: run long commands as `( cmd > log 2>&1; echo DONE >>
   log ) &` and then wait in loops shorter than 180 s (`for i in $(seq 1 33); do grep -q DONE log && break; sleep 5;
   done`), several times if needed; never report a run before its log shows completion.
4. SUMMARY (all hand-offs' items + below; census line census-locked-after-passthrough=12; D-69; the new/converted test
   files for 24-15; count fixed findings from Fixes: trailers), STATE/ROADMAP.

## SUMMARY items added by executor 7
- D-69 (operator): one redo of the unpushed 52ff220 as 136a6de (one title line); recorded 2d324d8.
- Deviations (Rule 1, test gaps in this plan's own new tests, fixed in 39e746d): the lend case did not pin the wake;
  the taker's post-sign lost race had no test (money-relevant: a mis-read would take the buy's receipt as the exit's
  landed sell). Both now RED under their mutations.
- Deviation: handoff-c5's named mutation for the real-exit lost-race case targets code that case does not reach;
  the case's real guard (pre-sign consumed-nonce check) is RED under X-P1b; the named code is guarded by TS-M9.
- Deviation: AUD-TESTI-035's missing AC-34 sweep row (from bd4f39e) added in 076a0a6.
- Registered: AUD-TESTI-036 (S3 candidate, Phase 29), under its own SUMMARY heading for new findings.
- New/converted test files for 24-15 (add to earlier lists): test/realpath/txSettle.test.ts (lend case changed, new
  "lost race after signing" case), test/realpath/triage/AUD-TX-002.test.ts (titles).
- Commits without the trailer issue: all executor 7 commits carry Co-Authored-By and Claude-Session.
