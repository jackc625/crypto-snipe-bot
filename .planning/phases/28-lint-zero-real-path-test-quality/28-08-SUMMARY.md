---
phase: 28-lint-zero-real-path-test-quality
plan: 08
subsystem: infra / safety (contract reads)
status: complete
tags: [behavior, OD-20, QUAL-03, AC-9, AC-10, AC-11, AC-41]
requires: [28-07]
provides:
  - "CheckedInterface and ContractResultError (code BAD_DATA) in src/infra/contractRead.ts: the raw answer must start with the re-encoding of the decoded values; string/bytes outputs skipped; trailing bytes accepted"
  - "readContract, decodeResult and parseRevert decode through a cached CheckedInterface (checkedInterface(abi)); a refused answer is rethrown into the caller's own catch"
  - "log op contract-read.bad-result (chain, address, fn, role, why, raw hex capped at 512 chars) and an alert-once report keyed chain:address:fn, re-armed by a good answer; _resetContractReadAlertsForTesting()"
  - "honeypot checker results parsed through CheckedInterface: an out-of-range status fails the probe (gating probe: verdict unsafe) and is reported as a shared read"
  - "test/unit/infra/contractRead.test.ts (17 raw-answer cases) and test/realpath/contractResult.test.ts (AC-10/AC-11/D-06 cases a-d)"
affects: [28-13, 28-26]
tech-stack:
  added: []
  patterns: ["alert once per read, re-armed by a good answer (positionDecimalsAlerted pattern) in infra, keyed chain:address:fn"]
key-files:
  created:
    - test/unit/infra/contractRead.test.ts
    - test/realpath/contractResult.test.ts
  modified:
    - src/infra/contractRead.ts
    - src/safety/honeypot/checkerContract.ts
    - src/submission/mev/gasMath.ts
key-decisions:
  - "Optional probes: an empty answer is silent (today's 'method missing'); a non-empty bad answer is logged but never alerted (D-06 says optional never alerts; the plan's 'a role other than optional logs' read together with 'optional neither logs nor alerts for an empty answer')"
  - "The alert goes through ctx.alert when the context carries one, else sendChainAlert(displayName ?? name); ReadContext.chain gained an optional displayName (ChainContext supplies it). It is sent unawaited with a .catch that logs contract-read.bad-result.alert-failed"
  - "The text-skip (string/bytes) looks through arrays and tuples, so bytes[] (multicall) is skipped as RESEARCH's behavior table says"
  - "parseRevert takes an optional RevertSource { ctx, address, role }; the checker passes its deployed address and role shared; the report keys the checker by the error name (RoundtripResult / RoundtripResultV3)"
  - "checkerContract keeps today's fallback reason (the call error's message) for a refused result: the same path an undecodable result takes; the contract-read log/alert carries the explanation"
requirements-completed: [QUAL-03]
metrics:
  duration: 14min
  completed: 2026-12-22
actuals:
  tokens: 10600
  tasks: 2
  commits: 5
plan_head_before: 9ae5d56cf56b28f5182e99feda8aa76641febf3d
plan_head_after: 2edc37ed75b5436890e0cc67227ac21cc1bcb2c6
---

# Phase 28 Plan 08: OD-20 contract-result check Summary

A contract answer outside its declared type (ethers 6.17.0 would silently mask it) is now a failed read: a buy is refused with nothing signed, an exit keeps its not-sent/retry path, and the bad read is logged and, for held/buying/shared reads, alerted once until it answers correctly again.

## Commits

| Task | Commit | Subject |
|------|--------|---------|
| 1 | 565a3820 | test(28-08): raw-answer check cases (failing) |
| 1 | ec86f2ad | chore(28-08): CheckedInterface raw-answer check, not yet wired (D-03) |
| 2 | 2c41dc87 | typing(28-08): decodeResult takes the contract address; the L1 fee read passes its oracle |
| 2 | aa6cea4f | test(28-08): a bad contract answer refuses a buy and leaves the sell retrying (AC-10, AC-11, failing) |
| 2 | 2edc37ed | behavior(28-08): a contract answer outside its declared type is a failed read, logged and alerted (OD-20) |

The behavior commit touches exactly `src/infra/contractRead.ts` and `src/safety/honeypot/checkerContract.ts` and is the only `behavior(28-08):` subject.

## AC-10 failing output before the behavior commit (recorded once)

`node node_modules/vitest/vitest.mjs run --project realpath test/realpath/contractResult.test.ts` on the code before 2edc37ed (3 failed, (d) passed):

```
× (a) buy: a V3 buy quote with sqrtPriceX96After over uint160 refuses the buy with nothing signed, logged and alerted once
  Error: stepUntil: the promise did not settle within 20000 virtual ms; pending timers 4
  (the old code masked the field, quoted, and sent the buy bundle; the handler waits for it to land)
× (b) sell: an over-range sell-floor quote signs nothing and takes the not-sent path; ...
  Error: stepUntilTrue: the first exit poll ending did not hold within 200000 virtual ms; pending timers 4
  op trail: ... exit.sell.floor > exit.full.submitted > exit.attempt.recorded > ... > mev.escalation.budget-exhausted >
            exit.private.not-landed > exit.guard.target-wait > exit.private.missed > exit.fallback.public.submit > exit.attempt.recorded
  recent calls: ... eth_estimateGas to=0x68b3...fc45 sel=0x5ae401dc, eth_sendRawTransaction ...
× (c) a candidate's pair reserves over range: the buy is refused and logged, not alerted (D-06)
  Error: stepUntil: the promise did not settle within 20000 virtual ms; pending timers 4
Tests  3 failed | 1 passed (4)
```

