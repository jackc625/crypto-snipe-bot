---
phase: "25"
fixed_at: 2026-12-10T16:30:00Z
review_path: .planning/phases/25-behavior-neutral-cleanup-dependencies/25-REVIEW.md
iteration: 1
findings_in_scope: 62
fixed: 53
skipped: 9
status: partial
---

# Phase 25: Code Review Fix Report

**Fixed at:** 2026-12-10
**Source review:** .planning/phases/25-behavior-neutral-cleanup-dependencies/25-REVIEW.md
**Iteration:** 1
**Scope:** all 48 numbered findings (15 WR + 33 IN, 5 necessity) plus the 14 "Pre-existing (not counted)" items, listed here as PRE-A1, PRE-A2, PRE-B1..B4, PRE-C1..C3, PRE-D1..D4, PRE-E1 in the order REVIEW.md gives them.

**Summary:**
- Items in scope: 62 (48 numbered + 14 pre-existing)
- Fixed: 53 (41 numbered, 4 of them in part with the rest needing a ruling; 12 pre-existing)
- Not applied: 9
  - 6 need an operator ruling (WR-01, IN-02, IN-07, IN-09, PRE-A1, PRE-A2)
  - 2 need an independent assertion-edit reviewer before anything can change (WR-91, IN-95)
  - 1 is deferred because it needs a network install (IN-33, owner Phase 26)
- Where verification ran: the main checkout (`workflow.use_worktrees` is false, so no worktree was made). Every number below can be reproduced from this tree.
- Process: no `src/` runtime behavior was changed. Each fix ran only its own tests. Bug fixes in code or rails went failing test first (`test(25-review)` RED commit, then `fix`). No full-suite run, no repeated run, no revert proof.

## Fixed Issues

Each entry: commit(s), then what changed. "Fork run" means the file is listed under "Needs operator fork run".

### Warnings

- **WR-30** (`251d1324`): corrected the comment at `scripts/preflight.ts:40-41`. It now names the change: the `[dotenv@17.2.0] injecting env` stdout line is gone, and `--json` output starts with JSON. 25-16-SUMMARY.md records it as an output change. Bringing a signal back is listed under "Needs operator ruling".
- **WR-31** (`2b847be4`): README, DEVELOPMENT and GETTING-STARTED now name Node 26.15.0 from `.nvmrc` (engines `>=26.15.0`; CI reads it through `node-version-file`). The npm entry is 11.21.3. going-live section 7 now says to use the `.nvmrc` Node by absolute path.
- **WR-32** (`51dccd96`): ARCHITECTURE and TESTING no longer name `retry.ts`, `safetyProviders/types.ts`, `honeypotIs.ts` (also removed from the diagram), `fork/teardown.ts` or `test/fixtures/chainConfig.ts`.
- **WR-33** (`2fcccfb0`): changes to the docs:
  - Env loading now points at `src/env/loadEnv.ts`.
  - The README dependency list now matches package.json: uuid replaced by `crypto.randomUUID()`, better-sqlite3 ^13.2.0, ethers 6.17.0, express ^5.3.0, helmet ^9.0.0, ws ^8.23.2 with its override, axios 1.22.0, pino ^10.4.0, dotenv 18.0.10. It also lists four vitest projects, plus prettier, knip and depcruise.
  - DEVELOPMENT documents Prettier.
  - The runbook installs with `npm ci` and `npm ci --prefix dashboard`.
