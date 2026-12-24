// Plan 28-47 (TEST-09, D-14): the Vitest config Stryker uses inside the throwaway clone (run.sh copies it there).
// It mirrors the unit and realpath projects of the root vitest.config.ts. The fork project is left out: its global
// setup starts Hardhat and Stryker's Vitest runner has no project filter. The test files come from run.sh through
// CSB_MUT_UNIT and CSB_MUT_REAL (comma-separated), so one config serves the six modules.
import { defineConfig } from 'vitest/config';

const list = (key: string): string[] => (process.env[key] ?? '').split(',').filter(Boolean);

const project = (name: string, include: string[], testTimeout: number, setup: string) => ({
    extends: true as const,
    test: {
        name,
        include,
        testTimeout,
        environment: 'node' as const,
        mockReset: true,
        setupFiles: ['test/rails/setup.cjs', setup],
        globalSetup: ['test/rails/ledgerRun.ts'],
        env: { CSB_RAIL_PROJECT: name },
    },
});

const unit = list('CSB_MUT_UNIT');
const real = list('CSB_MUT_REAL');

export default defineConfig({
    envDir: false,
    test: {
        projects: [
            ...(unit.length > 0 ? [project('unit', unit, 5000, 'test/rails/initSetup.ts')] : []),
            ...(real.length > 0 ? [project('realpath', real, 15000, 'test/realpath/harness/setup.ts')] : []),
        ],
    },
});
