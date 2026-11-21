# 24-27 slice 8 hand-off (Task 7 continuation: the failed fork case, its fix, the new operator line)

Executor: sequential, main working tree, Node 22.16.0. Base fa9ddcb2. No src/ change. No fork test run, no fork
RPC touched. Read: slice-7.md, the operator's report C:/Users/jackc/csb-fork-run/gapfix-run1.json (secret check
clean), 24-FORK-POSTFIX.json, the relay, the replay and AUD-TESTI-038.

## Commits (fa9ddcb2..)

- 26ae5dd8 test(24-27): AUD-TESTI-038 RED (re-surfaced: finding S4, OD-14, phase24 addition wave D; triage confirmed)
- 29f6c028 test(24-27): the fork capture relay forwards a signed transaction once per node state (Fixes: AUD-TESTI-038)
- 2cd0fb47 docs(24-27): AUD-TESTI-038 fixed
- this hand-off (docs)

## Cause (proven from the report and 24-FORK-POSTFIX.json; no fork needed)

POSTFIX-APPROVAL failed because neither of its two approval attempts was ever delivered to the node. The capture
relay forwards a given set of signed bytes once for its whole life (AUD-TESTI-038, registered in 24-16 as S4,
deferred to Phase 29). The replay re-pins the fork for every case, and an approval has no deadline, so every
re-pinned LADYS approval signs the same bytes:

- attempt 1 (nonce 458, 21 gwei max fee / 1 gwei tip) = POSTFIX-LADYS-routine's exit approval,
  tx 0xde57f74d8d0d0ff5bcfc71504de103fdbf029c754287db716a954df2ff88ac37, forwarded in that case;
- attempt 2 (22 gwei / 2 gwei) = tx 0xc658fe9f8e97340d905397e91ab1e90d31b800cffd853d4df0b8ece04c35ca52.

