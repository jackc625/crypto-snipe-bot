// test/unit/envNumber.test.ts
// Phase 24 plan 24-02 Task 9 (D-19, D-20, D-22; AC-31): the shared numeric env parser. The cases drive
// a fixture spec table through the parser's `specs` parameter, so they never depend on which real
// keys are registered; one case reads the real SIGINT_GRACE_MS spec. Pure functions, no mocks.

import { must } from '../helpers/must.ts';
import { describe, expect, it } from 'vitest';
import {
    EnvNumberError,
    assertEnvNumbers,
    readChainEnvNumber,
    readChainEnvSetting,
    readEnvNumber,
    readOptionalEnvNumber,
    type ChainEnvNumberSpec,
    type EnvNumberSpec,
} from '../../src/config/envNumber.ts';

const SPECS: Record<string, EnvNumberSpec> = {
    INT_SETTING: { default: 5, min: 0, max: 100, integer: true, allowZero: true, unit: 'units', description: 'fixture integer key' },
    NUM_SETTING: { default: 1.5, min: 0, max: 10, integer: false, allowZero: true, unit: 'ETH', description: 'fixture number key' },
    POS_SETTING: { default: 3, min: 0, max: 10, integer: true, allowZero: false, unit: 'blocks', description: 'fixture positive key' },
    OPT_SETTING: {
        default: null,
        unsetText: 'no extra cap',
        min: 0,
        max: 100,
        integer: false,
        allowZero: false,
        unit: 'ETH',
        description: 'fixture optional key',
    },
};

const CHAIN_SPECS: Record<string, ChainEnvNumberSpec> = {
    WAIT_BLOCKS: {
        default: 3,
        defaults: { eth: 3, bsc: 12, base: 18, arb: 120 },
        min: 1,
        max: 1000,
        integer: true,
        allowZero: false,
        unit: 'blocks',
        description: 'fixture chain key',
    },
};

const read = (key: string, value: string | undefined) => readEnvNumber(key, value === undefined ? {} : { [key]: value }, SPECS);

/** The value refused, with the key, the value and the allowed range in the message. */
function refused(key: string, value: string, range: string): EnvNumberError {
    let caught: unknown;
    try {
        read(key, value);
    } catch (e) {
        caught = e;
    }
    expect(caught).toBeInstanceOf(EnvNumberError);
    const e = caught as EnvNumberError;
    expect(e.code).toBe('ENV_NUMBER_INVALID');
    expect(e.key).toBe(key);
    expect(e.value).toBe(value);
    expect(e.message).toContain(`${key} (set to ${value}) is not valid`);
    expect(e.message).toContain(range);
    return e;
}

describe('readEnvNumber: empty means the documented default (D-19)', () => {
    it('unset gives the default', () => {
        expect(read('INT_SETTING', undefined)).toBe(5);
    });
    it("'' gives the default", () => {
        expect(read('INT_SETTING', '')).toBe(5);
    });
    it('whitespace-only gives the default', () => {
        expect(read('INT_SETTING', '  ')).toBe(5);
    });
});

