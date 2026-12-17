// test/unit/configEnvVar.test.ts
// Tests proving env vars control runtime behavior for STOP_LOSS_PCT and FLASHBOTS_AUTH_KEY.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
// NOTE: resolves to the mocked logger object (see vi.mock at lines 8-23 below).
import { logger } from '../../src/infra/logger.ts';
import { initForTest } from '../rails/initSetup.ts';

// ---- Mock dependencies ----

// Tests control env vars via setEnv/delete. src/config no longer loads .env (Phase 25 plan 25-15:
// entry points load it first through the shared loader), so nothing re-injects the vars these tests
// delete or set to empty, and no dotenv mock is needed.

// Mock logger to prevent real logging and capture process.exit calls
vi.mock('../../src/infra/logger.ts', () => ({
    logger: {
        child: () => ({
            info: vi.fn(),
            warn: vi.fn(),
            debug: vi.fn(),
            error: vi.fn(),
            fatal: vi.fn(),
        }),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        fatal: vi.fn(),
    },
}));

// Required env vars that must be set to prevent validateEnvVars from exiting
const REQUIRED_ENV = {
    PRIVATE_KEY: '0x' + '1'.repeat(64),
    ALCHEMY_URL: 'https://eth-rpc.example.com',
    TELEGRAM_BOT_TOKEN: 'test-bot-token',
    TELEGRAM_CHAT_ID: 'test-chat-id',
    // Plan 27-17 (AC-29, OD-63): a Telegram API ID is a whole number (the listener parseInts it).
    TELEGRAM_API_ID: '12345',
    TELEGRAM_API_HASH: 'test-api-hash',
    TELEGRAM_SESSION: 'test-session-string',
    DASHBOARD_API_KEY: 'test-dashboard-key',
};

// Track env vars we set so we can clean them up
const envKeysToClean: string[] = [];

function setEnv(key: string, value: string): void {
    process.env[key] = value;
    envKeysToClean.push(key);
}

// Mock process.exit to prevent test runner termination
const mockExit = vi.spyOn(process, 'exit').mockImplementation((() => {
    throw new Error('process.exit called');
}) as never);

// Handle on the vi.fn() declared inside the top-level vi.mock block above.
// We use vi.mocked(logger).fatal to ENSURE we are asserting on the SAME
// fn the mock exposes, not a new spy layered on top. Do NOT replace this with
// a separate spyOn for logger.fatal — that would create a second layer over the mock.
const mockFatal = vi.mocked(logger).fatal as ReturnType<typeof vi.fn>;

/**
 * Plan 27-19 (D-08, AC-21): the boot's settings validation no longer runs when its module loads; the boot
 * calls it on the root logger, as this does (the mocked one), where the import ran it before.
 */
async function validate(): Promise<void> {
    const { validateEnvVars } = await import('../../src/config/requiredEnv.ts');
    validateEnvVars(logger);
}

beforeEach(() => {
    vi.resetModules();
    // Set all required env vars
    for (const [key, value] of Object.entries(REQUIRED_ENV)) {
        setEnv(key, value);
    }
    mockExit.mockClear();
    // Re-apply the throwing implementation after vitest's mockReset: true (config)
    // which strips spy implementations before each test.
    mockExit.mockImplementation((() => {
        throw new Error('process.exit called');
    }) as never);
    mockFatal.mockClear();
});

afterEach(() => {
    // Clean up all env vars set during test
    for (const key of envKeysToClean) {
        delete process.env[key];
    }
    envKeysToClean.length = 0;
});

