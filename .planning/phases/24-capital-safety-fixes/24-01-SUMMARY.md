---
phase: 24-capital-safety-fixes
plan: 01
subsystem: audit-register
tags: [audit, decision-cards, rulings, check.ts, set-ruling, traceability]

requires:
  - phase: 23-test-safety-net-harness-triage-characterization
    provides: the Phase 23 triage gate (check.ts --stage triage PASS), the register tools (set-triage.ts, render.ts, assign-cards.ts) and the frozen triage population
provides:
  - set-ruling.ts, the one writer of a card's Phase 24 decided block (verbatim ruling extraction, sha256)
  - check.ts Phase 24 card rule (re-extraction every run, card-to-ruling map, lead cross-check) and the found_phase triage route
  - inputs/phase24-ruling-map.json (51 cards)
  - 51 decided cards (OD-17 plus 50), AUD-DB-025, AUD-DB-026, OD-71..OD-74
  - UFV-01..09 and AUD-TESTQ-030..035 owned by Phase 24; OD-10 / LOG_LEVEL moved to Phase 29
affects: [24-02, 24-04, 24-05, 24-06, 24-08, 24-14, 24-16, 24-20, 24-21, phase-25, phase-29]

actuals:
  tokens: 74150
  tasks: 3
  commits: 3
plan_head_before: 6122b1ede05ecccf76e5b0f9a90782506e7010b3
plan_head_after: 2f49ec88d5e87925a80066709ea24c1079b98aea

tech-stack:
  added: []
  patterns:
    - "A ruling is extracted from its source by tool and re-extracted by the checker on every run (never typed)"
    - "A committed card-to-ruling map plus a lead cross-check binds each card to its own decision"

key-files:
  created:
    - .planning/audit/tools/set-ruling.ts
    - .planning/audit/inputs/phase24-ruling-map.json
    - .planning/audit/findings/AUD-DB-025.json
    - .planning/audit/findings/AUD-DB-026.json
    - .planning/audit/decisions/OD-71.json
    - .planning/audit/decisions/OD-72.json
    - .planning/audit/decisions/OD-73.json
    - .planning/audit/decisions/OD-74.json
    - .planning/audit/decisions/proposed/TX-05.json
    - .planning/audit/decisions/proposed/TX-06.json
    - .planning/audit/decisions/proposed/DB-08.json
    - .planning/audit/decisions/proposed/DB-09.json
    - .planning/audit/sweep/contrib-PHASE24.json
  modified:
    - .planning/audit/tools/check.ts
    - .planning/audit/tools/lib.ts
    - .planning/audit/tools/render.ts
    - .planning/audit/tools/set-triage.ts
    - .planning/audit/PROTOCOL.md
    - .planning/audit/decisions/ (47 existing cards decided)
    - .planning/audit/findings/AUD-TX-026.json, AUD-TX-027.json, AUD-DB-006.json, AUD-TESTQ-030..035.json
    - .planning/audit/inputs/unrun-fork-verifications.json
    - .planning/audit/CONSOLIDATION.json
    - .planning/audit/OPERATOR-DECISIONS.md
    - .planning/audit/AUDIT-FINDINGS.md
    - .planning/ROADMAP.md
    - .planning/REQUIREMENTS.md
    - .planning/STATE.md

