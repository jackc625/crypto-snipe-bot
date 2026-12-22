# Phase 28: Lint-Zero & Real-Path Test Quality - Context

**Gathered:** 2026-12-21
**Status:** Ready for planning

<domain>
## Phase Boundary

Lint is at zero in `src/`, `test/`, `scripts/` and `dashboard/src/`. Every contract read is typed, and its result is checked while the bot runs. No test fakes the bot's own code, ethers or the Flashbots library, and the 76 open test findings are closed. Property tests, a one-time mutation score and money-path coverage floors exist, and the checks block CI. Trading behavior is unchanged apart from the new check on contract results.

</domain>

<spec_lock>
## Requirements (locked via SPEC.md)

**16 requirements are locked.** See `28-SPEC.md` for full requirements, boundaries, and acceptance criteria.

Downstream agents MUST read `28-SPEC.md` before planning or implementing. Requirements are not duplicated here. This discussion amends the SPEC in five places (AC-9, AC-11, AC-17, AC-22, AC-36); see "Traceability edits this phase makes" below.

**In scope (from SPEC.md):**
- Fixing every lint error in the four lint folders, and the number exception in the lint config.
- Typed reads for all contract calls in `src/`, the run-time check, and its log line and alert.
- `noUncheckedIndexedAccess` in the root and dashboard projects, and the type-coverage floor.
- The lefthook hook, including the existing empty-file check.
- Rewriting or deleting the 83 test files, and extending the mock gate to every suite.
- Closing the 76 test findings, the pruning, and the 11 carried items.
- The property tests, the two Stryker runs, and tests for the breaks nobody noticed.
- New real-path tests wherever a money-path area is under 90% of branches.
- The five blocking CI steps, plus the ROADMAP and REQUIREMENTS edits that record what moved here from Phase 31 (CI-01, CI-02) and from Phase 29 (AUD-TESTI-031 to -034).
- Recording OD-20, OD-23 and OD-24 as decided in `.planning/audit/decisions/`, with the SPEC as the ruling reference, so commits can cite them.
- Operator checkpoints: the old-scripts list, the won't-fix and unreachable-branch lists, and the fork run.

**Out of scope (from SPEC.md):**
- Fixing S2–S4 bugs in the bot that the rewritten tests uncover: Phase 29. Phase 28 keeps the test, marks it as a known bug and registers the finding.
- The open findings outside the test area (bot, dashboard, database, scripts, contracts): Phase 29 (AUDIT-07).
- The dashboard dependency upgrade, hardening and API contract tests, and any dashboard behavior change: Phase 29. Phase 28 only fixes lint and index-access errors in `dashboard/src/`.
- Auditing the other scripts, or changing how signing scripts lock (HYG-03, SCRIPTS-01): Phase 29.
- The relay client: Phase 29. The Flashbots library stays; only tests stop faking it.
- The rest of Phase 31: knip as a blocking gate, supply-chain guards, docs, and the final proof that every gate fails when it should.
- A CI pass mark for the mutation score: TEST-F1, a later milestone.
- Type-aware lint for plain-JS files (`allowJs`): the Phase 26 exception D-10 stays.
- Changing any env key, default, trading threshold or the database schema.
- Coverage floors for `safety/`, `risk/` and other folders: TEST-10 names only the five areas.

</spec_lock>

<decisions>
## Implementation Decisions

### Process (carried forward)
- **D-01 (carried from Phase 25 D-01 / 26 D-01 / 27 D-01):** The wave split and the plan count are the planner's call, bound only by the SPEC's order constraints, D-15's stops and the full gate at the end of each wave. The ROADMAP's four waves are guidance.
- **D-02 (carried from Phase 24 D-120 / 25 D-02 / 26 D-02 / 27 D-02):** No extra machinery beyond the SPEC's test-run economy. Each change runs its own tests, the full gate runs once per wave, and each gate step uses the workflow's one agent. Test tools get no permanent tests of their own; a one-time demonstration is a command whose output goes in the plan SUMMARY. Cutting machinery never cuts scope.

