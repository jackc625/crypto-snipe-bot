---
phase: "26"
fixed_at: 2026-12-15T05:00:00Z
review_path: .planning/phases/26-toolchain-esm/26-REVIEW.md
iteration: 1
findings_in_scope: 5
fixed: 5
skipped: 0
status: all_fixed
---

# Phase 26: Code Review Fix Report

**Fixed at:** 2026-12-15, inline by the execute-phase orchestrator (the operator's inline-fix preference for small findings; no fixer agent).
**Source review:** .planning/phases/26-toolchain-esm/26-REVIEW.md
**Iteration:** 1
**Scope:** all 5 findings (3 WR, 2 IN). Each fix has a failing test committed first where the finding is a defect a test can show.

**Summary:**
- WR-03 changes `src/` runtime text, so under D-11 it went to the operator: ruling D-20 on card OD-79, "Fix now (Recommended)". It landed in its own `behavior(26-findings)` commit after the final toolchain gate.
- WR-01 and WR-02 are gate-script defects. Each has a RED test commit, then the fix.
- IN-01 and IN-02 are test-only. One IN-01 site is fixed; the two other IN-01 sites are recorded for Phase 28 under D-12, because removing them would change what Vitest resolves or need a `src/` type change.
- The full wave gate runs once after these fixes (D-11 "after any such fix lands, the gate runs once more"). That run is also the phase regression gate.

## Fixed Issues

### WR-01: The action-pin gate passes unpinned actions written in YAML flow-mapping or quoted-key form

**Commits:** b74112c0 (RED), 9f37b5ea (fix)
`scanWorkflowText` removes comments, then reports every line that holds a `uses` key in any form YAML allows: block, inside a flow mapping, or quoted. Only the block form with a pinned value counts as pinned. `actionPins` is 6/6, and `npm run check:pins` still passes on the 12 `uses:` lines. The reviewer's reproduction (a flow-mapping and a quoted-key step) now exits 1 and names both lines.

### WR-02: The realpath config gate refuses any `resolve` key on the project, but only `alias` at the root

**Commits:** 01502104 (RED), bcbde177 (fix)
`checkVitestConfig` now refuses every root `resolve` key, as it does on the project, because `extends: true` hands the root `resolve` to the realpath project. A new self-test case `config-root-resolve-refused` covers it. `realpathMockGate` is 11/11. The live gate reports 0 violations.

### WR-03: Refusal messages, usage text and the "UNMONITORED" alerts still tell the operator to start with `npm start`, which the 26-13 proof ruled out

**Commits:** 463b1899 (card OD-79, ruling D-20), 2ae9af56 (RED), ac5bc48d (`behavior(26-findings)`, cites OD-79)
These now name the D-07 command, Node 26's `node.exe` on `src/main.ts`, with a pointer to `docs/operations/going-live.md`:
- the three BOT STOPPED / UNMONITORED alerts
- both direct-start refusals
- the deliberate-buy usage line and script help
- the `src/` comments that name the start command

The new static test `startCommandText` keeps `npm start` out of `src/` and `scripts/` except as "not npm start". The 7 affected files pass, 39/39.

### IN-01: The D-12 type corrections add casts and cast-equivalents in tests (NAC-06)

**Commits:** 7de338d0 (AUD-TX-037), ae8a4595 (the rest recorded)
`AUD-TX-037` now holds its two callback results on one typed object instead of `null as string | null` and `null as boolean | null`, with identical runtime. Two sites are recorded in `deferred-items.md` for Phase 28 under D-12:
- `singleton.test.ts`'s six `as string` alias imports: a specifier built at run time would change how Vitest resolves the alias, which is what the test checks.
- `harnessCapture`'s widened `upsertExitState` binding: it goes away only when `ExitStateParams` admits a bigint, a `src/` type change.

None of the three sites uses a form NAC-06's list bans.

### IN-02: harnessCapture changes a test input value, not just its type

**Commit:** 97cc69dc
`priceAtAction` is `'0'` again, which is type-correct and stores the same text as before the phase. `harnessCapture` and `AUD-TX-037` pass, 26/26. `npm run typecheck` exits 0.

## Gate after the fixes

`bash .planning/phases/26-toolchain-esm/gate/wave-gate.sh W2 <outdir outside the repo>` ran once at 8a213ee9 (Node v26.15.0, 03:59:42Z to 04:17:49Z): `GATE_FAIL=0`, all 17 steps exit 0. It serves as D-11's "gate runs once more" and as the phase regression gate.
- Full railed suite: 479 files, 2,709 passed, 0 failed, 0 skipped. Verdict `untouched`, ledger ok, run `vpu-20261215T035956-27916-97fc6b`. Against W2 (07a3ba10: 477 files, 2,702 tests), the 2 new files and 7 new tests are `test/unit/ci/actionPins.test.ts` (26-15, 6) and `test/unit/startCommandText.test.ts` (WR-03, 1).
- Recordings compared: `RESULT PASS (tracked 158, compared 158)`. Commit taxonomy: `RESULT PASS`, which includes `ac5bc48d` citing OD-79.
- `check.ts --stage triage` and `--stage phase24 --through-wave D`: both `RESULT PASS`, fail=0 pending=0 warn=0.
- `npm run check:smoke`: 39 of 39 entries. Signing census: 17 sites, floor 17, 0 problems.
- typecheck, realpath-mocks, vi-mock paths, format:check, knip and check:cycles all exit 0, and the code folders are clean.

## Skipped Issues

None.