key-decisions:
  - "Phase 24 rulings are recorded only by set-ruling.ts: the ruling text is the verbatim D-xx paragraph(s) extracted from 24-CONTEXT.md (CRLF normalised), stored with its sha256, and check.ts re-extracts it on every run and holds the card to inputs/phase24-ruling-map.json and to the lead cross-check (PROTOCOL.md section 8); the fork re-ruling route starts at D-59"
  - "OD-57 is recorded with an added option redact-two-sites-now, not the planned redact-only: the card's redact-only option promises logger-level redaction now, which D-50 keeps in Phase 29 (never bend a ruling to fit an old option); OD-26 gets the planned added option buy-inside-main-bot"
  - "AUD-DB-025 graded S3 / capital none and AUD-DB-026 graded S2 / STRAND under the standing instruction; both found_phase 24, owner phase 24, no rc, so both take the outside-the-Phase-23-population route at --stage triage (no escalation record, no triage record)"
  - "OD-71..OD-74 were numbered through the Phase 22 route (proposed TX-05, TX-06, DB-08, DB-09 and assign-cards.ts), so --stage consolidation stays green; sweep/contrib-PHASE24.json puts both new findings in the src x C13 cell (consolidation's AC-34 rule fails without it)"
  - "Every UFV entry and AUD-TESTQ-030..035 are owned by Phase 24 (24-04 Task 11 closes the six), and check.ts accepts a triage fork_ref owned by Phase 24 or 25; OD-10 / LOG_LEVEL moved from Phase 25 to Phase 29 (D-53)"

patterns-established:
  - "Ruling record: decided {date, ruling, ruling_ids, ruling_sha256, option_ids, ruling_ref, provisional?}; a decided block with option_ids is the Phase 24 shape, anything else is judged by NAC-12"
  - "Registering a finding in Phase 24: found_phase \"24\", owner_phase \"24\", an od_ref to a Phase 24 decided card that lists it, and a sweep contribution for its classes"

requirements-completed: [CAP-17, CAP-18]

coverage:
  - id: D1
    description: "set-ruling.ts writes a card's Phase 24 ruling from the verbatim D-xx paragraph(s); check.ts accepts it only while it matches its source, its sha256 and the committed ruling map"
    requirement: CAP-17
    verification:
      - kind: other
        ref: "node node_modules/ts-node/dist/bin.js .planning/audit/tools/check.ts --self-test (cases 49-63, 66/66 PASS)"
        status: pass
      - kind: other
        ref: "24-01-PLAN.md Task 1 <automated> verify"
        status: pass
    human_judgment: false
  - id: D2
    description: "51 Phase 24 decided cards (52 decided with OD-21), each held to its map entry; OD-17, OD-54 and OD-65 carry D-57/D-58"
    requirement: CAP-17
    verification:
      - kind: other
        ref: "24-01-PLAN.md Task 2 <automated> verify; check.ts --stage partial, triage and consolidation RESULT PASS"
        status: pass
    human_judgment: false
  - id: D3
    description: "AUD-DB-025, AUD-DB-026 registered; OD-71..OD-74 created and decided (CAP-18's ruling D-07 recorded on OD-71)"
    requirement: CAP-18
    verification:
      - kind: other
        ref: "24-01-PLAN.md Task 2 <automated> verify; check.ts --stage consolidation RESULT PASS"
        status: pass
    human_judgment: false
  - id: D4
    description: "UFV owners and AUD-TESTQ-030..035 moved to Phase 24; Phase 25 criterion 6 names no UFV ID; OD-10 / LOG_LEVEL moved to Phase 29; CLEAN-04 traceability updated"
    verification:
      - kind: other
        ref: "24-01-PLAN.md Task 3 <automated> verify (self-test case 64, RED under the old Phase-25-only rule)"
        status: pass
    human_judgment: false
  - id: D5
    description: "The AC-46 outcome check: every recorded ruling meets the locked R4-R6 outcomes"
    verification: []
    human_judgment: true
    rationale: "A reading of each ruling against REQUIREMENTS.md and the SPEC outcomes (table below); no test can judge whether a ruling's text permits a forbidden outcome"

duration: 33min
completed: 2026-11-14
status: complete
---

# Phase 24 Plan 01: Rulings, New Cards and Traceability Summary

**Every Phase 24 card ruling (51 cards) is now on disk, copied verbatim from 24-CONTEXT.md by the new set-ruling.ts and re-checked on every run against its source, its sha256 and a committed card-to-ruling map. The two new findings (AUD-DB-025, AUD-DB-026) and four new cards (OD-71..OD-74) are registered, and the fork run and LOG_LEVEL ownership edits (AC-55, D-53) are made.**

