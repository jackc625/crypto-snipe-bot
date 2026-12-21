---
phase: 27-domain-restructure-runtime-seams
plan: 34
subsystem: safety
status: complete
tags: [d-13, findings-batch, d-stop-the-line, honeypot, bytecode-scan, eip-1967, proxy, pause-route, tx-settle, enabled-chains, audit-register, w4r-gate]

requires:
  - phase: 27-33
    provides: "W4 gate green at 3454b919; AUD-API-041, AUD-BUY-069, AUD-TX-068 registered with knownBug proofs (D-43)"
  - phase: 27-24
    provides: "the AC-16 characterization pins (controlRoutes, settleUnderLock, delegatesOnlyToImplementationSlot) and the read-only H1-H5 hypotheses"
provides:
  - "27-FINDINGS.md: the D-13 batch with every item's ruling and the Task 3 outcome"
  - "Rulings D-44 to D-49 in 27-CONTEXT.md; cards OD-81..OD-85 decided"
  - "AUD-BUY-070 (H4) registered, reproduced, fixed: the buy gate refuses an EIP-1967 proxy that can rewrite its implementation slot ('proxy-upgradeable-slot-write')"
  - "AUD-API-041, AUD-TX-068, AUD-DB-048 fixed test first, each with a Phase 27 closure record"
  - "AUD-BUY-069 owned by Phase 29; H1, H2, H3 and the Group 2 items owned by Phases 28, 29 and 31 (deferred-items.md)"
  - "W4R-GATE-RESULT.json: GATE_FAIL=0 at abf54431, 517 files 3267/3267, 152/152 recordings equal"
affects: [27-35, 28, 29, 31]

actuals:
  tokens: 25456
  tasks: 3
  commits: 22
plan_head_before: 55c0133e25619c4f455a3f7865d37c599dacbd9c
plan_head_after: bc4c6de62d17b606c4cc4c555dacf10b03bb9141

tech-stack:
  added: []
  patterns:
    - "A D-13 fix in a phase-27 finding: the triage test's knownBug becomes a plain assertion of the correct behavior (not fixedBug, which check.ts --stage phase24 accepts only for Phase 24 population IDs) in a test(27-findings) commit that fails, then behavior(27-findings) with a Fixes: line, then set-triage.ts --phase 27 --outcome fixed --fix-commit"
    - "A pin file's plain assertion of today's value flips in the same test(27-findings) commit as its finding's proof"
    - "The proxy proof's walker takes an opt-in rule ({ refuseSlotWrites }) instead of a second copy of the walk; the default call is unchanged, so earlier refusals and pins keep their answers"

key-files:
  created:
    - .planning/audit/findings/AUD-BUY-070.json
    - .planning/audit/decisions/OD-85.json
    - test/realpath/triage/AUD-BUY-070.test.ts
    - .planning/phases/27-domain-restructure-runtime-seams/W4R-GATE-RESULT.json
  modified:
    - src/safety/honeypot/bytecodeScan.ts
    - src/safety/honeypot/proxyProof.ts
    - src/api/routes/controls.steps.ts
    - src/submission/txSettle.steps.ts
    - src/config/schema/base.ts
    - src/app/main.ts
    - test/realpath/triage/AUD-API-041.test.ts
    - test/realpath/triage/AUD-TX-068.test.ts
    - test/realpath/triage/AUD-DB-048.test.ts
    - test/realpath/characterization/controlRoutes.test.ts
    - test/realpath/characterization/settleUnderLock.test.ts
    - test/unit/config/od63Rules.test.ts
    - .planning/audit/decisions/OD-81.json
    - .planning/audit/decisions/OD-82.json
    - .planning/audit/decisions/OD-83.json
    - .planning/audit/decisions/OD-84.json
    - .planning/audit/findings/AUD-API-041.json
    - .planning/audit/findings/AUD-BUY-069.json
    - .planning/audit/findings/AUD-TX-068.json
    - .planning/audit/findings/AUD-DB-048.json
    - .planning/audit/inputs/phase24-ruling-map.json
    - .planning/phases/27-domain-restructure-runtime-seams/27-CONTEXT.md
    - .planning/phases/27-domain-restructure-runtime-seams/27-FINDINGS.md
    - .planning/phases/27-domain-restructure-runtime-seams/deferred-items.md

