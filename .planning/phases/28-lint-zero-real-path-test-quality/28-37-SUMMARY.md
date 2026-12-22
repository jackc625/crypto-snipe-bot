---
phase: 28-lint-zero-real-path-test-quality
plan: 37
subsystem: testing
tags: [eslint, noUncheckedIndexedAccess, must, realpath, triage, fake-ban]
status: complete

requires:
  - phase: 28-36
    provides: scripts at lint zero; PENDING map owned by 28-37..28-41
provides:
  - AUD-TX, AUD-BUY and AUD-ANTIRUG triage tests at ESLint zero (cond rule aside), index-clean except four proof-text lines, no stand-in cast
  - 8 PENDING entries removed (48 -> 40); promise-site rows 37-45, 62, 63 done
affects: [28-38, 28-43, 28-45]

actuals:
  tokens: 112600
  tasks: 3
  commits: 3
plan_head_before: 03fad6e82303bd9925645f4e237a70e8c4d641ca
plan_head_after: 86a2d6191ac6e9dd6f2285c8b8c0333ad7436806

tech-stack:
  added: []
  patterns:
    - "must(value, '<what>') for every non-null assertion and every index read the flag reports"
    - "fixedBug correct/actual text is never edited; a lint hit there gets an eslint-disable-next-line naming the rule and PROTOCOL.md section 10"

key-files:
  created: []
  modified:
    - test/realpath/triage/AUD-TX-*.test.ts (43 files)
    - test/realpath/triage/AUD-BUY-*.test.ts (46 files)
    - test/realpath/triage/AUD-ANTIRUG-*.test.ts (25 files)
    - scripts/check-realpath-mocks.ts (PENDING entries removed only)
    - .planning/phases/28-lint-zero-real-path-test-quality/28-FAKES-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PROMISE-SITES.md

key-decisions:
  - "fixedBug correct/actual values are left as written; 9 lint hits inside them carry an eslint-disable-next-line with the reason (the printer hash strips comments, so the proofs stay valid)"
  - "Four index reads inside fixedBug actual values cannot be made index-clean without editing proof text; left and reported (see below)"
  - "process.exit no-op spies: the function literal is no longer cast; only the returned undefined is cast to never, keeping the spy's behavior"
  - "un-awaited resumeMultiChainMonitoring calls: .catch records the error and the test (or an onTestFinished check in a boot helper) asserts none was recorded"

duration: ~85 min
completed: 2026-12-22
---

# Phase 28 Plan 37: AUD-TX, AUD-BUY, AUD-ANTIRUG triage tests lint, index and cast clean-up Summary

The 122 real-path triage test files for AUD-TX, AUD-BUY and AUD-ANTIRUG now report no ESLint problem (no-unnecessary-condition aside), have no non-null assertion and no stand-in cast, and are index-clean under `--noUncheckedIndexedAccess` except four lines that sit inside fixedBug proof text.

## Counts (plan files, cond rule off)

- ESLint: 564 -> 0 (TX 330, BUY 136, ANTIRUG 98). The 314 non-null assertions became `must()` or were dropped where the value was already non-null.
- Index errors under the flag: 412 -> 4 (proof text, listed below).
- Stand-in casts: 8 -> 0. PENDING: 48 -> 40 entries (AUD-TX-002, -028, AUD-BUY-030, -043, -045, -050, -054, AUD-ANTIRUG-037 removed).
- Suppressions added: 9 `eslint-disable-next-line` inside fixedBug correct/actual (reason: proof text, PROTOCOL.md section 10) and 6 `no-base-to-string` on `String(<log field>)` (reason: a log field of any type; String() keeps the text the bot logged, as scripts/forensic-db.ts does).

## Tasks

| Task | Commit | Files |
|------|--------|-------|
| 1 AUD-TX | c4982335 | 43 AUD-TX tests, PENDING, FAKES-LIST, PROMISE-SITES rows 62, 63 |
| 2 AUD-BUY | a2e52796 | 46 AUD-BUY tests, PENDING, FAKES-LIST, PROMISE-SITES rows 42-45 |
| 3 AUD-ANTIRUG | 86a2d619 | 25 AUD-ANTIRUG tests, PENDING, FAKES-LIST, PROMISE-SITES rows 37-41 |