- **WR-34** (`e0d814bc`, `f4511c8b`): the CI `test` job (which has the root install the deploy CLI needs) now runs `npm ci` and `npx tsc --noEmit` in `contracts/`. The second commit dropped `-p tsconfig.json`. With it, knip's workflow parser read `contracts/tsconfig.json` against the root dependencies (unlisted chai, unresolved hardhat and mocha). The "three type checks" wording became four, in test.yml and the README.
- **WR-35** (`acad8c45`), necessity: deleted `serializerRecordDirname()` and its comparison. The runtime record-file check now names the folder in its failure message.
- **WR-50** (`8edd4637` RED, `5ae9c072`): the wrapped native `Database` constructor refuses any open that carries a descriptor (args 8/9), with a ledger entry. The rails header says so. The new case is in `test/unit/rails/dbTripwireSetup.test.ts`.
- **WR-51** (`f1400e78` RED, `129f19fb`): `BSCSCAN_API_KEY`, `BASESCAN_API_KEY` and `ARBISCAN_API_KEY` were added to `EXTRA_SCRUB_KEYS`. Any `*_API_KEY`, `*_PRIVATE_KEY`, `*_SECRET` or `*_TOKEN` name is now scrubbed too (essential keys are still never deleted). An envSentinel case plants each one.
- **WR-52** (`05a941f4`): the `@nomiclabs/*` and `ethereum-waffle` checks now run over both `package.json` and `contracts/package.json`.
- **WR-70** (`aa8b5549`), fork run: captureRehearsal's recording logger reads the `exit_state` row and the buy status synchronously at `exit.full.close-pending`. Stage 1 asserts on that snapshot.
- **WR-71** (`63f8a057`), fork run: exitStatePersistence Test 3 seeds `probeAmountRaw` and `tokenDecimals`, as Test 1 does. It now asserts that the probe is kept, `high_water_mark >= 1_500_000` and `trailing_activated === 1` after the failed-held resume. The bound is `>=` because the mark can only rise.
- **WR-90** (`52031236`): the AUD-BUY-032 presence check covers `.mjs .js .mts .ts .jsx .tsx .json` and their `index.*` forms. The edit is outside the call text, so it is listed for independent review.
- **WR-92** (`14cc38b9`): the AUD-DB-005 knownBug `actualPlain` now names the hold-back (D-03, `loadLegacyLogOrder.ts`). The register note was rewritten through `set-triage.ts` (same outcome `confirmed`, note merged). Its Phase 29 reading: removing the hold-back, or a lazy level, flips the claim. The describe title is unchanged. `check.ts --stage triage` PASS.

### Info

- **IN-01** (`6c5ef154`), in part: the loader header now says which `DOTENV_*` options are pinned (PATH, OVERRIDE, QUIET) and which are not (ENCODING, FAST, DEBUG). Pinning the rest is a ruling.
- **IN-03** (`2ad42144`): the unused `log` and the `logger` import were removed from tokenSafety.ts.
- **IN-04** (`57c837b6`): the comment naming the deleted `isLiquiditySufficient` is gone.
- **IN-05** (`dc64e505`): the getProvider comments now say no production caller uses the legacy form. Only provider.test.ts reaches it. Deleting the fallback stays the Phase 29 HYG scope call the review names. This is not a necessity finding, and deleting it would change getWallet/getProvider error paths.
- **IN-06** (`abd375de`), in part: the comment now says why the four legacy CONFIG fields stay. Removing them changes `test/realpath/recordings/env/_baseline.json`, which holds CONFIG's values, so that part is a ruling.
- **IN-08** (`ff622a05`), necessity, in part: the unreachable `verdict === 'safe' ? evidence : null` ternaries and their optional chains were removed from both handlers in bot.ts (TypeScript narrows there). The unreachable builder words and the skip log's verdict field are set by rulings D-04 and D-05, so those parts are listed for a ruling.
- **IN-30** (`9105e689` RED, `23a7fd26`): check-empty-files.sh skips a gitlink by its index mode (160000) and reads `:0:<path>`. Any other cat-file failure now refuses the commit. Self-test cases g and h were added.
- **IN-31** (`20d35817`): the report path carries `crypto.randomUUID()` and is removed before Vitest runs. `assertNodeFloor('run-fork-suite')` is the first statement.
- **IN-32** (`8ede4d33`): the nodeFloor comment now says the check is the major only, by design (D-10/OD-13).
- **IN-34** (`0b210ecb`): the `ignition/` line is gone from `.prettierignore`.
- **IN-35** (`def41b3a`): README and both deploy steps in going-live say to run the root `npm ci` before the contracts deploy CLI.
- **IN-50** (`269227af`, `1af2e1cc`): the realMainnetGate.ts and setup.ts comments now say what forkHarnessGuards really checks: one awaited gate call outside a try-with-catch, not that it sits in a before-hook. Comment only.
- **IN-51** (`6c60f434`): the PowerShell GO wait now runs through `Stream.ReadAsync(...).Wait($capMs)`. A READY line with no pid is now a failed watch. AUD-BUY-001 (the launcher user) passed 6/6.
- **IN-52** (`fb674cd5`): `antiRugRegistry` and `chainStop` were added to `GUARDED_MODULES` (43/43).
- **IN-53** (`ca2fc56b`), necessity: removed the empty `vi.mock('.../anti-rug/detector')` from the 11 files (exitEngine 16 files, 119 tests pass).
- **IN-54** (`159bd7b0`): the header and Part A comments now describe the BigNumber scan.
- **IN-55** (`71d155f5` RED, `c932cc53`): `callsTo` counts a call made through an object only when it reaches the helper itself:
  - for an exported function, the receiver must be a namespace import of the module that declares it;
  - for a method or property function, the checker must resolve the property to that same declaration.
  - A fixture case covers both.