key-decisions:
  - "D-44 (OD-81 fix-now), D-45 (OD-82 later-phase, Phase 29), D-46 (OD-83 fix-now), D-47 (OD-84 fix-now): one operator question; selected = fix now, unselected = Phase 29; the wording and labels were the orchestrator's"
  - "D-48 (H4): \"Reproduce + fix now (Recommended)\"; reproduced, registered as AUD-BUY-070 (S2, capital LOSS, the grade of siblings AUD-BUY-046/059), card OD-85, fixed under D-256 (fail closed)"
  - "D-49: \"Accept all (Recommended)\" for the rest: H1, H2, H3 to Phase 29 (H3 already owned through D-626); H5 no action; shutdown sell-drain review, register phase-24 label (D-49 is the NAC-4 approval for that future checker change), preflight/boot chain-list mismatch, BSC block time to Phase 29; npm audit cross-spawn to Phase 28; red-proof rows stay Phase 29 HYG-03; docs naming deleted files stay Phase 31"
  - "AUD-BUY-070 ID: the next free AUD-BUY number (069 was the highest anywhere; 070 had no hit)"
  - "H4 fix shape: refuse ('proxy-upgradeable-slot-write') only when nothing else refused, if the proxy's own code is not proven never to SSTORE at the slot (opt-in rule of the existing abstract walk) or the implementation pushes the slot constant; every earlier refusal keeps its exact hits"
  - "OD-84: main.ts repeats the trimmed parse inline because test/unit/mainEntry.test.ts case 4 pins the boot entry's loaded modules (no config module before the lock)"

patterns-established:
  - "Phase-27 finding fix sequence: test(27-findings) failing -> behavior(27-findings) with Fixes: -> docs closure record (set-triage --phase 27)"

requirements-completed: [STRUCT-03, STRUCT-06]

coverage:
  - id: D1
    description: "H4 reproduced and fixed: the buy gate refuses an EIP-1967 proxy whose own code or implementation can write the implementation slot through an unlisted function (AUD-BUY-070, OD-85)"
    verification:
      - kind: integration
        ref: "test/realpath/triage/AUD-BUY-070.test.ts (3 cases: two refused, the owner-write control bought)"
        status: pass
      - kind: integration
        ref: "test/realpath/characterization/delegatesOnlyToImplementationSlot.test.ts, AUD-BUY-046/059/014 (unchanged, 15/15)"
        status: pass
      - kind: unit
        ref: "test/unit/bytecodeScan.test.ts (13/13)"
        status: pass
    human_judgment: false
  - id: D2
    description: "A bodyless POST /api/controls/pause pauses buying with the route's defaults (AUD-API-041, OD-81)"
    verification:
      - kind: integration
        ref: "test/realpath/triage/AUD-API-041.test.ts; test/realpath/characterization/controlRoutes.test.ts"
        status: pass
    human_judgment: false
  - id: D3
    description: "The settle's consumed-nonce scan leaves an undecided anti-rug takeover to the next check, which reports preempted-by-antirug (AUD-TX-068, OD-83)"
    verification:
      - kind: integration
        ref: "test/realpath/triage/AUD-TX-068.test.ts; test/realpath/characterization/settleUnderLock.test.ts#pins 682:24"
        status: pass
    human_judgment: false
  - id: D4
    description: "A whitespace-only ENABLED_CHAINS means the default eth in the shared parse and in main.ts (AUD-DB-048, OD-84)"
    verification:
      - kind: integration
        ref: "test/realpath/triage/AUD-DB-048.test.ts; test/realpath/env/envMatrix.test.ts"
        status: pass
      - kind: unit
        ref: "test/unit/config/od63Rules.test.ts; test/unit/mainEntry.test.ts; test/unit/mainArgs.test.ts"
        status: pass
    human_judgment: false
  - id: D5
    description: "Every batch item ruled and recorded (D-44..D-49; OD-81..OD-85 decided; owners in deferred-items.md)"
    verification:
      - kind: other
        ref: "node .planning/audit/tools/check.ts --stage triage (PASS fail=0) and --stage phase24 --through-wave D (PASS fail=0, in the W4R gate)"
        status: pass
    human_judgment: false
  - id: D6
    description: "W4R gate re-run after the fixes, before the fork run"
    verification:
      - kind: other
        ref: "bash .planning/phases/27-domain-restructure-runtime-seams/gate/wave-gate.sh W4R (W4R-GATE-RESULT.json gate_fail 0)"
        status: pass
    human_judgment: false