## Performance

- **Duration:** 33 min
- **Started:** 2026-11-14T15:53:52Z
- **Completed:** 2026-11-14T16:27:11Z
- **Tasks:** 3 of 3
- **Files modified:** 81 (realized diff 6122b1e..2f49ec8)

## Accomplishments

- `set-ruling.ts` is the one writer of a Phase 24 ruling. It has no flag for typing ruling text. `lib.ts extractRulingParagraphs` copies each ruling's bullet from `--ruling-ref` (CRLF normalised to LF first), and the tool stores it with its sha256, the ruling IDs and the chosen option ids. It refuses an option not on the card, an ID with no paragraph or with two, IDs out of source order, IDs that differ from the map, a lead that names other cards, and a card already decided in Phase 22.
- `check.ts` accepts a second decided shape. On every run it re-extracts the ruling from `ruling_ref` and compares byte for byte, checks the sha256, requires `ruling_ids` to equal the card's entry in `inputs/phase24-ruling-map.json`, and cross-checks each mapped paragraph's lead. NAC-12 still covers the Phase 22 shape. A finding with `found_phase "24"`, owner phase 24 and a Phase 24 decided card that lists it is left out of the Phase 23 triage population. The self-test has 16 new cases (65 then 66 of 66 PASS).
- `render.ts` adds `Decided options:`, `Ruling IDs:`, `Ruling ref:` and `Provisional:` lines under a Phase 24 ruled card. PROTOCOL.md section 8 documents the record, the extraction rule, the map, `found_phase` and the D-59+ fork re-ruling route.
- 51 cards are decided. AUD-DB-025 and AUD-DB-026 are registered, OD-71..OD-74 are created and decided, and AUD-TX-026, AUD-TX-027 and AUD-DB-006 now carry their card in `od_ref`.
- Traceability: every UFV owner is 24 and AUD-TESTQ-030..035 are owned by 24 with their closure route. ROADMAP Phase 25 criterion 6 names no UFV ID, and LOG_LEVEL / OD-10 moved to Phase 29. The CLEAN-04 row reads `Phase 25 (env-first loading); Phase 29 (LOG_LEVEL, D-53)`. The ROADMAP Phase 24 section is byte-identical (sha256 4521445a… before and after).

## Task Commits

1. **Task 1: Phase 24 ruling writer and check rule, proven end to end on OD-17** - `5336d3e` (docs)
2. **Task 2: register AUD-DB-025 and AUD-DB-026, create OD-71..OD-74, record the other 50 rulings** - `6fa2c7c` (docs)
3. **Task 3: traceability edits (UFV owners to Phase 24, OD-10/LOG_LEVEL to Phase 29)** - `2f49ec8` (docs)

**Plan metadata:** recorded in the SUMMARY commit that follows.

## Cards recorded (option ids) and the AC-46 outcome check

Every row's ruling text is the verbatim paragraph of its ruling IDs in 24-CONTEXT.md. AC-46 asks whether a ruling allows an outcome that R4-R6 forbid. No ruling does, so no operator notice was needed and no card's fixes are held.

