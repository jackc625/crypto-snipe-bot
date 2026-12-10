---
phase: 25-behavior-neutral-cleanup-dependencies
plan: 25
subsystem: infra
tags: [npm, npmrc, legacy-peer-deps, lockfile, allowScripts, node26, ci, od-13, traceability]
requires:
  - phase: 25-24
    provides: "Node 26.15.0 / npm 11.21.3; .nvmrc; CI reads .nvmrc; STATE Node-runtime note"
  - phase: 25-23
    provides: "the Flashbots ethers override and the ws override (npm ls ethers one 6.17.0)"
  - phase: 25-10
    provides: "Hardhat out of the root (contracts/ package with its own lock)"
provides:
  - ".npmrc deleted; no CI npm ci passes the legacy-peer flag (AC-47 local half)"
  - "package-lock.json regenerated with peer checks on (npm 11.21.3): auto-installed peers present, no runtime dependency changed"
  - "decision card .planning/audit/decisions/OD-13.json decided node-26 by D-10 (set-ruling, sha256 ddb15e5a735d...)"
  - "ROADMAP, REQUIREMENTS and STATE name OD-13 ruled Node 26 (26.15.0); no Node 24 + 26 matrix anywhere (AC-42)"
affects: [25-26, phase-26, phase-29, phase-31, phase-32]
actuals:
  tokens: 21387
  tasks: 2
  commits: 2
plan_head_before: 27bbf69f014e87682753fca4220dc8dc4622a1f3
plan_head_after: 1f099353b154fa3ea86759d42c80638345f81b19
tech-stack:
  added: []
  patterns:
    - "npm 11.21.3 allowScripts policy: dependency install scripts are skipped unless allowScripts covers them; prebuilt native modules (better-sqlite3 13 N-API, bufferutil, utf-8-validate) need no approval"
key-files:
  created:
    - .planning/audit/decisions/OD-13.json
  modified:
    - .npmrc (deleted)
    - .github/workflows/test.yml
    - package-lock.json
    - docs/DEVELOPMENT.md
    - docs/GETTING-STARTED.md
    - docs/TESTING.md
    - .planning/audit/inputs/phase24-ruling-map.json
    - .planning/ROADMAP.md
    - .planning/REQUIREMENTS.md
    - .planning/STATE.md
key-decisions:
  - "No allowScripts entry added: npm 11.21.3 skips every uncovered dependency install script (warning only). It lists better-sqlite3 13.2.0 with an inferred node-gyp rebuild (no declared script, gypfile false, binding.gyp present), and skipping it is what keeps the N-API prebuild in use"
  - "Lock regenerated over the existing lock: the only forced move is vitest 4.1.1 -> 4.1.2 (a peer conflict the legacy setting hid: @vitest/coverage-v8 4.1.2 needs vitest 4.1.2 exactly); npm re-resolved vitest's vite subtree inside its range (vite 8.4.2, rolldown 1.4.0); no runtime dependency changed, so not a STOP"
  - "OD-13 card's node-26 option names 26.15.0 (the operator's security-release choice over the planned 26.14.0, ruled 2026-12-10 at 25-24); the ruling text is D-10 verbatim"
patterns-established:
  - "Operator decision recorded as a new card then set-ruling with a ruling-map entry, never a hand-written decided block"
requirements-completed: [DEPS-03, HYG-02]
coverage:
  - id: D1
    description: ".npmrc deleted, CI npm ci lines without the legacy-peer flag, lock regenerated without it; npm ci, npm ls --all, one ethers, audit 0, contracts and dashboard npm ci all exit 0 on Windows / Node 26.15.0 (AC-47 local half)"
    requirement: DEPS-03
    verification:
      - kind: other
        ref: "Task 1 <automated> as written, v26.15.0 substituted -> TASK1_VERIFY_EXIT=0 (re-run after the commit as the tracer gate)"
        status: pass
      - kind: unit
        ref: "test/unit/manifest.test.ts (5/5 on vitest 4.1.2, rails installed)"
        status: pass
    human_judgment: false
  - id: D2
    description: "AC-47 Linux half: npm ci without the legacy-peer flag in GitHub Actions on Node 26.15.0"
    requirement: DEPS-03
    verification: []
    human_judgment: true
    rationale: "Observable only at the phase push (Pitfall 13, single push on ship); locally only the workflow text is checked"
  - id: D3
    description: "OD-13 card decided node-26 by D-10; ROADMAP, REQUIREMENTS and STATE name OD-13 ruled Node 26; check.ts triage and phase24 through D pass (AC-42)"
    requirement: HYG-02
    verification:
      - kind: other
        ref: "Task 2 <automated>: check.ts --stage triage RESULT PASS; --stage phase24 --through-wave D RESULT PASS fail=0; card node-26/D-10; REQUIREMENTS 0 matrix lines; STATE names v26.15.0; ROADMAP matrix grep 0 after the plan-progress update (see Deviations 3)"
        status: pass
    human_judgment: false
