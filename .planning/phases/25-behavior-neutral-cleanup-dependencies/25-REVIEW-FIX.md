---
phase: "25"
fixed_at: 2026-12-10T20:30:00Z
review_path: .planning/phases/25-behavior-neutral-cleanup-dependencies/25-REVIEW.md
iteration: 2
findings_in_scope: 62
fixed: 58
skipped: 4
status: partial
---

# Phase 25: Code Review Fix Report

**Fixed at:** 2026-12-10 (iteration 1), 2026-12-10 (iteration 2: the operator's behavior rulings)
**Source review:** .planning/phases/25-behavior-neutral-cleanup-dependencies/25-REVIEW.md
**Iteration:** 2
**Scope:** all 48 numbered findings (15 WR + 33 IN, 5 necessity) plus the 14 "Pre-existing (not counted)" items, listed here as PRE-A1, PRE-A2, PRE-B1..B4, PRE-C1..C3, PRE-D1..D4, PRE-E1 in the order REVIEW.md gives them.

**Summary:**
- Items in scope: 62 (48 numbered + 14 pre-existing)
- Fixed: 57 (44 numbered, 13 pre-existing). Iteration 2 added WR-01, IN-02, IN-07 and PRE-A1, and completed the rest of WR-30, IN-01 and IN-90, under the operator's rulings of 2026-12-10 (cards OD-77 and OD-78, rulings D-13 and D-14).
- Not applied: 5
  - PRE-A2 was re-ruled by the operator with the premise fact ("Fix v2 and v3") and fixed by the orchestrator (iteration 3); no item needs an operator ruling now.
  - 1 is closed by operator ruling D-15: IN-09. The rest of IN-06 and IN-08 is closed too; both were already counted as fixed in part.
  - 2 need an independent assertion-edit reviewer before anything can change: WR-91, IN-95
  - 1 is deferred because it needs a network install: IN-33, owner Phase 26
- Where verification ran: the main checkout (`workflow.use_worktrees` is false, so no worktree was made). Every number below can be reproduced from this tree.
- Process, iteration 1: no `src/` runtime behavior was changed. Each fix ran only its own tests. Bug fixes in code or rails went failing test first (a `test(25-review)` RED commit, then `fix`). No full-suite run, no repeated run, no revert proof.
- Process, iteration 2: the decision records came first (`e0c0a898`). Then each approved item went failing test first: a `test(25-review)` RED commit, with RED shown by running that test, then a `behavior(25-review): <ID> ... (OD-77|OD-78)` commit. Each fix ran its own tests plus the realpath tests that pin the changed code. No recording changed in any pinned run, so nothing was re-recorded.

## Fixed Issues

Each entry: commit(s), then what changed. "Fork run" means the file is listed under "Needs operator fork run".

### Decision records (iteration 2)

- `e0c0a898` docs: card **OD-77** (env loader: WR-01, WR-30 rest, IN-01 rest, IN-02; decided `apply-all-four`) and card **OD-78** (IN-07/IN-90, PRE-A1, PRE-A2; decided `apply-all-three`). Both were written through `set-ruling.ts` from 25-CONTEXT.md rulings **D-13** and **D-14**, with ruling map entries `"OD-77": [D-13]` and `"OD-78": [D-14]`.
  - **D-15** records the operator's closing of IN-08 rest, IN-09 and IN-06 rest.
  - D-13 and D-14 each record that recordings may change only in a `behavior(25-review)` commit citing the card.
  - D-14 also records the PRE-A2 premise fact (see "Needs operator ruling").
  - `check.ts --stage triage` passed after the commit.

### Warnings

- **WR-01** (`4033ee5b` RED, `e0fcecbc` behavior, OD-77): `src/env/loadEnv.ts` keeps `dotenv.config`'s result. On an error it writes one stderr line and loads nothing:
  - ENOENT: `env: no .env at <path>; using the shell environment only`
  - any other error: `env: .env at <path> could not be read (<code or message>); using the shell environment only`
  - It writes to stderr, not the logger, because the loader runs first. Under Vitest it still returns before reading.
  - A railed child with VITEST unset whose cwd is the repo now prints the ENOENT line (the rails block the repo's `.env` with an ENOENT-coded error). Each `withVitestEnv: false` spawner was read: none requires an empty stderr.
- **WR-30** (`251d1324`; rest: `4e5e6f39` RED, `348cd65c` behavior, OD-77):
  - Iteration 1 corrected the comment at `scripts/preflight.ts:40-41`. It now names the change: the `[dotenv@17.2.0] injecting env` stdout line is gone, and `--json` output starts with JSON. 25-16-SUMMARY.md records it as an output change.
  - Iteration 2: a load that read the file writes one stderr line, `env: loaded <n> key(s) from <path> (<m> in the file, <k> already set by the shell, <h> held back)`. It prints counts only, once per process, never under Vitest. stdout is unchanged. The preflight comment now names the stderr line.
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

- **IN-01** (`6c5ef154`; rest: `cb3e827c` RED, `c4751dad` behavior, OD-77): iteration 1 corrected the header. Iteration 2 passes `encoding: 'utf8'`, `debug: false` and `fast: false`, so all six options dotenv 18 reads from `DOTENV_*` / `DOTENV_CONFIG_*` are pinned.
  - The test probe gained `--dotenv-shell`. It plants the three variables after the rails install (the rails scrub `DOTENV_*` at preload) and wraps dotenv's exported `parse` with a pass-through recorder, which shows the `fast` option it receives.
  - The two parsers agree on every edge input tried, so the recorder is how `fast` is observed.
- **IN-02** (`2afdb016` RED, `dc14566d` behavior, OD-77): "the shell wins" is now `Object.prototype.hasOwnProperty.call(process.env, key)`, dotenv's populate rule. A `.env` key named like an Object.prototype member (the test uses `toLocaleString`) now loads.
- **IN-03** (`2ad42144`): the unused `log` and the `logger` import were removed from tokenSafety.ts.
- **IN-04** (`57c837b6`): the comment naming the deleted `isLiquiditySufficient` is gone.
- **IN-05** (`dc64e505`): the getProvider comments now say no production caller uses the legacy form. Only provider.test.ts reaches it. Deleting the fallback stays the Phase 29 HYG scope call the review names. This is not a necessity finding, and deleting it would change getWallet/getProvider error paths.
- **IN-06** (`abd375de`), in part: the comment now says why the four legacy CONFIG fields stay. The rest is closed by operator ruling D-15 (see "Closed by operator ruling").
- **IN-07** (`1da19b4d` RED, `13030b6e` RED corrected, `c58e696e` behavior, OD-78): `restoreHeldAfterReorg` keeps why anti-rug was not re-armed.
  - No LP baseline: the alert still reads `anti-rug NOT re-armed (no LP baseline; inspect by hand)`.
  - The re-registration threw: `anti-rug NOT re-armed (re-registration failed: <code, or message>; inspect by hand)`.
  - The reason goes through `escapeTelegramMarkdown` (AUD-DB-027), because the alert is legacy Markdown and `ANTIRUG_ARM_UNBOUND`'s underscores would open an entity. That is why the RED expectation was corrected in its own commit before the fix.
- **IN-08** (`ff622a05`), necessity, in part: the unreachable `verdict === 'safe' ? evidence : null` ternaries and their optional chains were removed from both handlers in bot.ts (TypeScript narrows there). The rest is closed by operator ruling D-15 (see "Closed by operator ruling").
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
- **IN-90** (`9581f5af`; alert part with IN-07: `1da19b4d`, `13030b6e`, `c58e696e`, OD-78): the arm-unbound test requires the logged error code `ANTIRUG_ARM_UNBOUND`. It now also requires exactly one restore alert, giving that code as the reason and never "no LP baseline".
- **IN-91** (`b5d36268`): the identity test now counts six guarded modules and has a `chainStop` entry (7/7).
- **IN-92** (`d1dadd8b`): a case pins the installed ws to 8.23.2, the version the fake was reviewed against.
- **IN-93** (`42a989d0`): the empty AUD-SCRIPTS-001 banner was removed.
- **IN-94** (`c4bcb7fc`): the env matrix keeps the loader's own names and file, and the coverage message names the loader file for them. The header now says these names are static inventory. Recordings are unchanged (137/137).

### Pre-existing

- **PRE-A1** (`6ea5dde0` RED, `35f94ccd` behavior, OD-78): `loginHandler` no longer trusts the body's shape.
  - A body that is not an object (non-JSON, which Express 5 leaves undefined) reads as no key: 401, was a TypeError 500.
  - A present `apiKey` that is not a string (and not null) gets 400 `apiKey must be a string`. It was a 401, a 500, or, for an array of the key's own byte values, a successful login.
  - The key is compared as UTF-8 bytes of equal length before `timingSafeEqual`, so a non-ASCII key with a matching UTF-16 length gets 401 (was a RangeError 500).
  - Missing, null, empty and wrong string keys keep their 401, and the right key logs in as before.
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

- **PRE-A2** (iteration 3, by the orchestrator at the operator's request: "please no agent right now. Just do it yourself"): `53d360a1` docs (OD-78 and D-14 record the re-ruling "Fix v2 and v3" with the premise fact), `33141c1e` failing test (RED, both handlers), `f9b80e10` test formatting, `167685ef` behavior (OD-78): the V2 and V3 New-Token alerts are sent only after the safety bank passes, just before the "All ... safety checks passed, buying" line. New test test/realpath/newTokenAlertAfterSafety.test.ts (2/2); pinned realpath runs 13 files / 122 passed; v3HoneypotIntegration 3/3; newTokenAlert unit 34/34; no recording touched.

### Other commit

- `68f86581` chore: Prettier formatting of four files the fixes left unformatted. The AUD-DB-005 `actualPlain` line wrapped; the triage check still PASS.

## Skipped Issues

### Needs operator ruling (behavior change)

The operator ruled on 2026-12-10 (cards OD-77 and OD-78, rulings D-13, D-14 and D-15). Iteration 2 applied every approved item except PRE-A2, which the operator re-ruled ("Fix v2 and v3") and the orchestrator then fixed in iteration 3 (see Fixed Issues, Pre-existing). Nothing in this section is still open.

### Closed by operator ruling (keep D-04/D-05, AC-14; no baseline re-record)

Ruling D-15 (2026-12-10), operator's words: "Keep rulings, close them (Recommended)". Nothing was changed for these:

- **IN-06 rest** (`src/config.ts:586-594`): the four legacy CONFIG fields stay, and `test/realpath/recordings/env/_baseline.json` is not re-recorded.
- **IN-08 rest** (`src/newTokenAlert.ts`, the bot.ts skip logs): the three verdict words (D-04) and the skip log's verdict field (D-05) stay.
- **IN-09** (`src/env/loadEnv.ts` once-guard): the guard and its duplicate-instance test stay (AC-14).

### Needs independent assertion-edit review

A fix author may not write `assertion_edits` records (PROTOCOL.md section 7). These need a gate reviewer.

Iteration 2 edited no `fixedBug`/`knownBug` call, no `correct`/`actual`, and no local or helper that feeds one. Its test edits are in test/unit/env/loadEnv.test.ts, its probe fixture test/unit/env/fixtures/loadEnvProbe.ts, test/realpath/antiRugArmUnbound.test.ts and test/integration/api/auth.test.ts, and none of these holds a `fixedBug` or `knownBug` call. The items below are from iteration 1 and are unchanged.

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

Iteration 2, after `35f94ccd`, run one at a time:

| Command | Result |
|---------|--------|
| `tsc --noEmit -p tsconfig.json` | exit 0 |
| `tsc --noEmit -p tsconfig.bot.json` | exit 0 |
| `tsc --noEmit -p dashboard/tsconfig.json` | exit 0 |
| `tsc --noEmit -p tsconfig.fork24.json` | exit 0 |
| `npm run format:check` | All matched files use Prettier code style |
| `npm run knip` | exit 0 (the existing configuration hint about src/main.ts) |
| `npm run check:cycles` | no dependency violations (125 modules, 454 dependencies; exitEngine now imports `src/utils/telegramMarkdown.ts`) |
| `npm run check:vi-mock` | 654 mock calls in 615 files, 0 violations |
| `npm run check:commits` | 1713 commits judged, 0 violations, RESULT PASS |
| `npm run check:census -- --check-floor-history` | 0 problems |
| `check.ts --stage triage` | RESULT PASS fail=0 pending=0 warn=0 (also run right after `e0c0a898`: PASS) |
| `check.ts --stage partial` | RESULT PASS fail=0 pending=0 warn=0 |
| `check.ts --stage phase24 --through-wave D` | RESULT PASS through=D fail=0 pending=0 warn=0 (no fixedBug proof hash changed) |

Iteration 1's table (after `f4511c8b`) had the same results, plus `tsc --noEmit` in `contracts/` (exit 0) and the rails selfcheck (12/12 PASS). Iteration 2 touched neither.

`test/realpath/recordings/` was not touched in either iteration (`git status` was clean after each commit). No scenario was re-recorded.

---

_Fixed: 2026-12-10_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 2_
