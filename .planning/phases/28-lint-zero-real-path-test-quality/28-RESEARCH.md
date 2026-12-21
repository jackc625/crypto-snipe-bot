# Phase 28: Lint-Zero & Real-Path Test Quality - Research

**Researched:** 2026-12-21
**Domain:** TypeScript lint and type strictness, ethers 6 contract-result checking, Vitest 5 test architecture (real-path rewrite, coverage, property tests, mutation testing), git hooks
**Confidence:** HIGH for everything marked verified (each was measured on a scratch copy built from git-tracked files at `db9bffe1`); MEDIUM where marked.

All spikes ran in `C:/Users/jackc/AppData/Local/Temp/claude/s/169495964325/scratchpad/research28` on Node 26.15.0. No project file other than this one was changed, no full suite, real-path project run, fork run or `check.ts --stage` was run, and nothing touched `.env`, `data/` or a network node.

Tags: **[V: …]** verified this session (the command or file:line follows), **[C: …]** read in official docs, **[A]** assumed or not settled.

## Summary

Every open question has a working answer. Three findings change what the planner may assume:

1. **The raw-answer check works as a subclass of ethers' `Interface`, but it needs two overrides, not one.** `decodeFunctionResult` covers every `Contract` read, `.staticCall` included. The honeypot checker never decodes a function result: it reads a revert through `iface.parseError()`, which needs its own override. The L1-fee read in `gasMath.ts` calls `decodeFunctionResult` on a bare `Interface`, outside the 70 `new Contract(...)` sites. With the check patched into ethers, 7 real-path files (66 cases) passed with no refusal and unchanged recordings. One scenario file alone made 509 decodes. **[V]**
2. **abitype needs `addressType: string` in its `Register` as well as `intType`/`bigIntType`, and the argument types need widening to accept `number`.** Without these, every call that passes a `string` address or a `number` fee tier fails to compile. **[V: tsc7 and tsc6 on a scratch file]**
3. **`scripts/revert-proof.ts` cannot just be deleted.** `.planning/audit/tools/check.ts:160` and `d120.ts:28` import from it, and the register checker would break. **[V: grep]**

Stryker 10.2.0 runs on this repository's rails, with its own Vitest config, in a throwaway clone (`inPlace: true`). Scores were measured for all six modules. lefthook 2.3.3 installs itself during `npm ci` even with `core.hooksPath` set. It renames the hand-installed hook to `pre-commit.old`, which never runs again, and it works from Git Bash and from PowerShell on the default Node 24. Coverage from separate suite steps merges through Vitest's blob reporter. type-coverage gives per-folder, unrounded numbers through `--ignore-files` and fails on an empty folder.

**Primary recommendation:** do the typed reads and the checked `Interface` first. They remove 114 of the 247 `src/` index-access errors and change which `no-unnecessary-condition` hits are real. Then fix lint per folder, turn on `noUncheckedIndexedAccess` in its own commit, rewrite the fakes, and finish with the gates and floors.

## Answers to the open questions (short form)

| # | Question | Answer | Status |
|---|---|---|---|
| 1 | `Interface` subclass for the raw-answer check | Works for `Contract` reads, `.staticCall`, lists and tuples. Requests are byte-identical. Honeypot results need a `parseError` override. Details in Pattern 1 | V |
| 2 | Where the 70 reads live and their failure paths; module placement; held/buying signal | Table A. `src/infra/contractRead.ts`, allowed by the matrix row infra → infra/config/chain-types. Each call site passes its role, so no runtime lookup and no new import | V (code read) |
| 3 | Stryker on the rails | Works. Config in Pattern 5. 7 s (minOut) to 455 s (sellFloor) per module with 6 workers, about 23 min for all six. Scores in Table F | V |
| 4 | fast-check 5.0.1 | `await fc.assert(fc.property(...), { seed })`. Failure output shows the seed, path and shrunk counterexample. `fc.scheduler()` drives the real `withNonceLock` in a unit file | V |
| 5 | lefthook 2.3.3 | `npm ci` runs its postinstall, which installs the hook and renames the old one to `pre-commit.old`. Config in Pattern 6; AC-16 and AC-18 shown | V |
| 6 | Coverage in one CI job | Each suite step writes a blob; the floors step merges them (`vitest --merge-reports --coverage`) and judges with its own script | V |
| 7 | type-coverage per folder | `--ignore-files` for the other folders, `dashboard/**`, `.planning/**` and `vitest.config.ts`. Today: src 98.94%, test 98.18%, scripts 97.30% | V |
| 8 | `noUncheckedIndexedAccess` order and money-path sites | Typed reads first, then fix, then flip, then `no-unnecessary-condition`. The remaining `src/` money-path sites are in Table D | V |
| 9 | Sizing tables | Tables A to H | V |
| 10 | Extending the mock gates | Generalize `checkRealpathMocks` to four suites. Fix the `typeof vi.fn` false positive (192 lines). The cast rule needs the type checker. Use a list in the gate that can only shrink | V (prototype run) |

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions
(Copied from `28-CONTEXT.md`, section "Implementation Decisions".)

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

### Claude's Discretion
- The shape of the typed-read helper and the check. One tested option: a subclass of ethers' `Interface` that overrides `decodeFunctionResult` and compares the raw bytes with the re-encoded result. `Interface.from` keeps the instance, and the requests were identical on a stub runner. Not tested: `staticCall`, lists and the honeypot checker's nested results.
- How the check learns that a token is held or being bought (D-06), without a new import that the approved dependency matrix forbids.
- How `x!` is replaced in tests (1,379 places), for example by a helper that throws with the name of what is missing. No cast that only silences a checker (NAC-3).
- How the ban is held while files are still being converted, for example a list in the gate that can only shrink and is empty at the end.
- How coverage from the three suites is combined in the one job, and the format of the stored floors.
- **Type-coverage mode (set by Claude, not put to the operator):** `--strict`, as `.planning/research/STACK.md` proposed. It also counts `any` inside another type, such as `Promise<any>`. Measured 2026-12-21: the root project is 98.12% strict and 99.22% not strict; the dashboard is 99.24% strict.
- **Bypassing the hook (stated to the operator, not ruled):** agents never commit with `--no-verify`. The operator may.

### Deferred Ideas (OUT OF SCOPE)
- Splitting the real-path tests over parallel CI jobs, if a run passes 35 minutes (D-19).

No new capabilities came up; the discussion stayed within phase scope.

