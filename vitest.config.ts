import { defineConfig } from 'vitest/config';

// SAFE-02 (Phase 22 plan 22-05): the Vitest main process loads NO .env file. No env-file
// loader is imported here, and `envDir: false` stops Vite reading .env / .env.local /
// .env.<mode>. Every worker installs the test rails from test/rails/*.cjs (per-project setup
// entries below), which scrub the env and load the inert test/.env.test sentinels; fork
// workers keep only the two FORK_SHELL_KEYS from the operator's shell. Each project's `env`
// label names the project in the rail ledger only; no rail decision reads it.
export default defineConfig({
    envDir: false,
    test: {
        projects: [
            {
                // Plan 28-32 (D-20): the dashboard render tests load React twice over, the dashboard's own copy
                // (dashboard/node_modules, imported by the components) and the root copy that
                // @testing-library/react and react-dom load. Two copies break hooks, so the components' react
                // and react-dom resolve from the root too: one copy, the one react-dom matches exactly.
                // dedupe picks a copy and swaps no module; no alias (the realpath project refuses one).
                extends: true,
                resolve: { dedupe: ['react', 'react-dom'] },
                test: {
                    name: 'unit',
                    include: ['test/unit/**/*.test.ts'],
                    testTimeout: 5000,
                    environment: 'node',
                    mockReset: true,
                    setupFiles: ['test/rails/setup.cjs', 'test/rails/initSetup.ts'],
                    globalSetup: ['test/rails/ledgerRun.ts'],
                    env: { CSB_RAIL_PROJECT: 'unit' },
                },
            },
            {
                extends: true,
                test: {
                    name: 'integration',
                    include: ['test/integration/**/*.test.ts'],
                    testTimeout: 15000,
                    environment: 'node',
                    mockReset: true,
                    setupFiles: ['test/rails/setup.cjs', 'test/rails/initSetup.ts'],
                    globalSetup: ['test/rails/ledgerRun.ts'],
                    env: { CSB_RAIL_PROJECT: 'integration' },
                },
            },
            {
                // Phase 23 plan 23-01 (CHAR-01, D-09, SPEC Amendment A-4): the real-path harness.
                // No resolve.alias (plan 26-10, AC-40): ethers loads as in production, its ESM build for
                // src/ and its CommonJS build inside @flashbots/ethers-provider-bundle. The gate
                // scripts/check-realpath-mocks.ts refuses an alias here, and
                // test/realpath/harness/chain.ts installSeams() proves the fake transport is on both.
                extends: true,
                test: {
                    name: 'realpath',
                    include: ['test/realpath/**/*.test.ts'],
                    testTimeout: 15000,
                    environment: 'node',
                    mockReset: true,
                    setupFiles: ['test/rails/setup.cjs', 'test/realpath/harness/setup.ts'],
                    globalSetup: ['test/rails/ledgerRun.ts'],
                    env: { CSB_RAIL_PROJECT: 'realpath' },
                },
            },
            {
                extends: true,
                test: {
                    name: 'fork',
                    include: ['test/fork/**/*.test.ts'],
                    testTimeout: 120000,
                    environment: 'node',
                    setupFiles: ['test/rails/setup-fork.cjs', 'test/rails/initSetup.ts'],
                    // Plan 24-04 Task 9 (review L106@0b6e6a0): the rail-ledger run record first, so its
                    // setup has created this run's project record before Hardhat starts and its
                    // teardown writes the run summary that verify-prod-untouched --require-ledger
                    // --expect-projects fork reads; then the Hardhat fork node.
                    globalSetup: ['test/rails/ledgerRun.ts', 'test/fork/setup.ts'],
                    env: { CSB_RAIL_PROJECT: 'fork' },
                    // All fork test FILES share ONE Hardhat fork node (globalSetup,
                    // port 8545) and transact as the same Hardhat account #0. Running
                    // files in parallel races that account's nonce across independent
                    // ethers providers ("nonce too high" / "nonce has already been
                    // used") and drains its shared ETH balance non-deterministically.
                    // Force sequential file execution so each file sees a consistent
                    // account nonce/balance. (Within a file, tests are already serial.)
                    fileParallelism: false,
                },
            },
        ],
        coverage: {
            provider: 'v8',
            include: ['src/**/*.ts'],
            exclude: ['src/dashboard/**', 'src/**/*.d.ts'],
            thresholds: {
                lines: 70,
                functions: 70,
                branches: 70,
                statements: 70,
            },
            reporter: ['text', 'html', 'json-summary'],
            reportsDirectory: './coverage',
        },
    },
});