duration: 24min
completed: 2026-12-10
status: complete
---

# Phase 25 Plan 25: Clean install and OD-13 ruled Summary

**`.npmrc` (legacy-peer-deps=true) is gone, CI's `npm ci` passes no legacy-peer flag, and the root lock was regenerated with peer checks on under npm 11.21.3. No runtime dependency moved, and the one hidden peer conflict (vitest 4.1.1 under coverage-v8 4.1.2's exact vitest 4.1.2) is resolved. OD-13 is now a decided card (node-26, D-10), and ROADMAP, REQUIREMENTS and STATE say Node 26 (26.15.0) only.**

## Performance

- **Duration:** about 24 min (about 10 min of it the phase24 audit stage)
- **Started:** 2026-12-10T02:00:14Z
- **Completed:** 2026-12-10T02:24Z
- **Tasks:** 2
- **Files modified:** 13 (6 in Task 1, 5 in Task 2, plus this SUMMARY and deferred-items.md)

## Accomplishments

- **Clean install (AUD-ROOT-001, AC-47 local half):** `.npmrc` deleted. The test job and the mythril job run plain `npm ci`, and the contracts comment no longer names the flag (`grep -c legacy-peer` = 0; the plan's HEAD count said 4, but there were 3 lines). On Node 26.15.0 / npm 11.21.3: `npm ci` exit 0, `npm ls --all` exit 0, `npm ls ethers` one 6.17.0 with no invalid entry, `npm audit --omit=dev` 0, `contracts/` `npm ci` exit 0 and `npm ci --prefix dashboard` exit 0.
- **Lock diff, fully accounted for (T-25-59):** every added, removed or changed entry is dev. vitest and its @vitest/* packages moved to 4.1.2 (forced by the peer). vite went 8.0.2 to 8.4.2 with rolldown 1.0.0-rc.11 to 1.4.0, lightningcss 1.33.0, postcss 8.5.34, nanoid 3.3.20, tinyglobby 0.2.17 and source-map-js 1.3.0. chai 6.3.0, assertion-error and @types/chai are now hoisted transitives of @vitest/expect (no root chai entry, so AC-39 holds). Auto-installed optional peers @emnapi/core, @emnapi/runtime and napi-windows-process-start-time were added. The test runner still works: vitest 4.1.2 ran manifest.test.ts 5/5 under the rails. format:check, knip and check:cycles are green.
- **DEPS-03 install scripts:** better-sqlite3, bufferutil, utf-8-validate and es5-ext are listed as "not yet covered by allowScripts" and are skipped by npm 11.21.3's default policy. better-sqlite3 loads its N-API prebuild (no `build/` folder appeared), and bufferutil and utf-8-validate load their prebuilds through node-gyp-build. No allowScripts entry was added (see Decisions).
- **OD-13 (AC-42):** new card with options keep-current, node-24 and node-26, findings AUD-ROOT-007, needed_by Phase 25 (R13). It is decided node-26 through set-ruling from D-10's verbatim paragraph (sha256 ddb15e5a735d899c...), and the ruling map gained `"OD-13": ["D-10"]`.
- **Traceability:** In ROADMAP, the Decision Index row now reads ruled in Phase 25 (26.15.0, `.nvmrc`, engines >= 26.15.0, the operator's choice over 26.14.0). Phase 25's operator-decisions sentence is updated and its Waves list now shows the four gate-waves as run. The 25-24 plan line names 26.15.0. Phase 26's phase-list line, goal, criterion 4, Wave 3 and OD-13 sentence say Node 26 only. Phase 31 and Phase 32 no longer list OD-13 as open. In REQUIREMENTS, CI-04 reads "tests run on Node 26 (OD-13, ruled in Phase 25)", and the CI-04 note and LIVE-02 match. In STATE, the Node note names `C:/Users/jackc/AppData/Local/nvm/v26.15.0/node.exe` and the OD-13 ruling, and the bot-start note starts with the PATH prefix.

## Task Commits

1. **Task 1 (tracer): .npmrc out, CI flags out, lock regenerated, npm ci green:** `456a8b73` (deps), ending `Fixes: AUD-ROOT-001`. The tracer feedback gate (interactive, end-of-phase, automated-only verify) re-ran the verify as written after the commit: TASK1_VERIFY_EXIT=0.
2. **Task 2: OD-13 card and the Node 26 traceability edits:** `1f099353` (docs)

**Plan metadata:** the docs commit that follows this SUMMARY

## Files Created/Modified

- `.npmrc`: deleted (its only line was `legacy-peer-deps=true`)
- `.github/workflows/test.yml`: two `npm ci --legacy-peer-deps` changed to `npm ci`; the contracts comment reworded
- `package-lock.json`: regenerated with peer checks on (dev-only changes, listed above)
- `docs/DEVELOPMENT.md`, `docs/GETTING-STARTED.md`, `docs/TESTING.md`: install steps say plain `npm ci`; the CI Node version reads from `.nvmrc` (deviation 1)
- `.planning/audit/decisions/OD-13.json`: the new card, decided node-26
- `.planning/audit/inputs/phase24-ruling-map.json`: `OD-13 -> [D-10]`, source line names it
- `.planning/ROADMAP.md`, `.planning/REQUIREMENTS.md`, `.planning/STATE.md`: OD-13 ruled Node 26 (scoped replacements only)
- `.planning/phases/25-behavior-neutral-cleanup-dependencies/deferred-items.md`: the capture-baselines.ts stale reason

## Decisions Made

- **No allowScripts entry, and why the plan's premise is only half right.** The plan says better-sqlite3 13 has no install script. Its manifest declares none and sets `"gypfile": false`, and the lock has no `hasInstallScript` for it. npm 11.21.3's install-script policy still infers `node-gyp rebuild` from the `binding.gyp` file the package ships, and lists it as uncovered. Uncovered scripts are skipped by default (warning only; `strict-allow-scripts` is off), so no source build runs and the prebuild loads. That matters because 13.2.0 loads a local build before a prebuild. The plan's conclusion holds: adding an approval would be wrong. The other three listed packages are telegram/websocket/ws transitives: bufferutil and utf-8-validate use their prebuilds, and es5-ext's postinstall only prints a message. The warning will keep appearing on every install. If the operator wants it gone, explicit `false` denials in `package.json` `allowScripts` would silence it and survive a later `npm install-scripts approve --all`. That is a package.json change this plan does not call for, so it was not made.
- **The lock moves were accepted, not pinned back.** The vitest move is what peer checks require. vite and its subtree are in-range dev re-resolutions npm made while replacing vitest. Pinning vite back would need a new direct dependency the plan does not call for. The 25-26 gate runs the full suite on this runner.

## Deviations from Plan

### Operator ruling (from the orchestrator handoff)

**1. Node 26.15.0 in place of 26.14.0**
- Every verify ran with `export PATH="/c/Users/jackc/AppData/Local/nvm/v26.15.0:$PATH"` (the one substitution). The card, ROADMAP, REQUIREMENTS and STATE name 26.15.0 and say the operator chose the security release over the planned 26.14.0. STATE's Node note from 25-24 was kept and extended, not reverted. The acceptance "STATE names C:/Users/jackc/AppData/Local/nvm/v26.14.0/node.exe" is met as `.../v26.15.0/node.exe` (count 1).

### Auto-fixed Issues

**2. [Rule 1 - Stale docs] Three docs told readers to install with the legacy-peer flag**
- **Found during:** Task 1 (`git grep legacy-peer` outside .planning)
- **Issue:** docs/DEVELOPMENT.md (setup step and CI line), docs/GETTING-STARTED.md (setup step and troubleshooting entry) and docs/TESTING.md (install step and CI steps) said `npm install --legacy-peer-deps` / `npm ci --legacy-peer-deps`, and two of those sentences also said CI runs Node 22. This plan made those instructions wrong. No later requirement owns these three files (DOCS-01..04 name the README, ARCHITECTURE, ADRs and runbook).
- **Fix:** Only those sentences were changed: plain `npm ci`, peer checks on, and the CI Node version read from `.nvmrc`. Nothing else in the docs was touched, and they are outside the Prettier scope.
- **Committed in:** 456a8b73

**3. [Rule 3 - Verify false positive] Task 2's ROADMAP grep counts GSD plan-count text**
- **Found during:** Task 2 verify
- **Issue:** The pattern `24/26` (meant for "Node 24/26") also matched `**Plans**: 24/26 plans executed` (line 413) and the progress row `| 24/26 |` (line 720). Those are this phase's plan counts, which read 24 of 26 while 25-25 runs. After the edits, those two lines were the only matches. No Node-matrix wording was left, and every other verify part passed.
- **Fix:** Those lines were left alone, because `roadmap update-plan-progress` owns them. It rewrites both to 25/26 in this plan's close-out, and the grep is re-run there before the metadata commit (expected 0).
- **Verification:** ROADMAP grep re-run after the progress update in the close-out step.

**4. Extra traceability edits beyond the listed lines (same goal, AC-42 "ruled everywhere it is named")**
- The ROADMAP 25-24 plan line ("Node 26.14.0") now names 26.15.0. Phase 32's "OD-13 (final Node runtime) before Wave 1" now reads already ruled. REQUIREMENTS LIVE-02's OD-13 clause now says the runtime is confirmed to be the one OD-13 ruled.

---

**Total deviations:** 1 operator ruling, 3 auto-handled (1 stale docs, 1 verify false positive, 1 extra traceability edit)
**Impact on plan:** None on behavior. No src/ file, recording, money path, Ignition record or bytecode was touched. No runtime dependency resolved to a different version.

## Issues Encountered

- **The test runner changed with the lock (note for the 25-26 gate):** vitest is now 4.1.2 and vite 8.4.2 (was 4.1.1 and 8.0.2). Recordings come from the bot's code, not the bundler, but if the gate sees a runner-level difference (transform, timing, coverage), look here first. The smoke run found nothing.
- **Out of scope, logged in deferred-items.md:** `scripts/capture-baselines.ts:724` still gives the legacy-peer tree as the reason `npm ls` exits non-zero. Since this plan `npm ls --all` exits 0.
- **AUD-ROOT-001's own recommendation** puts the `.npmrc` removal in Phase 29 after DEPS-05. The plan (and RESEARCH "Clean install order") moved it here, because the 25-23 override already makes the ethers peer resolve. The library replacement itself stays DEPS-05 (Phase 29), as the commit body says.

## User Setup Required

None.

## Next Phase Readiness

- Ready for 25-26 (final gate on Node 26.15.0). The gate script's default Node dir is still v22.16.0 (25-24 SUMMARY), so 25-26 must pass `/c/Users/jackc/AppData/Local/nvm/v26.15.0`.
- AC-47's Linux half and AC-40's CI half are observed at the phase push.
- DEPS-03 and HYG-02 are also declared by 25-26, so their REQUIREMENTS checkboxes flip when 25-26 has its SUMMARY (shared-ID gate).

## Self-Check: PASSED

- FOUND: .planning/audit/decisions/OD-13.json; .npmrc absent (as intended)
- FOUND: 456a8b73, 1f099353 (ancestors of HEAD; `git rev-list --count 27bbf69f..HEAD` = 2 before this docs commit)
- Task 1 acceptance: 0 legacy-peer lines in the workflow; npm ci, npm ls --all, audit 0, one ethers 6.17.0, contracts and dashboard npm ci exit 0 on Node 26.15.0
- Task 2 acceptance: OD-13 decided node-26 / D-10; check.ts triage and phase24 through D PASS; REQUIREMENTS 0 matrix lines; STATE names the v26.15.0 node.exe; ROADMAP matrix grep re-run after the progress update

---
*Phase: 25-behavior-neutral-cleanup-dependencies*
*Completed: 2026-12-10*
