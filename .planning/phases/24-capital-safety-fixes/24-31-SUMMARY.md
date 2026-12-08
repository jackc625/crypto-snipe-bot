---
phase: 24-capital-safety-fixes
plan: 31
subsystem: exits, relays, settle, buy gate, anti-rug, db-upgrade, gate tools, audit
tags: [round-2-review, gap-closure, d-669, takeover, nonce, anti-rug, db-upgrade, census, gate-run, r10, preflight, seal]

requires:
  - phase: 24-capital-safety-fixes
    provides: "24-30 close-out (gate run E, R10, SEAL-24c at 6ec834d3); the round-2 code review (24-REVIEW.md, 83 open IDs), T-24-11213 and 24-VERIFICATION.md round 2; rulings D-623..D-636"
provides:
  - "T-24-11213 not reachable at HEAD (D-635); its live cases WR-66 and WR-75 fixed (AUD-EXIT-049) with the takeover backstop at the hooks no route reaches"
  - "All ten round-2 criticals fixed: CR-19..CR-28"
  - "Before operator ruling D-669 cut the scope: WR-67, WR-68, WR-71, WR-73, WR-101 and IN-67, IN-75, IN-76, IN-86, IN-87 fixed"
  - "The other 61 open round-2 review IDs and the unfinished verifier NEW items carried to Phase 29 (D-669); 24-REVIEW-DISPOSITION.md 0 open"
  - "Gate run F, R10 preflight pass after the last behaviour commit, SEAL-24d chained to SEAL-24c"
affects: [phase-24-gates, phase-24-verification, phase-29]

key-files:
  created:
    - test/realpath/triage/AUD-EXIT-049.test.ts
    - test/realpath/triage/AUD-TX-053.test.ts
    - test/realpath/exitTakeoverBackstop.test.ts
    - test/realpath/triage/AUD-SCRIPTS-020.test.ts
    - test/realpath/triage/AUD-DB-043.test.ts
    - test/realpath/triage/AUD-SCRIPTS-023.test.ts
    - test/realpath/triage/AUD-SCRIPTS-024.test.ts
    - test/realpath/triage/AUD-SCRIPTS-025.test.ts
    - test/realpath/triage/AUD-EXIT-050.test.ts
    - test/realpath/triage/AUD-EXIT-051.test.ts
    - test/realpath/triage/AUD-EXIT-052.test.ts
    - test/realpath/triage/AUD-EXIT-053.test.ts
    - test/realpath/triage/AUD-TX-054.test.ts
    - test/realpath/triage/AUD-TX-056.test.ts
    - test/realpath/triage/AUD-BUY-059.test.ts
    - test/realpath/triage/AUD-BUY-061.test.ts
    - test/realpath/triage/AUD-DB-042.test.ts
    - test/realpath/triage/AUD-ANTIRUG-039.test.ts
    - test/realpath/triage/AUD-ANTIRUG-040.test.ts
    - test/realpath/triage/AUD-SCRIPTS-021.test.ts
    - test/realpath/harness/dbWriteLock.ts
    - .planning/audit/SEAL-24d.json
    - .planning/phases/24-capital-safety-fixes/proofs/wave-D/gate-run-F-2ea3b6d4/
    - .planning/phases/24-capital-safety-fixes/r9/24-31-7-to-current.json
    - .planning/phases/24-capital-safety-fixes/r9/24-31-preflight-rehearsal.json
  modified:
    - src/exitEngine.ts
    - src/bot.ts
    - src/main.ts
    - src/utils/txSettle.ts
    - src/utils/mevStrategies/bloxroute.ts
    - src/utils/mevStrategies/flashbots.ts
    - src/utils/mevStrategies/passthrough.ts
    - src/utils/mevStrategies/types.ts
    - src/utils/privateApproval.ts
    - src/utils/processLock.ts
    - src/utils/honeypot/bytecodeScan.ts
    - src/utils/notifier.ts
    - src/anti-rug/detector.ts
    - scripts/db-upgrade.ts
    - scripts/check-real-db-migration.ts
    - scripts/check-signing-census.ts
    - scripts/red-proof-conversions.ts
    - test/realpath/harness/chain.ts
    - .planning/phases/24-capital-safety-fixes/24-REVIEW-DISPOSITION.md
    - .planning/phases/24-capital-safety-fixes/24-SECURITY.md
    - .planning/phases/24-capital-safety-fixes/24-R10-PREFLIGHT-GAPS.json
    - .planning/ROADMAP.md
    - .planning/STATE.md