In 24-16 nothing had forwarded attempt 2's bytes before POSTFIX-APPROVAL, so it landed on attempt 2: 0xc658... is
the hash 24-FORK-POSTFIX.json records for POSTFIX-APPROVAL (lines 2096 and 4177). Slice 7's new case
GAPFIX-LADYS-withheld runs just before POSTFIX-APPROVAL and does the same approve-at-buy. Its record in run 1 shows
it landed 0xc658... on its second attempt (block 17216120, 22 gwei / 2 gwei). So when POSTFIX-APPROVAL ran, both of
its attempts repeated bytes the relay had already forwarded. Nothing reached the node, and the bot correctly reported
"MEV bundle not included after 2 attempt(s): attempt budget exhausted at a 2000000000 wei priority fee" (the 2 gwei
is attempt 2's tip).

Ruled out:
- withholdNext: approve-at-buy is outside productionExit, and productionExit's `finally` sets withholdNext(0) after
  every exit, so no withhold count carries into the next case.
- a bot-side change (24-25..24-27): the bot signed the same approval bytes as in 24-16 (equal hashes), offered
  attempt 1, escalated to attempt 2 at the stepped tip and stopped at the budget, exactly as designed.

Proven offline: test/realpath/triage/AUD-TESTI-038.test.ts drives the real ForkCaptureRelay with a stub node whose
state can be replaced. Before the fix the same signed approval, sent again after the state is replaced, was
forwarded 0 more times (knownBug observed: 1 forward, the new state lists nothing).

Classification: (a), test-side (the replay's relay helper). Not a bot regression, no capital impact, no new finding.

## Fix (29f6c028)

test/fork/phase24/forkCaptureRelay.ts forwards once per node state:
- After each forward the relay records `nonceUsed`: whether the node's next nonce for the sender (eth_getTransactionCount,
  'pending') passed the transaction's nonce.
- When the relay sees bytes it forwarded with `nonceUsed`, it checks that nonce again. If it is open again, the
  state the bytes went into is gone (pinFork's hardhat_reset or an evm_revert). The relay then starts a fresh record
  (this case's firstSeq, simulations and forward) and forwards the bytes again.
- Fanout repeats inside one state are still skipped (the nonce stays used).
- A forward the node refused (its nonce never used) is not retried.
- A withheld transaction stays withheld.
- test/unit/forkCaptureRelay.test.ts: its StubNode now answers eth_getTransactionCount and tracks each sender's
  nonce. No new unit case.
- The replay's GAPFIX comment on AUD-TESTI-038 is updated. No assertion changed.

## THE NEW OPERATOR LINE (Task 7), exactly as returned in the checkpoint

```
cd /c/Users/jackc/WebstormProjects/crypto-snipe-bot && { [ -n "$ETH_FORK_RPC_URL" ] || { read -rsp "Archive RPC URL (hidden): " ETH_FORK_RPC_URL && echo; }; } && export ETH_FORK_RPC_URL && export PATH="/c/Users/jackc/AppData/Local/nvm/v22.16.0:$PATH" && mkdir -p "$HOME/csb-fork-run" && rm -f "$HOME/csb-fork-run/gapfix2-quick.json" "$HOME/csb-fork-run/gapfix2-run1.json" "$HOME/csb-fork-run/gapfix2-run2.json" && node node_modules/ts-node/dist/bin.js scripts/verify-prod-untouched.ts --manifest "C:/Users/jackc/crypto-snipe-bot-backups/2026-11-14/MANIFEST.json" --require-ledger --expect-projects fork --redact-fork-url -- node node_modules/vitest/vitest.mjs run --project fork test/fork/phase24/production-sell-replay.fork.test.ts -t "POSTFIX-LADYS-routine|POSTFIX-APPROVAL" --reporter=verbose --reporter=json --outputFile.json="$HOME/csb-fork-run/gapfix2-quick.json" && node node_modules/ts-node/dist/bin.js scripts/verify-prod-untouched.ts --manifest "C:/Users/jackc/crypto-snipe-bot-backups/2026-11-14/MANIFEST.json" --require-ledger --expect-projects fork --redact-fork-url -- node node_modules/vitest/vitest.mjs run --project fork test/fork/phase24/production-sell-replay.fork.test.ts test/fork/phase24/od14-sell-floor-replay.fork.test.ts --reporter=verbose --reporter=json --outputFile.json="$HOME/csb-fork-run/gapfix2-run1.json" && node node_modules/ts-node/dist/bin.js scripts/verify-prod-untouched.ts --manifest "C:/Users/jackc/crypto-snipe-bot-backups/2026-11-14/MANIFEST.json" --require-ledger --expect-projects fork --redact-fork-url -- node node_modules/vitest/vitest.mjs run --project fork test/fork/phase24/production-sell-replay.fork.test.ts test/fork/phase24/od14-sell-floor-replay.fork.test.ts --reporter=json --outputFile.json="$HOME/csb-fork-run/gapfix2-run2.json"; node node_modules/ts-node/dist/bin.js scripts/fork-results-extract.ts --check-secrets "$HOME/csb-fork-run/gapfix2-quick.json" "$HOME/csb-fork-run/gapfix2-run1.json" "$HOME/csb-fork-run/gapfix2-run2.json"; unset ETH_FORK_RPC_URL
```

Its safety parts are slice 7's: verify-prod-untouched with the manifest, `--require-ledger --expect-projects fork`,
`--redact-fork-url`, the hidden prompt, Node 22 by PATH prefix, `--check-secrets` and `unset`. What is new:
1. A quick first check: POSTFIX-LADYS-routine and POSTFIX-APPROVAL only (`-t`; the wrapper runs `node` without a
   shell, so the `|` reaches Vitest as part of the pattern). LADYS forwards the approval bytes, re-pins, and
   POSTFIX-APPROVAL repeats them, so the fixed relay path runs on the real node first. About 2 to 4 minutes,
   including the fork start. A failure stops the line there (`&&`).
2. Then run 1 (verbose plus JSON) and run 2 (JSON), both files, chained with `&&` as before.
3. New report names `gapfix2-*`, so the failed `gapfix-run1.json` stays as the diagnosis evidence.

How long: about 25 to 45 minutes in all. Run 1 took 1263 s with POSTFIX-APPROVAL failing at 188 s. With the fix,
POSTFIX-APPROVAL and the four chain-max-tax approvals each skip a roughly 90 s second attempt (AUD-TESTI-038's
measure), so each full run should take about 11 to 20 minutes. This is an estimate, not a measurement.

Result when it passes:
- Three `verify-prod-untouched: verdict: untouched | ... | child exit 0 | manifest: equal | ledger: ok` lines.
- Quick check: `Test Files  1 passed (1)`, `Tests  2 passed | 5 skipped (7)`.
- Each full run: `Test Files  2 passed (2)`, `Tests  10 passed (10)`.
- Then `clean` for gapfix2-quick.json, gapfix2-run1.json and gapfix2-run2.json.

### Expected result per case: slice 7's list, with these changes (the AUD-TESTI-038 fix)

- POSTFIX-APPROVAL lands on its first attempt: tx 0xde57f74d8d0d0ff5bcfc71504de103fdbf029c754287db716a954df2ff88ac37,
  nonce 458, 21 gwei / 1 gwei, block 17216120. These are the bytes POSTFIX-LADYS-routine's exit approval lands.
  24-FORK-POSTFIX recorded the second attempt, 0xc658..., at 22 / 2 gwei.
- GAPFIX-LADYS-withheld's approve-at-buy also lands on its first attempt (the same 0xde57...). Slice 7 expected the
  second attempt.
- POSTFIX-TAXED-routine: each chain-max-tax exit approval lands on its first attempt at 21 gwei, like the
  measured-tax exit (callBundle 2, not 3).
- In the quick check, the two cases match their run-1 rows.
- Everything else is as slice 7 lists it.

## What half B (after "fork done") needs

Slice 7's list, with `gapfix2-run1.json` / `gapfix2-run2.json` as the two reports, plus:
- Before reading any report, check that all three print `clean`.
- The "unchanged approval results versus POSTFIX" premise row becomes "the approvals land, now on their first
  attempt". The attempt count, fee and hash differences in POSTFIX-APPROVAL and the TAXED chain-max-tax approvals
  are AUD-TESTI-038's fix (29f6c028), not a bot change.
- gapfix2-quick.json is a smoke check, not one of the AC-53 pair. It can be named in the record's runs note.
- Record run 1 of this slice (`gapfix-run1.json`, 9/10, POSTFIX-APPROVAL failed) in the record's history, with this
  cause.

## Findings fixed

- AUD-TESTI-038 (S4, capital none). Re-surfaced, because its deferral premise ("every case still reaches its recorded
  outcome") no longer held. Registered into Phase 24: owner_phase 24, od_ref OD-14, OD-14.findings, and a
  phase24-population addition {ruling D-59, card OD-14, wave D, severity S4}, as AUD-SCRIPTS-018. It has a new
  evidence entry for the 24-27 run 1.
  - RED 26ae5dd8.
  - Fix 29f6c028.
  - fixedBug in test/realpath/triage/AUD-TESTI-038.test.ts (`// closes-finding: AUD-TESTI-038`).
  - set-triage fixed with --fix-commit 29f6c028cf0083d2404a7821cc006bae4f4b9229.
  - `check.ts --stage triage`: RESULT PASS (after RED and after fixed).

## Decisions and deviations

- D-489: the failure is classified test-side (a). Proof: equal approval hashes in the run 1 report and
  24-FORK-POSTFIX.json, and the 2 gwei tip in the error. withholdNext and the bot are ruled out (above).
- D-490: AUD-TESTI-038 is fixed in Phase 24. Rejected workarounds: reordering the cases, or giving GAPFIX a different
  buy amount. Either would leave the known defect in place, and the next shared-bytes case would fail. S4 kept.
- D-491: the relay detects a replaced state from the node itself (the sender's nonce open again). Rejected: an
  explicit relay.reset() next to every pinFork and evm_revert. The node check covers every present and future state
  replacement, with no call to forget. A refused forward is not retried. Withheld stays withheld.
- D-492: the fix commit is typed test(24-27), per slice note (a), with a `Fixes:` trailer. The RED test sits in
  test/realpath/triage/, check.ts's evidence zone.
- D-493: the quick check runs POSTFIX-LADYS-routine plus POSTFIX-APPROVAL. POSTFIX-APPROVAL alone would pass even
  without the fix, because nothing would have forwarded its bytes first.
- D-494: the new reports are named gapfix2-*, so the failed report is kept.
- Deviation: test/unit/forkCaptureRelay.test.ts's StubNode changed (it answers eth_getTransactionCount). The fix
  needs this, and the slice notes allow it.
- Deviation: the register entries (finding, OD-14, population addition) are AUD-EXIT-047's registration pattern
  (e44e28ca).

## New and converted test files

- New: test/realpath/triage/AUD-TESTI-038.test.ts. It was knownBug in 26ae5dd8 and is fixedBug in 29f6c028.
- Changed: test/fork/phase24/forkCaptureRelay.ts, test/unit/forkCaptureRelay.test.ts (stub only), and
  test/fork/phase24/production-sell-replay.fork.test.ts (one comment).

## Tests run (Node 22.16.0)

- realpath AUD-TESTI-038 (RED, knownBug observed): 1 file, 1/1.
- After the fix:
  - realpath AUD-TESTI-038 (fixedBug): 1 file, 1/1, 0 unhandled.
  - unit forkCaptureRelay, forkKit and forkResultsExtract: 3 files, 57/57, 0 failed, 0 unhandled.
  - `tsc -p tsconfig.fork24.json --noEmit`: 0 errors.
- unit + integration once at the end of the slice (D-260): 165 files, 1515/1515, 0 failed, 0 unhandled, exit 0.
  - The `RAIL_NOTIFIER_REFUSED` lines are the SAFE-02 notifier rail, as before.
  - The ledger's net-deny 16, dns-deny 2 and udp-deny 2 are the rails self-tests' probes: every target is
    192.0.2.1 (TEST-NET-1) or rail-probe.invalid.
- `bash -n` on the line: syntax OK, one line.
- No fork test was run and no fork RPC was touched. I left no background run going.

Unrehearsed (they need the operator's fork): Hardhat answering eth_getTransactionCount('pending') through the
relay after hardhat_reset and evm_revert (a standard method), and the first-attempt landings listed above.