describe('readEnvNumber: a present value must be the whole decimal string, in range (AC-31)', () => {
    it("'10' reads 10", () => {
        expect(read('INT_SETTING', '10')).toBe(10);
    });
    it("' 7 ' is trimmed and reads 7", () => {
        expect(read('INT_SETTING', ' 7 ')).toBe(7);
    });
    it("'10.5' on a number spec reads 10.5", () => {
        expect(readEnvNumber('NUM_SETTING', { NUM_SETTING: '2.25' }, SPECS)).toBe(2.25);
    });
    it("'10.5' on an integer spec is refused", () => refused('INT_SETTING', '10.5', 'expected integer from 0 to 100 (units)'));
    it("'abc' is refused", () => refused('INT_SETTING', 'abc', 'from 0 to 100'));
    it("'ten' is refused", () => refused('INT_SETTING', 'ten', 'from 0 to 100'));
    it("'10abc' is refused (never read as 10)", () => refused('INT_SETTING', '10abc', 'from 0 to 100'));
    it("'NaN' is refused", () => refused('NUM_SETTING', 'NaN', 'expected number from 0 to 10 (ETH)'));
    it("'Infinity' is refused", () => refused('NUM_SETTING', 'Infinity', 'from 0 to 10'));
    it("'60s' is refused (never read as 60)", () => refused('INT_SETTING', '60s', 'from 0 to 100'));
    it("'1e3' is refused", () => refused('INT_SETTING', '1e3', 'from 0 to 100'));
    it("'0x10' is refused", () => refused('INT_SETTING', '0x10', 'from 0 to 100'));
    it("'-1' with min 0 is refused", () => refused('INT_SETTING', '-1', 'from 0 to 100'));
    it("'0' with allowZero false is refused", () => refused('POS_SETTING', '0', 'expected integer from 0 to 10, not 0 (blocks)'));
    it('the max boundary is accepted', () => {
        expect(read('INT_SETTING', '100')).toBe(100);
    });
    it('max + 1 is refused', () => refused('INT_SETTING', '101', 'from 0 to 100'));
    it('the error names the default to fall back to', () => {
        expect(refused('INT_SETTING', 'abc', 'from 0 to 100').message).toContain('leave it empty to use the default 5');
    });
});

describe('readOptionalEnvNumber: an optional key with no numeric default (review L221)', () => {
    const opt = (value: string | undefined) => readOptionalEnvNumber('OPT_SETTING', value === undefined ? {} : { OPT_SETTING: value }, SPECS);
    it('unset gives null (no invented default)', () => {
        expect(opt(undefined)).toBeNull();
    });
    it("'' gives null", () => {
        expect(opt('')).toBeNull();
    });
    it('whitespace-only gives null', () => {
        expect(opt('  ')).toBeNull();
    });
    it('a valid value reads as the number', () => {
        expect(opt('42.5')).toBe(42.5);
    });
    it("'abc' still throws, naming what unset means", () => {
        let caught: unknown;
        try {
            opt('abc');
        } catch (e) {
            caught = e;
        }
        expect(caught).toBeInstanceOf(EnvNumberError);
        expect((caught as Error).message).toBe(
            'OPT_SETTING (set to abc) is not valid: expected number from 0 to 100, not 0 (ETH); leave it empty to use the default no extra cap',
        );
    });
});

describe('programming errors (never an operator value problem)', () => {
    it('readEnvNumber on a default: null spec throws, naming readOptionalEnvNumber', () => {
        expect(() => readEnvNumber('OPT_SETTING', {}, SPECS)).toThrow(/has no numeric default; read it with readOptionalEnvNumber/);
    });
    it('an unregistered key throws', () => {
        expect(() => readEnvNumber('NOT_A_KEY', {}, SPECS)).toThrow(/NOT_A_KEY is not a registered numeric setting/);
    });
    it('readOptionalEnvNumber on a defaulted spec throws', () => {
        expect(() => readOptionalEnvNumber('INT_SETTING', {}, SPECS)).toThrow(/has a numeric default/);
    });
});

describe('readChainEnvNumber: <PREFIX>_<SUFFIX> with per-chain defaults', () => {
    it('each chain gets its own default, and a present value is parsed strictly', () => {
        expect(readChainEnvNumber('BSC', 'WAIT_BLOCKS', {}, CHAIN_SPECS)).toBe(12);
        expect(readChainEnvNumber('ARB', 'WAIT_BLOCKS', { ARB_WAIT_BLOCKS: '' }, CHAIN_SPECS)).toBe(120);
        expect(readChainEnvNumber('ETH', 'WAIT_BLOCKS', { ETH_WAIT_BLOCKS: '7' }, CHAIN_SPECS)).toBe(7);
        expect(() => readChainEnvNumber('ETH', 'WAIT_BLOCKS', { ETH_WAIT_BLOCKS: '7blocks' }, CHAIN_SPECS)).toThrow(
            /ETH_WAIT_BLOCKS \(set to 7blocks\) is not valid: expected integer from 1 to 1000 \(blocks\); leave it empty to use the default 3/,
        );
    });
});