| Card | Ruling (options recorded) | R4-R6 outcome(s) | Meets because |
|---|---|---|---|
| OD-6 | D-01: contain-plus-global | R4: CAP-05, AC-19, AC-20 | each crash path is contained at its source, and a global handler alerts and starts one controlled shutdown, so no rejection can stop monitoring silently |
| OD-9 | D-53: delete-after-audit | none in R4-R6 (Phase 25 dead code) | the module has no production caller; deleting it changes no R4-R6 path |
| OD-10 | D-53: honor-after-redaction (moved to Phase 29) | none in R4-R6; consistent with R13 / AC-75 | LOG_LEVEL is honoured only after logger-level redaction, so debug logs cannot carry a key or token |
| OD-11 | D-38: single-owner | R6: CAP-13, AC-42, AC-43 | one owner re-attaches every subscriber after a reconnect, with backfill; exactly one live provider per chain |
| OD-14 | D-28: bounded-routine-zero-antirug (provisional) | R6: CAP-03, AC-36, AC-37 | routine private sells carry a rounded-down floor from a fresh sell quote; anti-rug's 0 is the one path AC-36 lets the ruling name |
| OD-15 | D-09: fail-closed | R5: CAP-02, AC-28 | a failed or zero quote, or a zero minOut, skips the buy with an alert; integer basis points mean no setting yields 0 |
| OD-16 | D-10: fail-closed-explicit-mode | R5: CAP-09, AC-32 | explicit mode key; an empty allowlist denies |
| OD-17 | D-02, D-57, D-58: priority-lane-and-throw, abortable-escalation | R4: CAP-10, CAP-11, AC-21, AC-22, AC-24, AC-70 | priority lane inside the lock, a nested acquire throws, and the buy escalation stops before the anti-rug sell is signed. D-57 and D-58 keep AC-24 (an anti-rug sell is never held behind a buy, and arrival order among anti-rug and emergency sells is kept): the sell takes over a settling public nonce, and a transaction that is itself an anti-rug or Emergency Sell All sell is never taken over |
| OD-18 | D-12: intent-row-and-full | R5: CAP-14, AC-27, AC-33 | a write-ahead intent row, boot reconciliation and synchronous=FULL leave no untracked landed buy |
| OD-25 | D-20: align-one-parser | R5: CAP-06, AC-31 | one parser; bad values fail boot; defaults unchanged |
| OD-26 | D-24: buy-inside-main-bot (added) | R5: CAP-01, AC-27 | the buying process is the long-lived bot that arms the exit monitor and anti-rug; protection never depends on a script that exits; no second signing path stays |
| OD-27 | D-12: intent-row-first | R5: CAP-01, AC-27, AC-33 | a broadcast buy always has a row, and its outcome comes from chain truth, never a clean zero-spend failure |
| OD-28 | D-13: sync-claim-and-reserve | R5: CAP-04, AC-29, AC-30 | claim and reservation happen before the first await and are re-checked inside the lock |
| OD-29 | D-46: stop-means-no-new-buys | R6: CAP-12, AC-42 | Stop gates only buy entry points; anti-rug is unaffected (D-39) |
| OD-30 | D-14: fix-each-gate, remove-dead-gates (provisional: V3 depth) | R5: AC-28, AC-29 not affected | each gate tests what it is named for or is removed with a "not checked" alert; nothing allows a 0 floor or a second buy |
| OD-31 | D-11: per-address-robust | R5: CAP-09, AC-32 | per-address handling applies only to explicitly allowed sources (after D-10); an empty allowlist still denies |
| OD-32 | D-16: rebuild-per-attempt | R5: AC-28 | each attempt is rebuilt with a fresh deadline under the same floor rule; no attempt is sent with minOut 0 |
| OD-33 | D-16: head-plus-rescan | R5: CAP-04, AC-29 | rescanned events are de-duplicated by pair, so a re-seen event never yields a second submission |
| OD-34 | D-25: pin-nonce | R5: AC-27 (one deliberate position) | the public buy is sent on the private nonce, so at most one of them lands |
| OD-35 | D-29: arm-unbaselined | R6: CAP-07, AC-38 | the monitor is always armed; the first good quote sets the baseline; an alert follows N null quotes |
| OD-36 | D-30: decimals-aware-probe (provisional) | R6: CAP-08, AC-39 | decimals-aware probe; a 0 or non-finite baseline is rejected and re-probed |
| OD-37 | D-31: approve-at-buy | R6: CAP-15, AC-41, AC-70 | approvals go privately through withNonceLock under the fee ceiling |
| OD-38 | D-33: harden | R6: CAP-07 (no forbidden outcome) | poll skip, bounded quotes, and no alert awaited before a money action; exits are not delayed |
| OD-39 | D-34: supporting-variant, refuse-taxed-v3 (provisional) | R6: AC-36 | the supporting variant keeps the floors; refusing taxed V3 buys avoids an unsellable position |
| OD-40 | D-35: uniform-failed-held, v3-public-fallback | R6: CAP-07, AC-38, AC-36 | every non-closing exit keeps a monitor; the V3 fallback has a bounded floor |
| OD-41 | D-47: operator-reason | R6: AC-40, AC-70 | dashboard sells stay under the sell lock and nonce lock; they bypass only the routine pause |
| OD-42 | D-36: crash-safe-records | R6: AC-40 (no forbidden outcome) | records come from chain truth and teardown is transactional; no double tier sell |
| OD-43 | D-32: requote-after-approve | R6: AC-36, AC-37 | the floor comes from a fresh quote right before the swap, rounded down |
| OD-44 | D-37: stored-dex | R6: CAP-07, AC-38 | quotes and sells use the stored pool; a missing DEX alerts and takes the failed-held path |
| OD-45 | D-03: escalate-in-flight, short-lock-holds | R4/R6: AC-24, AC-40 | routine escalations step aside between attempts; an anti-rug on the same token switches the in-flight exit, so exactly one sell happens, with anti-rug precedence |
| OD-46 | D-22: fail-loud | R5: CAP-06, AC-31 | bad exit values refuse boot |
| OD-47 | D-40: dedupe-retry-count-per-position (provisional) | R6: AC-40, AC-43 | one in-flight anti-rug action per position, retried each block; the breaker counts once per position |
| OD-48 | D-41: exit-if-held | R6: AC-43 | a rug log during an outage is acted on exactly once after reconnect, after a fresh re-read |
| OD-49 | D-42: fix-units-drop-signal2-v3 (provisional) | R6: CAP-13 (anti-rug armed) | V3 fires on a liquidity drop plus real sell impact; dropping the lock suppression only makes anti-rug fire more readily |
| OD-50 | D-43: persist-and-alert | R6 (no forbidden outcome) | a breaker trip is persisted and alerted; anti-rug is not disarmed |
| OD-51 | D-39: stop-keeps-antirug | R6: CAP-12, AC-42, AC-44 | Stop pauses only DEX subscribers; anti-rug stays armed for every held position |
| OD-52 | D-44: monitor-all-alert | R6: CAP-13, AC-42 | on an RPC failure every held position is monitored with the merged list, with an alert |
| OD-53 | D-19, D-22: empty-means-default | R5: CAP-06, AC-31 | empty means the documented default (what `''` means is ruled per card, AC-31); `abc`, `10abc`, NaN, Infinity and out-of-range values fail boot through the shared parser |
| OD-54 | D-04, D-05, D-57, D-58: bounded-wait-reconcile | R4: CAP-10, AC-22, AC-24, AC-70 | every wait and RPC call is bounded and the lock is kept until the nonce settles; replacements stay within the ceiling; D-57 and D-58 keep AC-24 (an anti-rug sell is never held behind a buy, and arrival order among anti-rug and emergency sells is kept) |
| OD-55 | D-17: leg-aware-real-base | R6: CAP-15, AC-41; R4: AC-24 | approvals get the fee ceiling; the higher anti-rug total ceiling lets an emergency sell land in a spike |
| OD-57 | D-50: redact-two-sites-now (added) | R13: AC-66, AC-67, AC-75 (not R4-R6) | both operator-path sites are redacted in every encoding before R10 |
| OD-58 | D-21: wei-lifecycle-and-chain-cap | R5: CAP-06, AC-30 | open positions are counted by lifecycle, failed-held included; the per-chain cap is enforced |
| OD-59 | D-08: owner-check (only if AUD-DB-015 is confirmed) | R4 (no forbidden outcome) | a different wallet is refused; nothing R4-R6 forbids |
| OD-64 | D-23: status-lifecycle | R5: CAP-01, AC-27, AC-30 | `failed` only for buys that never landed; held positions stay `pending` |
| OD-65 | D-48, D-58: job-pause-first | R6: AC-36, AC-70; R4: AC-24 | Emergency Sell All runs under the lock with a 15% floor, never 0. D-58 keeps AC-24 (an anti-rug sell is never held behind a buy, and arrival order among anti-rug and emergency sells is kept): an Emergency Sell All sell is never itself taken over |
| OD-67 | D-45: persisted-evidence | R6 (no forbidden outcome; anti-rug live state unchanged, AC-71) | dry-run detections are recorded; the panel no longer advises flipping LIVE_EXECUTE |
| OD-69 | D-26: guards-and-confirmation | R5: AC-27; AC-69 | the deliberate buy passes the bot's guards; the per-buy typed override is logged and never a standing switch |
| OD-71 | D-07: machine-wide-keyed-by-wallet | R4: CAP-18, AC-25, AC-26 | a second process is refused whatever its OS user, HOME, USERPROFILE or working directory; force-kill recovery is unchanged |
| OD-72 | D-18: one-basis-max-gas-limit | R4-R6 (no forbidden outcome; AC-24 and AC-28 unaffected) | one gas basis; a buy over the limit is skipped with an alert |
| OD-73 | D-51: beside-the-database | R12: AC-65; AC-74 (not R4-R6) | no probe copy in the OS temp folder; the live files are only read |
| OD-74 | D-54: preflight-no-write | R10: AC-60; AC-74 (not R4-R6) | preflight opens the live database without writing; an upgrade happens only through a separate step that takes a backup first |

