<!-- generated-by: gsd-doc-writer -->
# Testing

## Test Framework and Setup

`crypto-snipe-bot` uses **[Vitest](https://vitest.dev/) 5.1.2** as its sole JavaScript/TypeScript test runner, configured with the v8 coverage provider (`@vitest/coverage-v8` 5.1.2). Solidity contracts under `contracts/` are tested separately via the Hardhat toolbox (`hardhat ^2.26.0` plus `@nomicfoundation/hardhat-toolbox ^6.1.0`), but the npm test scripts described below cover the TypeScript test suite only.

The Vitest configuration in `vitest.config.ts` declares **four independent test projects**:

| Project | Source path | `testTimeout` | Notes |
|---------|-------------|---------------|-------|
| `unit` | `test/unit/**/*.test.ts` | 5000 ms | `mockReset: true`, Node environment |
| `integration` | `test/integration/**/*.test.ts` | 15000 ms | `mockReset: true`, Node environment |
| `realpath` | `test/realpath/**/*.test.ts` | 15000 ms | The real bot modules on a fake chain (`test/realpath/harness/setup.ts`) |
| `fork` | `test/fork/**/*.test.ts` | 120000 ms | Spawns a forked Hardhat node via `test/fork/setup.ts` |

Tests never load `.env`. Every project runs the SAFE-02 test rails first (`test/rails/setup.cjs`, or `test/rails/setup-fork.cjs` for `fork`): they delete the app keys from the environment, load the committed inert sentinels in `test/.env.test`, and block any read of the real `.env`, the live `data/` folder and the network. The fork project takes only `ETH_FORK_RPC_URL` and `ALLOW_REAL_MAINNET` from the shell. No additional setup is required beyond installing dependencies:

```bash
npm ci
```

This is the install step CI uses (`.github/workflows/test.yml`): it installs exactly the committed lockfile, with peer-dependency checks on.

### Fork-test prerequisites

The `fork` project requires a JSON-RPC URL pointing to a real Ethereum mainnet node (Alchemy, Infura, etc.). Set `ETH_FORK_RPC_URL` in your shell before invoking `npm run test:fork`; it is read from the shell only (never from `.env`, and there is no fallback to any other variable), and the global setup hook in `test/fork/setup.ts` throws if it is missing. The setup hook also runs `npx hardhat compile --quiet` to produce contract artifacts and then spawns `npx hardhat node --fork <rpc> --port 8545`, waiting up to 30 s for the `Started HTTP` log line.

## Running Tests

The test commands are defined in `package.json` `scripts`:

```bash
# Run the default suite: unit + integration + realpath (the fork project is not included)
npm test

# Run every project, fork included (the fork tests need ETH_FORK_RPC_URL in the shell)
npm run test:all

# Run a single project
npm run test:unit
npm run test:integration
npm run test:realpath
npm run test:fork

# Run unit + integration + realpath with v8 coverage
npm run test:coverage
```

All scripts pass `--reporter=verbose` so each test name and assertion is printed. To filter to a specific test file or pattern, append a Vitest CLI argument:

```bash
# Single file
npx vitest run test/unit/riskManager.test.ts

# Filter by test name (substring match against describe/it strings)
npx vitest run -t "concurrent writes"

# Watch mode for iterative development (no script alias provided)
npx vitest --project unit
```

## Writing New Tests

### File naming and location

- Every test file ends in `.test.ts` (the only pattern matched by `vitest.config.ts`).
- Place files under the project directory that matches their scope:
  - `test/unit/` — pure-function and isolated-class tests with no network or filesystem dependencies.
  - `test/integration/` — multi-module flows that may use `express`/`ws` test servers; subdirectory `test/integration/api/` covers the dashboard API surface (`auth`, `chains`, `controls`, `health`, `positions`, `risk`, `trades`, `wsPush`).
  - `test/fork/` — end-to-end scenarios that interact with the spawned Hardhat fork (e.g. `snipeLifecycle.test.ts`).

### Test helpers

Two shared helpers under `test/helpers/` are reused throughout the suite:

- `test/helpers/testDb.ts` exports `createTestDb()`, which returns an isolated in-memory `better-sqlite3` instance preloaded with the production schema (`trades`, `exit_state`, indexes, `user_version = 4`). Use it for any test that touches the storage layer to guarantee zero cross-test contamination.
- `test/helpers/mockProvider.ts` exports `createMockProvider(overrides?)` and `createMockContract(methods?)`, which produce ethers v6-compatible provider and contract stubs backed by `vi.fn()`. Override individual methods by passing them in the argument object.

### Fixtures

Reusable test inputs live in `test/fixtures/`:

| File | Purpose |
|------|---------|
| `api.fixtures.ts` | Sample request/response payloads for dashboard API tests |
| `exitEngine.fixtures.ts` | Position/exit-state inputs for the exit engine |
| `receipt.fixtures.ts` | Synthetic transaction receipts for the receipt decoder |
| `tokenSafety.fixtures.ts` | Honeypot/safety-provider response fixtures |

### Conventions

- Import test primitives from `vitest`: `import { describe, it, expect, vi } from 'vitest';`.
- Each test must close any resources it opens (DB connections, intervals, child processes); `mockReset: true` in unit and integration projects ensures `vi.fn()` history is cleared between tests, but it does **not** clear handles.
- Match the existing style: top-level `describe(<feature> (<ticket id>))`, nested `describe` for sub-areas, and a brief comment header at the top of each file describing what is under test (see `test/unit/db.test.ts` for an example).

## Coverage Requirements

Branch coverage is judged per money-path area by `scripts/check-coverage-floors.ts`, on one merged report of the unit, integration and real-path suites. Each area needs at least 90% of its branches covered, on its own; branches the operator approved as unreachable (`scripts/coverage-unreachable.json`) are left out. Each area also has a stored floor in `scripts/coverage-floors.json`, its measured percent rounded down to a whole percent; a floor is lowered only by an operator decision named in the commit:

| Area | Folder |
|------|--------|
| buy | `src/execution/` |
| exit | `src/exit/` |
| anti-rug | `src/anti-rug/` |
| nonce | `src/infra/concurrency/` |
| submission | `src/submission/` |

Coverage is collected from `src/**/*.ts` with any `*.d.ts` files excluded. Reports are written to `./coverage/` in `text`, `html`, and `json-summary` formats; open `coverage/index.html` in a browser for the per-file breakdown.

## CI Integration

The repository ships a single GitHub Actions workflow at `.github/workflows/test.yml` (job name **`test`**, workflow name **`Tests`**). It runs on `push` and `pull_request` events targeting the `main` or `master` branches.

Steps executed on `ubuntu-latest` with the Node version in `.nvmrc` (no version matrix) and the npm cache enabled. Every step blocks the build:

1. `actions/checkout` and `actions/setup-node` (`node-version-file: '.nvmrc'`, npm cache), each pinned to a commit SHA with its tag in a comment
2. `npm ci` and `npm ci --prefix dashboard` (the unit suite renders dashboard components)
3. `npm run check:pins` (every `uses:` line is `owner/repo@<40-hex SHA> # vX.Y.Z`)
4. `npm run test:unit`, `npm run test:integration`, `npm run test:realpath`, each once, with coverage on and a blob report in `coverage/blobs/`
5. The gates: `check:recordings-compared -- --sole-run`, the coverage floors (the three blobs merged into one report, then `check:coverage-floors`), `check:vi-mock`, `check:realpath-mocks`, `check:census` (and `--check-floor-history`), `check:commits`, the `.todo` ban and the root-docs ban
6. `npm run typecheck` (TypeScript 7 over the root and dashboard tsconfigs, and the TypeScript 6 alias over the root)
7. `npm run check:smoke` (every entry point imported under plain Node in a railed child)
8. `npm run format:check`, `npm run lint` (any lint error or warning fails) and `npm run check:type-coverage`
9. The contracts install and its type check

The workflow token is read-only (`permissions: contents: read`). The contract jobs (`detect-contract-changes`, `hardhat-compile`, `slither`, `mythril`) run when `contracts/` changes.

The `fork` project is **not** executed in CI, since it requires an external mainnet RPC URL. Run `npm run test:fork` locally before merging changes that touch the snipe lifecycle, transaction manager, or any code path exercised under `test/fork/`.

To judge the coverage floors locally, write a JSON report and pass it to the gate: `npm run test:coverage -- --coverage.reporter=json && npm run check:coverage-floors -- coverage/coverage-final.json`.