- **IN-56** (`acdc4a59`): new `test/helpers/envLockStep.ts` holds the single lock-step rule (a new file, as the review proposed). envExampleReadSync and envExampleSync both call it. selfcheck.cjs matches essential keys case-insensitively on win32. The selfcheck passed 12/12.
- **IN-70** (`4fcefcf4`), fork run: best-effort `evm_setIntervalMining [0]` added to the afterAll of deliberateBuyReplay, realLaunchReplay and exitStatePersistence.
- **IN-71** (`c1d0ebfd`): the `.bak` assertion now compares content with the imported JSON.
- **IN-72** (`fd95b200`): honeypots README step 6 now describes the single by-name fixture read.
- **IN-73** (`3d9b4672`): a separate case requires the committed Ignition record. The drift check now skips only when there is no ETH_RPC_URL.
- **IN-74** (`3c857929`), necessity, fork run: `checkerArtifact` is declared non-null and the three body re-checks are gone. realLaunchReplay also gained the `InterfaceAbi` cast, which clears its old type error.
- **IN-90** (`9581f5af`), test part: the arm-unbound test requires the logged error code `ANTIRUG_ARM_UNBOUND`. The alert reason text is a ruling (with IN-07).
- **IN-91** (`b5d36268`): the identity test now counts six guarded modules and has a `chainStop` entry (7/7).
- **IN-92** (`d1dadd8b`): a case pins the installed ws to 8.23.2, the version the fake was reviewed against.
- **IN-93** (`42a989d0`): the empty AUD-SCRIPTS-001 banner was removed.
- **IN-94** (`c4bcb7fc`): the env matrix keeps the loader's own names and file, and the coverage message names the loader file for them. The header now says these names are static inventory. Recordings are unchanged (137/137).

### Pre-existing

- **PRE-B1** (`c04b7366`): TESTING and CONFIGURATION now say tests never load `.env` (the SAFE-02 rails). TESTING lists the realpath project.
- **PRE-B2** (`8e7ba00f`): `npm test` = unit + integration + realpath, and `test:all` adds fork. `test:coverage` = unit + integration. `test:realpath` is listed.
- **PRE-B3** (`34df82a9`): the runbook uses `npx ts-node scripts/telegram-login.ts` in place of the pasted gen-session.ts.
- **PRE-B4** (`7856f9d1`): the README says only `npm run db:upgrade` migrates (schema 18, the ladder and the legacy import in dbSchema.ts). This covers lines 85, 86, 154, 193 and 412.
- **PRE-C1** (`30ca3e12`): the five bot-test mock sets now supply `stopAntiRugHttpPollers`, `getRegisteredPositions` (returns `[]`) and `rebindAntiRugPosition` (returns `false`), as an empty registry answers. inclusionReconciliation's `uninstallBotMocks` now also unmocks the registry. 48/48 pass.
- **PRE-C2** (`c5d79712` RED, `8cf7a24d` corrected RED, `24b05a76`): `process.dlopen` (which the `.node` loader also uses) wraps any addon that has better-sqlite3's Database shape. A copy under another name, loaded by `nativeBinding` path or object or by a direct dlopen, now refuses a protected database.
  - Why the first RED was replaced: it asked for every `nativeBinding` to be refused. A wrapper in the module cache cannot deliver that, because under Vitest's ESM import the test got a different `Database` object than `require.cache` held (seen in a temporary debug line, since removed).
  - Residual: an addon loaded before the rails install, as the header already records.
