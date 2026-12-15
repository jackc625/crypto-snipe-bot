---
phase: 26-toolchain-esm
plan: 16
subsystem: infra
tags: [phase-close, fork-suite, esm, ts-node, nac-01, nac-06, npm-audit, commit-taxonomy, d-11, ship-follow-ups]

requires:
  - phase: 26-toolchain-esm
    provides: "the ESM bot on plain Node 26 (26-09 to 26-13), the static fork count of 66 cases in 19 files (26-08), the W2 gate (26-12), pinned CI and the ESLint baseline (26-15)"
provides:
  - "End-of-phase check line green twice (typecheck, check:smoke, check:pins, check:cycles, knip, format:check, check:commits)"
  - "AC-49: the 11 remaining ts-node lines outside contracts/ and .planning/, each with its reason"
  - "NAC-01/NAC-06 diff review against 154e85a8 and 9bc382f3, with the one new as-unknown-as cast removed"
  - "AC-60: npm audit --omit=dev 0 and runtime dependencies unchanged since the phase start"
  - "AC-04/AC-44: the operator's fork run on the ESM bot, 65 passed + 1 labelled skip = 66 = the static count, verdict untouched"
  - "D-11: no findings in Phase 26, so no batch and no W3 gate"
  - "Five Deferred follow-up lines for the ship step in STATE (Phase 26 ship gate)"
  - "The stale red-proof-conversions edits have an owner: Phase 29 HYG-03 (20 of 67)"
affects: [26-ship, 28, 29, 32]

actuals:
  tokens: 4874
  tasks: 3
  commits: 3
plan_head_before: 881da5d6888b33b7262556204673b56fd0485ecb
plan_head_after: 60da1daec7f12b755679feafb7483518a54e47fa

tech-stack:
  added: []
  patterns:
    - "A fork skip is a Vitest testCtx.skip(condition, reason) that names its owner, never a silent pass"

key-files:
  created:
    - .planning/phases/26-toolchain-esm/26-16-SUMMARY.md
  modified:
    - test/rails/probes/notifierProdPathProbe.ts
    - .planning/STATE.md
    - .planning/phases/26-toolchain-esm/deferred-items.md

key-decisions:
  - "AC-49: test/unit/ci/actionPins.test.ts:104 keeps its ts-node line: it asserts the workflow has no ts-node, and removing it would weaken that assertion (NAC-02)"
  - "D-11 closed as no findings: no finding ID, no knownBug( call and no behavior: commit in Phase 26, so no operator batch and no W3 gate"
  - "The red-proof-conversions stale edits (20 of 67 at 7d9fb10c) stay with Phase 29 HYG-03; outside D-11 (not src/, not a finding)"

patterns-established:
  - "Phase close: the operator runs the fork suite through verify-prod-untouched with --redact-fork-url; the record holds counts, skip reasons and the verdict only"

requirements-completed: [TOOL-01, TOOL-02, TOOL-03, TOOL-04, TOOL-05, TOOL-06, TOOL-07, CI-04]