## Proof lines left unchanged (index errors under the flag)

Each read is inside a fixedBug `actual` value, whose printer hash the phase24 stage checks; making it index-clean needs an assertion-edit record (PROTOCOL.md section 10) or a type change no honest helper gives:

- test/realpath/triage/AUD-ANTIRUG-001.test.ts:161 `subs[0].connection` (guarded by `subs.length === 1`)
- test/realpath/triage/AUD-ANTIRUG-005.test.ts:103 `dispatches[0].rugEventId` (guarded by `dispatches.length === 1`)
- test/realpath/triage/AUD-BUY-030.test.ts:311 `sells[sells.length - 1].tx.nonce` (guarded by `sells.length > 0`)
- test/realpath/triage/AUD-BUY-057.test.ts:55 `opEntries('buy.snipe.fail-clean')[0].attempts`

The other in-proof index errors were fixed outside the proof text (the variable's declaration checked with `must()`, e.g. AUD-TX-018 `a0`/`a1`, AUD-BUY-020 `second`, AUD-BUY-002 `attempt0`; AUD-BUY-021 `addrs` and AUD-ANTIRUG-025 `lockers` built as typed tuples). For 28-43: the 9 proof-text disable comments include no-unnecessary-type-assertion / no-non-null-assertion lines whose verdict may change once the root flag is on (e.g. AUD-TX-026's `MACHINE_LOCK_DIR as string`); an unused directive there is a pass-2 item.

## Verification (run once each)

- Tests: `vitest run --project realpath AUD-TX` 51 files / 164 tests passed; `AUD-BUY` 50 / 126 passed; `AUD-ANTIRUG` 29 / 62 passed.
- ESLint (cond off, --max-warnings=0) on each area's files and scripts/check-realpath-mocks.ts: 0.
- `npm run typecheck`: exit 0 at each commit. Flag typecheck over the plan files: 4 errors, all listed above.
- `npm run check:realpath-mocks`: 0 violations, 0 stale PENDING entries.
- `check.ts --stage phase24 --through-wave D`: RESULT PASS fail=0. `check.ts --stage triage`: RESULT PASS fail=0.

## Deviations from Plan

**1. [Rule 1 - Bug] Assertions the autofix judged unnecessary were needed under the flag**
- Found during: Task 1. Without `noUncheckedIndexedAccess`, ESLint's no-unnecessary-type-assertion fix removed `as string` on AUD-TX-026's `MACHINE_LOCK_DIR` and a `sell!` in AUD-TX-002, which the flag needs.
- Fix: those reads now go through `must()`; every later pass re-ran the flag typecheck before lint.
- Commit: c4982335

**2. [Rule 1 - Bug] The index codemod turned a contract method call into an unbound call**
- Found during: Task 2. AUD-BUY-002 `heldTokens` became `must(token.balanceOf, ...)(...)`.
- Fix: `token.getFunction('balanceOf')(...)`, the typed ethers call with no index read. Commit: a2e52796

**3. Plan text: "replace every stand-in cast the gate lists"** — AUD-TX-002, AUD-TX-028, AUD-BUY-030 and AUD-ANTIRUG-037's casts were no-ops and were dropped (the value already had the parameter's type). AUD-ANTIRUG-037's context still carries the Proxy around the real HTTP provider whose `on('block')` rejects: the finding's fault injection, which the gate does not list without the cast. Recorded in 28-FAKES-LIST.md; not rewritten here (it is the proof's setup).

**4. Dead code removed by no-unused-vars:** AUD-BUY-003 `mineAndArm`, AUD-ANTIRUG-005 `antiRugSubmitted`, unused locals (`replacementBlock`, `buy`, `fromSubmit`, `returned`, `node`, `sc`) and unused imports. Calls with effects were kept (`node.mine()`, `await lockedBuySend(sc)`).

No gate or checker script changed beyond removing PENDING entries. No src/ change. No new tests. No findings: every rewritten test passed on the real code.

## Known Stubs

None.

## Self-Check: PASSED

- Commits c4982335, a2e52796, 86a2d619 are ancestors of HEAD.
- scripts/check-realpath-mocks.ts holds no AUD-TX, AUD-BUY or AUD-ANTIRUG test entry (only fixtures/AUD-ANTIRUG-017-boot.ts, owned by 28-38).