### Contract-result check (operator, 2026-12-21; R3, OD-20)
- **D-03 (raw answer; amends AC-9):** The run-time check looks at the contract's raw answer, not only at the value ethers decoded. Operator's answer: "The raw answer (Recommended)".
  - Why: ethers 6.17.0 cuts an over-range number to its declared size with no error (`node_modules/ethers/lib.esm/abi/coders/number.js`, `decode` calls `mask`). Measured: a `uint8` answer of 274 decodes to 18, and `getReserves` with an all-ones word decodes to the largest uint112. A check after decoding can't meet AC-9's out-of-range case.
  - An oversized number, an address with extra high bytes and a yes/no value other than 0 or 1 are failed reads. 0 and the type's largest value pass.
  - Extra trailing bytes stay accepted, as today.
  - Text answers (`name`, `symbol`) are not range-checked.
  - The requests to the node must stay identical, so the recordings compare equal.
- **D-04 (typed reads):** Result types come from the ABI text through `abitype` 1.3.0, a types-only dev dependency, pinned exactly. Operator's answer: "abitype 1.3.0 exact (Recommended)". Hand-written types and TypeChain (last release October 2023) were rejected. — **Reversibility:** costly — every contract read in `src/` takes its type from it.
  - `abitype` types small integers as `number` by default. Its `Register` setting must map `intType` to `bigint`, because ethers returns a bigint for every integer size.
  - The ABI arrays in `src/infra/abis.ts` need `as const`, and three lines there must write `(` instead of `tuple(`. On a scratch copy with both changes, all 10 ABIs were identical to ethers (`formatJson`), and result types were right under TypeScript 6.0.2 and 7.0.2 for the seven cases tried.
- **D-05 (repeat alerts; AC-11):** One alert when a read turns bad, then none until that read has answered correctly at least once and turns bad again. Operator's answer: "After it recovers and fails again (Recommended)".
  - The key is chain, contract and function. Every bad read is still logged.
  - Pattern: `positionDecimalsAlerted` in `src/exit/positionMemory.ts`.
- **D-06 (which bad answers alert; amends AC-11):** Operator's answer: "Held, buying or shared (Recommended)".
  - Alert when the token is held or is being bought, or when the answer came from a contract every trade uses (router, factory, quoter, honeypot checker).
  - A candidate token that is refused is logged, not alerted. The buy is still refused.
  - The probes for optional functions (`maxWalletAmount`, `maxWallet`, `maxTxAmount` and `maxTransactionAmount` in `hasMaxWalletOrTxLimitsForChain`, and `tradingEnabled` in `checkTokenMetadataForChain`, both in `src/safety/tokenSafety.ts`) keep today's meaning when a token doesn't have the function, and never alert. An empty answer is normal there, so AC-9's "empty answer" rule doesn't turn it into a refusal.

### Rewritten tests (operator, 2026-12-21; R7, R9)
- **D-07 (where they live):** Operator's answer: "Sort by what they need (Recommended)". — **Reversibility:** costly — moving files again changes the paths that findings, recordings and the AC-23 list cite.
  - A test that needs the fake chain moves to `test/realpath/`, where the harness is set up. Pure-logic and database-only tests stay in their folder with the fakes removed; `test/rails/initSetup.ts` already gives each file a fresh temporary database.
  - The AC-23 list records where each file went, so a finding that cites an old path can be followed.
  - This is the test reorganization that Phase 27 D-11 left to Phase 28.
- **D-08 (how much of the bot runs):** A rewritten test calls the module it is named after, with everything below it real. Only tests about wiring (such as `botWiring`, `pauseFlow`, `killswitchCheckpoints`, startup and resume) drive the whole bot from the outside. Operator's answer: "The named module (Recommended)".
- **D-09 (cases already covered):** Operator's answer: "Look first, strict match (Recommended)".
  - Before rewriting a case, look for a real-path test that checks the same result under the same condition. If there is one, delete the case and name that test (AC-26). Running the same lines is not a match.
  - If there is any doubt, rewrite it.
  - The code review checks the list. There is no operator stop for it.