coverage:
  - id: D1
    description: "The end-of-phase check line passes on the final tree"
    verification:
      - kind: other
        ref: "npm run typecheck && npm run check:smoke && npm run check:pins && npm run check:cycles && npm run knip && npm run format:check && npm run check:commits (exit 0, twice)"
        status: pass
    human_judgment: false
  - id: D2
    description: "AC-49: every ts-node line outside contracts/ and .planning/ is listed with its reason; npm ls ts-node is empty"
    verification:
      - kind: other
        ref: "git grep -n ts-node -- . ':!contracts' ':!.planning' (11 lines, all explained); npm ls ts-node (empty)"
        status: pass
    human_judgment: false
  - id: D3
    description: "NAC-01/NAC-06: no new skip, todo, ts-ignore/nocheck/expect-error, as any or as unknown as in src, test, scripts or dashboard/src"
    verification:
      - kind: other
        ref: "git diff 154e85a8 HEAD and 9bc382f3 HEAD -- src test scripts dashboard/src, added-line pattern scan; cfbf73a2 removed the one new cast; test/unit/rails/dotenvSrcSkip.test.ts 13/13"
        status: pass
    human_judgment: false
  - id: D4
    description: "AC-60: npm audit --omit=dev reports 0 and runtime dependencies equal the phase start"
    verification:
      - kind: other
        ref: "npm audit --omit=dev (0); package.json dependencies and 162 non-dev lockfile entries equal 9bc382f3 and 154e85a8"
        status: pass
    human_judgment: false
  - id: D5
    description: "AC-04/AC-44: the fork suite runs on the ESM bot with exactly the static count, the one skip names its reason, the Flashbots-path tests pass, verdict untouched"
    verification:
      - kind: manual_procedural
        ref: "operator run 2026-12-15: node scripts/verify-prod-untouched.ts --redact-fork-url -- npm run test:fork; 19 files passed, 65 passed + 1 skipped = 66; verdict untouched (run vpu-20261215T020810-25796-264a12)"
        status: pass
    human_judgment: false
  - id: D6
    description: "D-11: every Phase 26 finding ruled on, or none raised"
    verification:
      - kind: other
        ref: "git diff 154e85a8 HEAD -- .planning/audit/findings .planning/audit/decisions (empty); no added knownBug( line; 0 behavior: commits; 26-11 and 26-12 Findings: None"
        status: pass
    human_judgment: false
  - id: D7
    description: "The Linux CI halves of the phase (contracts=true, every job green, paths-filter token, smoke and lint, mythril on plain node) are recorded as ship follow-ups"
    verification: []
    human_judgment: true
    rationale: "Deferred follow-up: CI runs only on a pull request or push to main, so these are observed on the ship pull request's CI run, not locally"

duration: 74min
completed: 2026-12-15
status: complete
---

# Phase 26 Plan 16: Phase Close Summary

**The ESM bot passes the operator's fork suite (65 passed + 1 labelled skip = 66, the static count, verdict untouched), the end-of-phase checks are green, the last ts-node lines are explained, and Phase 26 raised no findings.**

## Performance

- **Duration:** 74 min wall time, including the operator's fork run (703.30 s)
- **Started:** 2026-12-15T01:43:34Z
- **Completed:** 2026-12-15T02:57:54Z
- **Tasks:** 3 of 3 (Task 1 by the first executor, Task 2 run by the operator, Task 3 closed with no findings)
- **Files modified:** 3, plus this SUMMARY

## Accomplishments

### Task 1: the end-of-phase checks (tracer)

- **Check line:** typecheck, check:smoke, check:pins, check:cycles, knip, format:check and check:commits exited 0 twice. Typecheck 0 errors; smoke 39 of 39 (ledger 40 files); pins 12 `uses:` lines; cycles 0; knip and Prettier clean; check:commits RESULT PASS, 1823 commits judged, 0 violations. No `behavior:` commit exists since 9bc382f3.
- **AC-49:** `git grep -n ts-node -- . ':!contracts' ':!.planning'` returns 11 lines, all kept:
  - `README.md:205` and `:554`, `docs/operations/going-live.md:405` and `:605`, `src/preflight.ts:595` and `:608`: the contracts deploy command, which runs in the contracts/ package (D-14).
  - `test/unit/rails/childRails.test.ts:150`, `:152`, `:154`, `:156`: three refusal cases the rails must refuse (154 and 156 are one case).
  - `test/unit/ci/actionPins.test.ts:104`: asserts the workflow has no ts-node. It was not on the plan's expected list. It stays because removing it would weaken an assertion (NAC-02).
  - `npm ls ts-node` prints `(empty)`.