- **PRE-C3** (`c6d7bdb8` RED, `c03c10dc`): `protectedEnvHit` also blocks `<root>/contracts/.env*`.
- **PRE-D1** (`dcb94920`), fork run: realLaunchReplay sets `STOP_LOSS_PCT=30`, the key config reads (it set `STOP_LOSS_PERCENT`).
- **PRE-D2** (`53e9f745`), fork run: setup.ts starts Hardhat's own CLI (`process.execPath <hardhat bin> node --port 8545`) with `shell: false` and no `--fork <url>`. The node forks from `ETH_FORK_RPC_URL`, which the child env carries and `contracts/hardhat.config.ts` reads. hardhatChildEnv.test.ts (d) pins the new launch: no shell, no `--fork`, no rpcUrl.
- **PRE-D3** (`1aa42dcd`), fork run: a failed `addLiquidityETH` now fails the case unless the mode expects it and the revert matches. Expected: mode 1 ds-math-sub-underflow, mode 2 TRANSFER_FROM_FAILED or MAX_WALLET, mode 4 TRANSFER_FROM_FAILED or AMOUNT_TIER_BLOCKED.
- **PRE-D4** (`24184d19`):
  - The backoff cases now call `wsReconnectDelayMs` in provider.ts, which is exported for the test only (no runtime change). They pin the doubling, the 60 s cap and jitter that only shortens a delay.
  - The fallback self-copy case was removed: buyClaim and factoryRescan run the real HTTP fallback.
  - Run: 9/9 here, provider.test 8/8.
- **PRE-E1** (`8ea88ed6`): `withLauncher` collects the child's ledger before it throws a world fault, and reports a failure to collect it.

### Other commit

- `68f86581` chore: Prettier formatting of four files the fixes left unformatted. The AUD-DB-005 `actualPlain` line wrapped; the triage check still PASS.

## Skipped Issues

### Needs operator ruling (behavior change)

These change `src/` runtime behavior: operator-visible output, an HTTP code, env-loading results, alert text or order, or a golden-master recording. Phase 25 is behavior-neutral by contract, so none was applied.

