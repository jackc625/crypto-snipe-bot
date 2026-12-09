---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 19
subsystem: buy-alerts
tags: [CLEAN-05, AUD-BUY-009, OD-76, honeypot, telegram-alert, behavior-commit, AC-16, AC-17, AC-18, AC-62]

requires:
  - phase: 25-18
    provides: "src/bot.ts after the alpha-drop handler injection (latest bot.ts edits before CLEAN-05)"
provides:
  - "src/newTokenAlert.ts (pure): formatHoneypotLine(result) -> 'passed|failed|unknown (<evidence.method>)'; buildV2NewTokenAlert, buildV3NewTokenAlert"
  - "Both New-Token alerts print Honeypot check: `passed (<method>)` from the gating HoneypotResult (D-04); no Honeypot: Yes/No line"
  - "Skip decision log checks.honeypot { verdict, method } in place of the constant isHoneypot field; the dead constant term is gone from both skip conditions (D-05)"
  - "Card .planning/audit/decisions/OD-76.json (keep-current, real-verdict), decided real-verdict by D-04, D-05, D-06; phase24-ruling-map entry OD-76"
  - "AUD-BUY-009 od_ref OD-76 and its Phase 25 closure record (fixed, fix_commit 46011787, test_id AUD-BUY-009)"
  - "The phase's single behavior: commit, 46011787 (Fixes: AUD-BUY-009)"
affects: [25-21, 25-25, buy-alerts, audit-register]

actuals:
  tokens: 12500
  tasks: 3
  commits: 4
plan_head_before: 64eb6297f6d59c067cacc21a11e18904bbaebf07
plan_head_after: 5e2b4309d01fbaab23d9a11db20435f0334b60e6

tech-stack:
  added: []
  patterns:
    - "Alert text built by a pure builder from the gating result, so a unit test can pass every verdict and compare the whole text with today's template"

key-files:
  created:
    - src/newTokenAlert.ts
    - test/unit/newTokenAlert.test.ts
    - .planning/audit/decisions/OD-76.json
  modified:
    - src/bot.ts
    - test/realpath/triage/AUD-BUY-009.test.ts
    - test/realpath/triage/AUD-BUY-028.test.ts
    - test/realpath/harnessCapture.test.ts
    - .planning/audit/inputs/phase24-ruling-map.json
    - .planning/audit/findings/AUD-BUY-009.json
    - .planning/phases/25-behavior-neutral-cleanup-dependencies/25-CONTEXT.md

key-decisions:
  - "formatHoneypotLine returns the line's value (`passed (on-chain-contract)`), as the plan's Task 3 defines it; the builders print Honeypot check: `<value>`, the value in backticks like every other alert field (recorded on OD-76)"
  - "Decision-log shape (D-05, planner's call): checks.honeypot = { verdict, method } from the same gating HoneypotResult"
  - "safeEvidence stays in both handlers: it also passes the sell tax into the arming call after the buy, so only the BuyTax/SellTax line strings moved into the builder (tsc caught the dependency)"
  - "The builder input interfaces are module-local (not exported), so knip has no unused exported type to report"
  - "AUD-BUY-009's Phase 25 closure record is written here, right after the behavior commit, not left to 25-21: Task 1's planned knownBug removal makes the old confirmed record fail check.ts at every stage, and only the closure record (which needs the behavior commit's SHA) clears it. 25-21's run of the same set-triage command merges into this block"
  - "25-CONTEXT.md D-05 and D-06 bullets got the date label '(2026-12-08)' so set-ruling.ts can extract them (it needs '- **<ID> '); no ruling word changed"

patterns-established:
  - "A finding in the Phase 23 population whose triage test is converted from knownBug to plain assertions gets its Phase 25 closure record in the same plan as its fix commit, so the register never stays red across plans"

requirements-completed: [CLEAN-05]

