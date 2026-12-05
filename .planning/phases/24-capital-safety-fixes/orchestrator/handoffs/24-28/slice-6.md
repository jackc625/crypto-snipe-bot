# 24-28 slice 6 hand-off (Task 10 recorded; AUD-DASH-028; the rebuild; the plan SUMMARY)

Executor: sequential, main working tree, Node 22.16.0. Base dccbb637 (the orchestrator's slice 6 notes, on c0128c7b). This is the plan's last slice, so the SUMMARY is written: .planning/phases/24-capital-safety-fixes/24-28-SUMMARY.md.

## Commits (dccbb637..)

- 7026bc18 test(24-28): AUD-DASH-028 RED (new test/realpath/triage/AUD-DASH-028.test.ts; triage confirmed)
- d3d4a381 behavior(24-28): the halted anti-rug badge tooltip says the exits are halted, in the banner's words (dashboard/src/lib/antiRugSurfaces.ts haltedBadgeTooltip; PositionTable.tsx calls it; the claim converted to fixedBug). Fixes: AUD-DASH-028
- 684a8e00 docs(24-28): AUD-DASH-028 fixed (set-triage --fix-commit d3d4a3815a80a73d55d72b2b7aca8f2682df018f)
- 54013bca test(24-28): the seeded dashboard's control page lists the seeded positions (trade id, chain, the address as the table shows it and in full, the seeded symbol, what the row is for)
- this hand-off and the plan SUMMARY: docs(24-28)

## Findings

- Fixed: AUD-DASH-028 (fix d3d4a381). The tooltip now reads "Circuit breaker tripped on <CHAIN>. Anti-rug exits are halted until you review the triggers and reset the breaker." check.ts --stage triage: RESULT PASS fail=0 pending=0 warn=0.
- New: none.

## Task 10

Recorded as approved, every check passed (the operator's 12 confirmations, 2026-11-23 and 2026-12-05), with deviations (a) the low-memory stop after check 6 and the fresh restart for checks 7-12, and (b) the address-to-trade map. Both are in the SUMMARY under Task 10. (b) is now built into the control page (54013bca).

## Rebuild

- New bundle: dashboard/dist/assets/index-ClFuXwq3.js (640 123 bytes, sha256 f124ec5141d91206...). It replaces the approved index-BxjcjVEJ.js. CSS index-CQyK9WZW.css is unchanged. No .js under dashboard/src afterwards.
- Strings: new tooltip 1; "monitoring is paused" 0; "Buying was NOT paused" 1; "P&L unavailable" 1; "triggers within" 1 line (2 occurrences); "has not been received yet" 1.
- Only the tooltip changed. The approved source (7026bc18), rebuilt in the scratchpad (git archive plus a node_modules junction, both removed after), gave sha256 93066363c92131b5..., equal to the bundle the operator checked. Unminified builds of the two sources differ only in the `"halted"` line and the new haltedBadgeTooltip function; the antiRugSurfaces module moved within the bundle unchanged.

## For the orchestrator (next: the whole realpath run, check.ts --stage phase24, then 24-29)

- The whole realpath project was not run in this slice. This slice adds one realpath file, test/realpath/triage/AUD-DASH-028.test.ts (expect 276 files, 1011 tests). The operator file changed, but no normal run loads it.
- The seeded dashboard's control page change was not run (the card forbids starting it). It is type-checked, and the change is a static HTML table built from data already in scope.
- STATE.md and ROADMAP were not touched (D-120; 24-29 does them).

## Decisions and deviations

- D-564: AUD-DASH-028's RED runs PositionTable.tsx's own antiRugTooltips initializer (TypeScript parser plus transpile, the one allowed source check) and calls its 'halted' entry for bsc. The fix moves the wording into a pure lib function. The fixedBug binds it only when the component imports it from '../lib/antiRugSurfaces'; otherwise the name is unbound and the run throws.
- D-565: the wording is the finding's recommendation, in breakerBody's words.
- D-566: the rebuild evidence is a byte-identical rebuild of the approved source plus an unminified diff, because Vite had deleted the old bundle and the minified diff renames identifiers.
- D-567: the position map shows the address as formatAddress prints it (first 6 ... last 4, lower case, as GET /api/positions returns it) and in full; roles come from a new SeedPosition.role field.
- D-568: "triggers within" counts 2 occurrences on 1 line. Slice 5's 1 was grep -c (lines); the second occurrence is CircuitBreakerResetModal's sentence, which is unchanged.
- Root-pin guard: run as a scratch copy of the card's block before the first edit and before every commit. It passed every time.

## New and converted test files

- New: test/realpath/triage/AUD-DASH-028.test.ts (one claim, fixedBug with its closes-finding marker).
- Changed: test/realpath/operator/seededDashboard.serve.ts (the position map; operator-only).
- Harness, rails and test/unit/rails: unchanged.

## Results

- AUD-DASH-028 alone: 1/1 as knownBug before the fix, and 1/1 as fixedBug after.
- Every test/realpath/triage/AUD-DASH-* file (18) plus test/unit/dashboard: 21 files, 119/119, 0 failed, 0 unhandled.
- unit+integration once (D-260), after the last change: 165 files, 1515/1515, 0 failed, 0 unhandled (207 s).
- tsc --noEmit on tsconfig.json, tsconfig.bot.json and dashboard/tsconfig.json, one after another: all exit 0. Scratch strict tsconfig over the operator files and the new test: exit 0.
- check-commit-taxonomy after the behavior commit and after 54013bca: RESULT PASS, 0 violations. check-realpath-mocks: 0 violations (383 files). check.ts --stage triage: RESULT PASS.
- Nothing staged from dashboard/dist, dashboard/src/**/*.js, STATE.md, ROADMAP.md, config.json, state.json or API-SURFACE.md. No fork test, no git stash, no seeded dashboard started, and no background run left.