key-decisions:
  - "D-669 (operator, 2026-12-07, after slice 3): fix only the open round-2 criticals; every other open ID carried to Phase 29"
  - "D-637..D-691: executor decisions, one line each in orchestrator/handoffs/24-31/slice-1..6.md"

requirements-completed: []
---

# Plan 24-31 Summary: round-2 review gaps (scope cut to the criticals by D-669)

Plan 24-31 was written to close all 83 round-2 review IDs, T-24-11213 and 20 verifier items (D-623). Slices 1-3 ran Tasks 1-4 as planned. After slice 3 the operator ruled D-669: "ONLY FIX THE 8 CRITICALS". Slices 4-6 then fixed the eight criticals still open, under a lean per-bug process (a failing real-path test with its registration, the fix, its own tests and the triage check; one full suite at the end). The orchestrator did the close-out itself.

## Findings fixed

| Register ID | Review IDs | Fix | Grade |
|---|---|---|---|
| AUD-EXIT-049 | WR-66, WR-75 (T-24-11213's live cases) | 0911b807 | S2 |
| AUD-TX-053 | WR-73 | 0911b807 | S3 |
| AUD-SCRIPTS-020 | CR-27 (D-636) | 4c401619 | S2 |
| AUD-DB-043 | IN-76 | be109e10 | S4 |
| AUD-SCRIPTS-023, -024, -025 | WR-101, IN-86, IN-87 | a1e7d9de | S3, S4, S4 |
| AUD-EXIT-050 | CR-22 (D-625) | 1d8fa40d | S2 |
| AUD-EXIT-051, -052, -053 | WR-67, WR-68, WR-71 | 84fd641d | S2, S3, S3 |
| AUD-TX-054 | CR-23 | eab440b7 | S1 |
| AUD-TX-056 | CR-24 | 5288c95f | S1 |
| AUD-BUY-059 | CR-19 | d607dade | S2 |
| AUD-BUY-061 | CR-21 | 97ed73a4 | S1 |
| AUD-DB-042 | CR-20 only (IN-60, IN-61 deferred) | a3bb16f6 | S1 |
| AUD-ANTIRUG-039 | CR-25 | 4e87a768 | S1 |
| AUD-ANTIRUG-040 | CR-26 | a11daff4 | S1 |
| AUD-SCRIPTS-021 | CR-28 | 7730c155 | S2 |

- Plain-route commits: IN-75 02169aaf (db-upgrade header), IN-67 5648934d (per-attempt maps pruned).
- New S1 findings carry escalation records ESC-TX-06, ESC-BUY-07, ESC-DB-03, ESC-ANTIRUG-07 and ESC-ANTIRUG-08, each citing D-669.
- T-24-11213 (D-635): not reachable at HEAD. The only budgeted lender, Emergency Sell All, settles on the never-lent anti-rug leg. Its live cases WR-66 and WR-75 are fixed by 0911b807. The backstop hooks `privateSellSignedHook` and `fallbackSellSignedHook` are proven by test/realpath/exitTakeoverBackstop.test.ts. This is recorded in 24-SECURITY.md for the phase-gate security re-check, which sets status and threats_open, not this plan.
- Deferred by D-669 to Phase 29 (listed in ROADMAP Phase 29 "Carried from Phase 24"): 61 round-2 IDs, recorded `deferred | Phase 29 (D-669)` in 24-REVIEW-DISPOSITION.md (0 open). The rulings only they carry out go with them: D-624, D-626, D-627, D-628's dialog half, D-633, D-634. So do the verifier items V1 NEW-1..3, V2 NEW-1..3 (V2 NEW-2 is the unused getTradeIdForPendingToken export, in the mocks of 29 test files), V3 NEW-1..4, V4 NEW-2..3, V5 NEW-2, V6 NEW-1 and V6 NEW-4.
- R1-g: D-629 (one attempt per lock read) and D-630 (sold, nothing armed) stand; no code change.
- REQUIREMENTS.md is not edited (C-7): CAP-05, CAP-10, CAP-11, CAP-13 and CAP-17 stay Gaps Found until re-verification passes.

## Gates and operator runs

- C-3 (V5 NEW-3, V6 NEW-3): `git diff 483cc30b..HEAD` over src/exitEngine.ts, src/utils/minOut.ts, src/utils/positionDex.ts and src/utils/mevStrategies/ changes no sell calldata, floor or quote. The only swap-building lines touched hand the public fallback's takeover the sellSigned hook (82c7e43e, 24-28, a budget check after signing). Timing changed: after a missed private sell the fallback signs up to 45-105 s sooner (D-625). No fork replay is needed.
- Gate run F at 2ea3b6d4 (proofs/wave-D/gate-run-F-2ea3b6d4/):
  - Every step passed except the suite: 466 files, 2582 of 2585 tests. The three failures were tests, not code:
    - AUD-API-004's "budget covers the miss confirmation" case asserted the 45 s guard wait D-625 removed.
    - AUD-ANTIRUG-038's long attempt was built from two confirm windows, one of which D-625 removed.
    - AUD-EXIT-051 ran out its 300 s real-time limit under full load (about 170 s alone).
  - The orchestrator fixed the three tests (RERUN.md in that folder): the first now asserts D-625's prompt fallback, the second runs one 320 s window, the third has a 600 s limit like the other long cases. Their assertions are otherwise unchanged.
  - The three files were re-run green with no src/ change. Data/ was untouched (verify-prod-untouched), and census, mocks, recordings, commit taxonomy and both register checks passed.
- R10 (AC-60): rehearsal on a schema-7 copy passed (7928948f). The operator's run on the real .env after 7730c155 passed: every setting valid, GLOBAL 1/0, ETH 6/0, db-schema note 7 -> 18, exit 0, data/ untouched (2ea3b6d4's record).
- R9: r9/24-31-7-to-current.json, pass 7 -> 18, trades checked row by row.
- SEAL-24d (17975677) seals 3024efa0, the render commit, chained to SEAL-24c (6ec834d3). It covers 36 audit paths changed since: 19 findings, 7 cards, 5 escalations, 2 inputs and 3 top-level files. The phase scan over 6ec834d3..3024efa0 read 91 commits with 0 hits, and both register checks passed at the sealed sha. `seal-verify.ts --scan --seal .planning/audit/SEAL-24d.json` prints SEAL VALID.

