---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 23
subsystem: infra
tags: [deps, npm, audit, ethers, ws, axios, helmet, dotenv, express, pino, uuid, overrides, rails]

requires:
  - phase: 25-22
    provides: "better-sqlite3 13.2.0 (DEPS-06)"
  - phase: 25-15
    provides: "src/env/loadEnv.ts: the one dotenv caller, explicit path / override false / quiet true"
  - phase: 25-10
    provides: "@openzeppelin/contracts and Hardhat moved to contracts/ (OD-1)"
provides:
  - "root runtime deps at the registry latest re-resolved 2026-12-10: dotenv 18.0.10, helmet ^9.0.0, axios 1.22.0, express ^5.3.0, pino ^10.4.0, ethers 6.17.0, ws ^8.23.2"
  - "package.json overrides { '@flashbots/ethers-provider-bundle': { ethers: '$ethers' }, ws: '$ws' }"
  - "uuid removed; session token from crypto.randomUUID()"
  - "npm audit --omit=dev: 0 vulnerabilities; npm ls ethers: one 6.17.0, no invalid; npm outdated --omit=dev: empty"
  - "25-DEPS-LATEST.json (re-resolved versions and legitimacy checks)"
  - "SAFE-02 DB tripwire recognises the better-sqlite3 13 prebuilt addon (railed tests run again)"
affects: [25-24, 25-25, 25-26, phase-29, phase-32]

actuals:
  tokens: 11100
  tasks: 2
  commits: 8
plan_head_before: 0993a4aad4fc8ac51ee2ec65dc50b92323c15ebd
plan_head_after: 77215f6b027972876ac950f1997f03a651d65736

tech-stack:
  added: []
  patterns:
    - "npm overrides with $<dep> references to share the root version (Flashbots ethers peer, ethers' pinned ws)"
    - "helmet header capture: a stub request/response recorder compared byte-for-byte across a bump"

key-files:
  created:
    - .planning/phases/25-behavior-neutral-cleanup-dependencies/25-DEPS-LATEST.json
  modified:
    - package.json
    - package-lock.json
    - src/api/middleware/auth.ts
    - test/unit/ethersV6ToolboxConfig.test.ts
    - test/realpath/harness.test.ts
    - test/realpath/harness/chain.ts
    - test/rails/core.cjs

key-decisions:
  - "ws latest at run time was 8.23.2 (published 2026-12-09, after RESEARCH's 8.23.1); taken under D-12's by-name approval of ws after checking the publisher (sole long-time maintainer lpinca) and that it has no install scripts"
  - "ethers 6.17.0 still pins ws 8.21.0 exactly (below the 8.23.0 pong-DoS fix), so the flat ws: $ws override was added"
  - "helmet 9.0.0 taken: the before/after header sets from helmet({ contentSecurityPolicy: false }) are byte-identical (12 operations), and no 9.0.0 breaking item applies to the call"
  - "axios 1.22.0's single npm maintainer and new https-proxy-agent dependency checked: GitHub Actions trusted publisher approved by the long-time maintainer, SLSA provenance, https-proxy-agent present since 1.18.0; not a STOP"
  - "SAFE-02 rail fix (Rule 3): better-sqlite3 13 loads prebuilds/<platform>-<arch>.node, which the DB tripwire's basename check missed, so every railed test failed at setup; the check now also matches <...>/better-sqlite3/prebuilds/*.node, and the rail's behavior is otherwise unchanged"

patterns-established:
  - "Re-resolve registry versions at run time into a DEPS-LATEST record; npm outdated --omit=dev must be empty except named exceptions"

requirements-completed: [DEPS-01, DEPS-02]