// Plan 27-17 (OD-63): the legacy CONFIG module is gone. A value is read from the exit config
// (src/exit/config.ts buildExitConfig, the reader that took CONFIG's stopLossPercent), and the boot's
// settings validation is the module the legacy CONFIG module loaded first (src/config/requiredEnv.ts).
describe('STOP_LOSS_PCT env var', () => {
    it('uses STOP_LOSS_PCT value when set', async () => {
        setEnv('STOP_LOSS_PCT', '15');
        const { buildExitConfig } = await import('../../src/exit/config.ts');
        await initForTest();
        expect(buildExitConfig().stopLossPct).toBe(15);
    });

    it('defaults to 25 when STOP_LOSS_PCT not set', async () => {
        delete process.env.STOP_LOSS_PCT;
        const { buildExitConfig } = await import('../../src/exit/config.ts');
        await initForTest();
        expect(buildExitConfig().stopLossPct).toBe(25);
    });

    // Phase 24 plan 24-09 Task 4 (AUD-EXIT-016, OD-46, D-22): the old case "defaults to 25 when
    // STOP_LOSS_PCT is non-numeric" pinned the fail-open fallback; its counterpart: the load refuses,
    // naming the key and its range (and 0, which sells at entry, is refused too).
    // Phase 27 plan 27-17 (AC-29, OD-63): the boot's schema validation refuses first, with the same
    // text in one fatal line ('Invalid environment variables'), then exit 1.
    it('refuses to load when STOP_LOSS_PCT is non-numeric or 0, naming the key', async () => {
        setEnv('STOP_LOSS_PCT', 'abc');
        await expect(validate()).rejects.toThrow('process.exit called');
        expect(mockFatal).toHaveBeenCalledWith(
            { invalid: ['STOP_LOSS_PCT (set to abc) is not valid: expected number from 0 to 99, not 0 (percent); leave it empty to use the default 25'] },
            'Invalid environment variables',
        );
        vi.resetModules();
        mockFatal.mockClear();
        setEnv('STOP_LOSS_PCT', '0');
        await expect(validate()).rejects.toThrow('process.exit called');
        expect(mockFatal).toHaveBeenCalledWith(
            { invalid: [expect.stringContaining('STOP_LOSS_PCT (set to 0) is not valid')] },
            'Invalid environment variables',
        );
    });

    it('refuses TRAILING_MIN_PCT above TRAILING_MAX_PCT, naming both keys', async () => {
        setEnv('TRAILING_MIN_PCT', '30');
        setEnv('TRAILING_MAX_PCT', '20');
        await expect(validate()).rejects.toThrow('process.exit called');
        expect(mockFatal).toHaveBeenCalledWith(
            { invalid: [expect.stringContaining('TRAILING_MIN_PCT (30) must not exceed TRAILING_MAX_PCT (20)')] },
            'Invalid environment variables',
        );
    });

    it('an empty STOP_LOSS_PCT means the default 25 (D-19)', async () => {
        setEnv('STOP_LOSS_PCT', '');
        const { buildExitConfig } = await import('../../src/exit/config.ts');
        await initForTest();
        expect(buildExitConfig().stopLossPct).toBe(25);
    });
});

describe('FLASHBOTS_AUTH_KEY conditionality', () => {
    it('does not require FLASHBOTS_AUTH_KEY globally', async () => {
        // Explicitly remove FLASHBOTS_AUTH_KEY
        delete process.env.FLASHBOTS_AUTH_KEY;
        // validateEnvVars should NOT call process.exit
        const { validateEnvVars } = await import('../../src/config/requiredEnv.ts');
        await initForTest();
        expect(validateEnvVars).toBeDefined();
        validateEnvVars(logger);
        expect(mockExit).not.toHaveBeenCalled();
    });

    it('BSC-only deployment without FLASHBOTS_AUTH_KEY does not fail validateEnvVars', async () => {
        delete process.env.FLASHBOTS_AUTH_KEY;
        setEnv('ENABLED_CHAINS', 'bsc');
        // validateEnvVars should NOT exit -- chainRegistry handles conditional validation
        const { validateEnvVars } = await import('../../src/config/requiredEnv.ts');
        await initForTest();
        expect(validateEnvVars).toBeDefined();
        validateEnvVars(logger);
        expect(mockExit).not.toHaveBeenCalled();
    });
});