describe('the real spec table', () => {
    it("readEnvNumber('SIGINT_GRACE_MS', {}) returns its documented default 8000", () => {
        expect(readEnvNumber('SIGINT_GRACE_MS', {})).toBe(8000);
    });
    it('SIGINT_GRACE_MS keeps the range the bot enforces today: 1..2147483647 ms', () => {
        expect(readEnvNumber('SIGINT_GRACE_MS', { SIGINT_GRACE_MS: '2147483647' })).toBe(2147483647);
        expect(readEnvNumber('SIGINT_GRACE_MS', { SIGINT_GRACE_MS: '1' })).toBe(1);
        expect(() => readEnvNumber('SIGINT_GRACE_MS', { SIGINT_GRACE_MS: '2147483648' })).toThrow(EnvNumberError);
        expect(() => readEnvNumber('SIGINT_GRACE_MS', { SIGINT_GRACE_MS: '0' })).toThrow(EnvNumberError);
    });
});

// Phase 24 plan 24-09 Task 1 (AUD-DB-001, D-19, D-20): the text-keeping chain read, the decimals
// limit for amounts the bot passes to parseEther, and the boot-wide read of every global key.
describe('readChainEnvSetting, maxDecimals and assertEnvNumbers (plan 24-09 Task 1)', () => {
    const AMOUNT: Record<string, ChainEnvNumberSpec> = {
        AMOUNT: {
            default: 0.01,
            defaults: { eth: 0.01, bsc: 0.05, base: 0.005, arb: 0.005 },
            min: 0,
            max: 1000,
            integer: false,
            allowZero: false,
            maxDecimals: 18,
            unit: 'native units',
            description: 'fixture amount key',
        },
    };
    it('returns the default with text null when unset or empty, and the trimmed text when set', () => {
        expect(readChainEnvSetting('BSC', 'AMOUNT', {}, AMOUNT)).toEqual({ value: 0.05, text: null });
        expect(readChainEnvSetting('BSC', 'AMOUNT', { BSC_AMOUNT: ' ' }, AMOUNT)).toEqual({ value: 0.05, text: null });
        expect(readChainEnvSetting('ETH', 'AMOUNT', { ETH_AMOUNT: ' 1.0 ' }, AMOUNT)).toEqual({ value: 1, text: '1.0' });
    });
    it('18 decimals are accepted, 19 are refused (parseEther accepts at most 18)', () => {
        expect(readChainEnvSetting('ETH', 'AMOUNT', { ETH_AMOUNT: '0.000000000000000001' }, AMOUNT).text).toBe('0.000000000000000001');
        expect(() => readChainEnvSetting('ETH', 'AMOUNT', { ETH_AMOUNT: '0.0000000000000000001' }, AMOUNT)).toThrow(
            'ETH_AMOUNT (set to 0.0000000000000000001) is not valid: expected number from 0 to 1000, not 0, at most 18 decimals (native units); leave it empty to use the default 0.01',
        );
    });
    it('readChainEnvNumber returns the same value as readChainEnvSetting', () => {
        expect(readChainEnvNumber('ARB', 'AMOUNT', { ARB_AMOUNT: '0.2' }, AMOUNT)).toBe(0.2);
    });
    it('assertEnvNumbers reads every key of the table: all valid passes, one malformed key throws naming it', () => {
        expect(() => {
            assertEnvNumbers({ INT_SETTING: '7', OPT_SETTING: '' }, SPECS);
        }).not.toThrow();
        expect(() => {
            assertEnvNumbers({ POS_SETTING: '0' }, SPECS);
        }).toThrow(/^POS_SETTING \(set to 0\) is not valid/);
        expect(() => {
            assertEnvNumbers({ OPT_SETTING: 'ten' }, SPECS);
        }).toThrow(/^OPT_SETTING \(set to ten\) is not valid/);
    });
    it('the real table: every key reads its default on an empty environment', () => {
        expect(() => {
            assertEnvNumbers({});
        }).not.toThrow();
        expect(readEnvNumber('MAX_OPEN_POSITIONS', {})).toBe(10);
        expect(readOptionalEnvNumber('MAX_POSITION_SIZE', {})).toBeNull();
        expect(readEnvNumber('DASHBOARD_PORT', { DASHBOARD_PORT: '0' })).toBe(0);
        expect(readChainEnvNumber('ETH', 'SNIPE_AMOUNT', {})).toBe(0.01);
    });
});