coverage:
  - id: D1
    description: "Each major alone in its own deps commit (dotenv 18, helmet 9); helmet API headers unchanged; minors, the two named overrides; ethers one version at latest; runtime deps at latest (Task 1 verify)"
    requirement: DEPS-01
    verification:
      - kind: other
        ref: "Task 1 <automated> as written -> TASK1_VERIFY_EXIT=0 (helmet captures non-empty, list X-Content-Type-Options, cmp identical; npm ls ethers one 6.17.0 no invalid; Flashbots override; dotenv/helmet at registry latest; 6 deps(25-23) commits incl. one helmet commit; npm outdated lists only uuid)"
        status: pass
    human_judgment: false
  - id: D2
    description: "uuid replaced by crypto.randomUUID(); npm audit --omit=dev 0; no audit-level or ignore list; census unchanged; npm outdated empty (Task 2 verify)"
    requirement: DEPS-02
    verification:
      - kind: integration
        ref: "test/integration/api/auth.test.ts (4/4)"
        status: pass
      - kind: other
        ref: "Task 2 <automated> as written -> TASK2_VERIFY_EXIT=0 (audit 0, no uuid import or entry, no audit-level, .npmrc has no audit line, check:census 17/floor 17, npm outdated --omit=dev {})"
        status: pass
    human_judgment: false
  - id: D3
    description: "SAFE-02 DB tripwire installs again with better-sqlite3 13 (prebuilt addon path recognised)"
    verification:
      - kind: unit
        ref: "test/unit/rails/dbTripwireSetup.test.ts + dbTripwireSrc.test.ts (19/19)"
        status: pass
    human_judgment: false
  - id: D4
    description: "Submission-path bumps (ethers, ws, axios) behave the same live"
    verification: []
    human_judgment: true
    rationale: "D-EVIDENCE-BAR: not live-proven until Phase 32; per D-02 no test ran after these bumps, and the final gate 25-26 runs the suite and compares recordings"

duration: 14min
completed: 2026-12-10
status: complete
---

# Phase 25 Plan 23: Runtime Dependencies at Latest, Audit 0 Summary

**All root runtime dependencies now match the registry latest checked when the plan ran (dotenv 18.0.10 and helmet 9.0.0, each the only major in its commit; axios 1.22.0, express 5.3.0, pino 10.4.0, ethers 6.17.0, ws 8.23.2). Two named overrides: the Flashbots library's ethers peer uses `$ethers`, and ethers' pinned ws uses `$ws`. uuid is replaced by `crypto.randomUUID()`. `npm audit --omit=dev` reports 0, `npm ls ethers` shows one 6.17.0, and `npm outdated --omit=dev` is empty. Along the way the plan found and fixed a 25-22 regression: the SAFE-02 DB tripwire could not install under better-sqlite3 13.**

## Performance

- **Duration:** 14 min
- **Started:** 2026-12-10T01:16:51Z
- **Completed:** 2026-12-10T01:31Z
- **Tasks:** 2
- **Files modified:** 8 (package.json, package-lock.json, src/api/middleware/auth.ts, test/unit/ethersV6ToolboxConfig.test.ts, test/realpath/harness.test.ts, test/realpath/harness/chain.ts, test/rails/core.cjs, 25-DEPS-LATEST.json)

## Accomplishments

- **Step 0, re-resolved (25-DEPS-LATEST.json):** dotenv 18.0.10 and helmet 9.0.0 are the majors. ws latest moved to 8.23.2 after RESEARCH. Everything else matches RESEARCH, and better-sqlite3 13.2.0 was already done in 25-22. No other package has a new major. The record has a legitimacy line for each package taken: publisher, repository, install scripts and provenance.
- **dotenv 18.0.10 (alone):** The loader already passes `path`, `override: false` and `quiet: true` (Pitfall 14). `parse` is still exported for scripts/nac01-exact-value-check.ts.
- **helmet 9.0.0 (alone):** The header set from `helmet({ contentSecurityPolicy: false })` was captured from a stub request/response before and after the bump. Both captures have 12 operations, both include `x-content-type-options: nosniff`, and `cmp` finds them identical. The 9.0.0 changelog was read from the installed package. The CSP, HSTS max-age, invalid-input and empty Referrer-Policy items do not apply to this call. Node 22+ is met (22.16.0 now, 26 from 25-24). The 8.2/8.3 entries do not apply either.
- **axios, express, pino, lock refresh:** The audited transitive packages are now proxy-addr 2.0.8, body-parser 2.4.0, qs 6.17.2, form-data 4.0.7, follow-redirects 1.16.3, socks 2.8.11 and ip-address 10.7.7. New transitive packages are https-proxy-agent 5.0.1 and agent-base 6.0.2, both axios dependencies. proxy-from-env was removed. Nothing in the lock diff has an install script.
- **Overrides:** The Flashbots entry (AUD-ROOT-001, OD-2 interim until DEPS-05 in Phase 29) makes `npm ls ethers` exit 0. ethers 6.17.0 was re-checked and still pins ws 8.21.0, below the 8.23.0 fix, so the flat `ws: $ws` entry was added. ethers' nested ws 8.17.1 copy is gone, and one ws 8.23.2 serves both the root and ethers.
- **uuid:** `randomUUID` from node:crypto produces the same v4 format from the CSPRNG. uuid is uninstalled. auth.test.ts passes 4/4, and tsc passes for tsconfig.json and tsconfig.bot.json.
- **Checks:** The census is 17 sites with floor 17 before and after the ethers bump (AC-60). audit is 0 with no suppression: no `audit-level` and no ignore list (AC-61; `.npmrc` holds only `legacy-peer-deps=true`). knip, format:check and check:commits (0 violations) pass, and no recording changed.