- **NAC-01 and NAC-06:** the added-line scan gives the same result against 154e85a8 and 9bc382f3.
  - One new `as unknown as` in `test/rails/probes/notifierProdPathProbe.ts` (from de5b754b, 26-04) was removed by cfbf73a2. `dotenvSrcSkip.test.ts` 13/13, typecheck 0.
  - `src/bot.ts` `.skip` went from 42 to 48 matches. These are the six `'buy.skip.*'` string literals of BuySkipError's `op` type, repeated by 26-07's field rewrite (b6f3523b). None is a test skip.
  - Every other added pattern line is a moved line: either a `.ts` extension or a Prettier rewrap.
  - Totals under test/ equal both bases: 19 `@ts-expect-error`, 172 `as any`, 509 `as unknown as`, 68 `.skip`, 1 `.skipIf`, 1 `.todo`.
- **AC-60:** `npm audit --omit=dev` reports 0. `dependencies` and the root lockfile's dependencies equal 9bc382f3 and 154e85a8. There are 162 non-dev lockfile entries at each, and none changed. The dev-only cross-spawn critical has been known since 26-01.
- **phase24 not re-run:** this was checked, not skipped.
  - Nothing under `.planning/audit/`, `scripts/revert-proof.ts` or the Phase 24 phase folder changed since 07a3ba10.
  - `check.ts`'s import of `scripts/lib/requireNodeFloor.ts` changed only by two names in a list.
  - The TypeScript 6 package entry is identical.
  - None of the four test files changed since then has a fixedBug or knownBug call.
- **Fork count still valid:** after 743b8a15, the fork test files changed only `__dirname` to `import.meta.dirname` and comments.
- **STATE:** "Phase 26 ship gate" under Blockers / Concerns holds five "Deferred follow-up:" lines (0a014907): contracts=true, every job green on Linux, paths-filter with the read-only token, smoke and lint on Linux, and mythril on plain node.

### Task 2: the operator's fork run (AC-04, AC-44)

The operator ran the fork suite on 2026-12-15 (start 21:08:11 local, 703.30 s) through `verify-prod-untouched --redact-fork-url`. The URL is not recorded anywhere.

- `Test Files  19 passed (19)`; `Tests  65 passed | 1 skipped (66)`. 65 + 1 = 66, the static count from 26-08 (`26-VITEST-COUNT-DIFF.json` `fork.cases`, 19 files). 0 failed.
- `verify-prod-untouched: verdict: untouched | run vpu-20261215T020810-25796-264a12 | child exit 0 | manifest: not checked | ledger: not required`.
- Rail ledger counts: data-access-blocked 1, db-tripwire 1, fork-shell-key 38, net-allow 132, notifier-refused 21, worker-start 19. `fork run: executed 54 node-talking tests`.
- The orchestrator checked the ledger's kinds and paths only, with no network entries read: `nonLoopbackAllowed` 0, `telegramAllowed` 0, unparseable lines 0. The data-access-blocked and db-tripwire entries both come from `test/fork/rails/forkRails.fork.test.ts` (lines 97 and 103), the rails' own self-test, on temp paths (`csb-fork-rails-*`).

**The one skip, found statically.** The fork runner removed the run's JSON report after the run, so the identification below comes from the source, not the report. test/fork has only two skip sites:

- `test/fork/honeypotChecker.fork.test.ts:220`, in "V3 honeypot fixture: forkBlockNumber resolved → verdict === unsafe; null → skip". It is `testCtx.skip(fixture.tokenAddress == null || fixture.forkBlockNumber == null, reason)`. `test/fork/fixtures/honeypots/eth-v3-honeypot.json` has `tokenAddress: null` and `forkBlockNumber: null`, so this test skips every run. Its reason text is:
  > eth-v3-honeypot.json is unpinned (tokenAddress and forkBlockNumber are null); Phase 28 owns pinning or deleting it (AUD-TESTI-021)
- `test/fork/realLaunchReplay.fork.test.ts:456` skips only when a fixture's fork block is null. All three of its fixtures (`eth-v2-tp.json`, `eth-v2-partial.json`, `eth-v3-trailing.json`) carry a numeric pin, and since 21.1-03 only a README in that folder has changed. This test cannot skip.