- **D-10 (stand-ins; amends AC-22):** The gate that bans module fakes also fails when a test casts a hand-built object or function to a type from `src/`, ethers or the Flashbots library (for example `as unknown as ChainContext`, or `as unknown as Parameters<typeof fn>[0]` for a bot function). Operator's answer: "CI gate plus review (Recommended)".
  - Passing a plainly wrong value, such as `undefined`, to prove that a guard refuses it stays allowed.
  - Code review still looks for what the gate can't see.
  - Unit and integration tests hold about 370 such casts today, 313 of them of the `Parameters<…>` form.

### Guards that lint calls unnecessary (operator, 2026-12-21; R1, OD-4, NAC-2)
- **D-11 (real checks stay):** Every safety check stays and does exactly what it does today. The code around it tells TypeScript the truth: the value can be missing, or it can change while waiting. Operator's answer: "Keep check, fix types (Recommended)".
  - A parameter's type is not widened to get there, because callers must still be refused a wrong type at compile time. The check goes through a small function that takes `unknown`, or reads a changing value through a function call.
  - A config exception is used only where that can't work, and it names the rule, the file and the guard (AC-2). Inline config is off in `src/`, so an exception turns the rule off for a whole file.
- **D-12 (dead fallbacks):** A fallback for a value that is always set (`ctx.chain.blockTimeMs ?? 12_000`, `ctx.chain.confirmDepth ?? 3`) is removed only when the plan names the single place that always sets the value. Without that proof it stays and falls under D-11. Operator's answer: "Remove when proven dead (Recommended)".
  - Every removal is listed with its proof in the plan SUMMARY and checked in code review. There is no operator stop for it.

### Commit hook and tools (operator, 2026-12-21; R5, R6, R10, R11, R16)
- **D-13 (versions):** Exactly these are installed, with no stop. A different version needs a new approval (same rule as Phase 26 D-18 and 27 D-07). Operator's answer: "Newest set", over Claude's recommendation of fast-check 4.11.1 and Stryker 10.1.1.
  - lefthook 2.3.3, type-coverage 2.31.3, fast-check 5.0.1, `@stryker-mutator/core` and `@stryker-mutator/vitest-runner` 10.2.0, and `abitype` 1.3.0 (D-04).
  - `cross-spawn` 7.1.2 in the lockfile. It is inside eslint 10.17.0's range (`^7.0.6`) and clears the critical advisories (AC-45).
  - fast-check 5.0.0 came out on 2026-12-16 with about 40 breaking changes, so most examples show the old interface. Work from its migration guide (canonical refs).