## Task Commits

1. **Task 1 (tracer): latest re-resolved; each major alone; minors; the two overrides**
   - `e1b5a7b9` deps(25-23): dotenv 18.0.10 (major, alone)
   - `cea738a7` deps(25-23): helmet 9.0.0 (major, alone; API headers unchanged)
   - `665fad19` deps(25-23): axios, express, pino to latest; lock refresh
   - `980427ba` deps(25-23): override the Flashbots library's ethers peer pin
   - `ac79bd60` deps(25-23): ethers 6.17.0 and ws 8.23.2; override ws to the root version
   - `88e4e2d9` docs(25-23): registry latest re-resolved for the root runtime dependencies
2. **Task 2: uuid to crypto.randomUUID(); audit 0; latest everywhere; census unchanged**
   - `3597da58` fix(25-23): SAFE-02 DB tripwire finds the better-sqlite3 13 prebuilt addon (deviation, below)
   - `77215f6b` deps(25-23): replace uuid with crypto.randomUUID()

The tracer feedback gate ran after Task 1: interactive, end-of-phase mode and an automated-only verify, so the verify was re-run (TASK1_VERIFY_EXIT=0) before expanding.

## Files Created/Modified

- `package.json`, `package-lock.json`: runtime deps at latest, the overrides block, uuid removed
- `src/api/middleware/auth.ts`: session token from `randomUUID()`
- `test/unit/ethersV6ToolboxConfig.test.ts`: the root ethers assertion now expects 6.17
- `test/realpath/harness.test.ts`, `test/realpath/harness/chain.ts`: the comments and the WR-03 describe title no longer say production loads ethers' nested ws 8.17.1
- `test/rails/core.cjs`: the addon path check recognises the better-sqlite3 13 prebuild
- `.planning/phases/25-behavior-neutral-cleanup-dependencies/25-DEPS-LATEST.json`: the re-resolved versions

## Decisions Made

See key-decisions in the frontmatter. In short:
- ws 8.23.2 was taken because D-12 approved ws at latest by name, after checking the publisher and install scripts.
- The ws override was needed because ethers 6.17.0 still pins ws 8.21.0.
- axios 1.22.0 is published by a trusted publisher with provenance, and its https-proxy-agent dependency is expected (present since 1.18.0).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The SAFE-02 DB tripwire could not install under better-sqlite3 13**
- **Found during:** Task 2, running the change's own test (auth.test.ts)
- **Issue:** Every railed test file failed at the shared setup (test/rails/setup.cjs) with `SAFE-02 rails install failed: better_sqlite3.node not found in require.cache`. better-sqlite3 13 (plan 25-22) loads its N-API prebuild from `<pkg>/prebuilds/win32-x64.node`, and `isBetterSqliteAddonPath` matched only the basename `better_sqlite3.node`. The failure was fail-closed: no test ran and no DB was opened. 25-22 ran no test after its bump (D-02), so the W3 gate, which ran before 25-22, never saw it. Without the fix, the 25-26 final gate and every railed run after 25-22 would fail at setup.
- **Fix:** The check also accepts `<...>/better-sqlite3/prebuilds/*.node`, matched by its two parent folders, and the old basename still matches. Nothing else changed: the rail still wraps `addon.Database` and the later `.node` load hook, and it still throws when no addon is found. The install error now reads "the better-sqlite3 native addon (.node)". No other file pins either string.
- **Files modified:** test/rails/core.cjs
- **Verification:** dbTripwireSetup.test.ts and dbTripwireSrc.test.ts pass 19/19, and auth.test.ts passes 4/4 under the full rails.
- **Committed in:** 3597da58

