// test/realpath/operator/vitest.seeded-dashboard.config.ts
// Phase 24 plan 24-28 Task 10: the Vitest config of the seeded dashboard (operator-only; see seededDashboard.serve.ts
// for what it serves and how to use it). Run only through the operator's line:
//   node node_modules/vitest/vitest.mjs run --config test/realpath/operator/vitest.seeded-dashboard.config.ts
//
// One project, set up exactly as vitest.config.ts's realpath project (the ethers alias, test/rails/setup.cjs then
// test/realpath/harness/setup.ts, the rail ledger globalSetup, mockReset), so the file runs inside the railed
// real-path harness: the rails block every non-loopback connection and every data/ and .env access, and the harness
// supplies the simulated chain. The one addition is seededDashboardMain.ts (a globalSetup) so a Ctrl+C lets the worker
// delete its temp database before Vitest exits. Its only file is seededDashboard.serve.ts, which no other config
// includes: vitest.config.ts includes test/realpath/**/*.test.ts, and a .serve.ts file is not one.

import path from 'path';
import { defineConfig } from 'vitest/config';

const root = path.resolve(import.meta.dirname, '../../..');

export default defineConfig({
    root,
    envDir: false,
    test: {
        projects: [
            {
                extends: true,
                root,
                resolve: {
                    alias: [{ find: /^ethers$/, replacement: path.resolve(root, 'node_modules/ethers/lib.commonjs/index.js') }],
                },
                test: {
                    name: 'realpath-seeded-dashboard',
                    include: ['test/realpath/operator/seededDashboard.serve.ts'],
                    testTimeout: 15000,
                    environment: 'node',
                    mockReset: true,
                    setupFiles: ['test/rails/setup.cjs', 'test/realpath/harness/setup.ts'],
                    globalSetup: ['test/rails/ledgerRun.ts', 'test/realpath/operator/seededDashboardMain.ts'],
                    env: { CSB_RAIL_PROJECT: 'realpath-seeded-dashboard' },
                },
            },
        ],
    },
});
