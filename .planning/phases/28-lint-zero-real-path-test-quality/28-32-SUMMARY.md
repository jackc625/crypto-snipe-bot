---
phase: 28-lint-zero-real-path-test-quality
plan: 32
subsystem: testing
tags: [dashboard, render-tests, jsdom, testing-library, user-event, source-text-gate, fake-ban-gate]
status: complete
requires:
  - phase: 28-04
    provides: jsdom 31.3.0, @testing-library/react 16.3.3, @testing-library/dom 10.4.2, @testing-library/user-event 14.6.15; react and react-dom 19.3.1 at the root
provides:
  - the three dashboard source-text tests rewritten as render tests (6 + 16 + 22 cases), the RESET box typed with user-event
  - test/helpers/dashboardServer.ts, a real HTTP and WebSocket server on 127.0.0.1 port 0 the rendered page reaches through its normal request path
  - test/unit/dashboard/tsconfig.json, the render tests' type check (dashboard compiler options), run by npm run typecheck
  - the unit project's one React copy (vitest.config.ts resolve.dedupe), allowed by the fake-ban gate for the unit project only
  - test/unit/sourceTextGate.test.ts ALLOW_LIST empty
  - AUD-TESTU-022 closed (fixed)
affects: [28-34 wave gate, AC-26 (antiRugPushTypes.test.ts still reads dashboard source, deferred-items.md)]
actuals:
  tokens: 18800
  tasks: 2
  commits: 4
plan_head_before: ad6a62502f1f5006eabc7efdcfa87f616c683d0a
plan_head_after: 46986b977965d949f36cf6e9ab735c211b6020fe
tech-stack:
  added: []
  patterns:
    - "A dashboard render test runs in `// @vitest-environment jsdom`, renders with createElement (the files are .ts) and points the page at a loopback test server with pointPageAt (jsdom URL, Node fetch's base origin, the page WebSocket opening a ws client)"
    - "Render tests are type-checked with the dashboard's own compiler options in their own tsconfig, `paths` giving react and react-dom the dashboard's types"
key-files:
  created:
    - test/helpers/dashboardServer.ts
    - test/unit/dashboard/tsconfig.json
  modified:
    - test/unit/dashboard/pauseBanner.test.ts
    - test/unit/dashboard/anti-rug/displayComponents.test.ts
    - test/unit/dashboard/anti-rug/interactiveComponents.test.ts
    - test/unit/sourceTextGate.test.ts
    - vitest.config.ts
    - tsconfig.json
    - package.json
    - scripts/check-realpath-mocks.ts
    - .planning/phases/28-lint-zero-real-path-test-quality/28-PRUNE-LIST.md
    - .planning/phases/28-lint-zero-real-path-test-quality/deferred-items.md
    - .planning/audit/findings/AUD-TESTU-022.json
key-decisions:
  - "One React copy through resolve.dedupe ['react', 'react-dom'] on the unit project (the plan's example): the dashboard components import the dashboard's React (19.2.4) and @testing-library/react loads the root's (19.3.1); two copies break hooks. dedupe picks the root copy, which react-dom matches exactly, and swaps no module. The fake-ban gate refused any resolve key on any project, so it now allows exactly this dedupe on the unit project (src/ never loads React); the realpath project stays strict"
  - "The render tests get their own tsconfig (test/unit/dashboard/tsconfig.json, the dashboard's options) and leave the root one: the root tsconfig cannot check a .tsx import (no JSX, no DOM, nodenext refuses the dashboard's extensionless imports)"
  - "jsdom's WebSocket cannot open under Vitest (undici builds its open event with the global Event, which the jsdom environment made jsdom's; Node's EventTarget refuses it, ERR_INVALID_ARG_TYPE; Node's own WebSocket fails the same way), so the page's WebSocket constructor is spied to open the ws package client on the same URL. Every answer and push still comes from the test server; the gate allows a spy on a global in the unit suite"
  - "Node's fetch resolves the components' relative URLs against undici's global origin (Symbol.for('undici.globalOrigin.1')), set to the test server and restored; fetch itself is not replaced. PauseBanner's credentials: 'include' is read from a call-through spy on fetch"
  - "Layout's mount of PauseBanner is not rendered: Sidebar needs react-router-dom, installed only in dashboard/node_modules, which loads the dashboard's React copy under Vitest (tried: Invalid hook call)"
requirements-completed: [TEST-07]
duration: 23min
completed: 2026-12-22
---

# Phase 28 Plan 32: Dashboard render tests Summary

**The three dashboard source-text tests now render the components with jsdom, @testing-library/react and user-event against a loopback test server, the RESET confirmation typed key by key; the source-text allow-list is empty and AUD-TESTU-022 is closed.**

## Performance

- **Duration:** about 23 min
- **Started:** 2026-12-22T09:44:49Z
- **Completed:** 2026-12-22T10:07:20Z
- **Tasks:** 2
- **Files modified:** 13

## Accomplishments