| ID | File:line | Proposed change | Why it is a behavior change |
|----|-----------|-----------------|-----------------------------|
| WR-01 | `src/env/loadEnv.ts` (the `dotenv.config` call in `loadEnvOnce`) | Keep `res = dotenv.config(...)`. If `res.error` is set, write one stderr line. For ENOENT: `env: no .env at <path>; using the shell environment only`. Otherwise: `env: .env at <path> could not be read (<code>); using the shell environment only`. | New stderr output on every entry point (the bot and nine scripts). It may enter recordings that capture stderr. |
| WR-30 (rest) | `src/env/loadEnv.ts` | Optional: print one stderr line with the count of keys `loadEnvOnce` applied, to replace dotenv 17's lost stdout banner. | New operator-visible output. (The comment fix and the record were applied.) |
| IN-01 (rest) | `src/env/loadEnv.ts` (dotenv options) | Pass `encoding: 'utf8', debug: false` (and `fast: false` if dotenv 18 has it) explicitly. | Changes what a shell with `DOTENV_ENCODING`, `DOTENV_FAST` or `DOTENV_DEBUG` set loads or prints (env-loading results). |
| IN-02 | `src/env/loadEnv.ts` (`if (!(key in process.env))`) | Use `Object.prototype.hasOwnProperty.call(process.env, key)`. | Changes env-loading results for `.env` keys named like Object.prototype members (`constructor`, `toString`). This restores the pre-phase dotenv populate rule. |
| IN-06 (rest) | `src/config.ts:586-594` | Remove `factoryAddress`, `routerAddress`, `wethAddress`, `snipeAmountETH`, and point AUD-BUY-007's precondition (`:97-99`) at the scenario's own addresses. | `test/realpath/recordings/env/_baseline.json` holds CONFIG's values, so removing them re-records the golden master. The AUD-BUY-007 `router` local feeds the fixedBug path, so it is also an out-of-call edit needing independent review. |
| IN-07 / IN-90 (alert) | `src/exitEngine.ts:2764-2779` (restoreHeldAfterReorg) | Keep the caught error's code or message: `let antiRugWhy = 'no LP baseline'; ... catch (err) { antiRugWhy = 're-registration failed: ' + (err.code ?? err.message) }`, and print `NOT re-armed (${antiRugWhy}; inspect by hand)`. | Telegram alert text changes on the reorg-restore path. |
| IN-08 (rest) | `src/newTokenAlert.ts:16-36`; `src/bot.ts` skip logs (`honeypot: { verdict, method }`) | Type the builders' `honeypot` as `Extract<HoneypotResult, { verdict: 'safe' }>`, drop `VERDICT_WORD.unsafe/unknown` and the null arm, and log only `method`. | Contradicts rulings D-04 (three words; newTokenAlert.test.ts pins unsafe and unknown output) and D-05 (the skip log's verdict field). It also changes a log line. |
| IN-09 | `src/env/loadEnv.ts:38-40` (once-guard) | Remove the `Symbol.for` once-guard and its duplicate-instance test. | No production behavior change, but AC-14 (an approved acceptance criterion) requires the guard. The review itself says "no fix required unless AC-14 is revisited". |
| PRE-A1 | `src/api/middleware/auth.ts:40,50` | Type-check `apiKey` (a string of byte length equal to the key) before `.length`, `Buffer.from` and `timingSafeEqual`. Answer 401 or 400 instead of throwing. | A malformed body now gets an unhandled 500. The fix changes the HTTP response code. |
| PRE-A2 | `src/bot.ts:2663-2700` (V2 snipe) | Send the New-Token alert after the safety-bank verdict (skip it when the checks fail), as on V3. | Changes Telegram alert order and which alerts are sent. |

### Needs independent assertion-edit review

A fix author may not write `assertion_edits` records (PROTOCOL.md section 7). These need a gate reviewer.

- **WR-90:** AUD-BUY-032, claim `partial-honeypot-response-read-as-safe`. The `actual.honeypotIsAdapter` measurement changed meaning in 15dfae8a: a behavioral call became a file-presence check. This run then widened the extension list (`52031236`). Both edits are outside the call text, so the proof hash cannot see them.
- **WR-91:** the locals or helpers that feed fixedBug `actual` and were edited by 081e7eb2 (`graph.detector` to `graph.registry`) or 46011787 (AUD-BUY-028 `otherGatesPassed`). Each needs an `equivalent` judgment like AUD-ANTIRUG-008's (by inspection each is equivalent). Nothing was changed. The (ID, claim) list:
  - AUD-BUY-020 `link-by-latest-pending-row` (`registered`, :119)
  - AUD-EXIT-013 `antirug-resume-registers-first-v2-dex` (`registered`, :180)
  - AUD-BUY-002 `late-landing-after-throw-resolved-failed` (`armed()`, :179, call at :541)
  - AUD-TX-012 `reorged-sell-position-restored` (`registeredWithAntiRug`, :61)
  - AUD-EXIT-040 `whole-balance-partial-leaves-position-open` (`registeredWithAntiRug`, :55)
  - AUD-ANTIRUG-027 `kill-window-position-unregistered` and `restart-no-baseline-skipped-silently` (`registered()`, :41)
  - AUD-TX-031 `reorged-deliberate-private-buy-ends-failed`, `reorged-deliberate-public-buy-ends-failed` and `reorged-full-sell-row-removed` (`registered`, :72, feeding `observedState` at :310/317, :374/385 and :427)
  - AUD-BUY-028 `unicrypt-one-percent-lock-passes`, `mudra-one-percent-lock-passes`, `double-reported-lock-counted-twice` and `expired-allocations-counted-as-locked` (`otherGatesPassed`, :222-223)
  - The scanner change the review also offers (hash the declarations of identifiers that `correct`/`actual` reference) would re-hash every proof, so it was not attempted.