coverage:
  - id: D1
    description: "AC-16: the hard-coded honeypot constant is gone from src/; both alerts and the skip log read the gating result's verdict and method"
    requirement: "CLEAN-05"
    verification:
      - kind: other
        ref: "grep -rc 'isHoneypot = false' src -> 0; git grep isHoneypot -- src/bot.ts -> none"
        status: pass
      - kind: integration
        ref: "test/realpath/triage/AUD-BUY-009.test.ts (V2 and V3 real path: Honeypot check: `passed (on-chain-contract)`, no Honeypot: line)"
        status: pass
    human_judgment: false
  - id: D2
    description: "AC-17: the V2 and V3 builders get safe, unsafe and unknown for every method, and the text changes with the verdict; every other byte equals today's template"
    requirement: "CLEAN-05"
    verification:
      - kind: unit
        ref: "test/unit/newTokenAlert.test.ts (34 tests)"
        status: pass
    human_judgment: false
  - id: D3
    description: "AC-18: the phase's only behavior: commit, citing OD-76 (in its own tree), changing no recording; check:commits passes"
    requirement: "CLEAN-05"
    verification:
      - kind: other
        ref: "npm run check:commits -> RESULT PASS; git show --name-only 46011787 has no test/realpath/recordings/ path; git log subjects with behavior(25- -> 1"
        status: pass
    human_judgment: false
  - id: D4
    description: "AC-62 / P8: the alert wording claims nothing beyond the gating check's verdict"
    requirement: "CLEAN-05"
    verification:
      - kind: unit
        ref: "test/unit/newTokenAlert.test.ts#claims nothing beyond the verdict (AC-62, P8): no \"Verified\", no \"safe\""
        status: pass
    human_judgment: true
    rationale: "P8 is a judgment prohibition (plan frontmatter verification: judgment); the test covers the forbidden words, a reviewer confirms the wording"
  - id: D5
    description: "Card OD-76 decided real-verdict by D-04, D-05, D-06 with a matching map entry; AUD-BUY-009 od_ref OD-76 and Phase 25 closure record"
    requirement: "CLEAN-05"
    verification:
      - kind: other
        ref: "check.ts --stage partial -> PASS fail=0; --stage triage -> PASS fail=0; --stage phase24 --through-wave D -> fail=1 (the known AUD-ANTIRUG-008 baseline only)"
        status: pass
    human_judgment: false

duration: 34min
completed: 2026-12-09
status: complete
---

# Phase 25 Plan 19: CLEAN-05 honeypot verdict in the New-Token alerts Summary

**Both New-Token alerts now print Honeypot check: `passed (<method>)` from the honeypot roundtrip that gated the buy, and the skip log carries honeypot {verdict, method}. This is the phase's single behavior: commit (46011787, card OD-76, rulings D-04/D-05/D-06). No recording changed.**

## Performance

- **Duration:** 34 min
- **Started:** 2026-12-09T21:24:00Z
- **Completed:** 2026-12-09T21:58:36Z
- **Tasks:** 3 (plus one closure-record commit)
- **Files modified:** 10

## Accomplishments

- `src/newTokenAlert.ts` (pure, imports one type): `formatHoneypotLine` maps safe/unsafe/unknown to passed/failed/unknown and adds `(<evidence.method>)`. `buildV2NewTokenAlert` and `buildV3NewTokenAlert` return today's template text with only the honeypot line replaced.
- `src/bot.ts`: both `const isHoneypot = false` lines are gone, and both alerts are built from the gating `honeypotResult`. Both skip conditions lost the dead `isHoneypot ||` term. Both skip logs carry `honeypot: { verdict, method }`. The two comments that described the constant are reworded.
- Card OD-76 is decided `real-verdict` by D-04, D-05 and D-06 (sha256 09c851c4…). It has a ruling-map entry, and AUD-BUY-009 has `od_ref` OD-76 and a Phase 25 `fixed` record.
- The register is back to its pre-plan state: partial PASS, triage PASS, phase24 fail=1 (the known AUD-ANTIRUG-008 only). Census: 17 sites, floor 17, 0 problems.

## Task Commits