duration: 1h 47m
completed: 2026-12-18
---

# Phase 27 Plan 34: The D-13 Findings Batch Summary

**The operator ruled the batch. H4 was reproduced and fixed (the buy gate now refuses an EIP-1967 proxy whose own code or implementation can rewrite its implementation slot, AUD-BUY-070). Three more findings were fixed test first: a bodyless pause now pauses, an undecided takeover in the settle's scan waits for the next check, and an ENABLED_CHAINS of only spaces means eth. Everything else has an owner. The W4R gate passed at `abf54431`.**

## Performance

- **Duration:** 1h 47m wall (Task 1 started 2026-12-18T14:47Z; the operator's ruling came between the two agents; Task 3 ran from about 15:42Z to 16:35Z)
- **Started:** 2026-12-18T14:47:19Z
- **Completed:** 2026-12-18T16:35Z
- **Tasks:** 3 of 3 (Task 1 and the Task 2 checkpoint by the first agent; Task 3 by this one)
- **Files modified:** 28 (6 src, 7 test, 15 planning/register)

## Accomplishments

- **Rulings recorded:** 27-CONTEXT.md D-44 to D-49. OD-81, OD-83 and OD-84 are fix-now. OD-82 is later-phase (Phase 29). OD-85 is fix-now under D-48. Cards were decided with set-ruling.ts. AUD-BUY-069's `owner_phase` is now 29. Each item's owner is in deferred-items.md "From 27-34", and 27-FINDINGS.md has a ruling column plus a Task 3 outcome section.
- **H4 confirmed and fixed (capital, D-STOP-THE-LINE, own commits):**
  - Two crafted real-path launches were both bought on the old code:
    - a proxy whose own `switchImplementation(address)` SSTOREs at the EIP-1967 slot;
    - the minimal stub whose implementation's `migrateTo(address)` does the same.
  - The gap was registered as AUD-BUY-070 (S2, capital LOSS), and card OD-85 records the ruling.
  - The fix (D-256, fail closed) refuses such a proxy with `proxy-upgradeable-slot-write`. It applies only when nothing else refused the proxy, so every earlier refusal keeps its hits.
  - A control case is still bought: a proxy that writes only slot 0.
- **OD-81 / AUD-API-041:** `handlePause` reads `req.body ?? {}`. A POST without a body now pauses with pausedBy `manual` and reason `manual operator pause`.
- **OD-83 / AUD-TX-068:** `consumerOutcome` returns takenOver's answer as it is. An undecided takeover (the taker's transaction read failed) is now decided at the next check with the lock held. That check reports preempted-by-antirug with the TAKEN OVER alert.
- **OD-84 / AUD-DB-048:** `enabledChainNames` trims before its `eth` fallback. main.ts's `--chain` check repeats the same parse inline.
- **W4R gate:** GATE_FAIL=0 at `abf54431` (16:09:56Z to 16:31:48Z).
  - Suite: 517 files, 3267/3267 passed.
  - Invariant tests: 7 files / 37 tests, 0 problems. Recordings: 152/152 equal.
  - Census: 17 sites (15 locked, 2 unlocked, 0 unknown).
  - Commit checks: 498 commits judged, 0 failed (restructure check).
  - Register: triage and phase24 PASS, fail=0.
  - Sizes: 0 files over 400 and 0 functions over 120.
  - Smoke 43/43; deps, format, knip and cycles ok.