### Out of scope (from SPEC.md, carried by CONTEXT `<spec_lock>`)
Fixing S2–S4 bot bugs the rewritten tests uncover (Phase 29; Phase 28 keeps a known-bug test and registers the finding); findings outside the test area (Phase 29, AUDIT-07); dashboard dependency upgrade, hardening, API contract tests and any dashboard behavior change (Phase 29; Phase 28 only fixes lint and index-access errors in `dashboard/src/`); other scripts and signing-script locking (HYG-03, SCRIPTS-01: Phase 29); the relay client (Phase 29); the rest of Phase 31; a CI pass mark for mutation score (TEST-F1); type-aware lint for plain-JS files (Phase 26 D-10 stays); any env key, default, threshold or schema change; coverage floors outside the five areas.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research support |
|----|-------------|------------------|
| QUAL-01 | Zero lint errors and warnings under `strictTypeChecked`, no inline disables in `src/` | Table C (counts by area, auto-fixable share, effect of the number exception); Pitfalls 1, 2 and 6 |
| QUAL-02 | No floating or misused promises; each site classified | Table E (all 75 sites; the 18 in `src/` by file:line, with their shape); Pitfall 3 |
| QUAL-03 | Typed contract reads with a run-time check (OD-20) | Patterns 1 and 2; Table A (every read site, its failure path today, its D-06 role); the abitype `Register` finding |
| QUAL-06 | Type coverage of at least 99%, enforced as a ratchet | Pattern 4 (exact command, today's numbers, the empty-folder failure) |
| QUAL-07 | `noUncheckedIndexedAccess` in its own commit | Table D (order; the `src/` money-path sites left after the typed reads) |
| TOOL-08 | lefthook pre-commit hook for format and lint | Pattern 6 (config, AC-16 and AC-18 shown, `npm ci` install, Git Bash and PowerShell) |
| TEST-06 | Fakes banned in every suite, CI guard | Table B (the 81 faking files + 2 gate self-tests); Pattern 7 (gate extension, cast rule, shrinking list) |
| TEST-07 | Pruning of dead, duplicate and source-text tests | Table G (findings that name what to delete); `sourceTextGate` ALLOW_LIST (3 dashboard files) |
| TEST-08 | fast-check property tests for six rules | Pattern 3 (fast-check 5 interface, seeds, failure output, real-lock interleavings) |
| TEST-09 | Stryker baseline for six modules (OD-24) | Pattern 5; Table F (time, scores and test files per module) |
| TEST-10 | Coverage floors per money-path area | Pattern 4b (blob merge in one job, floors script, unreachable-branch keys); today's partial numbers |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

The repository has no `CLAUDE.md` and no project skills **[V: `ls`, prompt]**. The binding constraints are the SPEC conventions and the operator's standing rules: D-STOP-THE-LINE, D-NONCE-AUTHORITY-ALL, D-TEST-BOTH, D-ALERTS, D-FORK-REHEARSAL, D-ROLLBACK; Node 26.15.0 by absolute path, never `nvm use`; one-line operator commands; the test-run economy (per commit: own tests, type check, lint on changed files; per wave: one full run with recordings compared); each gate step uses one agent; no extra gates, revert proofs, mutation checks beyond R11, or permanent self-tests for tooling.

## Architectural Responsibility Map

| Capability | Primary tier | Secondary tier | Rationale |
|---|---|---|---|
| Typed contract read + raw-answer check + log/alert | `src/infra/` (new `contractRead.ts`) | every caller domain passes its D-06 role | Matrix row infra → infra, config, chain (types only). Every domain that reads a contract may import infra [V: `.dependency-cruiser.cjs` MATRIX] |
| ABI text (`as const`) and the abitype `Register` | `src/infra/abis.ts`, `src/safety/honeypot/abi.ts` | a `.d.ts` or the infra module holds `declare module 'abitype'` | types only |
| Index-access guards on money values | the domain that owns the value (exit, execution, submission, safety) | — | AC-13: refuse or fail the read in place, never default |
| Fake ban + stand-in cast rule | `scripts/` gate (extends `check-realpath-mocks.ts`) | CI step | existing AST gate pattern |
| Coverage floors + unreachable list | `scripts/` floors script + stored floors JSON | CI step after the merged report | judges one merged run (D-19) |
| Type-coverage floors | `scripts/` wrapper or `package.json` script + stored floors | CI step | per folder (AC-14) |
| Pre-commit hook | `lefthook.yml` (repository root) | `scripts/check-empty-files.sh` (kept) | TOOL-08 |
| Mutation run | throwaway clone (D-14) | `stryker/` config and results copied into the phase folder | nothing in `package.json` |

## Standard Stack

### Core (all pinned exactly; D-13)

| Library | Version | Purpose | Verified |
|---|---|---|---|
| abitype | 1.3.0 | result and argument types from ABI text | installed in scratch; types compile under tsc7 7.0.2 and tsc6 6.0.2 [V] |
| type-coverage | 2.31.3 | per-folder `any` count | runs on the TS6 alias (`type-coverage-core` peer range `2 \|\| … \|\| 6 \|\| 7`) [V: node_modules/type-coverage-core/package.json:20] |
| lefthook | 2.3.3 | pre-commit hook | postinstall runs `lefthook install` unless `CI` is set [V: node_modules/lefthook/postinstall.js] |
| fast-check | 5.0.1 | property tests | ESM only, needs Node ≥ 22.12 and TS ≥ 5.8 [C: fast-check.dev migration guide] |
| @stryker-mutator/core, @stryker-mutator/vitest-runner | 10.2.0 | mutation run (throwaway clone only) | ran on Vitest 5.1.2 [V] |
| cross-spawn | 7.1.2 (lockfile only) | clears AC-45 | D-13; not re-measured here |

**Installation (root `package.json`, Stryker excluded):**
```bash
npm install --save-dev --save-exact abitype@1.3.0 type-coverage@2.31.3 lefthook@2.3.3 fast-check@5.0.1
```
CONTEXT notes that type-coverage brings in `minimatch` 10.2.6 with a moderate advisory, which `npm audit fix` cleared in a scratch install. Re-check `npm audit` and `npm audit --omit=dev` after the install (AC-45).

**npm 11.21.3 install-script warning [V: `npm ci` log in scratch]:** npm lists `lefthook@2.3.3 (postinstall)` under "install scripts not yet covered by allowScripts" but still ran it, so the hook was installed. If a later npm blocks unlisted scripts, `npx lefthook install` is AC-19's "one documented command". Name it in the README or runbook either way.

### Package Legitimacy Audit

| Package | Registry | Source repo | Verdict | Disposition |
|---|---|---|---|---|
| abitype | npm | github.com/wevm/abitype | OK (operator-approved D-04; installs and type-checks) | Approved |
| type-coverage | npm | github.com/plantain-00/type-coverage | OK (operator-approved D-13) | Approved |
| lefthook | npm | github.com/evilmartians/lefthook (from its package.json) | OK; has a `postinstall` that runs only its own binary [V: postinstall.js] | Approved |
| fast-check | npm | github.com/dubzzz/fast-check | OK (operator-approved) | Approved |
| @stryker-mutator/core, vitest-runner | npm | github.com/stryker-mutator/stryker-js | OK; never added to `package.json` | Approved (throwaway clone only) |

The `gsd-tools package-legitimacy` seam was not run. Every package was named by the operator in D-13 and installed cleanly in scratch. **Packages removed:** none. **Flagged:** none.

## Architecture Patterns

### System flow of a checked read

```
call site (domain code: exit/, execution/, safety/, anti-rug/, ...)
   │  readContract(ctx, { address, abi, fn, args, runner, role })      role ∈ held | buying | shared | candidate | optional
   ▼
src/infra/contractRead.ts
   │  Contract(address, CheckedInterface(abi), runner).getFunction(fn).staticCall(...args)
   │        └─ same eth_call bytes as today (request unchanged)
   ▼
ethers ─► node ─► raw answer bytes
   │
   ▼
CheckedInterface.decodeFunctionResult(fragment, data)
   │  super.decode (ethers rules: empty / short / not a multiple of 32 → BAD_DATA, as today)
   │  re-encode the decoded values; the raw answer must START WITH the re-encoding
   │     (extra trailing words accepted; string/bytes outputs skipped)
   │  mismatch or deferred decode error → throw ContractResultError (code 'BAD_DATA')
   ▼
readContract catch:
   ├─ ContractResultError or an empty answer, role ≠ optional → log {op, chain, address, fn, role}
   │     role ∈ held | buying | shared → alert once per chain:address:fn until a good answer (D-05)
   │     role = candidate → log only (D-06)
   └─ rethrow the SAME error → caller's existing catch = the failed-read path today
```

### Recommended layout (new and changed files only)
```
src/infra/contractRead.ts      # CheckedInterface, readContract, alert-once state, _reset…ForTesting
src/infra/abis.ts              # `as const`, `tuple(` → `(`; declare module 'abitype' Register (or a sibling .d.ts)
src/safety/honeypot/abi.ts     # already `as const`; its Interface becomes CheckedInterface (parseError override)
scripts/check-fakes.ts         # or check-realpath-mocks.ts generalized (Pattern 7)
scripts/check-coverage-floors.ts + a floors JSON  (Pattern 4b)
scripts/check-type-coverage.ts + a floors JSON    (Pattern 4)
lefthook.yml                   # Pattern 6
.planning/phases/28-…/stryker/ # Stryker config, run script, reports (D-14)
```

### Pattern 1: The checked Interface (D-03) [V: spike-iface.mjs on ethers 6.17.0]

```ts
// Source: spike in scratch (ethers 6.17.0 lib.esm/abi/interface.js:755-776, contract.js:234-249, 545)
import { AbiCoder, Interface, dataSlice, getBytes, type InterfaceAbi, type ParamType, type Result } from 'ethers';

const coder = AbiCoder.defaultAbiCoder();
export class ContractResultError extends Error { readonly code = 'BAD_DATA'; /* fn, raw (hex), why */ }

function checkRaw(outputs: readonly ParamType[], raw: Uint8Array, decoded: Result, fn: string): void {
    if (outputs.some((o) => o.baseType === 'string' || o.baseType === 'bytes')) return;  // D-03: text not range-checked
    let again: Uint8Array;
    try {
        again = getBytes(coder.encode(outputs, decoded.toArray(true)));   // toArray(true) throws on a deferred decode error
    } catch (e) { throw new ContractResultError(/* fn, 'undecodable', e */); }
    if (raw.length < again.length || !again.every((b, i) => b === raw[i])) throw new ContractResultError(/* fn, 'outside the declared type' */);
}

export class CheckedInterface extends Interface {
    override decodeFunctionResult(fragment: Parameters<Interface['decodeFunctionResult']>[0], data: Parameters<Interface['decodeFunctionResult']>[1]): Result {
        const f = typeof fragment === 'string' ? this.getFunction(fragment) : fragment;   // null check for the type checker
        const r = super.decodeFunctionResult(fragment, data);
        checkRaw(f.outputs, getBytes(data), r, f.name);
        return r;
    }
    override parseError(data: Parameters<Interface['parseError']>[0]) {      // the honeypot checker's results are reverts
        const p = super.parseError(data);
        if (p) checkRaw(p.fragment.inputs, getBytes(dataSlice(data, 4)), p.args, p.name);
        return p;
    }
}
```

`new Contract(addr, new CheckedInterface(abi), runner)` keeps the instance, because `Interface.from` returns an `Interface` it is given unchanged [V: interface.js:1080-1084, contract.js:545]. `contract.connect()` passes `this.interface` on [V: contract.js:652].

**Behavior table (plain ethers vs. checked) [V: spike output]:**

| Answer | Plain ethers 6.17.0 | Checked |
|---|---|---|
| `uint8` 255 / 0 / `uint256` max | value | value (AC-9 limits pass) |
| `uint8` 274 | **18** (masked) | BAD_DATA |
| `getReserves` all-ones word | largest uint112 | BAD_DATA |
| `quoteExactInputSingle.staticCall`, `uint160` field over range | field 0 | BAD_DATA |
| `int24` tick written as `0xffff9c` (not sign-extended) | -100 | BAD_DATA; a correct `-100` passes |
| `bool` 2 / `slot0.unlocked` 3 | true | BAD_DATA |
| address with high bytes set | throws today (deferred error on access) | same (BAD_DATA) |
| extra trailing word | value | value (D-03) |
| 1 trailing byte, 31 bytes, empty `0x`, too short for a tuple or list | BAD_DATA today | same |
| `uint256[]` with 0 / 1 / 2 items | `[]` / `[7]` / `[1,2]` | same. An empty or 1-item list is "missing value" at the use site (`amounts[1]`), caught by `noUncheckedIndexedAccess` (Table D) |
| list with a valid but non-standard offset (64 instead of 32) | value | **BAD_DATA** (no Solidity or Vyper router returns that; recorded so nobody is surprised) |
| `string` (name/symbol), invalid UTF-8, a bytes32-style name | as today (throws on access or decode) | as today; not checked |
| honeypot `RoundtripResult` status 263 (`uint8` over range) | status 7 → **safe** | BAD_DATA → the buy is refused (fail closed) |
| `multicall` `bytes[]` | value | value (skipped: bytes) |

Requests: identical in all 28 stub cases. With the check patched straight into `node_modules/ethers/lib.esm/abi/interface.js` in scratch, 7 real-path files passed (`scenarios/flashbots-v2`, `flashbots-v3`, `otherRoutes`, `characterization/snipeNewPair`, `snipeNewV3Pool`, `publicFallbackV3`, `triage/AUD-EXIT-045`): 66 tests, zero refusals. A probe in the same build saw 509 decodes in `flashbots-v3` alone (`quoteExactInputSingle` 411, `decimals` 24, `balanceOf` 21, …), so the patch was live **[V]**. Every answer in the fake chain is canonical today. AC-10's tests have to feed the bad answers on purpose (`sc.node.setRead`).

**Not covered by `decodeFunctionResult`** [V: grep]:
- `src/safety/honeypot/checkerContract.ts:49,127`: `iface.parseError(revertData)` → the `parseError` override.
- `src/submission/mev/gasMath.ts:236,284`: `L1_FEE_ORACLE_ABI.decodeFunctionResult(...) as unknown as [bigint]`. This is a contract read through `provider.call`, and its cast is banned by AC-8. Make it a `CheckedInterface` and drop the cast.
- `src/safety/honeypot/bytecodeScan.ts:298`: `httpProvider.call` for the beacon implementation (raw `eth_call`, decoded by hand). Decide whether it counts as a "contract read" for AC-8 [A].
- `src/submission/mev/bloxroute.steps.ts:231`, `passthrough.steps.ts:107`: `provider.call` simulations. Their result is discarded (a revert is the signal), so there is nothing to type.

### Pattern 2: Typed reads through abitype (D-04) [V: tsc7 7.0.2 and tsc6 6.0.2 on a scratch file]

```ts
import type { AbiFunction, AbiParametersToPrimitiveTypes, AbiParameterToPrimitiveType, ExtractAbiFunction, ExtractAbiFunctionNames, ParseAbi } from 'abitype';
declare module 'abitype' {
    interface Register { intType: bigint; bigIntType: bigint; addressType: string }   // addressType: see below
}
type Fn<A extends readonly string[], N extends string> = ExtractAbiFunction<ParseAbi<A>, N & ExtractAbiFunctionNames<ParseAbi<A>>>;
type Out<F extends AbiFunction> = F['outputs'] extends readonly [infer O extends F['outputs'][number]]
    ? AbiParameterToPrimitiveType<O>                       // one output: ethers returns the value itself
    : AbiParametersToPrimitiveTypes<F['outputs'], 'outputs'>;   // several: the tuple
type Loose<T> = T extends bigint ? bigint | number : T extends readonly unknown[] | object ? { [K in keyof T]: Loose<T[K]> } : T;
export type ReadResult<A extends readonly string[], N extends string> = Out<Fn<A, N>>;
export type ReadArgs<A extends readonly string[], N extends string> = Loose<AbiParametersToPrimitiveTypes<Fn<A, N>['inputs'], 'inputs'>>;
```

Results checked: `decimals` → `bigint`, `tradingEnabled` → `boolean`, `token0` → `string`, `getReserves` → `[bigint, bigint, bigint]`, quoter staticCall → `[bigint, bigint, bigint, bigint]`, `getAmountsOut` → `readonly bigint[]` (`am[1]` is `bigint | undefined` under `noUncheckedIndexedAccess`). Assigning `decimals` to `number` and passing an unknown function name both fail to compile **[V]**.

- **Without `addressType: string`, every `string` address argument fails** ("Type 'string' is not assignable to type '`0x${string}`'"), and the bot passes plain strings everywhere **[V]**.
- **`Loose<>` is needed** because the bot passes `number` where the ABI says a small int (`fee: feeTier`, `deadline`, `amountOutMin = 0`). ethers encodes `number` and `bigint` to the same bytes, so the request does not change **[V: arguments compile; request identity from Pattern 1]**.
- Result-only typing does not change anything the bot does. `decimals` stays a `bigint` at run time. Today's call sites already do `Number(…)` or compare `bigint` with numbers (`tokenSafety.ts:166` `decimals < 6`, which works because JS compares bigint with number). Typing will flag those comparisons as type errors. Fixing them is a typing edit, but keep each one behavior-identical (D-STOP-THE-LINE) [V: code read].

### Pattern 3: fast-check 5.0.1 under Vitest 5 [V: scratch unit file]

```ts
import * as fc from 'fast-check';            // no default import in v5 [C]
const params = process.env.CI ? { seed: 20261221 } : {};   // D-17: fixed in CI, fresh locally (fast-check picks one)
await fc.assert(fc.property(fc.bigInt({ min: 1n, max: (1n << 256n) - 1n }), fc.integer({ min: 1, max: 9999 }), (q, bps) => { … }), params);
```

- `fc.property` now also takes async predicates, and `fc.assert` always returns a promise, so it must be awaited. The lint rule `no-floating-promises` catches a missing `await` [C].
- On failure Vitest shows `Property failed after 1 tests`, `{ seed: 64028402, path: "0:1:0:…", endOnFailure: true }`, `Counterexample: [12345n]`, `Shrunk 73 time(s)`, plus the predicate's own error as `Caused by:`. With `CI=1` the seed was 20261221 on two runs and gave the same path and counterexample both times [V]. That output is AC-31's "seed and smallest input".
- **Interleavings on the real lock:** `fc.scheduler()` plus `s.schedule(Promise.resolve(), label)` inside op bodies, and `await s.waitFor(Promise.allSettled(runs))`, drove the real `withNonceLock` from `src/infra/concurrency/nonceAuthority.ts` in the unit project. Holders never exceeded 1, every op ran exactly once, and failing ops released the lock. Call `_resetNonceChainsForTesting()` per run [V]. Lane option name is `lane: 'priority' | 'routine'` [V: nonceLockTypes.ts:66-70]. On failure, `s.report()` gives the scheduled order.
- **At most one buy and one sell per `chain:token`:** the claims are synchronous Set operations: `claimBuy`/`buyClaims` in `src/execution/buyState.ts:63-100` and `tryAcquireSellLock` in `src/infra/concurrency/exitManager.ts:91` [V: code read]. A property on them alone runs in milliseconds. A property that drives whole buys through the real-path harness costs about 1 s per run (realpath `buyClaim.test.ts` cases), so keep `numRuns` small there [A: per-case time not measured for a property].
- v5 moves `beforeEach`/`afterEach`/`timeout` to plugins (`fc.beforeEach(fn)`, `fc.timeout(ms)`) [C].

### Pattern 4: type-coverage per folder [V: scratch, 2.31.3 on the TS6 alias]

```bash
node node_modules/type-coverage/bin/type-coverage --strict -p tsconfig.json --json-output \
  --ignore-files vitest.config.ts --ignore-files '.planning/**' --ignore-files 'dashboard/**' \
  --ignore-files 'test/**' --ignore-files 'scripts/**'          # = src/ only; swap the two folder ignores for test/ and scripts/
node node_modules/type-coverage/bin/type-coverage --strict -p dashboard/tsconfig.json --json-output   # dashboard/src
```

| Folder | correct / total | percent (unrounded) | `any` |
|---|---|---|---|
| `src/` | 70,150 / 70,899 | 98.9436 | 749 |
| `test/` | 330,548 / 336,692 | 98.1752 | 6,144 |
| `scripts/` | 69,097 / 71,016 | 97.2978 | 1,919 (1,198 in `triage-report.ts` + `revert-proof.ts`) |
| `dashboard/src/` | 7,721 / 7,780 | 99.24 | 59 |

- Compute the percent from `correctCount / totalCount` yourself. `percent` is rounded to 2 places [V: JSON fields].
- **Empty folder:** ignoring all three folders gives exit 1 and `"error": "No files were measured…"`, `totalCount: 0` [V]. The wrapper must also fail on `totalCount === 0` or a missing `correctCount`.
- **Traps found:** (a) the root program pulls in `dashboard/src/lib/emergencyJob.ts`, because a test imports it, and `.planning/audit/tools/lib.ts` (1,521 identifiers). Without `--ignore-files 'dashboard/**'` and `'.planning/**'`, those leak into whichever folder you measure, and "nothing measured" never triggers [V]. (b) File arguments after `--` with a glob matched nothing on Windows Git Bash, so use `--ignore-files` (minimatch) [V].
- Biggest `any` holders in `src/`: `api/routes/trades.ts` 42, `safety/tokenSafety.ts` 38, `api/routes/chains.ts` 33, `api/routes/controls.steps.ts` 29 [V: `--detail`].

### Pattern 4b: Coverage in one job with per-area floors [V: scratch, Vitest 5.1.2]

```bash
# each suite step (the existing CI steps, with coverage and a blob):
vitest run --project unit --coverage --reporter=default --reporter=blob --outputFile.blob=.vitest-reports/unit.json
vitest run --project integration … --outputFile.blob=.vitest-reports/integration.json
vitest run --project realpath …   --outputFile.blob=.vitest-reports/realpath.json      # recordings-compared runs right after this, unchanged
# floors step:
vitest --merge-reports=.vitest-reports --coverage --coverage.reporter=json --coverage.reportsDirectory=coverage-merged
node scripts/check-coverage-floors.ts coverage-merged/coverage-final.json
```

- Merging two blobs took 2.8 s, and it re-runs no test. The merged branch counts were the union of the two runs, e.g. submission 15 (unit) + 234 (realpath) → 238 (overlap counted once) [V].
- **Move the thresholds out of `vitest.config.ts`** (or set them to 0 on each suite step). Each suite step on its own sees only part of the coverage, and the current global 70% thresholds would fail it. The floors script judges the merged report only.
- The floors script reads `coverage-final.json`, groups files by area prefix (`src/execution/`, `src/exit/`, `src/anti-rug/`, `src/infra/concurrency/`, `src/submission/`), and counts covered arms over total arms per area, unrounded. It fails when an area matches no file (AC-36) or a covered/total is under its stored floor (D-18). Files with no test still count, because `coverage.include: ['src/**/*.ts']` lists them (255 files) [V].
- **Unreachable branches without ignore comments (NAC-3):** keep the operator-approved list as data the floors script subtracts. Each `branchMap` entry has `type`, `loc` and `locations` per arm [V: JSON]. Key each item as `<file>#<enclosing function>#<normalised source text of the branch>#<arm index>`, not by Phase 27's `line:col` ids, which move with every edit. The script fails on an entry that matches no branch or whose arm is covered, so the list cannot go stale. The 27-MONEY-PATH and 27-24-UNREACHABLE lists are `line:col` at fixed commits; translate them once [V: 27-MONEY-PATH.md:106-128].
- Measured partial numbers (one unit file + one realpath file only, not a baseline): anti-rug 952 arms, execution 909, exit 1,454, infra/concurrency 321, submission 1,363 [V]. These totals are the denominators the 90% applies to.
- CI cost: CONTEXT's 1.5x coverage factor gives the D-19 estimate. Blobs were about 4 MB per file run. A full real-path blob was not measured [A].

### Pattern 5: Stryker 10.2.0 in a throwaway clone [V: all six modules run]

```bash
git clone <repo> <tmp>/m1 && cd <tmp>/m1 && npm ci && npm i --no-save -E @stryker-mutator/core@10.2.0 @stryker-mutator/vitest-runner@10.2.0
# plus: npm ci --prefix dashboard (AUD-API-033 imports dashboard/src/lib)
```
`stryker/vitest.config.ts` (its own, no `fork` project; file lists from env so one config serves all six modules):
```ts
const list = (k: string) => (process.env[k] ?? '').split(',').filter(Boolean);
const project = (name: string, include: string[], setup: string) => ({ extends: true as const, test: { name, include, testTimeout: 15000, environment: 'node' as const, mockReset: true,
  setupFiles: ['test/rails/setup.cjs', setup], globalSetup: ['test/rails/ledgerRun.ts'], env: { CSB_RAIL_PROJECT: name } } });
export default defineConfig({ envDir: false, test: { projects: [
  ...(list('CSB_MUT_UNIT').length ? [project('unit', list('CSB_MUT_UNIT'), 'test/rails/initSetup.ts')] : []),
  ...(list('CSB_MUT_REAL').length ? [project('realpath', list('CSB_MUT_REAL'), 'test/realpath/harness/setup.ts')] : []) ] } });
```
`stryker/<module>.json`:
```json
{"testRunner":"vitest","plugins":["@stryker-mutator/vitest-runner"],"vitest":{"configFile":"stryker/vitest.config.ts","related":false},
 "mutate":["src/submission/minOut.ts"],"coverageAnalysis":"perTest","inPlace":true,"concurrency":6,
 "reporters":["clear-text","json"],"jsonReporter":{"fileName":"stryker/minOut.report.json"}}
```
Learned the hard way [V]:
- `ledgerRun.ts` refuses a project with no `name` ("unusable project name").
- Do **not** add `contracts` or `dashboard` to `ignorePatterns`. Real-path tests read `contracts/ignition/deployments/…/HoneypotCheckerModule#HoneypotChecker.json` and `dashboard/src/lib/currencyFigures.ts` (ENOENT in the sandbox).
- The default sandbox copies the whole tree, more than 17k files once other `.stryker-tmp*` folders exist. Two Stryker runs in one folder broke each other (`copyfile .env.example` ENOENT). Use `inPlace: true` in the throwaway clone and run modules one after another.
- `test.name` in the unit project and `CSB_RAIL_PROJECT` per project are needed for the rails' ledger.
- AC-34: the clone has no `.env` and no `data/`, because git tracks neither, and every test runs under `test/rails/setup.cjs` [V: clone listing; vitest config].

### Pattern 6: lefthook 2.3.3 [V: scratch clones]

```yaml
# lefthook.yml — TOOL-08 (AC-16..AC-19): pre-commit checks on staged files only.
glob_matcher: doublestar
pre-commit:
  parallel: true
  jobs:
    - name: empty-files
      run: bash scripts/check-empty-files.sh
    - name: format
      glob: ["src/**/*.ts", "scripts/**/*.{ts,cjs}", "test/**/*.{ts,cjs}", "*.{ts,mjs,cjs}", "dashboard/src/**/*.{ts,tsx,css}"]
      run: node node_modules/prettier/bin/prettier.cjs --check {staged_files}
    - name: lint
      glob: ["src/**/*.ts", "test/**/*.{ts,cjs,mjs,js}", "scripts/**/*.{ts,cjs,mjs,js}", "dashboard/src/**/*.{ts,tsx}"]
      run: node node_modules/eslint/bin/eslint.js --max-warnings=0 --no-warn-ignored {staged_files}
```
The format globs copy `format:check` in `package.json`, and the lint globs copy `eslint.config.mjs`'s `files`. `.prettierignore` still applies, because Prettier reads it. Measured outcomes [V]:

| Commit | Result |
|---|---|
| docs only (`README.md`) | passes; format and lint "no matching files"; 0.9 s (AC-18) |
| unformatted `src/infra/zzBad.ts` | refused; `[warn] src/infra/zzBad.ts` (AC-16) |
| lint error in a staged file | refused; file path + `@typescript-eslint/no-explicit-any` (AC-16); ESLint 4.6 s |
| empty staged file | refused by the empty-file job (AC-18) |
| unformatted root `*.mjs`, `dashboard/src/*.tsx` | refused |
| deletion only | passes |
| from PowerShell, Node v24.18.0 on PATH (the operator's default) | lint refusal works; docs commit passes (AC-19); ESLint 15.9 s on a cold Node 24 run |

- **Install (AC-19):** in a clone with `core.hooksPath` set to its own `.git/hooks` and the hand hook in place, plain `npm ci` ran lefthook's postinstall. It installed lefthook's `pre-commit` and moved the hand hook to `pre-commit.old`, which lefthook does not run (the empty-file job replaces it). A clone without `core.hooksPath` got the same result. CI skips the install because `CI` is set [V: postinstall.js; both clones].
- Without a `lefthook.yml`, the first `npm ci` writes a default one and a `prepare-commit-msg` hook. Commit `lefthook.yml` together with the dependency [V].
- `lefthook validate` → "all good" [V].
- Linting `dashboard/src` files needs `npm ci --prefix dashboard`. Without it, type-aware rules see `any` for React types [A: not run without it].
- Turn the `lint` job on only once lint is at zero (CONTEXT "Order forced by the facts"). Before that, commit `lefthook.yml` with only the format and empty-file jobs.

### Pattern 7: One fake-ban gate for four suites (AC-21, D-10) [V: prototype using the existing exports]

Running today's `checkRealpathMocks` over `test/{unit,integration,fork,helpers,fixtures,rails}` gave 500 `forbidden-mock`, 195 `vi-escape` and 33 `spy-on` violations in 93 files. 81 of those files fake a module (57 unit, 23 integration, 1 fork), and the other 2 of the SPEC's 83 are gate self-tests (`test/unit/realpathMockGate.test.ts`, `test/unit/viMockGate.test.ts`).

What has to change in the gate:
1. **Scope:** roots `test/unit`, `test/integration`, `test/realpath`, `test/fork`, plus what they and every project's `setupFiles` reach (the existing `collectReachedFiles` logic), and the fork project config with `setup-fork.cjs`. It fails on zero files (AC-21).
2. **Type positions:** 192 lines use `typeof vi.fn` (and similar) in a type, which the gate reports as `vi-escape`. In a `TypeQuery`, a `QualifiedName` whose left side is `vi` is not a value use. Skip it [V: grep count 192].
3. **`vi.spyOn`:** AC-21 bans a spy on a bot module, ethers or the Flashbots library. Today's spies outside realpath: `Date.now`, `performance.now`, `globalThis.setInterval`, `axios.post`, `console.error`, `fs.writeSync`, `fsDefault.rmSync`, `http.Server.prototype.listen`, and in `periodicChecks.test.ts` the **bot logger's** `log.debug`, `logger.child`, `owned.warn` [V]. Resolve the spied object's binding to its import, and ban it when that resolves into `src/`, `ethers` or `@flashbots/*`. Allow the logger, since it is on the allowed list. Keep realpath's stricter `process.exit`-only rule unchanged, so nothing is weakened.
4. **`vi.importMock`, `vi.mockObject`, `vi.stubGlobal`:** already covered. Note that `vi.stubGlobal` is banned outright (AC-21).
5. **Cast rule (D-10) needs the type checker.** A `ts.createProgram` over `tsconfig.json` took about 10 s [V]. Flag `as T`, where `T` names (following local type aliases) a declaration in `src/`, `node_modules/ethers/` or `node_modules/@flashbots/`, and the operand after removing `as unknown`/parentheses is an object, array or function literal, a `vi.fn()` call, or a variable initialised with one. Allow `undefined`, `null` and literals (D-10's "plainly wrong value"). **Also flag `as never` on such operands:** 210 sites cast to `never`, 81 of them in `test/realpath/`, which would slip past a rule that only looks at type names [V: prototype counts]. The prototype found about 180 hand-built casts to banned types (via `unknown` or direct) plus the 210 `as never`. CONTEXT's ~370 figure counts by text. Expect the planner's own count to land near the sum.
6. **Shrinking list:** a `PENDING` map in the gate (`file → reason`). An entry fails the gate when its file no longer violates or no longer exists, so a converted file must leave the list. A final-wave criterion requires the map to be empty. The gate cannot tell whether the list has shrunk, so code review checks that no entry is added. No new self-test.
7. Resolving by file path, aliases and the config read stay as in today's gate (AC-21 "another spelling of the same path").

### Anti-Patterns to avoid
- **Checking after decode:** cannot see 274 → 18 (D-03).
- **`decimals = 18` style defaults** for a failed read on a money path (AC-13). The two existing ones (`snipeV2.steps.ts:128`, `snipeV3.steps.ts:188`) feed only alert text [V: code read: `buildV2NewTokenAlert({decimals})`; V3 passes none].
- **`as unknown as [bigint]` on decoded results** (gasMath.ts:284): banned by AC-8.
- **`await` added in an `.on()` handler or a poll loop** to fix a floating promise (AC-6).
- **Vitest coverage thresholds as the floor gate:** cannot subtract approved arms, and its rounding and empty-glob behavior is not the SPEC's [A for the glob behavior; not tested].

## Don't Hand-Roll

| Problem | Don't build | Use instead | Why |
|---|---|---|---|
| ABI result types | hand-written result interfaces | abitype `ParseAbi` + `Register` (D-04) | they drift from the ABI text; abitype was checked equal to ethers' `formatJson` (CONTEXT) |
| Re-encoding for the raw check | a custom word walker | `AbiCoder.encode(outputs, result.toArray(true))` | handles tuples, lists and signed ints; verified on 28 cases |
| Interleaving schedules | `setTimeout` orderings | `fc.scheduler()` | shrinks and prints the failing order (`s.report()`) |
| Coverage merging | custom JSON merge | `vitest --merge-reports` over blobs | verified; same remapping as a single run |
| Staged-file handling | a stash script | lefthook's built-in (D-16) | tested by the operator's scratch run |
| Empty-measurement detection in type-coverage | parsing its text | `--json-output` `totalCount`/`error` | verified fields |

## Common Pitfalls

### Pitfall 1: The number exception does less than it looks
After `restrict-template-expressions` gets `allowNumber: true` (which covers number and bigint), the four folders go from 8,594 to **6,985 errors** (4 warnings unchanged). 256 template errors remain (src 10, test 60, scripts 185, dashboard 1), all of them `any`, unions with `null`/`undefined`, boolean or RegExp [V: ESLint run with the option over all four folders]. Spell out every other `allow*` option as `false`, as D-07 does for `restrict-plus-operands`, because a rule entry replaces the preset's options [V: eslint.config.mjs:37-46 comment].

### Pitfall 2: Auto-fix is small and not always neutral
Only 761 of 6,985 problems have an ESLint fix (`no-confusing-void-expression` 548, `no-unnecessary-type-assertion` 353, and a few more). In `src/`, a `no-confusing-void-expression` fix turns `() => f()` into `() => { f(); }`, which changes an arrow's return value. Run fixes folder by folder and keep them out of `lint:` commits that touch a money path unless recordings compare equal [V: counts; A: on which `src/` sites change a returned promise].

### Pitfall 3: The promise sites are mostly `provider.off()` and `on()` returning promises
In ethers 6, `AbstractProvider.on`, `off` and `removeAllListeners` are `async` [V: abstract-provider.js:1076,1153,1172]. The 11 floating sites in `src/` are `.off('block', handler)` calls (detector 149, registry 193 and 304, rugEvents 110, evaluate 271, 285, 290, 368), `wsOwner.destroy().catch` chains and `Promise.allSettled(...).then` in shutdown (144, 148, 212). The misused ones are `async` handlers passed to `on('block', …)` (evaluate 271/285/290/345/368, confirmGate 146) and `client.addEventHandler(async …)` (telegramListener 187). Fix: `.catch((err) => log…{op})` on the returned promise, with the same handler identity for `on`/`off` (AC-6/AC-7) [V: code read at each line].

### Pitfall 4: `noUncheckedIndexedAccess` errors on contract methods vanish with typed reads
174 of the 2,722 errors are `TS2722 Cannot invoke an object which is possibly 'undefined'` on `contract.fn(...)`, because `Contract`'s index signature becomes `| undefined`. In `src/`, 114 errors are of this kind. Typed reads through `getFunction`/`readContract` remove them all, so do Wave-1 typed reads before counting the rest [V: tsc7 with the flag; grep].

### Pitfall 5: Stryker sandbox and test file choice
See Pattern 5. Also: `perTest` coverage only kills mutants that the chosen test files reach. Real-path triage tests give most of the kills for `gasMath`, `sellFloor` and `amounts`, so list them per module (Table F).

### Pitfall 6: lint and type-coverage on the ten old scripts
875 lint errors (707 after the number exception) and 1,198 of the 1,919 `scripts/` `any`s sit in `triage-report.ts` and `revert-proof.ts` [V]. `revert-proof.ts` is imported by `.planning/audit/tools/check.ts:160` (`validateProofRecord`, `judgeProofRecordFile`, `ProofFacts`) and `d120.ts:28` (`fixesOf`), and by `test/realpath/triage/AUD-SCRIPTS-011.test.ts:25` [V]. Deleting it needs those functions moved first. That is part of the D-15 stop-1 list (Table H).

### Pitfall 7: Register tooling has no Phase 28 closure path
`CLOSURE_RECORD_PHASES = ['25', '27']` and `TRIAGE_OUTCOMES = ['confirmed', 'NOT-A-BUG', 'fixed', 'unreproduced', 'duplicate']` [V: .planning/audit/tools/lib.ts:86-97]. Closing a finding with a Phase 28 fix commit needs `'28'` added, as Phase 27 did (with its PROTOCOL.md section), and an "operator won't-fix" has no outcome or status of its own. 26 of the 76 (TESTQ-006…029) recommend "None; the edit stands" or "None.", so they need that path or a `NOT-A-BUG` with evidence. Plan the tool change and its PROTOCOL entry. Under NAC-4 of earlier phases that needs operator approval (Phase 27 used D-49) [V: lib.ts; findings' `recommendation`].

### Pitfall 8: A new dependency hidden in a finding
AUD-TESTU-022 recommends "a render test harness (jsdom + testing-library)" for three dashboard source-text tests. Those packages are not in D-13, and `test/unit/sourceTextGate.test.ts:105-110` allows exactly these three files "until Phase 28". AC-26 requires that no test reads a `src/` file as text. Choose one: (a) add dev dependencies (a new approval, D-13 rule), (b) render with `react-dom/server` `renderToStaticMarkup`, which the dashboard already depends on, for the static cases, and pure-function tests for the RESET gate, or (c) delete them under R9 with the reason. **Operator decision** [V: finding text; dashboard/package.json].

## Tables (sizing)

### Table A: The contract reads in `src/` (70 `new Contract` + 3 other reads) [V: grep + code read at each line]

"Today on failure" = what happens when the call throws. That is the path a bad result takes (R3). Role = the D-06 class.

| Domain | Site(s) | Reads | Today on failure | Role | Money calc? |
|---|---|---|---|---|---|
| exit (held) | `fullSell.ts:230,282`; `fullSell.steps.ts:290,342,369`; `partialSell.ts:53`; `partialSell.steps.ts:111,133`; `nonClosing.ts:135,259,287`; `attemptRecord.ts:71`; `attemptRecord.steps.ts:66,149`; `reorg.ts:137`; `monitor.ts:237` | `balanceOf` | caught ones → `held = -1n` "keep monitoring (fail safe)" (fullSell.steps 290, nonClosing 135/259/287, partialSell.steps 133, attemptRecord.steps 149); uncaught ones throw into the sell's own try/retry (fullSell 282, partialSell 53) or the finality handler | held | yes (sell size, dust, close) |
| exit (held) | `publicFallbackV2.ts:64`, `publicFallbackV3.ts:62`, `sellTx.ts:357` | `allowance` | throws into the fallback's catch → existing retry/alert | held | yes (approve or not) |
| exit (shared) | `pricing.ts:28,39,79,89` | quoter staticCall, `getAmountsOut` | returns `null` (debug log) → "unbaselined"/no price this poll | shared | yes (price, stop-loss) |
| exit (shared) | `sellFloor.ts:71,84` | quoter staticCall, `getAmountsOut` | `null` → floor refused (`exit.sell-quote.failed`) → existing not-sent path | shared | yes (minOut) |
| exit (held) | `positionMemory.ts:84,120` | `decimals` | `null` + alert once (`exit.dust.decimals-unknown`); probe: `null` | held | yes (dust, price) |
| exit (write) | `sellTx.ts:41,77`, `publicFallbackV2.ts:42`, `publicFallbackV3.ts:86`, `partialSell` builders | encode/populate only | — | — | no read |
| execution (buying) | `snipeV2.steps.ts:209` (`getAmountsOut`), `snipeV3.steps.ts:248` (quoter) | floor quote | `skipBuyNoFloor` → buy refused | shared (router/quoter) | yes (minOut) |
| execution (candidate) | `snipeV2.steps.ts:124,135`, `snipeV3.steps.ts:185` | `symbol/name/decimals`, `token0/getReserves` | debug log; defaults `'?'`/`18`/`'?'` for **alert text only** | candidate | no |
| execution (held) | `snipeV2.steps.ts:277`, `snipeV3.steps.ts:338`, `deliberateRecord.ts:126`, `intentArm.ts:225,316`, `intents.ts:66`, `buyFinality.ts:114`, `armPosition.ts:124`, `resumeExit.ts:77` (app) | `balanceOf`, `allowance` | throws into the arm/record path (each has its own catch and alert) | held | yes (position size) |
| execution (buying) | `deliberateBuy.steps.ts:57` (`balanceOf` before), `:269` (after), `deliberateBuy.steps.ts:84` (`getAmountsOut`) | | before: warn + assume 0; after: throws; quote: `DeliberateBuyRefused` | buying / shared | yes |
| execution (shared) | `deliberateRecord.ts:59`, `intentCommon.ts:185,187` (factory `getPair`/`getPool`), `intentCommon.ts:91` (`decimals` → `aboveDust`, catch → `true`) | | `''` → anti-rug baseline skipped; factory throw → caller's catch | shared / held | dust only |
| execution (write) | `deliberateBuy.ts:49`, `snipeV2.ts:112`, `snipeV3.ts:134` (routers) | send/encode | — | — | no read |
| safety (candidate) | `tokenSafety.ts:86` (pair `balanceOf`/`totalSupply`), `:155` (metadata), `:200` (`token0`/`getReserves`), `:274` (limits) | | each check returns the refusing value (`false`/`true`) with a warn | candidate; `tradingEnabled` and the 4 limit probes = optional | gate only |
| safety (shared) | `tokenSafety.ts:181` (router `swapExactETHForTokens.staticCall`), `liquidity.ts:149` (quoter ×2), `liquidity.ts:12,105` (pool Mint filter/`on`) | | `false` / `refuse(...)` → buy refused | shared | gate only |
| safety (shared) | `checkerContract.ts:49,127` (`parseError`) | revert decode | `ok:false` → verdict unsafe → buy refused | shared | gate (tax bps) |
| anti-rug (held) | `lpBaseline.ts:124,141`, `signals/rules.ts:124,245,281,283` | `getReserves/totalSupply`, `liquidity/slot0`, quoter, `balanceOf` | throws → caller logs and keeps the position registered (baseline) or evaluation error path | held (pair/pool of a held token); quoter shared | yes (rug signals) |
| detection (shared) | `alphaDrop.ts:83,86,96`; `dexListener.ts:51`, `httpPolling.ts:166` (factory events) | `getPair`/`getPool`, `token0/1` | alpha route skipped | shared | no |
| submission (held) | `privateApproval.ts:135` | `approve.populateTransaction` | — | — | no read |
| submission (shared) | `gasMath.ts:284` (L1 fee oracle, `Interface`) | `getL1Fee` | `FeeMarketUnavailableError` + alert → buy refused | shared | yes (reserve) |

Placement [V: `.dependency-cruiser.cjs` MATRIX; 27-PLACEMENT §6.1]: `src/infra/contractRead.ts` may import `infra/*`, `config/*` and `chain` **types** (`ChainContext`). Every reading domain (exit, execution, safety, anti-rug, detection, submission, app, ops) may import infra. The alert goes through `src/infra/notifier.ts` `sendCtxAlert` or the `escalate` style in `src/infra/escalate.ts` (both infra). The D-05 alert-once Map is module state in infra. Per 27-PLACEMENT §3 it lives with its writer and gets a `_reset…ForTesting` seam beside it.

**How the check learns held or buying (D-06):** the call site knows. Each read passes `role`, and the table above gives the role per site, so no import from exit/execution and no runtime registry lookup is needed. Shared helpers that serve both buys and holds (`pricing.queryPrice`, `sellQuoteForFloor`, `factoryPool`) read router, quoter or factory contracts, which are `shared` whoever calls them. For gasMath's narrow context (`{ chain, httpProvider }` plus `opts.alert`), the helper must accept a narrow context type, not `ChainContext` [V: gasMath.ts:270-276].

### Table B: The 83 files that fake a module (81 measured + 2 gate self-tests) [V: prototype scan; case counts static]

Columns: cases (static `it`/`test` count) · number of distinct banned modules faked · open findings that name the file · D-07 destination (**RP** = needs the fake chain → `test/realpath/`; **stay** = pure logic or database, fakes removed in place). Destination is a recommendation from what the file fakes. ethers, a provider, txManager, reconciliation or exitEngine → RP. Only `infra/db` / `config/*` / `risk/riskManager` / an API helper → stay with a real temp DB.

| File (under `test/`) | Cases | Mods | Findings | D-07 |
|---|---:|---:|---|---|
| fork/antiRugDetector.fork.test.ts | 3 | 6 | I-018 I-020 I-022 Q-016 | stay in fork (I-022: use the fork, real Contract) |
| integration/anti-rug/botWiring.test.ts | 10 | 21 | I-006 | RP (wiring; drive the whole bot) |
| integration/anti-rug/multiSignalEnd2End.test.ts | 9 | 6 | I-005 | RP |
| integration/anti-rug/wsReconnectBackfill.test.ts | 9 | 4 | I-004 | RP (`wsOwner.test.ts` exists; check D-09) |
| integration/api/auth.test.ts | 7 | 2 | I-015 Q-021 | stay (real DB) |
| integration/api/chains.test.ts | 18 | 2 | I-008 Q-022 | RP (stop/start needs a provider) |
| integration/api/controls.test.ts | 11 | 3 | I-007 Q-023 | RP (`characterization/controlRoutes.test.ts` exists; check D-09) |
| integration/api/health.test.ts | 8 | 2 | I-012 Q-024 | stay |
| integration/api/positions.test.ts | 8 | 1 | I-012 Q-025 | RP (live price) |
| integration/api/risk.test.ts | 8 | 2 | I-012 Q-026 | stay |
| integration/api/trades.test.ts | 9 | 1 | I-012 Q-027 | stay |
| integration/api/wsPush.test.ts | 5 | 10 | I-015 I-016 | RP |
| integration/exitMonitor.test.ts | 22 | 5 | I-010 | RP (`characterization/pollExitStrategy.test.ts` exists) |
| integration/killswitchCheckpoints.test.ts | 8 | 14 | I-009 I-016 | RP (wiring) |
| integration/mevStrategies.test.ts | 12 | 4 | I-002 I-003 | RP (`characterization/*Strategy.test.ts` exist) |
| integration/midRunWalletCheck.test.ts | 4 | 9 | I-015 | RP |
| integration/pauseCli.test.ts | 13 | 3 | I-014 I-015 Q-010 | stay (children via spawnRailedChild) |
| integration/pauseFlow.test.ts | 9 | 18 | I-014 I-015 Q-028 | RP (wiring) |
| integration/preflightInvocation.test.ts | 3 | 9 | – | RP |
| integration/txManager.test.ts | 14 | 7 | I-002 I-015 | RP |
| integration/v2HoneypotIntegration.test.ts | 3 | 8 | – | RP |
| integration/v3HoneypotIntegration.test.ts | 3 | 8 | – | RP |
| integration/v3LiquidityWait.test.ts | 1 | 2 | – | RP |
| integration/wsReconnect.test.ts | 9 | 2 | I-002 I-013 | RP (`wsOwner.test.ts`) |
| unit/anti-rug/detectorEvaluator.test.ts | 20 | 4 | U-013 | RP |
| unit/anti-rug/detectorRegistry.test.ts | 11 | 2 | – | RP |
| unit/anti-rug/dryRunTimestamp.test.ts | 4 | 3 | U-010 | stay (real statement, temp DB) |
| unit/anti-rug/exitTrigger.test.ts | 6 | 3 | – | RP (`characterization/dispatchAntiRugExit.test.ts`) |
| unit/anti-rug/lpBaseline.test.ts | 9 | 2 | – | RP |
| unit/api/antiRug.test.ts | 15 | 6 | Q-029 | stay/RP (circuit breaker + DB; exitEngine faked) |
| unit/api/broadcastQuotes.test.ts | 4 | 2 | – | RP (exit/pricing) |
| unit/app/periodicChecks.test.ts | 8 | 3 | – | RP (txManager, preflight; spies on the bot logger) |
| unit/bot/buyNonceLock.test.ts | 3 | 1 | Q-017 U-004 | RP |
| unit/bot/deliberateBuyAffordability.test.ts | 5 | 11 | – | RP (`characterization/deliberateBuyBody.test.ts`) |
| unit/bot/deliberateBuyArmMonitoring.test.ts | 6 | 11 | U-006 | RP |
| unit/bot/exitFailedHeldResume.test.ts | 6 | 22 | U-005 | RP (resume wiring) |
| unit/bot/noDoubleBuyReconcile.test.ts | 13 | 11 | Q-019 | RP |
| unit/bot/snipeFailClean.test.ts | 2 | 16 | U-014 | RP |
| unit/bot/twoStageSigint.test.ts | 5 | 9 | – | RP (startup wiring) |
| unit/bot/watchdog.test.ts | 5 | 5 | U-002 | RP |
| unit/chainRegistry.test.ts | 16 | 1 | U-015 | stay (provider factory only) |
| unit/chainRegistry/antiRugConfig.test.ts | 28 | 1 | U-015 | stay |
| unit/chainRestart.test.ts | 5 | 2 | U-020 | RP or delete (U-020) |
| unit/configEnvVar.test.ts | 12 | 2 | U-015 U-023 | stay |
| unit/exitEngine.test.ts | 35 | 4 | – | RP |
| unit/exitEngine/antiRugBounded.test.ts | 3 | 4 | U-002 U-015 | RP |
| unit/exitEngine/antiRugReason.test.ts | 10 | 10 | U-003 U-012 | RP |
| unit/exitEngine/attemptBudget.test.ts | 7 | 1 | U-015 | stay (txSettle only) or RP |
| unit/exitEngine/exitInclusionLadder.test.ts | 8 | 10 | U-003 | RP |
| unit/exitEngine/exitWorker.test.ts | 4 | 7 | – | RP |
| unit/exitEngine/exitWorkerRealPath.test.ts | 2 | 7 | – | RP |
| unit/exitEngine/failedExitBalanceTruth.test.ts | 6 | 10 | U-015 U-016 | RP |
| unit/exitEngine/noDoubleSellReconcile.test.ts | 4 | 9 | – | RP |
| unit/exitEngine/opEnrichment.test.ts | 10 | 8 | U-007 | RP |
| unit/exitEngine/partialSellDecoupled.test.ts | 2 | 9 | – | RP (`characterization/executePartialSell.test.ts`) |
| unit/exitEngine/pollTelemetry.test.ts | 8 | 8 | – | RP |
| unit/exitEngine/sellNonceLock.test.ts | 3 | 5 | U-004 | RP |
| unit/exitEngineSell.test.ts | 5 | 8 | – | RP |
| unit/exitEngineZeroBalance.test.ts | 7 | 6 | – | RP |
| unit/honeypotDispatch.test.ts | 3 | 2 | – | stay (dispatch logic; real checker module) or RP |
| unit/mevStrategies/flashbotsBundleHash.test.ts | 3 | 2 | – | RP |
| unit/mevStrategies/flashbotsMultiBuilder.test.ts | 7 | 2 | U-015 | RP |
| unit/mevStrategies/inclusionReconciliation.test.ts | 18 | 19 | U-004 U-009 U-013 | RP (`characterization/submitWithReconciliation.test.ts`) |
| unit/positionsHelper.test.ts | 11 | 2 | – | RP (exitEngine) |
| unit/preflight/antiRugLiveGate.test.ts | 5 | 2 | U-015 | stay (txManager fake removable) |
| unit/preflight/crossEnvRules.test.ts | 10 | 2 | – | stay |
| unit/preflight/exitAffordability.test.ts | 15 | 2 | – | stay or RP (fee reads) |
| unit/preflight/honeypotCheckerCode.test.ts | 3 | 2 | – | RP (getCode) |
| unit/preflight/mevHealth.test.ts | 4 | 2 | – | RP |
| unit/preflight/rpcHealth.test.ts | 6 | 2 | – | RP |
| unit/preflight/staleData.test.ts | 4 | 2 | – | stay |
| unit/preflight/walletBalance.test.ts | 6 | 2 | – | RP |
| unit/provider.test.ts | 8 | 2 | – | RP |
| unit/riskManager.test.ts | 8 | 1 | U-015 U-017 | stay (real statements, temp DB) |
| unit/safetyBank/checkTokenMetadataForChain.test.ts | 3 | 1 | – | RP (reads; AC-10 neighbours) |
| unit/safetyBank/hasMaxWalletOrTxLimitsForChain.test.ts | 3 | 1 | – | RP |
| unit/safetyBank/isLiquidityLockedForChain.test.ts | 5 | 1 | – | RP |
| unit/safetyBank/isLiquiditySufficientForChain.test.ts | 3 | 1 | – | RP |
| unit/safetyBank/simulateSwapForChain.test.ts | 3 | 1 | – | RP |
| unit/telegramListener.test.ts | 8 | 1 | U-021 | stay (fakes `detection/alphaDrop`; telegram client allowed) |
| unit/v3Abis.test.ts | 22 | 1 | U-015 | stay (provider fake removable) |
| unit/realpathMockGate.test.ts | – | – | – | not a fake (gate self-test strings) |
| unit/viMockGate.test.ts | – | – | – | not a fake (gate self-test strings) |

Totals: 661 static cases in the 81 files [V]. Other violations of the extended gate in non-faking files: `vi-escape` (mostly `typeof vi.fn`, fixed in the gate) and `spy-on` in `fork/rails/forkRails.fork.test.ts`, `integration/dbGuards.test.ts`, `integration/rails/notifierRefusalIntegration.test.ts`, `unit/botNodeFloor.test.ts`, `unit/infra/timers.test.ts`, `unit/initGuards.test.ts`, `unit/rails/notifierRefusal.test.ts`, `unit/rails/verifyProdRedact.test.ts`. All of these spy on Node, axios or the logger, which AC-21 allows [V].

### Table C: Lint by area (after the number exception) [V: ESLint 10.17.0 JSON, full four-folder run]

Before the exception: 8,594 errors + 4 warnings. After: **6,985 errors + 4 warnings**. Columns: errors · files with problems · auto-fixable · unsafe-any family (`no-unsafe-*` + `no-explicit-any`) · `no-non-null-assertion` · `no-unnecessary-condition` · template left.

| Area | Err | Files | Fix | Any | `!` | Cond | Tmpl |
|---|---:|---:|---:|---:|---:|---:|---:|
| test/realpath/triage | 1,493 | 281 | 190 | 17 | 716 | 138 | 21 |
| scripts (the ten, Table H) | 707 | 10 | 14 | 553 | 10 | 26 | 88 |
| scripts (the rest) | 626 | 28 | 57 | 185 | 39 | 173 | 97 |
| test/unit (top level) | 553 | 37 | 76 | 351 | 63 | 26 | 3 |
| test/fork | 550 | 10 | 11 | 432 | 76 | 6 | 0 |
| test/realpath (top level) | 428 | 30 | 87 | 9 | 208 | 9 | 15 |
| test/integration/api | 338 | 8 | 3 | 319 | 4 | 0 | 0 |
| test/integration (top level) | 318 | 20 | 14 | 257 | 9 | 3 | 4 |
| test/realpath/characterization | 146 | 18 | 8 | 3 | 50 | 2 | 1 |
| test/realpath/harness | 133 | 10 | 19 | 0 | 39 | 38 | 4 |
| test/unit/exitEngine | 130 | 12 | 55 | 28 | 27 | 10 | 0 |
| test/unit/rails | 120 | 13 | 71 | 13 | 9 | 8 | 2 |
| dashboard/src | 118 | 25 | 46 | 24 | 1 | 27 | 1 |
| src/submission | 96 | 17 | 17 | 23 | 1 | 33 | 2 |
| test/unit/bot | 90 | 8 | 28 | 49 | 1 | 2 | 0 |
| src/exit | 83 | 27 | 13 | 49 | 3 | 13 | 1 |
| src/execution | 73 | 18 | 18 | 30 | 1 | 14 | 4 |
| test/realpath/scenarios | 73 | 4 | 4 | 0 | 67 | 0 | 0 |
| src/anti-rug | 70 | 11 | 9 | 39 | 2 | 4 | 0 |
| src/safety | 62 | 11 | 3 | 35 | 7 | 9 | 0 |
| src/infra | 51 | 21 | 23 | 5 | 5 | 10 | 2 |
| src/detection | 36 | 5 | 5 | 25 | 4 | 0 | 0 |
| src/app | 33 | 7 | 15 | 5 | 0 | 2 | 1 |
| src/api | 30 | 11 | 8 | 4 | 0 | 10 | 0 |
| src/ops, config, chain, risk | 9 / 7 / 2 / 2 | 4/5/1/1 | 2/1/1/1 | 1/0/0/0 | 0/3/0/0 | 1/2/1/0 | 0 |
| other test/ subfolders (25 groups) | 474 | – | 152 | 41 | 86 | 50 | 15 |

`src/` total 554 (550 errors + the 4 inline-disable warnings). The `no-unnecessary-condition` hits in money-path `src/` folders, by file:line (D-11/D-12 work list): anti-rug `httpPoll:91`, `rugEvents:33,80`, `signals/rules:343`; execution `buyFinality:171`, `buyState:271`, `closedRecords:59`, `deliberateBuy.steps.publicleg:160,189`, `deliberateRecord:12,37`, `intentArm:345`, `intents:89,150`, `snipeV2.steps:244`, `snipeV3.steps:310`, `submitBuy:111`; exit `attemptRecord.steps:44,60`, `attempts.steps:134`, `attempts:130`, `fullSell.steps.record:185,186`, `fullSell:315`, `partialSell.steps.record:150`, `partialSell.steps.sell:131,134`, `reorg:50`, `strategyMath:243,271`; submission `mev/bids:64-65`, `mev/bloxrouteCancel:40-49`, `mev/flashbots.steps:360,364,496`, `mev/flashbotsBundle:130,131`, `mev/gasMath:222,278`, `mev/inclusion:60`, `mev/reconcileConfig:15,140-144`, `receiptDecoder:54,55`, `txManager:89,128,129` [V]. Re-count after typed reads and index-access (Pitfall 4 and CONTEXT order).

### Table D: `noUncheckedIndexedAccess` [V: tsc7 7.0.2 with the flag on a scratch tsconfig]

2,722 errors (TS18048 1,018 · TS2532 835 · TS2345 443 · TS2322 205 · TS2722 174 · other 47). `src/` 247, of which **114 are `contract.fn` invocations that typed reads remove**. Recommended order: (1) typed reads, which remove those 114; (2) fix the rest folder by folder; (3) flip the flag in both tsconfigs in a commit with nothing else (AC-12); (4) `no-unnecessary-condition` last, file by file.

The `src/` money-path sites left after typed reads (each must refuse or take the failed-read path; never a default, AC-13):

| Site | Code today | Lookup |
|---|---|---|
| `exit/sellFloor.ts:86` | `out = BigInt(amounts[1])` | V2 quote: an empty list → TypeError today → caught → `null` (floor refused) |
| `exit/pricing.ts:41,90` | `BigInt(amounts[1])` | same, price `null` |
| `execution/snipeV2.steps.ts:209` | `floorFromQuote(amountsOut[1], …)` | today `undefined` → `floorFromQuote` throws `FloorRefused('quote-zero')` (its `typeof quoteOut !== 'bigint'` guard, `submission/minOut.ts:32`) → caught → `skipBuyNoFloor`. Keep that guard: D-11 says `no-unnecessary-condition` may flag it once the type is `bigint` |
| `execution/deliberateBuy.steps.ts:85` | `floorFromQuote(amounts[1], …)` | caught → `DeliberateBuyRefused` |
| `safety/honeypot/checkerContract.ts:185-246` | `probeOutcomes[1]`, `[2]`, `amounts[i]` | fixed 3-element arrays (tuple-type them) |
| `safety/tokenSafety.ts:114,283` | `custodyReads[i]`, `token[fn]()` | parallel arrays; optional-probe call |
| `submission/mev/flashbots.steps.ts:234,238,281,318,352,364` | `signedBundle[0]`, `bundleTransactions[0]` | one-transaction bundle |
| `submission/mev/bloxroute.ts:207-239`, `bloxroute.steps.ts:325`, `txSettle.steps.ts:120`, `txSettle.steps.replace.ts:319-320` | `relayed[len-1]`, `hashes[len-1]`, `gone` | last element of a non-empty list |
| `infra/concurrency/nonceAuthority.ts:282-389` | queue head/waiter | lock queue (D-NONCE-AUTHORITY-ALL; the property tests cover it) |
| `execution/intentCommon.ts:81,162`, `exit/attemptRecord.ts:28`, `anti-rug/signals/rules.ts:78-98` | `topics[1]`, `topics[2]` | Transfer log topics |
| `execution/intents.ts:68`, `deliberateExecute.ts:162`, `deliberateConfirm.ts:278` | last hash, `parts[3]` | |
| `risk/affordability.ts:24,32` | `ENV_NUMBER_SPECS.X.default as number` | record lookup (config) |
| `exit/attempts.ts:113`, `exit/worker.ts:187`, `anti-rug/registry.ts:220-222` | | |

Non-src: test 2,067, scripts 385, `.planning/audit/tools/lib.ts` (part of the root program), dashboard 8 (CONTEXT).

### Table E: The 75 promise sites (50 floating, 25 misused) [V: ESLint JSON]

`src/` (18):
| Site | Kind | Shape |
|---|---|---|
| anti-rug/detector.ts:149 | floating | `t.provider.off('block', t.handler)` in a reset loop |
| anti-rug/registry.ts:193, :304 | floating | `ticker.provider.off(...)` |
| anti-rug/rugEvents.ts:110 | floating | `ticker.provider.off(...)` |
| anti-rug/signals/confirmGate.ts:146 | misused | async `blockHandler` passed to `on('block')` |
| anti-rug/signals/evaluate.ts:271, :285, :290 | floating + misused | `off('block', …)` inside async `blockHandler` |
| anti-rug/signals/evaluate.ts:345 | misused | async handler to `on('block')` |
| anti-rug/signals/evaluate.ts:368 | floating + misused | `off('block', pending.blockHandler)` |
| app/shutdown.ts:144, :148 | floating | `removeAllListeners()`, `wsProvider.destroy()` paths |
| app/shutdown.ts:212 | floating | `Promise.allSettled(waits).then(...)` |
| detection/telegramListener.ts:187 | misused | async handler to `client.addEventHandler` |

`dashboard/src/` (12): `LoginForm.tsx:47`, `PauseBanner.tsx:105`, `AntiRugExitDetailModal.tsx:80` (floating), `CircuitBreakerResetModal.tsx:182`, `FrontrunDistributionPanel.tsx:78`, `hooks/useApi.ts:63` (floating), `ChainControls.tsx:261,275,281`, `Login.tsx:7`, `Overview.tsx:266`, `TradeHistory.tsx:93`.

`test/` (45): AUD-SCRIPTS-004 ×7, AUD-EXIT-015 ×3, exitFailedHeldResume ×4, and 1–2 each in 24 more files (full list: `out/promises.txt` in the scratch folder; reproduce with the lint JSON).

### Table F: Stryker per module (6 runner processes, one module at a time) [V]

| Module | Mutants | Score (total / covered) | Killed · timeout · survived · no-cov | Wall time | Test files used |
|---|---:|---|---|---:|---|
| `submission/minOut.ts` | 54 | 88.89 / 88.89 | 48 · 0 · 6 · 0 | 7 s | unit/minOut |
| `infra/amounts.ts` | 129 | 62.79 / 66.39 | 75 · 6 · 41 · 7 | 221 s | realpath/amountReaders, triage/AUD-API-033 |
| `risk/affordability.ts` | 57 | 94.74 / 94.74 | 51 · 3 · 3 · 0 | 63 s | unit/bot/deliberateBuyAffordability, unit/preflight/exitAffordability, triage/AUD-TX-007, AUD-TX-027 |
| `submission/mev/gasMath.ts` | 274 | 59.12 / 65.85 | 154 · 8 · 84 · 28 | 240 s | unit/mevStrategies/gasPriceCeiling, inclusionReconciliationConfig; triage/AUD-TX-007, -021, -027, -049 |
| `exit/strategyMath.ts` | 180 | 65.00 / 73.58 | 105 · 12 · 42 · 21 | 371 s | unit/exitEngine; triage/AUD-EXIT-016, -023, -025 |
| `exit/sellFloor.ts` | 187 | 62.57 / 86.03 | 83 · 34 · 19 · 51 | 455 s | triage/AUD-EXIT-001, -030, -031, -045 |

Total: about 23 minutes for all six, one after another. `inPlace` leaves `stryker-setup-<n>.js` files in the clone's root. They are harmless in a throwaway clone; never let them reach the repository. sellFloor's 34 timeouts come from real-path tests whose fake clock loops under a mutant, and Stryker counts a timeout as detected.

These are preliminary scores from a researcher's choice of test files, not the AC-32 run. Several test files used here are on the Table B rewrite list (`unit/bot/deliberateBuyAffordability`, `unit/preflight/exitAffordability`, `unit/exitEngine`), so run the AC-32 pass after their rewrite. Many `minOut` survivors are message strings in `FloorRefused` texts (e.g. `minOut.ts:36:57` `StringLiteral`), so AC-33's "a written reason why it can't matter" will cover a share of the survivors. The minOut run also showed one real gap: `pctToBps` survives `typeof pct !== 'number'` → `false` [V: clear-text report].

### Table G: The 76 open test findings [V: `.planning/audit/findings/AUD-TEST*.json`, status `confirmed`]

31 S2 · 15 S3 · 30 S4. Three more (`AUD-TESTI-035`, `-036`, `-037`) are `candidate`, not counted in the 76, and their recommendations name Phase 29. Key: **F** = file is in Table B; fix = the finding's own recommendation, shortened.

| ID | Sev | File(s) (under test/) | Fix in a few words | In B |
|---|---|---|---|---|
| TESTI-002 | S2 | helpers/mockProvider.ts, integration/txManager, mevStrategies, wsReconnect | replace happy-path mock provider (status 0, replaced, never mined, reorg) | F |
| TESTI-003 | S2 | integration/mevStrategies | real TransactionResponse; never-mined and status-0 cases | F |
| TESTI-004 | S2 | integration/anti-rug/wsReconnectBackfill | loopback refused/dropped ws; real evaluator on backfill | F |
| TESTI-005 | S2 | integration/anti-rug/multiSignalEnd2End | exit returns false/throws/pending; one dispatch per rug | F |
| TESTI-006 | S2 | integration/anti-rug/botWiring | seed second-dex buy; assert resumed dex; drop source-text cases | F |
| TESTI-007 | S2 | integration/api/controls | temp DB with failed-held and second-dex rows; real executeFullSell | F |
| TESTI-008 | S2 | integration/api/chains, fixtures/api.fixtures.ts | stop/start keeps anti-rug filter; polling stops buying | F |
| TESTI-009 | S2 | integration/killswitchCheckpoints | V3 cases assert unconditionally | F |
| TESTI-010 | S2 | integration/exitMonitor | drive real poll loop with fake timers; delete in-test arithmetic | F |
| TESTI-012 | S3 | integration/api/positions, risk, trades, health | seed through real write paths; assert displayed numbers | F |
| TESTI-013 | S2 | integration/wsReconnect | loopback ws close; one reconnect, backfill; delete arithmetic cases | F |
| TESTI-014 | S3 | integration/pauseCli, preflightCli, pauseFlow | run scripts as children; specific assertions | F (pauseCli, pauseFlow) |
| TESTI-015 | S3 | integration/api/auth, wsPush, pauseCli, pauseFlow, midRunWalletCheck +1 | `vi.stubEnv` / restore env | F |
| TESTI-016 | S4 | fixtures/chainConfig.ts, mythril samples, txManager.fixtures, wsPush +2 | delete orphans; delete tautological case | partly |
| TESTI-018 | S4 | fork/helpers/realMainnetGate + 5 fork files | optional: centralise the public Hardhat keys | fork |
| TESTI-019 | S2 | fork/realLaunchReplay + fixtures | `STOP_LOSS_PCT`; assert exit reason per fixture | – |
| TESTI-020 | S2 | fork (5 files) | coverage map; satisfied by the rewrites it names | F (antiRugDetector) |
| TESTI-022 | S2 | fork/antiRugDetector, fixtures/contracts/RugPull.sol | deploy RugPull or replay HORSE on the fork; real Contract | F |
| TESTI-023 | S2 | fork/honeypotChecker, honeypotMultiAmount | assert pool exists; assert specific reason; V3 pool | – |
| TESTI-025 | S3 | fork/snipeLifecycle + 3 | delete or rename; drop `typeof` cases | – |
| TESTI-026 | S2 | fork/exitStatePersistence | call real resume functions; second dex; RED today | – |
| TESTI-027 | S2 | fork/deliberateBuyReplay | retitle as in-process wiring check (AUD-BUY-001 fixed in 24) | – |
| TESTI-028 | S3 | realpath/harness/setup.ts, world.ts | teardown via `onTestFinished` | – |
| TESTI-029 | S3 | realpath/harness/setup.ts, world.ts | stepping helpers throw after dispose | – |
| TESTI-031 | S4 | realpath/harnessRestart | outside-temp example from a fixed folder | – |
| TESTI-032 | S4 | realpath/harness/chain.ts | refuse subscribe on a detached connection | – |
| TESTI-033 | S4 | realpath/nonceLock | bounded lender wait | – |
| TESTI-034 | S3 | realpath/harness/world.ts | keep fake clock across restart | – |
| TESTQ-004 | S4 | rails/core.cjs | `process.loadEnvFile` wrapper | – |
| TESTQ-005 | S4 | rails/spawnRailedChild.ts | "leave unless rails rewrite" → won't-fix list | – |
| TESTQ-006…010, 017…019 | S3/S4 | integration/preflightCli, pauseCli, unit/bot/buyNonceLock, noDoubleBuyReconcile | "None; the edit stands" → won't-fix / NOT-A-BUG list | some F |
| TESTQ-011…016 | S4 | fork/* (FORK_RPC routing) | "None beyond the fork obligation" → close with evidence | – |
| TESTQ-020…029 | S4 | rail-ledger net-allow records (api tests, pauseFlow, unit/api/antiRug) | "None." → close with evidence | F (several) |
| TESTU-002 | S2 | unit/bot/watchdog, exitEngine/antiRugBounded | real executeFullSell with a never-settling wait | F |
| TESTU-003 | S2 | exitEngine/exitInclusionLadder, antiRugReason | real `withNonceLock`, hold from outside | F |
| TESTU-004 | S2 | bot/buyNonceLock, exitEngine/sellNonceLock, inclusionReconciliation | drive handlers with the lock held | F |
| TESTU-005 | S2 | bot/exitFailedHeldResume | real resume queries on a temp DB; dex and probe amount | F |
| TESTU-006 | S2 | bot/deliberateBuyArmMonitoring | test protection where it lives (in-bot since 24) | F |
| TESTU-007 | S2 | exitEngine/opEnrichment | rename; positive op case; RED for AUD-EXIT-002 | F |
| TESTU-008 | S2 | unit/anti-rug/types, honeypotTypes | test tree type-checked (done in 26: root tsconfig includes test) → prove once and close | – |
| TESTU-009 | S2 | mevStrategies/inclusionReconciliation | real handlers to a landed buy; delete in-test copy | F |
| TESTU-010 | S3 | anti-rug/dryRunTimestamp | real statement on temp DB | F |
| TESTU-011 | S3 | mevStrategies/inclusionReconciliationConfig | assert the ceiling a private sell submits | – |
| TESTU-012 | S2 | exitEngine/antiRugReason | observe the submitted anti-rug fee | F |
| TESTU-013 | S4 | detectorEvaluator, inclusionReconciliation, inclusionReconciliationConfig | unconditional helper use; fix headers | F |
| TESTU-014 | S2 | bot/snipeFailClean | genuine never-broadcast case + RED for AUD-BUY-002 | F |
| TESTU-015 | S3 | 11 files (env set/delete) | `vi.stubEnv` / restore | F (most) |
| TESTU-016 | S2 | exitEngine/failedExitBalanceTruth | one case per false-returning branch | F |
| TESTU-017 | S2 | unit/db, riskManager | real statements on real-write-path rows | F (riskManager) |
| TESTU-018 | S3 | unit/db, helpers.smoke | test DB from production migration | – |
| TESTU-019 | S2 | unit/db/*Migration (3) | real migration on seeded DBs; delete replicas | – |
| TESTU-020 | S2 | unit/chainRestart | delete or real `onRestart` | F |
| TESTU-021 | S2 | unit/telegramListener | rewrite to the D-10 (24) allow-mode rule | F |
| TESTU-022 | S3 | unit/dashboard/* (3) | render harness → **operator decision** (Pitfall 8) | – |
| TESTU-023 | S3 | unit/configEnvVar | remaining factory keys | F |

47 of the 76 name at least one Table B file [V]. The TESTI-031 to -034 recommendations still say "Phase 29". The SPEC moves them to Phase 28, and each record's `owner_phase` needs the edit.

### Table H: The ten one-time scripts (input for D-15 stop 1, AC-39) [V: `git grep` outside the file itself; lint and type-coverage runs]

| Script | Lines | Lint errs (raw) | What still uses it (code) | Planning refs (top) | Likely answer |
|---|---:|---:|---|---|---|
| triage-report.ts | 1,051 | 355 | `scripts/lib/requireNodeFloor.ts` table, `test/unit/env/entryEnvFirst.test.ts` list | Phase 23 (10) | delete |
| revert-proof.ts | 2,382 | 335 | **`.planning/audit/tools/check.ts:160`, `d120.ts:28` import it**; `test/realpath/triage/AUD-SCRIPTS-011.test.ts`; `harness/fixedBug.ts` comment; PROTOCOL.md proof records (Phase 29 fix proofs use the fixedBug/revert-proof flow) | Phase 24 (69) | keep (or move the 4 exports first) |
| check-knownbug-flips.ts | 622 | 56 | `triage/AUD-SCRIPTS-012.test.ts` (import), `AUD-SCRIPTS-017.test.ts` (runs it); knownBug flips of Phase 29 fixes | Phase 24 (52) | keep |
| red-proof-conversions.ts | 1,966 | 40 | runs the in-memory mutants; `test/helpers/sourceGraph.ts`, `botWiring.test.ts`, `mainEntry.test.ts` comments; 20 of 67 rows stale, owned by Phase 29 HYG-03 | Phases 23–27 | operator: Phase 29 HYG-03 owns it |
| red-proof-bot-wiring.ts | 342 | 19 | `red-proof-conversions.ts`; `botWiring.test.ts` comment | 26/27 | with red-proof-conversions |
| vitest.in-memory-mutant.config.ts | 168 | 3 | `red-proof-conversions.ts` | 26/23 | with red-proof-conversions |
| in-memory-mutant-overlay.cjs | 149 | 5 | `red-proof-*`, the config above; `eslint.config.mjs:77` D-10 comment | 23/26 | with red-proof-conversions |
| nac01-exact-value-check.ts | 574 | 18 | floor table, entryEnvFirst list only | Phase 22 (8) | delete |
| check-restructure-commit.ts | 1,563 | 33 | `move-module.ts` imports it | Phase 27 (62) | delete with move-module |
| move-module.ts | 350 | 11 | entryEnvFirst list only | Phase 27 (13) | delete |

Lint sum 875 [V: matches SPEC]. Each deletion also edits `scripts/lib/requireNodeFloor.ts` (its per-tool table) and `test/unit/env/entryEnvFirst.test.ts` (its list), and AC-40 sends those tests to R9's list.

## Runtime State Inventory

Not a rename phase, but files move (D-07) and tools change:

| Category | Items | Action |
|---|---|---|
| Stored data | Register records cite test paths (`files`, `evidence.ref`, `triage.test_id`) and recordings cite scenario names | AC-23 list maps old → new path; recordings are untouched if scenario names stay |
| Live service config | none (bot off; no external service holds test paths) | none |
| OS-registered state | the hand-installed `.git/hooks/pre-commit` in the operator's clone (core.hooksPath = `.git/hooks`) | `npm ci` moves it to `pre-commit.old` (verified); optional `rm .git/hooks/pre-commit.old` |
| Secrets/env vars | none renamed | none |
| Build artifacts | Stryker's throwaway clone; coverage blobs `.vitest-reports/`, `coverage-merged/` | `.gitignore` has `coverage/` and `.vitest/` but not `.vitest-reports/` [V: .gitignore:50,53]; write blobs under `coverage/` or add the folder |

## Environment Availability

| Dependency | Required by | Available | Version | Fallback |
|---|---|---|---|---|
| Node | everything | ✓ | 26.15.0 at `C:/Users/jackc/AppData/Local/nvm/v26.15.0` | — |
| Node (default on PATH) | hook commits from PowerShell/IDE | ✓ | 24.18.0 | works for ESLint 10 and Prettier (verified) |
| npm | install | ✓ | 11.21.3 | — |
| git / Git Bash / PowerShell | hook | ✓ | — | — |
| dashboard `node_modules` | lint of dashboard/src, type-coverage of dashboard, Stryker (AUD-API-033 imports dashboard/src) | ✓ in the operator clone | — | `npm ci --prefix dashboard` (CI already does, after the tests) |
| Hardhat fork RPC | AC-43 operator fork run | operator only | — | none (operator stop 3) |

## Validation Architecture

### Test framework
| Property | Value |
|---|---|
| Framework | Vitest 5.1.2 (projects unit, integration, realpath, fork), coverage-v8 5.1.2; fast-check 5.0.1 inside it |
| Config | `vitest.config.ts`; Stryker's own `stryker/vitest.config.ts` in the throwaway clone only |
| Quick run (one file) | `node node_modules/vitest/vitest.mjs run --project <p> <file>` with Node 26 on PATH |
| Full suite (wave gate only) | `npm run test` (unit, integration, realpath) + `npm run check:recordings-compared -- --run-id <id>` |

### Requirement → check map
| Req | Behavior | Type | Automated command | Exists? |
|---|---|---|---|---|
| QUAL-01 | lint zero per folder, folder with 0 files fails | gate | `npm run lint` (made blocking: exit 1 on any violation) | script exists; blocking mode ❌ |
| QUAL-02 | no promise sites | lint | part of `npm run lint` | ✅ |
| QUAL-03 | bad result = failed read; buy refused, sell goes on | real-path | new `test/realpath/contractResult.test.ts` (AC-10), uses `sc.node.setRead` | ❌ Wave 0 of that work |
| QUAL-03 | raw-check limits (0, max, over, bool, address, trailing, empty) | unit | new `test/unit/infra/contractRead.test.ts` (pure, `CheckedInterface` + stub runner) | ❌ |
| QUAL-06 | ≥ 99% per folder, empty folder fails | gate | `node scripts/check-type-coverage.ts` | ❌ |
| QUAL-07 | flag on, typecheck clean | gate | `npm run typecheck` | ✅ |
| TOOL-08 | refused commits | one-time demo | lefthook in a scratch clone; output in SUMMARY | — |
| TEST-06 | no fakes, all suites | gate | `npm run check:realpath-mocks` (extended) or new `check:fakes` | partial ❌ |
| TEST-07 | counts reconcile | one-time | case-count script at phase start/end; SUMMARY | ❌ |
| TEST-08 | six properties | unit/realpath | new property files; `CI=1` fixed seed | ❌ |
| TEST-09 | mutation score once | one-time | Stryker in the throwaway clone; reports in phase folder | — |
| TEST-10 | per-area floors, merged run | gate | `vitest --merge-reports … && node scripts/check-coverage-floors.ts` | ❌ |

### Sampling rate (the SPEC's test-run economy)
- **Per task commit:** the changed code's own test files, `npm run typecheck`, ESLint on changed files.
- **Per wave gate:** one full run (`npm run test`), recordings compared, `check:commits`, `check:census`, `check:smoke`.
- **Phase gate:** the above plus the operator fork run (AC-43).

### Wave 0 gaps
- [ ] `src/infra/contractRead.ts` and its unit test (raw-check cases from Pattern 1's table).
- [ ] Gate scripts: type-coverage wrapper, coverage-floors script, fake-ban gate extension (each with a one-time demonstration in a SUMMARY, no permanent self-test, D-02).
- [ ] Register tool: `CLOSURE_RECORD_PHASES` + a won't-fix path (Pitfall 7).

## Security Domain

ASVS applies mainly through V5 (input validation), since the new check validates untrusted contract answers, and through the supply chain (V14):

| Category | Applies | Control |
|---|---|---|
| V5 Input validation | yes | raw-answer check (Pattern 1); attacker-controlled revert strings still go through `sanitizeReason` (checkerContract), and the bad-result alert carries only address + function name (SPEC Prohibitions) |
| V7 Error handling and logging | yes | log line with `op`, chain, address, fn; no raw answer bytes in the alert text. Put the hex in the log only, capped |
| V14 Configuration / supply chain | yes | exact pins (D-13); `npm audit` and `--omit=dev` (AC-45); lefthook postinstall runs only its own binary [V] |
| V2/V3/V4/V6 | no change | — |

| Threat | STRIDE | Mitigation |
|---|---|---|
| malicious token answers an out-of-range `decimals`/`uint` | Tampering | raw check → failed read (buy refused; exit keeps its fallback) |
| honeypot revert with a masked status | Spoofing | `parseError` override → unsafe |
| alert flood from a bad pool on every poll | DoS (operator attention) | D-05 alert-once key |

## Assumptions Log

| # | Claim | Section | Risk if wrong |
|---|---|---|---|
| A1 | `bytecodeScan.ts:298` raw `eth_call` is out of AC-8's "contract read" | Pattern 1 | one more site to type |
| A2 | Vitest glob thresholds pass silently on an unmatched glob | Anti-patterns | none (the recommendation uses an own script either way) |
| A3 | Full-suite coverage blob size and merge time | Pattern 4b | CI disk/time slightly off |
| A4 | Whole-buy property runs cost about 1 s each | Pattern 3 | slower CI if numRuns is high |
| A5 | `no-confusing-void-expression` fixes in `src/` that change a returned promise | Pitfall 2 | a fix could change behavior; recordings catch it |
| A6 | `.gitignore` coverage of `.vitest-reports/` | Runtime State | stray files in `git status` |

## Open Questions (operator decisions)

1. **AUD-TESTU-022 needs jsdom + testing-library**, which are not in D-13. Approve them, use `react-dom/server` for the static cases, or delete under R9 (Pitfall 8).
2. **A won't-fix closure has no register outcome**, and `CLOSURE_RECORD_PHASES` lacks `'28'`. The tool and PROTOCOL change need the operator's approval, as Phase 27's D-49 did (Pitfall 7).
3. **`revert-proof.ts`** is imported by the register checker. Its fate belongs in the D-15 stop-1 list (Table H).

## Sources

### Primary (verified this session)
- ethers 6.17.0 source: `node_modules/ethers/lib.esm/abi/interface.js:685-809,1080-1100`, `abi/coders/{number,address,boolean,array,tuple}.js`, `contract/contract.js:234-264,545,652`, `providers/abstract-provider.js:1076,1153,1172`
- Scratch spikes: `spike-iface.mjs` (28 cases), ethers patch over 7 real-path files, abitype typing under tsc7/tsc6, fast-check unit file, Stryker ×6, lefthook ×3 clones, ESLint full JSON ×2, tsc7 with `noUncheckedIndexedAccess`, type-coverage ×5, Vitest blob merge
- Repository files: `.dependency-cruiser.cjs`, `vitest.config.ts`, `.github/workflows/test.yml`, `scripts/check-realpath-mocks.ts`, `scripts/check-vi-mock-paths.ts`, `scripts/check-empty-files.sh`, `.planning/audit/tools/lib.ts:86-97`, `.planning/audit/findings/AUD-TEST*.json`, `test/unit/sourceTextGate.test.ts:105-110`, `27-PLACEMENT.md §3, §6`, `27-MONEY-PATH.md:106-128`
- npm: `npm view lefthook@2.3.3` (postinstall, optionalDependencies)

### Secondary
- fast-check 4 → 5 migration guide, https://fast-check.dev/docs/migration-guide/from-4.x-to-5.x/ (read 2026-12-21)

## Metadata

**Confidence:** stack HIGH (installed and run); architecture HIGH (code read + spikes); pitfalls HIGH where marked V.
**Research date:** 2026-12-21. **Valid until:** 2027-01-04 (fast-check 5 is days old; lefthook and Stryker move fast).