**2. [Rule 1 - Stale doc] Realpath harness comments named ethers' nested ws 8.17.1 as the copy production loads**
- **Found during:** Task 1, commit 5 (the ws override removes that copy)
- **Issue:** test/realpath/harness.test.ts:1375 and harness/chain.ts:373 said production loads `node_modules/ethers/node_modules/ws` 8.17.1. After the override, ethers loads the root ws 8.23.2.
- **Fix:** Comment and describe wording only. Diffing the two registry tarballs shows that ws 8.23.2's `send`, `ping`, `sendAfterClose`, `abortHandshake` and `terminate` match 8.17.1, so FakeWebSocket's not-OPEN model still holds. No recording is keyed to the title, and no file outside these two names it.
- **Files modified:** test/realpath/harness.test.ts, test/realpath/harness/chain.ts
- **Committed in:** ac79bd60

---

**Total deviations:** 2 auto-fixed (1 blocking, 1 stale doc)
**Impact on plan:** Fix 1 was required for Task 2's own test, and every later gate needs it too. Fix 2 is wording only. No scope creep.

## Issues Encountered

- **npm allowScripts warning** (bufferutil, es5-ext, utf-8-validate) appeared on every install. It is the same warning 25-22 recorded and is left for DEPS-03 in 25-25. No package this plan added has an install script.
- **The seam now patches a shared ws module (note for the 25-26 gate):** the realpath seam (`installSeams`) sets `.WebSocket` on the module that `createRequire(ethers)('ws')` returns. Since the override, that module is the root ws, which the dashboard tests also import (AUD-DASH-020's `WsClient`, harness/loopback.ts). Their ESM `import { WebSocket } from 'ws'` resolves through ws's `wrapper.mjs`, which binds the class from `lib/websocket.js` directly, so the seam's swap of the static `WebSocket.WebSocket` property should not reach them. Per D-02 this was not run here. If AUD-DASH-020 fails at 25-26, look here first.
- **ethers 6.17.0 and earlier audit records:** several Phase 22-24 findings cite ethers 6.16.0 source lines (for example AUD-BUY-025, `wait()` timeout default). Those are historical evidence and were not edited. The ethers changelog for 6.17 lists an opt-in requestRate throttle, 301/302 method preservation and ENS changes. The suite and recordings at 25-26 are the check, and live proof is in Phase 32 (D-EVIDENCE-BAR).
- **telegram** 2.26.22 is archived upstream and continues as teleproto. It is out of scope, noted per the plan.

## User Setup Required

None. No external service configuration required.

## Next Phase Readiness

- AC-43..AC-46 hold on Node 22.16.0. 25-24 (Node 26), 25-25 (allowScripts, clean install, `.npmrc` legacy-peer-deps removal) and 25-26 (final gate) re-check audit, one ethers and latest.
- Railed tests run again after the SAFE-02 fix (3597da58). Before this plan, every railed test failed at setup from 25-22 on.

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-10*

## Self-Check: PASSED

- Files: 25-DEPS-LATEST.json, src/api/middleware/auth.ts, test/rails/core.cjs found
- Commits: e1b5a7b9, cea738a7, 665fad19, 980427ba, ac79bd60, 88e4e2d9, 3597da58, 77215f6b are ancestors of HEAD
- Task 1 verify TASK1_VERIFY_EXIT=0; Task 2 verify TASK2_VERIFY_EXIT=0