## Task Commits

**Task 1 (first agent):** `f7cca484` (register AUD-DB-048), `937c6746` (its knownBug proof), `6db89bda` (confirmed), `c3309943` (findings batch, cards OD-81..OD-84)

**Task 2:** the operator's ruling (checkpoint; no commit)

**Task 3 (this agent):**

| Step | Commits |
|------|---------|
| Rulings D-44..D-49, OD-81..OD-84 decided, owners | `51940e36` |
| H4: register, prove (knownBug), confirm and card OD-85 | `7bc4b171`, `bf349a6c`, `81cffbb6` |
| H4 / AUD-BUY-070: test (failing), fix, closure | `5e7e5ec5`, `2c28d474`, `1fa194f8` |
| OD-81 / AUD-API-041: test (failing), fix, closure | `89e6ff60`, `b9eaa0a4`, `9d09393e` |
| OD-83 / AUD-TX-068: test (failing), fix, closure | `732c9f1d`, `3c2623c3`, `8a29c504` |
| OD-84 / AUD-DB-048: test (failing), fix, closure | `c78d5216`, `6fd2a1f6`, `d7335773` |
| 27-FINDINGS.md Task 3 outcome | `abf54431` |
| W4R-GATE-RESULT.json | `bc4c6de6` |

## Rulings (operator, 2026-12-18; the question wording and labels were the orchestrator's)

| Item | Answer | Recorded as | Outcome |
|------|--------|-------------|---------|
| H4 | "Reproduce + fix now (Recommended)" | D-48, OD-85 | Reproduced; fixed as AUD-BUY-070 |
| OD-81 AUD-API-041 | selected | D-44 fix-now | Fixed |
| OD-82 AUD-BUY-069 | not selected | D-45 later-phase | Phase 29 (owner_phase 29) |
| OD-83 AUD-TX-068 | selected | D-46 fix-now | Fixed |
| OD-84 AUD-DB-048 | selected | D-47 fix-now | Fixed |
| H1, H2 | "Accept all (Recommended)" | D-49 | Phase 29 (same cause, ethers' 250 ms cache) |
| H3 | same | D-49 | Phase 29, already owned (D-626 via D-669) |
| H5 | same | D-49 | No action (no bug) |
| Shutdown drains only buys | same | D-49 | Phase 29 review item |
| npm audit cross-spawn (dev) | same | D-49 | Phase 28 |
| Red-proof manifest rows, F-27-13-1 | same | D-49 | Phase 29 HYG-03 (unchanged) |
| Docs naming deleted files | same | D-49 | Phase 31 DOCS-01 (unchanged) |
| Register phase-24 label on Phase 27 records | same | D-49 | Phase 29; D-49 is the NAC-4 approval; checker not changed |
| Preflight vs boot chain list | same | D-49 | Phase 29 with AUD-DB-041 |
| BSC block time 3000 ms | same | D-49 | Phase 29 |

## Recordings and pins

- **Recordings:** none changed. The W4R comparison matched 152 of 152.
- **Invariant files (D-38):** none touched.
- **Pin files**, each flipped in its finding's `test(27-findings):` commit:
  - `controlRoutes.test.ts`: the bodyless pause now gives 200, paused by `manual`. A resume follows so the next steps meet the unpaused row as before. Branch 260:66 stays pinned by the refused-write case.
  - `settleUnderLock.test.ts` 682:24: now preempted-by-antirug with 1 alert. The outcome names the taker as `takeoverHash`.
  - `od63Rules.test.ts` (F-27-17-01): only-spaces now gives `['eth']`.
- **H4 test changes:** the H4 test file is new. `delegatesOnlyToImplementationSlot.test.ts` and the AUD-BUY-046/059/014 tests are unchanged and green.

## Fast checks (once, before the gate)

All exit 0:
- typecheck, format:check, knip
- check:vi-mock, check:realpath-mocks, check:cycles, check:deps, check:census
- check:commits, check-restructure-commit --phase 27 (498 commits judged, 0 failed)
- check:sizes --files and --functions
- check.ts --stage triage (PASS fail=0)

## Decisions Made

- **H4 fix shape:** an opt-in `refuseSlotWrites` rule on the existing abstract walk. Every reachable SSTORE needs a known key other than the slot. Implementations are checked by a PUSH32 slot-constant scan, because a normal ERC-20 writes computed mapping keys and cannot pass a walk-based check.
  - The default call is unchanged, so AUD-BUY-059's check and the 30 pinned proof answers stay the same.
  - Sizes: delegatesOnlyToImplementationSlot 113 code lines, isMutableTokenForChain 77; files 193 and 177.
- **Grade:** AUD-BUY-070 is S2, capital LOSS, the same as its siblings in the gate. The loss is limited to one position per crafted token.
- **Converted proofs use plain assertions, not `fixedBug`:** `check.ts --stage phase24` accepts `fixedBug` only for Phase 24 population IDs.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] OD-84: main.ts gets the same parse inline instead of importing the shared one**
- **Found during:** Task 3 (OD-84)
- **Issue:** The finding's recommendation said main.ts should use the shared `enabledChainNames`. But `test/unit/mainEntry.test.ts` case 4 pins the boot entry's loaded modules (Node floor, env loader, init errors, lock). A config-schema import there would break that rule (no config module before the single-instance lock).
- **Fix:** main.ts trims before its `eth` fallback, with a comment naming the shared parse. Both parses now agree.
- **Files modified:** src/app/main.ts
- **Verification:** AUD-DB-048 (which calls `parseMainArgs` with only spaces), mainEntry, mainArgs green
- **Committed in:** `6fd2a1f6`