describe('STOP_LOSS_PCT integration with exitEngine', () => {
    it('buildExitConfig uses CONFIG.stopLossPercent from env', async () => {
        setEnv('STOP_LOSS_PCT', '10');
        // Plan 27-17 (OD-63): the legacy CONFIG module is gone; the exit config reads STOP_LOSS_PCT itself.
        const { buildExitConfig } = await import('../../src/exit/config.ts');
        await initForTest();
        // Verify the config value is correctly set from env
        expect(buildExitConfig().stopLossPct).toBe(10);
        // This proves the chain: env var -> the config reader -> exitConfig
    });

    // Own limit (orchestrator, phase 23 wave 13 gate, 2026-11-12): this test pays the cold import
    // of src/exitEngine in its body. Measured 2.6 s in the full parallel run (53% of the 5 s unit
    // testTimeout) and 0.8 s alone. Root fix is Phase 28 (deferred-items.md, cold-import class).
    it('custom STOP_LOSS_PCT flows through to exitConfig.stopLossPct', { timeout: 20_000 }, async () => {
        setEnv('STOP_LOSS_PCT', '18');
        // Mock exitManager dependency needed by exitEngine
        vi.doMock('../../src/infra/concurrency/exitManager.ts', () => ({
            tryAcquireSellLock: vi.fn(),
            releaseSellLock: vi.fn(),
            registerExitMonitor: vi.fn(),
        }));
        vi.doMock('../../src/infra/db/index.ts', () => ({
            listChainStops: { all: () => [] },
            insertChainStop: { run: () => ({ changes: 1 }) },
            deleteChainStop: { run: () => ({ changes: 1 }) }, // plan 24-28 Task 4 (AUD-API-028, D-259): no saved chain stop
            insertExitState: { run: vi.fn() },
            getExitState: { get: vi.fn() },
            updateExitState: { run: vi.fn() },
        }));
        const { buildExitConfig } = await import('../../src/exit/exitEngine.ts');
        await initForTest();
        const exitConfig = buildExitConfig();
        expect(exitConfig.stopLossPct).toBe(18);
    });
});

describe('DASHBOARD_API_KEY env var (INT-DASHBOARD-API-KEY, D-07/D-11, Codex MEDIUM payload assertion)', () => {
    it('calls process.exit AND logs a fatal payload naming DASHBOARD_API_KEY when the var is unset', async () => {
        // beforeEach has set DASHBOARD_API_KEY from the REQUIRED_ENV fixture.
        // Explicitly remove it to simulate a deployment where the operator forgot it.
        delete process.env.DASHBOARD_API_KEY;

        await expect(validate()).rejects.toThrow('process.exit called');
        expect(mockExit).toHaveBeenCalledWith(1);

        // Codex MEDIUM review assertion: the fatal log must name the missing var,
        // not just signal that SOMETHING exited. Operators rely on this message
        // to diagnose config problems. The shape matches src/config.ts:70-73:
        //     logger.fatal({ missing: [...] }, 'Missing required environment variables')
        expect(mockFatal).toHaveBeenCalled();
        expect(mockFatal).toHaveBeenCalledWith(
            expect.objectContaining({
                missing: expect.arrayContaining([expect.stringContaining('DASHBOARD_API_KEY')]),
            }),
            expect.any(String),
        );
    });

    it('does not exit and does not log fatal when DASHBOARD_API_KEY is set to a non-empty string', async () => {
        setEnv('DASHBOARD_API_KEY', 'any-valid-key-value');
        const { validateEnvVars } = await import('../../src/config/requiredEnv.ts');
        await initForTest();
        expect(validateEnvVars).toBeDefined();
        validateEnvVars(logger);
        expect(mockExit).not.toHaveBeenCalled();
        expect(mockFatal).not.toHaveBeenCalled();
    });

    it('calls process.exit AND logs a fatal payload naming DASHBOARD_API_KEY when the var is an empty string', async () => {
        setEnv('DASHBOARD_API_KEY', '');

        await expect(validate()).rejects.toThrow('process.exit called');
        expect(mockExit).toHaveBeenCalledWith(1);

        // Same payload-shape assertion as the "unset" case — matches
        // src/config.ts validateEnvVars() call shape exactly.
        expect(mockFatal).toHaveBeenCalled();
        expect(mockFatal).toHaveBeenCalledWith(
            expect.objectContaining({
                missing: expect.arrayContaining([expect.stringContaining('DASHBOARD_API_KEY')]),
            }),
            expect.any(String),
        );
    });
});