After the behavior commit: 4 passed.

## Callers that branch on an error code (ContractResultError vs ethers BAD_DATA)

ContractResultError has `code = 'BAD_DATA'`, so `isError(e, 'BAD_DATA')` and every `.code` test treat it as ethers' own BAD_DATA. No caller tests for BAD_DATA; each takes the same branch for both:

- `src/submission/mev/bids.ts:62,71` (TRANSACTION_REPLACED / CALL_EXCEPTION): neither matches, `unknown` for both.
- `src/submission/mev/passthrough.steps.ts:30` (TIMEOUT / NETWORK_ERROR / SERVER_ERROR): not transient for both.
- `src/submission/privateApproval.ts:85` (CALL_EXCEPTION): `'failed'` for both.
- `src/submission/mev/flashbots.steps.ts:313,406` (TIMEOUT): rethrown for both.
- `src/safety/honeypot/checkerContract.ts:114-115` (INVALID_ARGUMENT / NUMERIC_FAULT): not a config bug for both; a checker result error is caught earlier in decodeTerminalRevert anyway.
- `src/exit/reorg.ts:160`: uses the code string as the cause: `BAD_DATA` for both.
- `src/execution/buyState.ts:189`, `src/exit/sellPolicy.ts:181`, `src/submission/txManager.ts:412`: nonce-lock codes only.
- Not error-code branches on a read: `src/app/main.ts:292-297`, `src/config/loadEnv.ts:74`, `src/infra/db/dbPath.ts`, `src/infra/processLock.ts`, `src/infra/notifier.ts:39`, `src/safety/providers/goplus.ts:71`, `src/submission/mev/bloxroute.ts:63`; `code === '0x'` in allowlist.ts, bytecodeScan.ts, tokenSafety.ts are bytecode checks.
- gasMath reads `shortMessage ?? message`: ContractResultError has no shortMessage, so its message ("the answer of getL1Fee is outside its declared type") is used.

## Checks run

- Task 1: unit `test/unit/infra/contractRead.test.ts` failing (import missing) before, 17/17 after; typecheck; ESLint clean on both files; `--noUncheckedIndexedAccess` clean on them.
- typing commit: typecheck; ESLint on contractRead.ts clean; realpath `triage/AUD-TX-021.test.ts` 3/3.
- Task 2 after the behavior commit (once each): realpath contractResult, characterization/snipeNewV3Pool, scenarios/flashbots-v3, amountReaders, triage/AUD-BUY-009, triage/AUD-TX-021: 36/36. Unit contractRead, honeypotDispatch, honeypotTaxThreshold: 24/24. Integration honeypotDispatch, honeypotUnknownFailsClosed: pass; v3HoneypotIntegration 3 failed (see below). Typecheck clean; ESLint clean on contractRead.ts and contractResult.test.ts.

## Deviations from Plan

**1. [Rule 2 - Missing critical] decodeResult takes the contract address (separate typing commit 2c41dc87)**
- Found during: Task 2. AC-11 requires the log line to name the contract address, but decodeResult (the L1 fee oracle read in gasMath) had no address, and the behavior commit may touch only contractRead.ts and checkerContract.ts.
- Fix: before the test and behavior commits, `DecodeRequest.address` (required) and gasMath passes `address: oracle`. No behavior change in that commit (decodeResult did not read it until 2edc37ed). Adds src/submission/mev/gasMath.ts to the plan's file list.

**2. [Rule 2] parseRevert gained an optional `RevertSource` argument** so the checker's refused results are reported with the checker address and role (the plan said "reporting it through the same log/alert function"; parseRevert had no context).

No other deviation. The tracer gate after Task 1 relied on the Task 1 verify run (no repeat run, per CLAUDE.md).

## Notes for the operator / orchestrator

- `test/integration/v3HoneypotIntegration.test.ts` fails 3/3 (dispatch mock never called, then timeouts): its hand-built MockContract has no getFunction, the known fake-list failure since 28-05..28-07 (listed in 28-07-SUMMARY; rewritten by 28-26). Not patched (D-10).
- Pre-existing ESLint errors remain in files touched only by one line or a wiring change: `src/submission/mev/gasMath.ts` (213, 224 restrict-template-expressions; 399, 404 unnecessary assertion) and `src/safety/honeypot/checkerContract.ts` (111-112 `(e as any).code` with an inert disable comment; 389 `dex as DexConfigV3`). None is in a line this plan changed; they belong to the later lint plans.
- No gate or checker script changed. No new S0-S4 finding.
- Recordings: the requests are unchanged (the same Contract with an Interface instance); the W1 gate (28-13) compares them.

## Known Stubs

None.

## Self-Check: PASSED