**2. [Rule 2 - Missing critical] controlRoutes pin: a resume after the flipped bodyless pause**
- **Found during:** Task 3 (OD-81)
- **Issue:** Once the bodyless pause succeeds, the row stays paused. The pin's later steps (the refused-write trigger, Emergency Sell All, `paused` 0) expect it unpaused.
- **Fix:** the flipped case asserts the pause, then resumes, in the same `test(27-findings):` commit citing OD-81.
- **Files modified:** test/realpath/characterization/controlRoutes.test.ts
- **Committed in:** `89e6ff60`

---

**Total deviations:** 2 auto-fixed (1 blocking, 1 missing critical). **Impact on plan:** both are needed for the ruled fixes; no scope creep.

## Issues Encountered

None. Each `test(27-findings):` commit failed on the old code exactly on its new assertions, and passed after its fix. The W4R gate passed on its only run.

## Known Stubs

None.

## User Setup Required

None.

## Next Phase Readiness

- Every phase finding is ruled. The code the fork run (27-35) tests is final at `abf54431`, plus doc-only commits after it.
- Owners for later phases are in deferred-items.md "From 27-34": AUD-BUY-069, H1, H2, H3 and the register label go to Phase 29; cross-spawn goes to Phase 28; the docs go to Phase 31.
- Limit of the H4 fix: a slot computed at run time (keccak over memory) is not seen by any static scan. This is the same class as an unlisted setter name.

## Self-Check: PASSED

- Files: AUD-BUY-070.json, OD-85.json, AUD-BUY-070.test.ts and W4R-GATE-RESULT.json exist.
- Commits: all 22 plan commits from `55c0133e..bc4c6de6` are in HEAD's history.
- W4R-GATE-RESULT.json has gate_fail 0.
- Every card OD-81..OD-85 has status decided.

---
*Phase: 27-domain-restructure-runtime-seams*
*Completed: 2026-12-18*