So the one skip is the honeypotChecker V3 test, AUD-TESTI-021, which Phase 28 owns. This matches 26-08's count file: "1 labelled skip (the unpinned V3 fixture in honeypotChecker, AUD-TESTI-021)".

**Flashbots-path fork tests (AC-44).** These are the seven cases of `test/fork/phase24/production-sell-replay.fork.test.ts`. They drive the bot's real Flashbots strategy (`src/utils/mevStrategies/flashbots.ts`, built by `src/utils/txManager.ts`) against the local capture relay `test/fork/phase24/forkCaptureRelay.ts`. Setup refuses to run unless the eth chain's `mevStrategy` is `flashbots`.
  - POSTFIX-LADYS-routine: the V2 routine sell with the fresh-quote floor (production floor, approval, builder, strategy, decoder)
  - POSTFIX-V3-routine: the V3 routine sell with the fresh-quote floor (eth-v3-trailing.json)
  - POSTFIX-HORSE-antirug: after the replayed removal, the anti-rug private sell with amountOutMin 0
  - POSTFIX-V3RUG-antirug: every captured V3 rug, the anti-rug private V3 sell after the replayed removal (or the acknowledged D-55 gap)
  - POSTFIX-TAXED-routine: every taxed candidate, the production V2 builder with the net-of-tax routine floor
  - GAPFIX-LADYS-withheld: the later private attempts on the real LADYS pool
  - POSTFIX-APPROVAL: approve-at-buy for a fresh position (approvePrivately, the routine leg)

The only skip is in honeypotChecker, so all seven are among the 65 passed. Other fork files go through the bot's Flashbots-routing call path with `mevStrategy: 'passthrough'`, because a local fork has no relay: captureRehearsal, deliberateBuyReplay, exitStatePersistence and realLaunchReplay. Those prove wiring only. A fork proves the wiring, and the live proof belongs to Phase 32 (D-FORK-REHEARSAL, D-EVIDENCE-BAR).

### Task 3: the operator rules on the phase's findings (D-11)

There are no findings, so Task 3 closed without a batch, as the plan says when none were found.
- No finding ID was raised in Phase 26. Each 26-*-SUMMARY.md either says so or names none; 26-11 and 26-12 have "Findings: None".
- `git diff 154e85a8 HEAD -- .planning/audit/findings .planning/audit/decisions` is empty.
- No `knownBug(` line was added or removed in src, test or scripts.
- `git log 154e85a8..HEAD` has 0 `behavior` commits.

There was nothing for the operator to rule on and no fix commit, so no W3 gate is needed. AC-56 as amended by D-11 holds: check:commits passes, and there is no `behavior:` commit.

### Additional: the red-proof-conversions owner

`.planning/phases/26-toolchain-esm/deferred-items.md` has an open item: 20 of the 67 edits in `scripts/red-proof-conversions.ts` no longer find their text. The item now names its owner, Phase 29 HYG-03. STATE's Phase 25 closing note had said 14 of 67 and now says 20 of 67, measured at 7d9fb10c in Phase 26. This is outside D-11's batch because it is not in src/ and is not a finding (60da1dae).

### Final check:commits

`npm run check:commits` on Node 26.15.0 at 60da1dae: RESULT PASS, 1824 commits judged, 0 violations. 1833 commits follow babd7e40; minus 9 merges, that is 1824. Task 1's 1823 was measured at 0a014907, one commit earlier.

## Task Commits

1. **Task 1: the end-of-phase checks (tracer):** `cfbf73a2` (test: drop the extra as-unknown-as cast in the notifier probe, NAC-06) and `0a014907` (docs: the Phase 26 ship gate follow-ups in STATE)
2. **Task 2: the operator runs the fork suite:** no commit (results recorded here)
3. **Task 3: findings:** no commit (none raised)
4. **Additional:** `60da1dae` (docs: the red-proof-conversions owner, Phase 29 HYG-03)

**Plan metadata:** the docs(26-16) commit of this SUMMARY

## Files Created/Modified