Provisional (D-49) notes are on OD-14, OD-30, OD-36, OD-39, OD-47 and OD-49. Each names the fork check that can re-open it, which 24-04 records.

Card-less entries (AC-47, D-52, "one obvious fix", cite the finding ID only, no card): AUD-ANTIRUG-025, AUD-API-008, AUD-BUY-007, AUD-BUY-025, AUD-EXIT-009, AUD-BUY-033, AUD-BUY-036, AUD-BUY-038, AUD-TX-028, AUD-TX-029, AUD-TX-030. Card-less with real alternatives, now ruled on new cards: AUD-TX-026 on OD-71 (D-07), AUD-TX-027 on OD-72 (D-18), group H (AUD-DB-025) on OD-73 (D-51), and the D-54 preflight write (AUD-DB-026) on OD-74. Rulings with no card: D-06, D-15, D-27, D-52, D-55 and D-56 (24-FIX-PROTOCOL.md section 13).

## New findings and their grades

| Finding | Grade | One-line rationale | --stage triage route |
|---|---|---|---|
| AUD-DB-025 (group H; OD-73, D-51) | S3, capital none | the copy holds trade history and no keys; it is left behind only after a crash, a force-kill or a failed cleanup, and it changes nothing the bot does with money | S2-S4 with no `rc`: outside the Phase 23 triage population, so no triage record is needed. `--stage phase24` (24-02) requires its R2 proof (in `ids`) |
| AUD-DB-026 (D-54; OD-74, related AUD-DB-006) | S2, STRAND | the same import-time write as AUD-DB-006; after Phase 24's schema steps the read-only preflight would migrate the live database one way with no fresh backup, and a bad migration could leave positions unreadable | same route (S2, no `rc`). `--stage phase24` requires its R2 proof (in `additions`) |