// Plan 24-14 Task 3 (AC-61; D-10, D-17, D-19): the preflight settings stage's one-pass collector.
describe('collectEnvProblems (plan 24-14, AC-61)', () => {
    // A listener-configured env with every rule key valid, the base the cases change. Since 27-17's OD-63
    // schema the collector also names each always-required key that is unset (PRIVATE_KEY, ETH_RPC_URL
    // while eth is enabled, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, DASHBOARD_API_KEY), so the base sets
    // them to placeholder values; each case then tests only the setting its title names.
    const BASE: NodeJS.ProcessEnv = {
        PRIVATE_KEY: `0x${'1'.repeat(64)}`,
        ETH_RPC_URL: 'https://eth.example.invalid/v2/k',
        TELEGRAM_BOT_TOKEN: 't',
        TELEGRAM_CHAT_ID: 'c',
        DASHBOARD_API_KEY: 'k',
        TELEGRAM_API_ID: '1',
        TELEGRAM_API_HASH: 'h',
        TELEGRAM_SESSION: 's',
        TELEGRAM_ALLOW_MODE: 'either',
    };

    it('an all-default env has no error or warning, and every registered key has an effective value', async () => {
        const { collectEnvProblems, ENV_NUMBER_SPECS, CHAIN_ENV_NUMBER_SPECS, CHAIN_PREFIXES } = await import('../../src/config/envNumber.ts');
        const r = collectEnvProblems({ ...BASE });
        expect(r.errors).toEqual([]);
        expect(r.warnings).toEqual([]);
        const keys = r.effective.map((e) => e.key);
        for (const k of Object.keys(ENV_NUMBER_SPECS)) expect(keys).toContain(k);
        for (const p of CHAIN_PREFIXES) for (const s of Object.keys(CHAIN_ENV_NUMBER_SPECS)) expect(keys).toContain(`${p}_${s}`);
        expect(r.effective.find((e) => e.key === 'ETH_MAX_GAS_PRICE_GWEI')).toEqual({
            key: 'ETH_MAX_GAS_PRICE_GWEI',
            value: '100',
            source: 'default',
            secret: false,
            confirm: true,
        });
        expect(r.effective.find((e) => e.key === 'MAX_POSITION_SIZE')?.value).toMatch(/^none \(/);
    });

    it('collects every problem in one pass and throws nothing', async () => {
        const { collectEnvProblems } = await import('../../src/config/envNumber.ts');
        const r = collectEnvProblems({
            ...BASE,
            TELEGRAM_ALLOW_MODE: '',
            MAX_OPEN_POSITIONS: 'ten',
            TRAILING_STOP_PCT: 'abc',
            ETH_ANTIRUG_GAS_MULTIPLIER: '1000',
            ETH_MAX_GAS_PRICE_GWEI: '100',
            ETH_ANTIRUG_MAX_GAS_PRICE_GWEI: '50',
        });
        expect(r.errors.map((e) => e.key).sort()).toEqual(
            [
                'ETH_ANTIRUG_GAS_MULTIPLIER',
                'ETH_MAX_GAS_PRICE_GWEI + ETH_ANTIRUG_MAX_GAS_PRICE_GWEI',
                'MAX_OPEN_POSITIONS',
                'TELEGRAM_ALLOW_MODE',
                'TRAILING_STOP_PCT',
            ].sort(),
        );
        expect(r.errors.find((e) => e.key === 'MAX_OPEN_POSITIONS')?.message).toContain('(set to ten) is not valid: expected integer from 0 to 1000');
        expect(r.errors.find((e) => e.key === 'TELEGRAM_ALLOW_MODE')?.message).toBe(
            'TELEGRAM_ALLOW_MODE is required: set it to sender, channel, both or either (see .env.example)',
        );
    });

    it('skips a cross-key rule whose prefix already has a per-key error (one bad value is reported once)', async () => {
        const { collectEnvProblems } = await import('../../src/config/envNumber.ts');
        const r = collectEnvProblems({ ...BASE, ETH_MAX_GAS_PRICE_GWEI: 'lots', ETH_ANTIRUG_MAX_GAS_PRICE_GWEI: '50' });
        expect(r.errors.map((e) => e.key)).toEqual(['ETH_MAX_GAS_PRICE_GWEI']);
    });

    it("names the boot's other cross-key checks with the boot's words", async () => {
        const { collectEnvProblems } = await import('../../src/config/envNumber.ts');
        const r = collectEnvProblems({
            ...BASE,
            TRAILING_MIN_PCT: '30',
            TRAILING_MAX_PCT: '20',
            ETH_ANTIRUG_MAX_BACKFILL_BLOCKS: '50',
            ETH_ANTIRUG_BACKFILL_CAP_BLOCKS: '100',
        });
        const messages = r.errors.map((e) => e.message);
        expect(messages.some((m) => m.startsWith('TRAILING_MIN_PCT (30) must not exceed TRAILING_MAX_PCT (20)'))).toBe(true);
        expect(messages.some((m) => m.startsWith('ETH_ANTIRUG_MAX_BACKFILL_BLOCKS (50) must be at least ETH_ANTIRUG_BACKFILL_CAP_BLOCKS (100)'))).toBe(true);
    });

    it('warns (does not fail) for each deleted key still set, naming what replaced it', async () => {
        const { collectEnvProblems } = await import('../../src/config/envNumber.ts');
        const r = collectEnvProblems({ ...BASE, MEV_MAX_PRIORITY_FEE_GWEI: '5', MEV_PRIORITY_FEE_STEP_GWEI: '1' });
        expect(r.errors).toEqual([]);
        expect(r.warnings.map((w) => w.key)).toEqual(['MEV_MAX_PRIORITY_FEE_GWEI', 'MEV_PRIORITY_FEE_STEP_GWEI']);
        expect(must(r.warnings[0], 'the first warning').message).toContain(
            'MEV_MAX_PRIORITY_FEE_GWEI is no longer used (deleted in Phase 24, D-17); remove it from .env',
        );
        expect(must(r.warnings[0], 'the first warning').message).toContain('<PREFIX>_MAX_GAS_PRICE_GWEI');
        expect(must(r.warnings[1], 'the second warning').message).toContain('<PREFIX>_PRIORITY_FEE_STEP_GWEI');
    });

    it('isSecretSettingName agrees with the redaction helper on every key .env.example names', async () => {
        const fs = await import('node:fs');
        const path = await import('node:path');
        const { isSecretSettingName } = await import('../../src/config/envNumber.ts');
        const { isSecretEnvName } = await import('../../src/infra/redact.ts');
        const text = fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.env.example'), 'utf8');
        const keys = [...text.matchAll(/^#?\s*([A-Z][A-Z0-9_]*)=/gm)].map((m) => must(m[1], 'the key'));
        expect(keys.length).toBeGreaterThan(40);
        expect(keys.filter((k) => isSecretSettingName(k) !== isSecretEnvName(k))).toEqual([]);
    });
});