- `test/rails/probes/notifierProdPathProbe.ts`: removes the extra `as unknown as` cast added in 26-04 (NAC-06)
- `.planning/STATE.md`: the Phase 26 ship gate with five Deferred follow-up lines; the red-proof-conversions note updated to 20 of 67
- `.planning/phases/26-toolchain-esm/deferred-items.md`: the open item names its owner, Phase 29 HYG-03
- `.planning/phases/26-toolchain-esm/26-16-SUMMARY.md`: this record

## Decisions Made

- AC-49: `test/unit/ci/actionPins.test.ts:104` keeps its ts-node line. It asserts the absence of ts-node in CI (NAC-02).
- D-11 closed as "no findings" without asking the operator, because none were raised. No W3 gate.
- The red-proof-conversions item stays with Phase 29 HYG-03 at 20 of 67.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Removed the one new `as unknown as` cast (NAC-06)**
- **Found during:** Task 1 (NAC-01/NAC-06 diff review)
- **Issue:** de5b754b (26-04) added an `as unknown as` cast in `test/rails/probes/notifierProdPathProbe.ts`.
- **Fix:** Removed it. The plan says to undo any new one.
- **Files modified:** test/rails/probes/notifierProdPathProbe.ts
- **Verification:** dotenvSrcSkip.test.ts 13/13, typecheck 0
- **Committed in:** cfbf73a2

### Other deviations

**2. AC-49 kept a line the plan did not list.** `test/unit/ci/actionPins.test.ts:104` is not among the plan's expected ts-node lines. The plan says to remove any other line, but this one stays: it is an assertion that CI has no ts-node, and removing it would weaken a test (NAC-02).

**3. Five ship follow-ups, not two.** The plan asks for two follow-ups in STATE: contracts=true and every job green on Linux. Three more Linux-only checks from this phase were recorded with them as "Deferred follow-up:" lines: paths-filter with the read-only token, smoke and lint on Linux, and mythril on plain node.

**4. The skip was identified from the source.** The fork runner removes the run's JSON report after the run, so the skipped test's name and reason were not in the operator's pasted lines. The skip was identified statically, as described under Task 2.

**5. Added at the orchestrator's request: the red-proof-conversions owner** (60da1dae). This was not in the plan.

---

**Total deviations:** 1 auto-fixed (Rule 1), 4 recorded (one kept line, three extra follow-ups, a static skip identification, one added owner record).
**Impact on plan:** No scope creep into src/. No test, assertion, recording or proof record was weakened.

## Issues Encountered

- The fork runner deletes the run's JSON report, so a skip's name and reason must come from the pasted lines or the source. For later phases, a paste longer than the last 40 lines, or the runner printing skip reasons, would put the reason in the operator's output.

## User Setup Required

None. No external service configuration is required.

## Next Phase Readiness

- All 16 plans of Phase 26 are complete. The phase is ready for verification and the ship step.
- The ship pull request's CI run must show the five "Deferred follow-up:" items in STATE's "Phase 26 ship gate". CI runs only on a pull request or push to main.
- Phase 28 owns AUD-TESTI-021, the unpinned `eth-v3-honeypot.json` behind the one fork skip.
- Phase 29 HYG-03 owns the 20 of 67 stale edits in `scripts/red-proof-conversions.ts`.
- Phase 32 owns the live Flashbots proof (D-EVIDENCE-BAR).

## Self-Check: PASSED

- Files: `26-16-SUMMARY.md`, `test/rails/probes/notifierProdPathProbe.ts` and `deferred-items.md` exist.
- Commits on this branch: cfbf73a2, 0a014907, 60da1dae and a8eb455b.
- STATE's "Phase 26 ship gate" has 5 "Deferred follow-up" lines.
- `actuals.tokens` is (1689 diff chars + 17806 SUMMARY chars) / 4. `commits: 3` was measured from the ledger before the SUMMARY commit.

---
*Phase: 26-toolchain-esm*
*Completed: 2026-12-15*