1. **Task 1 (tracer): RED tests** - `33293c63` (test)
2. **Task 2: card OD-76** - `17d8dc33` (docs)
3. **Task 3: GREEN, the one behavior: commit** - `46011787` (behavior, `Fixes: AUD-BUY-009`)
4. **AUD-BUY-009 Phase 25 closure record** (deviation, see below) - `5e2b4309` (docs)

## RED / GREEN

- **RED (33293c63):** I ran the three test files on the pre-fix code.
  - `newTokenAlert.test.ts` failed at import: `Cannot find module '../../src/newTokenAlert'`. That is expected, because the module did not exist yet.
  - `AUD-BUY-009.test.ts` failed both cases on the planned assertion: `the honeypot line names the gating verdict and method: expected undefined to be 'Honeypot check: \`passed (on-chain-con…'`. The real alert still printed `Honeypot: \`No\``.
  - `harnessCapture.test.ts` failed the alert case on the moved pin: the text did not contain `\nLocked: \`Yes\`\nHoneypot check: \`passed (on-chain-contract)\`\n`.
  - Semantic check: each target ran and failed for the intended reason. One more harnessCapture test also failed, "a new scenario starts with empty alert and log lists". That is a knock-on effect, not a separate defect: the alert test aborted before its `settleApproveAtBuy(sc)` line, so its approve-at-buy kept running and leaked an `APPROVE-AT-BUY FAILED ... provider destroyed` alert into the next test. Both pass in GREEN.
  - The plan is `type: execute`, so I did not run the TDD evidence classifier (no extra runs, D-02).
- **GREEN (46011787):** all of these passed before the commit, with no later fix-up commit:
  - `newTokenAlert.test.ts`: 34/34
  - `AUD-BUY-009`, `AUD-BUY-028` and `harnessCapture`: 33/33 together
  - `tsc --noEmit`: clean
  - After the commit: `check:commits` PASS, the constant count is 0, the commit touches no recording, and there is exactly one `behavior(25-` subject.

## Files Created/Modified

- `src/newTokenAlert.ts`: the pure honeypot-line formatter and the V2/V3 alert builders.
- `src/bot.ts`: alerts built from the gating result; skip conditions and skip logs (D-05); comments reworded.
- `test/unit/newTokenAlert.test.ts`: AC-17 and AC-62 builder tests. Expected texts copy today's templates.
- `test/realpath/triage/AUD-BUY-009.test.ts`: the knownBug claims became plain real-path assertions.
- `test/realpath/harnessCapture.test.ts`: the exact-alert pin now expects the D-04 line.
- `test/realpath/triage/AUD-BUY-028.test.ts`: the refusal-line helper reads `c.honeypot?.verdict === 'safe'`.
- `.planning/audit/decisions/OD-76.json`, `.planning/audit/inputs/phase24-ruling-map.json`, `.planning/audit/findings/AUD-BUY-009.json`: the card, the map entry, `od_ref` and the closure record.
- `.planning/phases/25-behavior-neutral-cleanup-dependencies/25-CONTEXT.md`: D-05 and D-06 bullet labels.

## Decisions Made

See key-decisions in the frontmatter. The main point is the trading path: the old `isHoneypot` term in the skip conditions was always `false`, and the gate returns early on any verdict but `safe`. So no skip or buy decision moves. `safeEvidence`, which also passes the sell tax into the arming call, is kept exactly as it was.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] set-ruling.ts could not extract D-05 and D-06**
- **Found during:** Task 2
- **Issue:** `set-ruling: ... D-05 has no ruling paragraph (no line starts "- **D-05 ")`. D-05 and D-06 were written `- **D-05:**`, while the extractor (PROTOCOL.md section 8) needs the ID followed by a space.
- **Fix:** I gave both bullets the date label every other ruling bullet carries: `- **D-05 (2026-12-08):**` and `- **D-06 (2026-12-08):**`. No ruling word changed, and the date is the one D-06 itself gives. No other card cites D-05 or D-06. OD-70 cites D-07, which is unchanged.
- **Files modified:** `25-CONTEXT.md`
- **Verification:** set-ruling recorded OD-76, and check.ts re-extracts the ruling and matches its sha256 (partial PASS).
- **Committed in:** 17d8dc33

