// test/unit/configEnvVar.test.ts
// Tests proving env vars control runtime behavior for STOP_LOSS_PCT and FLASHBOTS_AUTH_KEY.
//
// Phase 28 plan 28-29 Task 2 (D-07, AUD-TESTU-015, AUD-TESTU-023): the exit-manager and database fakes are
// removed; the exit engine case loads the real modules on the file's temporary database (test/rails/initSetup.ts),
// so every statement the exit engine imports is the real one. The env goes through vi.stubEnv, restored after
// each case, and the process.exit spy is typed without a cast.

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
// NOTE: resolves to the mocked logger object (see vi.mock at lines 8-23 below).
import { logger } from '../../src/infra/logger.ts';
import { initForTest } from '../rails/initSetup.ts';

// ---- Mock dependencies ----

// Tests control env vars via vi.stubEnv. src/config no longer loads .env (Phase 25 plan 25-15:
// entry points load it first through the shared loader), so nothing re-injects the vars these tests
// unset or set to empty, and no dotenv mock is needed.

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

/** process.exit's stand-in: it throws, so the test runner survives and the exit is recorded. */
function throwOnExit(): never {
    throw new Error('process.exit called');
}

// Spy on process.exit to prevent test runner termination
const mockExit = vi.spyOn(process, 'exit').mockImplementation(throwOnExit);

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
        vi.stubEnv(key, value);
    }
    mockExit.mockClear();
    // Re-apply the throwing implementation after vitest's mockReset: true (config)
    // which strips spy implementations before each test.
    mockExit.mockImplementation(throwOnExit);
    mockFatal.mockClear();
});

afterEach(() => {
    vi.unstubAllEnvs();
});

// Plan 27-17 (OD-63): the legacy CONFIG module is gone. A value is read from the exit config
// (src/exit/config.ts buildExitConfig, the reader that took CONFIG's stopLossPercent), and the boot's
// settings validation is the module the legacy CONFIG module loaded first (src/config/requiredEnv.ts).
describe('STOP_LOSS_PCT env var', () => {
    it('uses STOP_LOSS_PCT value when set', async () => {
        vi.stubEnv('STOP_LOSS_PCT', '15');
        const { buildExitConfig } = await import('../../src/exit/config.ts');
        await initForTest();
        expect(buildExitConfig().stopLossPct).toBe(15);
    });

    it('defaults to 25 when STOP_LOSS_PCT not set', async () => {
        vi.stubEnv('STOP_LOSS_PCT', undefined);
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
        vi.stubEnv('STOP_LOSS_PCT', 'abc');
        await expect(validate()).rejects.toThrow('process.exit called');
        expect(mockFatal).toHaveBeenCalledWith(
            { invalid: ['STOP_LOSS_PCT (set to abc) is not valid: expected number from 0 to 99, not 0 (percent); leave it empty to use the default 25'] },
            'Invalid environment variables',
        );
        vi.resetModules();
        mockFatal.mockClear();
        vi.stubEnv('STOP_LOSS_PCT', '0');
        await expect(validate()).rejects.toThrow('process.exit called');
        expect(mockFatal).toHaveBeenCalledWith(
            { invalid: [expect.stringContaining('STOP_LOSS_PCT (set to 0) is not valid')] },
            'Invalid environment variables',
        );
    });

    it('refuses TRAILING_MIN_PCT above TRAILING_MAX_PCT, naming both keys', async () => {
        vi.stubEnv('TRAILING_MIN_PCT', '30');
        vi.stubEnv('TRAILING_MAX_PCT', '20');
        await expect(validate()).rejects.toThrow('process.exit called');
        expect(mockFatal).toHaveBeenCalledWith(
            { invalid: [expect.stringContaining('TRAILING_MIN_PCT (30) must not exceed TRAILING_MAX_PCT (20)')] },
            'Invalid environment variables',
        );
    });

    it('an empty STOP_LOSS_PCT means the default 25 (D-19)', async () => {
        vi.stubEnv('STOP_LOSS_PCT', '');
        const { buildExitConfig } = await import('../../src/exit/config.ts');
        await initForTest();
        expect(buildExitConfig().stopLossPct).toBe(25);
    });
});

describe('FLASHBOTS_AUTH_KEY conditionality', () => {
    it('does not require FLASHBOTS_AUTH_KEY globally', async () => {
        // Explicitly remove FLASHBOTS_AUTH_KEY
        vi.stubEnv('FLASHBOTS_AUTH_KEY', undefined);
        // validateEnvVars should NOT call process.exit
        const { validateEnvVars } = await import('../../src/config/requiredEnv.ts');
        await initForTest();
        expect(validateEnvVars).toBeDefined();
        validateEnvVars(logger);
        expect(mockExit).not.toHaveBeenCalled();
    });

    it('BSC-only deployment without FLASHBOTS_AUTH_KEY does not fail validateEnvVars', async () => {
        vi.stubEnv('FLASHBOTS_AUTH_KEY', undefined);
        vi.stubEnv('ENABLED_CHAINS', 'bsc');
        // validateEnvVars should NOT exit -- chainRegistry handles conditional validation
        const { validateEnvVars } = await import('../../src/config/requiredEnv.ts');
        await initForTest();
        expect(validateEnvVars).toBeDefined();
        validateEnvVars(logger);
        expect(mockExit).not.toHaveBeenCalled();
    });
});