- pauseBanner.test.ts: 6 cases, one per contract in its header, through the real WebSocketProvider: nothing while the pause state is null (a held GET /api/controls/pause), nothing when paused is false (the push), BOT PAUSED with who, the reason and Resume, pausedAt as `toLocaleString()`, Resume POSTs /api/controls/resume with `credentials: 'include'` and the banner leaves only on the server's push, the card-idiom classes and the lucide pause icon.
- displayComponents.test.ts: 16 cases: the six badges (labels, colour tokens, stopPropagation, title), the monitor tile (title, labels, empty state, allowlist row), the WS health indicator (dots, tooltips, per chain), the gap banner (copy, the localStorage key by chain and fromBlock, border), the dry-run review (refetch on connect and on a push, seven columns, five counts, outcome text, empty state with no placeholders).
- interactiveComponents.test.ts: 22 cases. The reset modal: "reset", "RESE" and "RESET " leave Reset Circuit Breaker disabled, "RESET" enables it, un-acknowledging a trigger disables it again; the confirmed reset POSTs /api/anti-rug/circuit-breaker/eth/reset; a 500 shows "Reset failed"; Close dismisses with no request. Also the breaker banner, the exit detail modal (clipboard copy and Copied!), the PositionTable Anti-Rug column and badge, and the Overview mounts (banner from the standing trips opening the reset modal, tile and dry-run panel, gap banner from a push).
- test/unit/sourceTextGate.test.ts: ALLOW_LIST is `{}`.

## Task Commits

1. **Task 1 (tracer): pauseBanner rendered** - `889b0a1f` (chore: one React copy, the render tsconfig, the gate allowance) and `fdf311b6` (test)
2. **Task 2: anti-rug display and interactive components; AUD-TESTU-022** - `d24b83ef` (test, `Fixes: AUD-TESTU-022`) and `46986b97` (docs: the closure record)

## Deviations from Plan

### Decided in flight

**1. [Rule 3 - Blocking] The fake-ban gate refused the plan's resolve.dedupe.** The gate's config check refused every resolve key on every project, not only the realpath project as the plan says. `scripts/check-realpath-mocks.ts` now allows `resolve.dedupe` on the unit project when it holds only 'react' and/or 'react-dom' (`isReactDedupe`); every other resolve key and every key on the realpath project are still refused. No self-test case was added (CLAUDE.md); the existing self-test passed once (28 PASS). Commit `889b0a1f`. **A gate change: reported to the orchestrator.**

**2. [Rule 3 - Blocking] A type check for the render tests.** The root tsconfig cannot type-check an import of a .tsx component (TS6142, then no DOM and nodenext extension errors in the dashboard files). The three files moved to `test/unit/dashboard/tsconfig.json` (extends dashboard/tsconfig.json) and `npm run typecheck` runs it (package.json). Being out of the root program, they are outside the fake-ban gate's stand-in-cast pass (its vi checks still read them); they cast to no src/, ethers or Flashbots type. Commit `889b0a1f`.

**3. [Rule 3 - Blocking] The page's WebSocket opens the ws client.** The plan's "no global is stubbed" cannot hold for WebSocket: jsdom's and Node's WebSocket both fail under the jsdom environment (key-decisions). `pointPageAt` spies the page's WebSocket constructor to open the ws package client; the server, URL and frames are real. A call-through spy on fetch reads PauseBanner's `credentials: 'include'`. The VM pool (where jsdom's WebSocket would work) was tried once: the rails refuse it (better-sqlite3 addon not found). user-event's `setup()` attaches its clipboard stand-in to navigator (its documented behavior), which the exit detail modal's copy case reads back.

**4. [Scope] Layout's 3 cases not rendered.** See key-decisions; rows in 28-PRUNE-LIST.md.

**5. [NAC-1 judgment] interactiveComponents › "Test 29: uses bg-loss full-bleed strip" passed only on a comment.** Plan 20-10 replaced the strip with the card idiom; no element has bg-loss. The render case asserts the 20-10 contract (noted in 28-PRUNE-LIST.md). Not a bot or dashboard bug.

**6. [Scope] Plan acceptance `grep -rln "readFileSync" test/unit/dashboard` prints `test/unit/dashboard/antiRugPushTypes.test.ts`.** 28-24 moved that file there after this plan was written; it is not one of the three files. Logged in deferred-items.md for the orchestrator.

## Case counts

pauseBanner 29 → 6, displayComponents 26 → 16, interactiveComponents 38 → 22: 69 deleted, each listed in 28-PRUNE-LIST.md with its covering case or reason (13 + 10 + 16 merged, 7 type declarations left to the dashboard type check, Layout's 3). Unit tally now 978.

## Checks run

- `npm run typecheck` (root, dashboard, render tsconfig, tsc6): pass.
- Vitest unit: pauseBanner.test.ts 6/6, anti-rug/ 38/38, sourceTextGate.test.ts 7/7.
- `npm run check:realpath-mocks`: 0 violations, 0 stale PENDING; `--self-test` once: 28 PASS.
- ESLint (`no-unnecessary-condition` off) on the three test files, dashboardServer.ts and check-realpath-mocks.ts: 0 problems. sourceTextGate.test.ts has 2 pre-existing restrict-template-expressions errors at lines 502-503 (untouched lines; test/ lint is 28-43's).
- `node .planning/audit/tools/check.ts --stage triage`: PASS; AUD-TESTU-022 status fixed, triage.phase 28.
- `git diff --stat ad6a6250..HEAD -- dashboard/src`: empty (no dashboard change).

## Issues Encountered

None beyond the deviations above.

## Next Phase Readiness

The 28-34 wave gate runs the unit suite with the dedupe and the new tsconfig in place. antiRugPushTypes.test.ts is the one dashboard test left reading source (deferred-items.md).

## Self-Check: PASSED

- FOUND: test/helpers/dashboardServer.ts, test/unit/dashboard/tsconfig.json, the three rewritten test files
- FOUND: 889b0a1f, fdf311b6, d24b83ef, 46986b97