Neither is S0 or S1, so no escalation record was written. Both carry `found_phase "24"`, `owner_phase "24"` and an `od_ref` to a decided card that lists them, so they would also pass `--stage triage` if regraded to S0/S1 (self-test case 60).

## Options added to cards

- **OD-26 `buy-inside-main-bot`** (`added_in: phase-24-discussion`), as the plan said: the D-24 ruling matches none of the card's options.
- **OD-57 `redact-two-sites-now`** (`added_in: phase-24-discussion`). This is a change from the plan's mapping (`redact-only`); see Deviations.
- No option added for D-57 or D-58: OD-17 keeps its two options, OD-54 keeps bounded-wait-reconcile, and OD-65 keeps job-pause-first.

## Severity changes and new registrations (standing instruction)

Under the operator's standing instruction (2026-11-11, verbatim: "All the bugs are going to get fixed. The S1, 2 or whatever doesn't matter. Don't interrupt sessions to ask me about upgrading or downgrading"), this plan registered AUD-DB-025 (S3) and AUD-DB-026 (S2) with the executor's own grades (rationale in each finding's `severity_rationale` and the table above). No existing finding was regraded.

## Decisions Made

See `key-decisions` in the frontmatter. Also:

- **Phase 22 route for the new cards.** The proposals were TX-05, TX-06, DB-08 and DB-09, numbered OD-71..OD-74 by `assign-cards.ts` in its slice order (TX before DB). That run also appended four rows to CONSOLIDATION.json `card_assignments`. Writing the cards directly would have failed consolidation's rule that every card numbered OD-26 or above must come from exactly one proposal.
- **UFV owner_reason** was rewritten to cite 24-SPEC.md R8 and the Phase 24 operator ruling. The earlier reason is kept after "Previously:" so the 23-16 operator quote is not lost.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] OD-57 option: the planned `redact-only` contradicts D-50**
- **Found during:** Task 2 (reading every planned option against its ruling, as the plan's context block requires)
- **Issue:** OD-57's `redact-only` option reads "Add logger-level redaction (and log message/code only at these sites); no rotation". D-50 rules redaction at the two sites now, with "Logger-level redaction, the log check and key rotation stay in Phase 29". Recording `redact-only` would claim the operator chose logger-level redaction now.
- **Fix:** Followed the plan's own rule ("where the ruled choice matches no option on the card, add it ... never bend a ruling to fit an old option"). Added `redact-two-sites-now` with `added_in`, a behavior impact and a risk, and recorded it as OD-57's option. No later plan references OD-57's option ids (I grepped 24-02..24-21).
- **Files modified:** .planning/audit/decisions/OD-57.json
- **Verification:** check.ts partial, triage and consolidation PASS
- **Committed in:** 6fa2c7c

**2. [Rule 3 - Blocking] Sweep contribution for the new findings**
- **Found during:** Task 2
- **Issue:** consolidation's AC-34 rule fails any finding missing from its area's sweep cell. On a copy of the register without the file: `FAIL findings/AUD-DB-025.json classes: AUD-DB-025 (C13) is missing from sweep cell src x C13 (AC-34)`, and the same for AUD-DB-026. The orchestrator's gate runs consolidation.
- **Fix:** new `.planning/audit/sweep/contrib-PHASE24.json`, with the same pattern as Phase 23's `contrib-PHASE23.json`.
- **Committed in:** 6fa2c7c

**3. [Rule 3 - Blocking] Files outside the task file lists**
- CONSOLIDATION.json gained four `card_assignments` rows from assign-cards.ts (6fa2c7c), a consequence of the Phase 22 route the plan named.
- PROTOCOL.md section 7 and the set-triage.ts `--fork-ref` help text now say a UFV owner may be Phase 24 or 25 (2f49ec8). PROTOCOL.md says the tools and the protocol must agree.
- AUDIT-FINDINGS.md was re-rendered in Task 1 and Task 3, so the render matches the edited findings.
- The ROADMAP Decision Index rows of OD-9 and OD-10 now record D-53 (2f49ec8), so the index no longer says "Before Phase 25 Wave 3" for a decision that is ruled and moved.

**4. [Rule 1 - Bug] Stale committed render (pre-existing)**
- **Found during:** Task 1 (I checked that a fresh render matches the committed files before changing anything)
- **Issue:** AUDIT-FINDINGS.md lagged PN-002 by one edit. Commit bd35d87 changed PN-002's text without re-rendering.
- **Fix:** the Task 1 re-render picks it up. Values come from the committed JSON only. OPERATOR-DECISIONS.md had matched before this plan.
- **Committed in:** 5336d3e

**5. [Extra test] Case 63 and case 64**
- Case 63 is one more self-test case than the plan's fourteen: it tests the set-ruling.ts writer itself (help, refusals, source order, --add-option, byte-stable).
- Case 64 is the Task 3 fork_ref case. Case 49 asserts the render lines and was RED before the render.ts change (64/65). Case 64 was RED with the Phase-25-only rule restored by a temporary mutation (65/66), and the file was then restored byte for byte.

---

**Total deviations:** 5 (2 Rule 1, 2 Rule 3, 1 added test). **Impact on plan:** all needed so the recorded rulings are accurate and every register stage stays green. No src/, scripts/ or dashboard/ change.

## Issues Encountered

- The full railed suite was moved to the background by the harness after 180 s (as in Phase 23). I waited for its completion notice without starting other work. It completed with exit 0, so it is not reported on partial output.

## Gates run (Node 22.16.0)

- tsc --noEmit: tsconfig.json, tsconfig.bot.json and dashboard/tsconfig.json all clean.
- Full railed suite (unit + integration + realpath, parallel): **214 files, 1599 passed, 0 failed**, 0 unhandled errors, 202 s. Rails ledger run `run-20261114T162209-21352-2edf0c`: **nonLoopbackAllowed 0, telegramAllowed 0**. This plan adds no Vitest test and no suite test runs the audit tools, so no test time changed. The slowest tests are the existing gate self-tests (signingCensusGate 93 s, commitTaxonomyGate 79 s, recordingsComparedGate 62 s), all under their own limits.
- check:recordings-compared on that run: PASS (tracked 130, compared 130).
- Mock gates: check-realpath-mocks 0 violations; check-vi-mock-paths 0 violations (660 calls).
- Census: 24 sites, floor 24, 0 problems. red-proof-conversions --check-manifest: MANIFEST-OK rows 36 files 11 guards 1.
- check:commits: RESULT PASS (148 commits judged, 0 violations).
- check.ts --self-test: 66/66 PASS. --stage partial, triage and consolidation: RESULT PASS, fail 0, pending 0, warn 0.
- `git status --porcelain src scripts dashboard`: empty.
- AC-10 repeatability: not applicable. This plan adds or converts no Vitest test file. The check.ts self-test passed on every one of its runs after each change.

## STATE.md lines this plan changes

- Blockers/Concerns "Phase 25 owes the real fork run" now reads "Phase 24 owns the real fork run" (24-SPEC R8, AC-55), in commit 2f49ec8.
- Blockers/Concerns "Phase 24 item (found by the 22 security audit after the seal)" is updated in the state commit: the probe's temp copy is now registered as AUD-DB-025 (card OD-73, D-51), fixed by 24-06.

## User Setup Required

None. No external service configuration required.

## Next Phase Readiness

- Ready for 24-02. Every card a later Phase 24 fix commit cites is decided in its own file (AC-45). The map and check.ts rule give 24-02's rules 10-11 the card-and-ruling facts they check.
- For 24-02: AUD-DB-025 belongs in the population `ids` (group H) and AUD-DB-026 in `additions`. Both carry `found_phase "24"`.
- For 24-04 Task 11 and 24-16 Task 9: the re-ruling route is PROTOCOL.md section 8. Append the D-59+ one-line bullet, add the D-xx to the card's map entry, then run set-ruling.ts. set-ruling.ts refuses IDs that differ from the map, so update the map first.
- For 24-14: OD-74's findings are AUD-DB-026 and AUD-DB-006. A fix commit for either cites OD-74 and D-54.

## Self-Check: PASSED

- FOUND: set-ruling.ts, phase24-ruling-map.json, AUD-DB-025.json, AUD-DB-026.json, OD-71..OD-74.json, proposed TX-05/TX-06/DB-08/DB-09.json, sweep/contrib-PHASE24.json
- FOUND commits: 5336d3e, 6fa2c7c, 2f49ec8 (each an ancestor of HEAD)
- All three tasks' acceptance criteria re-run: PASS

---
*Phase: 24-capital-safety-fixes*
*Completed: 2026-11-14*