describe('STOP_LOSS_PCT integration with exitEngine', () => {
    // Plan 28-33 (Phase 23 deferred cold-import item): the exit engine is imported once, warm, in beforeAll,
    // which runs against hookTimeout, not in a test body against testTimeout. buildExitConfig reads the env
    // when it is called, so the stubbed value below still reaches it through the exit engine's re-export.
    let exitEngine: typeof import('../../src/exit/exitEngine.ts');
    beforeAll(async () => {
        exitEngine = await import('../../src/exit/exitEngine.ts');
    });

    it('buildExitConfig uses CONFIG.stopLossPercent from env', async () => {
        vi.stubEnv('STOP_LOSS_PCT', '10');
        // Plan 27-17 (OD-63): the legacy CONFIG module is gone; the exit config reads STOP_LOSS_PCT itself.
        const { buildExitConfig } = await import('../../src/exit/config.ts');
        await initForTest();
        // Verify the config value is correctly set from env
        expect(buildExitConfig().stopLossPct).toBe(10);
        // This proves the chain: env var -> the config reader -> exitConfig
    });

    // Plan 28-29 (AUD-TESTU-023): the exit engine loads the real exit manager and the real database module
    // (the old factory named statements the module no longer exports).
    it('custom STOP_LOSS_PCT flows through to exitConfig.stopLossPct', async () => {
        vi.stubEnv('STOP_LOSS_PCT', '18');
        await initForTest();
        const exitConfig = exitEngine.buildExitConfig();
        expect(exitConfig.stopLossPct).toBe(18);
    });
});

/** The fatal payload's missing list when DASHBOARD_API_KEY is unset or empty: an entry naming it. */
const MISSING_NAMES_DASHBOARD_KEY: unknown = expect.arrayContaining([expect.stringContaining('DASHBOARD_API_KEY')]);

describe('DASHBOARD_API_KEY env var (INT-DASHBOARD-API-KEY, D-07/D-11, Codex MEDIUM payload assertion)', () => {
    it('calls process.exit AND logs a fatal payload naming DASHBOARD_API_KEY when the var is unset', async () => {
        // beforeEach has set DASHBOARD_API_KEY from the REQUIRED_ENV fixture.
        // Explicitly remove it to simulate a deployment where the operator forgot it.
        vi.stubEnv('DASHBOARD_API_KEY', undefined);

        await expect(validate()).rejects.toThrow('process.exit called');
        expect(mockExit).toHaveBeenCalledWith(1);

        // Codex MEDIUM review assertion: the fatal log must name the missing var,
        // not just signal that SOMETHING exited. Operators rely on this message
        // to diagnose config problems. The shape matches src/config.ts:70-73:
        //     logger.fatal({ missing: [...] }, 'Missing required environment variables')
        expect(mockFatal).toHaveBeenCalled();
        expect(mockFatal).toHaveBeenCalledWith(
            expect.objectContaining({
                missing: MISSING_NAMES_DASHBOARD_KEY,
            }),
            expect.any(String),
        );
    });

    it('does not exit and does not log fatal when DASHBOARD_API_KEY is set to a non-empty string', async () => {
        vi.stubEnv('DASHBOARD_API_KEY', 'any-valid-key-value');
        const { validateEnvVars } = await import('../../src/config/requiredEnv.ts');
        await initForTest();
        expect(validateEnvVars).toBeDefined();
        validateEnvVars(logger);
        expect(mockExit).not.toHaveBeenCalled();
        expect(mockFatal).not.toHaveBeenCalled();
    });

    it('calls process.exit AND logs a fatal payload naming DASHBOARD_API_KEY when the var is an empty string', async () => {
        vi.stubEnv('DASHBOARD_API_KEY', '');

        await expect(validate()).rejects.toThrow('process.exit called');
        expect(mockExit).toHaveBeenCalledWith(1);

        // Same payload-shape assertion as the "unset" case — matches
        // src/config.ts validateEnvVars() call shape exactly.
        expect(mockFatal).toHaveBeenCalled();
        expect(mockFatal).toHaveBeenCalledWith(
            expect.objectContaining({
                missing: MISSING_NAMES_DASHBOARD_KEY,
            }),
            expect.any(String),
        );
    });
});