**2. [Rule 3 - Blocking] AUD-BUY-009 closure record written in this plan (planned for 25-21)**
- **Found during:** Task 2's checks
- **Issue:** Task 1 converts AUD-BUY-009's two knownBug claims to plain assertions, as planned. But the finding's Phase 23 `confirmed` record needs a knownBug call. So check.ts failed at partial (2 FAILs) and at phase24 (2 FAILs on top of the baseline). Task 2's acceptance ("check.ts partial and phase24 pass") could not hold. The plan expected only the triage stage to fail.
- **Fix:** right after the behavior commit I ran `set-triage.ts --id AUD-BUY-009 --phase 25 --outcome fixed --fix-commit 46011787805278cbd917665e32791a98c11bc81d --test-id AUD-BUY-009`. That is the exact command 25-21 runs; its run now merges into this block (same outcome).
- **Files modified:** `.planning/audit/findings/AUD-BUY-009.json`
- **Verification:** partial PASS fail=0, triage PASS fail=0, phase24 fail=1 (baseline only).
- **Committed in:** 5e2b4309
- **Note:** Task 2's own commit (17d8dc33) went in while partial still showed these two AUD-BUY-009 FAILs. They were diagnosed, and they cleared at 5e2b4309.

**3. [Rule 1 - Bug, caught before commit] safeEvidence feeds the money path**
- **Found during:** Task 3 (tsc)
- **Issue:** my first edit removed `const safeEvidence = ...` along with the BuyTax/SellTax line strings. tsc reported `Cannot find name 'safeEvidence'` at the two arming calls (`safeEvidence?.sellTaxBps`).
- **Fix:** I restored that line, unchanged, in both handlers. Only the two line strings moved into the builder.
- **Verification:** tsc clean, and the realpath buys arm as before (AUD-BUY-009, harnessCapture).
- **Committed in:** 46011787. The bad version was never committed.

**Plan line numbers:** the plan cites bot.ts 2320-2400 / 2740-2790 and harnessCapture ~398. At this HEAD they are 2600-2690 / 3070-3135 and 463. The content matched the plan.

---

**Total deviations:** 3 auto-fixed (2 blocking, 1 bug caught before commit)
**Impact on plan:** No scope change. Trading behavior is unchanged apart from what D-04/D-05 rule: the alert text and one log field.

## Issues Encountered

- check.ts `--stage phase24 --through-wave D` takes about 25 minutes per run here. I ran it three times: baseline, after the card, and final. Every run showed the known AUD-ANTIRUG-008 fail. No proven assertion changed through my edits. The AUD-BUY-028 edit touches a helper outside the `fixedBug` `correct`/`actual` expressions, and check.ts reports nothing for it. So there is no new assertion-edit claim for the W3 gate.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

- Ready for 25-20.
- For 25-21: AUD-BUY-009 already has its Phase 25 record with test_id AUD-BUY-009, so its set-triage step for this ID is a same-outcome merge. The W3 gate still owes the AUD-ANTIRUG-008 assertion-edit review from 25-17, which is the phase24 fail=1.
- For 25-25: OD-76 is the card-shape reference for OD-13. Note that ruling bullets need the `- **D-NN ` form for set-ruling. D-10 already has it.

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-09*

## Self-Check: PASSED

- FOUND: src/newTokenAlert.ts, test/unit/newTokenAlert.test.ts, .planning/audit/decisions/OD-76.json
- FOUND commits: 33293c63, 17d8dc33, 46011787, 5e2b4309 (all ancestors of HEAD)
- Acceptance: constant count 0; check:commits PASS; one behavior(25- commit; no recording in it; tests and tsc pass; partial and triage PASS; phase24 baseline only