- **IN-95:** renaming `Graph.registry` to `antiRugRegistry` was not applied. The rename edits the AUD-ANTIRUG-008 fixedBug call text (`actual.resumedPositionRegistered` reads `graph.registry`), which changes its proof hash. `check.ts --stage phase24` would then need an `--assertion-edit` record that only an independent reviewer may write. It also touches every WR-91 helper above. Apply it once a reviewer can record the AUD-ANTIRUG-008 edit as `equivalent`.

### Deferred (cannot be done in this run)

- **IN-33** (`575603a7` records it): moving `@types/node` from 22 to 26.x needs `npm install` (network and lockfile changes). It is recorded in `deferred-items.md`, owner Phase 26 (Toolchain & ESM).

## Needs operator fork run

These fork files changed. They need `ETH_FORK_RPC_URL=<archive> npm run test:fork`. Checked here: `tsc -p tsconfig.fork24.json` exit 0, forkHarnessGuards plus forkShellOnly 24/24, and hardhatChildEnv. deliberateBuyReplay, realLaunchReplay, honeypotChecker, honeypotMultiAmount and setup.ts were also type-checked with a temporary tsconfig: no new errors; the 5 + 3 abi typing errors in the two honeypot files were already there.

- `test/fork/captureRehearsal.fork.test.ts`: WR-70, IN-74
- `test/fork/exitStatePersistence.fork.test.ts`: WR-71, IN-70, IN-74
- `test/fork/deliberateBuyReplay.fork.test.ts`: IN-70
- `test/fork/realLaunchReplay.fork.test.ts`: IN-70, IN-74, PRE-D1 (the stop now really sits at 30%)
- `test/fork/honeypotChecker.fork.test.ts`: PRE-D3
- `test/fork/honeypotMultiAmount.fork.test.ts`: PRE-D3
- `test/fork/setup.ts`: PRE-D2 (Hardhat now starts without a shell and forks from the env URL), IN-50 (comment)
- `test/fork/helpers/realMainnetGate.ts`: IN-50 (comment only)
- `test/fork/fixtures/honeypots/README.md`: IN-72 (doc only)
- `scripts/run-fork-suite.ts` (IN-31) is the fork wrapper itself and runs as part of the same command.

## Checks run once at the end (main checkout, Node 26.15.0)

| Command | Result |
|---------|--------|
| `tsc --noEmit -p tsconfig.json` | exit 0 |
| `tsc --noEmit -p tsconfig.bot.json` | exit 0 |
| `tsc --noEmit -p dashboard/tsconfig.json` | exit 0 |
| `tsc --noEmit -p tsconfig.fork24.json` | exit 0 |
| `tsc --noEmit` in `contracts/` (contracts/tsconfig.json, the new CI step) | exit 0 |
| `npm run format:check` | All matched files use Prettier code style (after `68f86581`) |
| `npm run knip` | exit 0 (after `f4511c8b`; one existing configuration hint about src/main.ts) |
| `npm run check:cycles` | no dependency violations (125 modules, 453 dependencies) |
| `npm run check:vi-mock` | 654 mock calls in 615 files, 0 violations |
| `npm run check:commits` | 0 violations, RESULT PASS |
| `npm run check:census -- --check-floor-history` | 0 problems |
| `check.ts --stage triage` | RESULT PASS fail=0 pending=0 warn=0 |
| `check.ts --stage phase24` | RESULT PASS through=D fail=0 pending=0 warn=0 (no fixedBug proof hash changed) |
| `node --require ./test/rails/preload.cjs test/rails/selfcheck.cjs` | 12/12 PASS |

`test/realpath/recordings/` was not touched (`git status` was clean after each commit).

---

_Fixed: 2026-12-10_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