## Deviations

- D-669 cut the plan's scope mid-execution. Tasks 5, 7, 8, 11, 12, 14-20 and 23 did not run. Tasks 6, 9, 10, 13 and 21 ran only for their criticals. Task 22 kept C-3 and C-4 only (no census floor raise, no docs). Task 26 ran in full.
- Slices 4-6 ran lean: no per-slice phase24 check, pinned set or scenarios; the full suite once at gate run F, which caught the three stale tests above.
- The orchestrator found that slice 3 had widened AUD-EXIT-034's assertion to accept either op first, and measured that only the fallback-first branch ran. Slice 4 restored the buy-first case (6e809131).
- Harness capabilities were added additively and self-tested, each in its own commit:
  - dbWriteLock (5f58bca1)
  - failNext/hold blockTag 'numbered' (176c371e)
  - failNext HTTP answer (7a6bbfda)
- The boot now refuses while another process has the database open (D-636). The deliberate-buy launcher test fixture closes its own connection around the bot child (1350f91e, D-651).

## User Setup Required

- Live `npm run db:upgrade` (operator only, no agent): first confirm no bot of any version is running for this wallet (D-636), and close any database viewer. Then run `npm run db:upgrade -- --backup-root C:/Users/jackc/crypto-snipe-bot-backups`.
- The boot refuses while any other process, a database viewer included, has data/bot.db open.
- DASHBOARD_PORT: the busy-port refusal (WR-65) is deferred, so before a live start set a free port or quit Docker Desktop (127.0.0.1:8080).

## Next

The phase gates: `/gsd-execute-phase 24` resumes at them (security re-check, code review, verifier). The phase is not marked complete.

## Self-Check: PASSED