- **D-14 (Stryker's home):** Stryker is not added to `package.json`. It runs in a temporary copy of the repository built from git-tracked files only, so `.env` and `data/` can't be in it (AC-34). Its settings and results are saved in the phase folder so the run can be repeated. Operator's answer: "In a temporary copy (Recommended)".
- **D-15 (operator stops):** Operator's answer: "Scripts first, rest at end (Recommended)".
  1. The old-scripts list (R14, AC-39) at the very start, before any of those files is cleaned. They hold 875 of the 2,003 `scripts/` lint errors.
  2. The won't-fix list (AC-25) and the unreachable-branch list (AC-37) together near the end, once coverage is measured on the rewritten tests.
  3. The fork run on the final code (AC-43).
  - Only an S0 or S1 interrupts in between.
- **D-16 (half-staged files; amends AC-17):** lefthook's own handling is accepted: for a file with only some edits staged, it sets the unstaged edits aside while the checks run and puts them back. AC-17 is read as "nothing is changed once the hook ends". Operator's answer: "Yes, accept it (Recommended)".
  - Tested on 2.3.3 in a scratch repository: only the half-staged file is touched, other unstaged edits are left alone, and everything is restored when the hook refuses the commit. No setting turns it off.

### Generated inputs, floors and CI (operator, 2026-12-21; R10, R12, R13)
- **D-17 (seeds):** CI uses a fixed seed (AC-31). Every local run, wave gates included, uses a fresh one. A failure prints the seed and the smallest failing input, and that input becomes a permanent test. Operator's answer: "Fresh inputs locally (Recommended)".
  - A failure on a fresh input is a finding under D-STOP-THE-LINE and NAC-7, never re-run until it passes.
- **D-18 (floors; amends AC-36, and AC-15 for the stored number):** Branch-coverage floors are the measured number rounded down to a whole percent. Type-coverage floors are rounded down to a tenth. Neither goes below the SPEC's 90 and 99, and the 90 and 99 themselves are compared unrounded. Operator's answer: "Rounded down (Recommended)".
- **D-19 (CI layout):** One CI job. The tests run once, in order, with coverage on, and the floors step judges that run. Operator's answer: "One job (Recommended)".
  - Estimate: about 27 minutes, up from 14, with a cap of 45. If a CI run passes 35 minutes, splitting goes back to the operator.
  - A second real-path run in CI is not possible as the job stands: `check:recordings-compared -- --sole-run` expects exactly one on the machine.

### Rulings after research (operator, 2026-12-21, at /gsd-plan-phase 28)
- **D-20 (dashboard render tests; AUD-TESTU-022, R9, amends D-13's package list):** The three dashboard source-text tests (`test/unit/dashboard/pauseBanner.test.ts`, `test/unit/dashboard/anti-rug/displayComponents.test.ts`, `test/unit/dashboard/anti-rug/interactiveComponents.test.ts`) are replaced by tests that render the components, including typing into the "Type RESET to confirm" box. Operator's answer: "Add the packages (Recommended)". — **Reversibility:** cheap.
  - Test-only dev dependencies, pinned exactly: jsdom 31.3.0, `@testing-library/react` 16.3.3, `@testing-library/dom` 10.4.2, `@testing-library/user-event` 14.6.15. A different version needs a new approval (D-13 rule).
  - The dashboard code itself does not change (SPEC out of scope); `sourceTextGate.test.ts`'s allow-list entries for the three files go when the files no longer read source text.
- **D-21 (register closure path; AC-24, AC-25):** The register tool gains Phase 28 as a closing phase (`CLOSURE_RECORD_PHASES` in `.planning/audit/tools/lib.ts`) and a new "operator won't-fix" outcome, with a short PROTOCOL.md entry, as Phase 27's D-49 did. Operator's answer: "Phase 28 + won't-fix (Recommended)".
  - Nothing is closed as won't-fix before the operator answers the won't-fix list (D-15 stop 2, AC-25). The 26 findings whose recommendation is "none; the edit stands" (AUD-TESTQ-006 to -029 and similar) go on that list.
- **Informational:** `scripts/revert-proof.ts` is imported by the register checker (`.planning/audit/tools/check.ts:160`, `d120.ts:28`) and by `test/realpath/triage/AUD-SCRIPTS-011.test.ts`; its fate is decided on the old-scripts list at D-15 stop 1, not here.

### Card rulings (planner, 2026-12-21, from 28-SPEC.md)
The SPEC interview (28-SPEC.md Interview Log round 2) ruled OD-20, OD-23 and OD-24. The SPEC has no ruling paragraph of its own, so these paragraphs quote its rows verbatim and name 28-SPEC.md as the source. Plan 28-01 records each as a decision card through `set-ruling.ts`, so a `behavior:` commit that cites OD-20 finds it decided in its own tree.
- **D-22 (OD-20; operator, 2026-12-21, SPEC interview round 2):** OD-20 is ruled **typed-checked**: typed bindings, and a bad result counts as a failed read. Source: 28-SPEC.md, verbatim:
  - R3 heading: "**Typed contract reads with a run-time check (QUAL-03; OD-20 ruled: typed bindings, a bad result counts as a failed read)**".
  - Interview Log round 2, "What does the bot do when a contract result fails the run-time check? (OD-20)": "The same as a failed read, plus a log line and an alert".
  - Every contract read has a typed result. A result of the wrong type, or outside what the contract's own type allows, takes the path a failed network call takes at that spot today: a buy is refused, and a sell uses its existing retry and fallback steps. It is also logged and alerted.
  - D-03 to D-06 are the implementation: the check reads the raw answer (D-03), types come from the ABI text through `abitype` (D-04), one alert per bad read until it recovers (D-05), and only held, buying or shared reads alert (D-06).
  - The change lands in `behavior:` commits citing OD-20 (AC-41).
- **D-23 (OD-23; operator, 2026-12-21, SPEC interview round 2):** OD-23 is ruled **strict-floors**. Source: 28-SPEC.md, verbatim:
  - Interview Log round 2, "Is there a minimum before the coverage floors are locked in? (OD-23)": "90% of branches per area; unreachable branches approved by the operator".
  - R4 heading: "**`noUncheckedIndexedAccess` (QUAL-07; part of OD-23)**": the compiler treats an array or map lookup as possibly missing, in the root and dashboard projects.
  - R5 heading: "**Type coverage (QUAL-06; part of OD-23)**": at least 99% of identifiers have a real type, not `any`, in each of `src/`, `test/`, `scripts/` and `dashboard/src/`.
  - R12 heading: "**Money-path coverage floors (TEST-10; part of OD-23)**": each money-path area has at least 90% branch coverage, held by a CI floor.
  - The strictness target itself was ruled in Phase 26 (D-03). D-18 sets how the measured floors are stored.
- **D-24 (OD-24; operator, 2026-12-21, SPEC interview round 2):** OD-24 is ruled **calc-modules-once**. Source: 28-SPEC.md, verbatim:
  - Interview Log round 2, "What happens with breaks Stryker finds that no test notices? (OD-24)": "Fix the gaps once over the calculation modules, then one final run; nothing in CI".
  - R11 heading: "**Mutation score, once (TEST-09; OD-24 ruled: calculation modules, close the gaps once)**". The six modules of R11: `submission/minOut.ts`, `submission/mev/gasMath.ts`, `infra/amounts.ts`, `exit/strategyMath.ts`, `exit/sellFloor.ts`, `risk/affordability.ts`.
  - D-14 sets where Stryker runs: a temporary copy built from git-tracked files, not `package.json`.

### Stop 2 ruling (operator, 2026-12-22)
- **D-25 (operator, 2026-12-22, D-15 stop 2):** The won't-fix list and the unreachable-branch list are answered. Questions, option texts and row numbers: `28-STOP2-LISTS.md`, "Operator's answer".
  - List 1 (AUD-TESTQ-005 to -029 and the 3 unused honeypot sample files): "Close all 28 (Recommended)". The 25 findings are closed as won't-fix; the 3 files stay in the repo, unused.
  - List 2 (418 branch arms): "Approve 396, test 22 (Recommended)". The 22 are 12 arms for a failed rug-watcher block listener and 10 wallet-lock guards; plan 28-53 writes tests for them. One of the 22 (`confirmGate.ts` `installFailed`, row 136) was approved in Phase 27; this answer replaces that approval.
  - IN-95: "Keep the names (Recommended)".
  - The four open findings no plan closed: "Fix 3, close 1 (Recommended)". Plan 28-54 fixes AUD-ROOT-002, AUD-REAUDIT-003 and AUD-REAUDIT-004; AUD-SECRET-002 is closed as won't-fix.

### Claude's Discretion
- The shape of the typed-read helper and the check. One tested option: a subclass of ethers' `Interface` that overrides `decodeFunctionResult` and compares the raw bytes with the re-encoded result. `Interface.from` keeps the instance, and the requests were identical on a stub runner. Not tested: `staticCall`, lists and the honeypot checker's nested results.
- How the check learns that a token is held or being bought (D-06), without a new import that the approved dependency matrix forbids.
- How `x!` is replaced in tests (1,379 places), for example by a helper that throws with the name of what is missing. No cast that only silences a checker (NAC-3).
- How the ban is held while files are still being converted, for example a list in the gate that can only shrink and is empty at the end.
- How coverage from the three suites is combined in the one job, and the format of the stored floors.
- **Type-coverage mode (set by Claude, not put to the operator):** `--strict`, as `.planning/research/STACK.md` proposed. It also counts `any` inside another type, such as `Promise<any>`. Measured 2026-12-21: the root project is 98.12% strict and 99.22% not strict; the dashboard is 99.24% strict.
- **Bypassing the hook (stated to the operator, not ruled):** agents never commit with `--no-verify`. The operator may.

### Traceability edits this phase makes
- `28-SPEC.md`, as dated notes: AC-9 (D-03, and D-06 for optional functions), AC-11 (D-05, D-06), AC-15 and AC-36 (D-18), AC-17 (D-16), AC-22 (D-10); and the "Unverified" Stryker line in Constraints (see code insights).
- Decision cards OD-20, OD-23 and OD-24, as the SPEC requires. OD-20's card carries D-03 to D-06.
- ROADMAP and REQUIREMENTS: the moves the SPEC lists from Phases 29 and 31.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Phase scope and locked requirements
- `.planning/phases/28-lint-zero-real-path-test-quality/28-SPEC.md` — Locked requirements; MUST read before planning. Background measured on `main` at 5d46fb62.
- `.planning/ROADMAP.md` §Phase 28 — goal, success criteria, conventions and the research flag.
- `.planning/ROADMAP.md` §Operator Decision Index — OD-4, OD-5, OD-20, OD-23, OD-24.
- `.planning/REQUIREMENTS.md` — QUAL-01/02/03/06/07, TOOL-08, TEST-06..10, CI-01, CI-02.

### Prior decisions
- `.planning/phases/26-toolchain-esm/26-CONTEXT.md` — D-03 and D-05 (lint preset), D-09 and D-10 (lint exceptions), D-12 (fix a test to its stated intent), D-15 (two compilers), D-16 (one set of ethers typings).
- `.planning/phases/27-domain-restructure-runtime-seams/27-CONTEXT.md` — D-03 (lock tokens and the helper fence), D-08 and D-09 (init and the test setup), D-11 (test layout left to this phase), D-41 and D-42 (`.steps` modules).
- `.planning/phases/27-domain-restructure-runtime-seams/27-PLACEMENT.md` — the approved dependency matrix. A new shared read module needs a place in it.

### Money-path coverage
- `.planning/phases/27-domain-restructure-runtime-seams/27-MONEY-PATH.md` — the 23 pinned functions and their approved unreachable branches.
- `.planning/phases/27-domain-restructure-runtime-seams/27-24-UNREACHABLE.md` — the reason for each; the starting point for AC-37.

### Findings and carried items
- `.planning/audit/AUDIT-FINDINGS.md`, `.planning/audit/findings/` — the 76 test findings (AUD-TESTI, AUD-TESTU, AUD-TESTQ).
- `.planning/audit/decisions/` — where the OD-20, OD-23 and OD-24 cards go.
- `.planning/phases/23-test-safety-net-harness-triage-characterization/deferred-items.md`, `.planning/phases/25-behavior-neutral-cleanup-dependencies/deferred-items.md`, `.planning/phases/26-toolchain-esm/deferred-items.md`, `.planning/phases/27-domain-restructure-runtime-seams/deferred-items.md`, `.planning/WINDOWS.md` entry 2 — the 11 items of R16.

### Research (milestone)
- `.planning/research/PITFALLS.md` — Pitfalls 2 and 3 (promises, `.off()` identity), 6 (`||` to `??`), 7 (type fixes that lie), 8 (load-bearing code), 9 (vacuous tests), 13 (behavior smuggled into cleanup), 15 (coverage's false comfort).
- `.planning/research/STACK.md` — lefthook, type-coverage and the TypeScript 6 alias. Its version numbers are older than D-13's.

### Tools (external)
- fast-check 4 to 5 migration guide: https://fast-check.dev/docs/migration-guide/from-4.x-to-5.x/ (D-13).
- Stryker Vitest runner and its limits: https://stryker-mutator.io/docs/stryker-js/vitest-runner/ (D-14).
- typescript-eslint `no-unnecessary-condition`: https://typescript-eslint.io/rules/no-unnecessary-condition (D-11).
- abitype: https://github.com/wevm/abitype (D-04).

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `test/realpath/harness/` (`world.ts`, `chain.ts`, `capture.ts`, `setup.ts`): the fake chain. `sc.node.setRead(address, signature, handler)` answers a contract read with raw bytes, which is how AC-10 can feed a wrong result.
- `scripts/check-realpath-mocks.ts` and `scripts/check-vi-mock-paths.ts`: the existing TypeScript-parser gates. R7's wider ban and D-10's cast rule extend them.
- `src/infra/escalate.ts` (`escalate`, `contain`, `alertErrorText`): logs with an `op` field and sends an alert without waiting for it. Fits the bad-result alert and the promise sites.
- `src/exit/positionMemory.ts`: alert once, reset on a good read (D-05), and two hand-written range checks on `decimals()`.
- `scripts/check-empty-files.sh`: reads the staged content; becomes a lefthook job.
- `scripts/lint-report.ts`: already counts files per folder and fails on a folder with none (AC-1).

### Established Patterns
- Behavior-neutral commits are proved by equal recordings plus `check:commits`. Only a `behavior:` commit citing a real ID may change a recording. R3's check lands in `behavior:` commits citing OD-20.
- Dev tools are pinned to exact versions. Node 26.15.0 is run by absolute path.
- CI steps carry a comment with their requirement ID and what makes them fail.

### Facts measured on 2026-12-21
- **CI (run 50882475728, main):** unit 1,613 tests in 109 s, integration 285 in 40 s, real-path 1,434 in 551 s, lint 58 s. The `test` job is capped at 45 minutes. The repository is public.
- **Coverage cost:** four real-path files took 12.4 s without and 18.6 s with coverage, about 1.5 times. `npm run test:coverage` covers only unit and integration today, not real-path.
- **Hook cost:** ESLint on 5 files 4.4 s and Prettier 0.3 s. ESLint on all of `src/` took 11 s.
- **`no-unnecessary-condition`:** 99 hits in `src/`. A sample shows three kinds: real checks (`floorFromQuote`, `submitBuyTx`), values that change while waiting (`partialSell.steps.sell.ts:131`, `wsOwner.ts:366`) and fallbacks for values that are always set.
- **`blockTimeMs` and `confirmDepth`:** both are set in `src/chain/registry.ts` (345, 347) for every chain, and about 15 places add a fallback. The 12-second one would be wrong for Arbitrum (250 ms).
- **Stryker:** 10.2.0 ran on Vitest 5.1.2 with a `projects` config in a scratch project (one module, 9 of 9 breaks caught). Not yet shown: that it works with this repository's rails and setup files. Its runner loads every project in the Vitest config and has no project filter, so it needs its own config without the `fork` project, whose global setup starts Hardhat.
- **type-coverage** brings in `minimatch` 10.2.6, which has a moderate advisory. `npm audit fix` cleared it in a scratch install by choosing 6.2.3.
- **lefthook and `core.hooksPath`:** `lefthook install` succeeded in a scratch repository with `core.hooksPath` set to its own `.git/hooks`, as in this clone. Whether `npm ci` runs lefthook's install script here (AC-19) is not yet checked.
- **`decimals = 18` in `snipeV2.steps.ts:128` and `snipeV3.steps.ts:188`:** the fallback when the metadata read fails. In V2 it goes only into the new-token alert text; V3's alert has no decimals field. The planner confirms it feeds no calculation (AC-13).

### Order forced by the facts
- The old-scripts answer (D-15) comes before the `scripts/` lint work.
- `no-unnecessary-condition` is cleaned last in a file. Typed reads and `noUncheckedIndexedAccess` change which checks count as unnecessary, so a check removed too early could turn out to be needed.
- The lefthook lint job goes live only when lint is at zero. Before that, it would refuse any commit that touches a file not yet clean.
- Coverage floors are measured after the test rewrite (R12).

### Integration Points
- `eslint.config.mjs`: the number exception and any D-11 exceptions.
- `vitest.config.ts`: the floors per area (`src/execution/`, `src/exit/`, `src/anti-rug/`, `src/infra/concurrency/`, `src/submission/`) in place of the global 70%.
- `.github/workflows/test.yml`: five blocking steps in the one job.
- The 70 `new Contract(...)` places in 36 `src/` files.

</code_context>

<specifics>
## Specific Ideas

- An alert should mean something: junk tokens the bot was going to refuse anyway don't send one (D-06).
- Fixing lint must never make the code claim something untrue, whether that is a value that "might be missing" when it can't be, or a check that is "unnecessary" when it isn't (D-11, D-12).
- The operator chose the newest tool versions over the longer-proven ones (D-13).

</specifics>

<deferred>
## Deferred Ideas

- Splitting the real-path tests over parallel CI jobs, if a run passes 35 minutes (D-19).

No new capabilities came up; the discussion stayed within phase scope.

</deferred>

---

*Phase: 28-lint-zero-real-path-test-quality*
*Context gathered: 2026-12-21*
