// test/unit/config/schemaParity.test.ts
// Phase 27 plan 27-15 (QUAL-04, AC-27; D-05, D-06, D-19, NAC-7, NAC-8): the zod config schema
// (src/config/schema.ts) gives today's result for every setting it defines: the same value for an
// accepted input, the same refusal text for a refused one (D-06), unset, '' and whitespace-only read
// as the default (D-19), and no refusal of a secret-named key carries the value (NAC-8).
//
// "Today" is literal text here, or test/unit/config/fixtures/envSpecs.today.json: the spec tables,
// the rule keys, the REQUIRED_ENV_VARS list and the rule and cross-key outcomes, written from the
// code before this plan changed it, so a value that moves in the schema fails here (NAC-7). The
// numeric oracle (todayParse below) is a frozen copy of the pre-27-15 parser and its refusal text.

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ENV_SCHEMA, SCHEMA_ENTRIES, settingField } from '../../../src/config/schema.ts';
import { numberField } from '../../../src/config/schema/fields.ts';
import { must } from '../../helpers/must.ts';
import {
    CHAIN_ENV_NUMBER_SPECS,
    CHAIN_PREFIXES,
    ENV_NUMBER_SPECS,
    ENV_RULE_KEYS,
    EnvNumberError,
    REQUIRED_SETTINGS,
    assertEnvNumbers,
    collectEnvProblems,
    crossKeyProblems,
    envRuleProblems,
    isSecretSettingName,
    readChainEnvSetting,
    readEnvNumber,
    readOptionalEnvNumber,
    type ChainEnvNumberSpec,
    type ChainPrefix,
    type EnvNumberSpec,
} from '../../../src/config/envNumber.ts';

type Outcome = { value: number | null } | { refused: string[] };

interface TodayFixture {
    chainPrefixes: string[];
    envNumberSpecs: Array<{ key: string; spec: EnvNumberSpec }>;
    chainEnvNumberSpecs: Array<{ suffix: string; spec: ChainEnvNumberSpec }>;
    requiredEnvVars: Array<{ name: string; required: boolean; description: string }>;
    ruleKeys: Array<{ key: string; requiredLabel?: string; allowed?: string[]; description: string; hasRequiredWhen: boolean }>;
    ruleOutcomes: Array<{ name: string; env: Record<string, string>; problems: Array<{ key: string; message: string; label?: string }> }>;
    crossKeyOutcomes: Array<{
        name: string;
        env: Record<string, string>;
        crossKeyProblems: string[];
        assertEnvNumbers: string | null;
        collectEnvProblemsErrors: Array<{ key: string; value: string; message: string }>;
    }>;
}

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');

/** Phase 27 plan 27-16 (F-27-16-01, AC-27): text settings the bot reads that 27-15 left out of the schema; 27-16 adds them. */
const ADDED_BY_27_16: readonly string[] = [
    'ETH_HONEYPOT_CHECKER_ADDRESS',
    'BSC_HONEYPOT_CHECKER_ADDRESS',
    'BASE_HONEYPOT_CHECKER_ADDRESS',
    'ARB_HONEYPOT_CHECKER_ADDRESS',
    'DASHBOARD_HOST',
    'NODE_ENV',
];

/** The .env.example keys that are not bot settings, each with the tool that reads it (27-16, AC-27). */
const NOT_BOT_SETTINGS: Readonly<Record<string, string>> = {
    DEPLOY_PRIVATE_KEY: 'the contracts deploy wallet key, read by the Hardhat config and the deploy script only',
    SEPOLIA_RPC_URL: 'the Sepolia endpoint of the contracts Hardhat config, never read by the bot',
    ETHERSCAN_API_KEY: 'the contract verification key of the Hardhat config and the HoneypotChecker audit script',
    ETH_FORK_RPC_URL: 'the archive endpoint of the fork tests and the fork capture tools, never read by the bot',
    CAPTURE_ARCHIVE_RPC_URL: 'the archive endpoint of the launch capture tool, never read by the bot',
};

const TODAY = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'envSpecs.today.json'), 'utf8')) as TodayFixture;

/** The schema field's result for one raw value: the parsed value, or every issue message. */
function viaSchema(key: string, raw: string | undefined): Outcome {
    const field = settingField(key);
    if (field === undefined) throw new Error(`${key} is not a field of ENV_SCHEMA`);
    const r = field.safeParse(raw);
    return r.success ? { value: r.data as number | null } : { refused: r.error.issues.map((i) => i.message) };
}

/** Every refusal the whole schema gives one env, in order: field refusals, then the rule and cross-key checks. */
function schemaProblems(env: Record<string, string>): string[] {
    const r = ENV_SCHEMA.safeParse(env);
    return r.success ? [] : r.error.issues.map((i) => i.message);
}

/** An env reader's result for the same raw value: the value, or the EnvNumberError message. */
function viaReader(key: string, raw: string | undefined, read: (env: NodeJS.ProcessEnv) => number | null = (env) => readEnvNumber(key, env)): Outcome {
    try {
        return { value: read(raw === undefined ? {} : { [key]: raw }) };
    } catch (err) {
        if (err instanceof EnvNumberError) return { refused: [err.message] };
        throw err;
    }
}

/** Today's parse of one value: the pre-27-15 parseValue and EnvNumberError text, frozen here as the oracle. */
function todayParse(key: string, raw: string | undefined, spec: EnvNumberSpec, def: number | null): Outcome {
    if (raw === undefined || raw.trim() === '') return { value: def };
    const kind = spec.integer ? 'integer' : 'number';
    const zero = !spec.allowZero && spec.min <= 0 && spec.max >= 0 ? ', not 0' : '';
    const decimals = spec.maxDecimals !== undefined && !spec.integer ? `, at most ${spec.maxDecimals} decimals` : '';
    const shown = def !== null ? String(def) : (spec.unsetText ?? 'none');
    const refused: Outcome = {
        refused: [
            `${key} (set to ${raw}) is not valid: expected ${kind} from ${spec.min} to ${spec.max}${zero}${decimals} (${spec.unit}); leave it empty to use the default ${shown}`,
        ],
    };
    const t = raw.trim();
    if (!(spec.integer ? /^-?\d+$/ : /^-?\d+(\.\d+)?$/).test(t)) return refused;
    if (spec.maxDecimals !== undefined && (t.split('.')[1] ?? '').length > spec.maxDecimals) return refused;
    const n = Number(t);
    if (!Number.isFinite(n)) return refused;
    if (spec.integer && !Number.isSafeInteger(n)) return refused;
    if (!spec.allowZero && n === 0) return refused;
    if (n < spec.min || n > spec.max) return refused;
    return { value: n };
}

/** `x` moved one step (1 for an integer spec, else one unit of its last allowed decimal, 3 when unlimited), as exact text. */
function stepped(x: number, spec: EnvNumberSpec, dir: 1 | -1): string {
    if (spec.integer) return String(x + dir);
    const d = spec.maxDecimals ?? 3;
    const scale = 10n ** BigInt(d);
    const [whole, frac = ''] = String(x).split('.');
    const v = BigInt(must(whole, 'the whole part')) * scale + BigInt(frac.padEnd(d, '0')) + BigInt(dir);
    const abs = v < 0n ? -v : v;
    return `${v < 0n ? '-' : ''}${abs / scale}.${(abs % scale).toString().padStart(d, '0')}`;
}

/** The raw values every numeric key is read with: blank forms, both limits, one step outside each, and malformed text. */
function casesFor(spec: EnvNumberSpec): Array<[string, string | undefined]> {
    const cases: Array<[string, string | undefined]> = [
        ['unset', undefined],
        ['empty', ''],
        ['whitespace', ' \t '],
        ['min', String(spec.min)],
        ['max', String(spec.max)],
        ['min - step', stepped(spec.min, spec, -1)],
        ['max + step', stepped(spec.max, spec, 1)],
        ['non-number', 'abc'],
        ['number with a unit', `${spec.max}x`],
    ];
    if (spec.integer) cases.push(['decimal on an integer spec', '1.5']);
    if (!spec.integer && spec.maxDecimals !== undefined) cases.push(['past maxDecimals', `1.${'0'.repeat(spec.maxDecimals)}1`]);
    return cases;
}

describe('the tracer key RPC_TIMEOUT_MS through the schema (27-15 Task 1)', () => {
    const today = (value: string): Outcome => ({
        refused: [`RPC_TIMEOUT_MS (set to ${value}) is not valid: expected integer from 1000 to 120000 (ms); leave it empty to use the default 15000`],
    });
    // Each expected outcome is what readEnvNumber returned before this plan (probed on the 0c41886b tree).
    const cases: Array<[string | undefined, Outcome]> = [
        [undefined, { value: 15000 }],
        ['', { value: 15000 }],
        ['   ', { value: 15000 }],
        ['0', today('0')],
        ['abc', today('abc')],
        ['20000', { value: 20000 }],
        [' 20000 ', { value: 20000 }],
        ['1000', { value: 1000 }],
        ['120000', { value: 120000 }],
        ['999', today('999')],
        ['120001', today('120001')],
        ['1000.5', today('1000.5')],
    ];

    it.each(cases)('raw %j: the schema field gives today’s value or refusal text', (raw, want) => {
        expect(viaSchema('RPC_TIMEOUT_MS', raw)).toEqual(want);
    });

    it.each(cases)('raw %j: readEnvNumber, reading through the schema, gives the same', (raw, want) => {
        expect(viaReader('RPC_TIMEOUT_MS', raw)).toEqual(want);
    });
});

describe('every ENV_NUMBER_SPECS key on the schema, with today’s spec and today’s parse (27-15 Task 2, NAC-7)', () => {
    it('ENV_NUMBER_SPECS holds today’s keys, in today’s order, each with today’s spec values', () => {
        expect(Object.keys(ENV_NUMBER_SPECS)).toEqual(TODAY.envNumberSpecs.map((e) => e.key));
        // Plan 27-17 (OD-63): one description no longer names the removed legacy CONFIG; every other spec value as today.
        for (const { key, spec } of TODAY.envNumberSpecs) expect(ENV_NUMBER_SPECS[key], key).toEqual({ ...spec, ...(OD63_DESCRIPTION_CHANGES[key] ?? {}) });
    });

    it.each(TODAY.envNumberSpecs.map((e) => [e.key, e.spec] as const))(
        '%s: the schema field and the reader give today’s outcome for every case',
        (key, spec) => {
            const cases = casesFor(spec);
            const want = cases.map(([label, raw]) => [label, todayParse(key, raw, spec, spec.default)]);
            const read =
                spec.default === null ? (env: NodeJS.ProcessEnv) => readOptionalEnvNumber(key, env) : (env: NodeJS.ProcessEnv) => readEnvNumber(key, env);
            expect(cases.map(([label, raw]) => [label, viaSchema(key, raw)])).toEqual(want);
            expect(cases.map(([label, raw]) => [label, viaReader(key, raw, read)])).toEqual(want);
        },
    );
});

describe('every CHAIN_ENV_NUMBER_SPECS key of every prefix on the schema, with today’s per-chain defaults (27-15 Task 2, NAC-7)', () => {
    const chainCases = TODAY.chainPrefixes.flatMap((prefix) => TODAY.chainEnvNumberSpecs.map((e) => [prefix, e.suffix, e.spec] as const));

    it('CHAIN_PREFIXES and CHAIN_ENV_NUMBER_SPECS hold today’s prefixes and suffixes, in today’s order, each with today’s spec and per-chain defaults', () => {
        expect([...CHAIN_PREFIXES]).toEqual(TODAY.chainPrefixes);
        expect(Object.keys(CHAIN_ENV_NUMBER_SPECS)).toEqual(TODAY.chainEnvNumberSpecs.map((e) => e.suffix));
        for (const { suffix, spec } of TODAY.chainEnvNumberSpecs) expect(CHAIN_ENV_NUMBER_SPECS[suffix], suffix).toEqual(spec);
    });

    it.each(chainCases)('%s_%s: the schema field and the reader give today’s outcome (and text) for every case', (prefix, suffix, spec) => {
        const key = `${prefix}_${suffix}`;
        const def = spec.defaults ? spec.defaults[prefix.toLowerCase() as 'eth' | 'bsc' | 'base' | 'arb'] : spec.default;
        const cases = casesFor(spec);
        const want = cases.map(([label, raw]) => [label, todayParse(key, raw, spec, def)]);
        expect(cases.map(([label, raw]) => [label, viaSchema(key, raw)])).toEqual(want);
        expect(cases.map(([label, raw]) => [label, viaReader(key, raw, (env) => readChainEnvSetting(prefix as ChainPrefix, suffix, env).value)])).toEqual(want);
        // The registry keeps the operator's accepted text (trimmed) for parseEther, and null when blank.
        for (const raw of [undefined, '', ' \t ', ` ${String(spec.max)} `])
            expect(readChainEnvSetting(prefix as ChainPrefix, suffix, raw === undefined ? {} : { [key]: raw }).text, `${key} ${JSON.stringify(raw)}`).toBe(
                raw === undefined || raw.trim() === '' ? null : raw.trim(),
            );
    });

    it('the parity cases cover every key of both spec tables (34 global keys, 21 suffixes x 4 prefixes)', () => {
        expect(TODAY.envNumberSpecs.length + chainCases.length).toBe(
            Object.keys(ENV_NUMBER_SPECS).length + CHAIN_PREFIXES.length * Object.keys(CHAIN_ENV_NUMBER_SPECS).length,
        );
        expect(TODAY.envNumberSpecs.length + chainCases.length).toBe(34 + 21 * 4);
    });
});

describe('the rule key and the cross-key rules as schema-level checks, with today’s problems and text (27-15 Task 2)', () => {
    it('ENV_RULE_KEYS holds today’s rule keys with today’s label, allowed values, description and a requiredWhen', () => {
        expect(
            ENV_RULE_KEYS.map((r) => ({
                key: r.key,
                requiredLabel: r.requiredLabel,
                allowed: r.allowed,
                description: r.description,
                hasRequiredWhen: typeof r.requiredWhen === 'function',
            })),
        ).toEqual(TODAY.ruleKeys);
    });

    it.each(TODAY.ruleOutcomes.map((c) => [c.name, c] as const))(
        'rule case %s: envRuleProblems and the whole-schema parse give today’s problems',
        (_name, c) => {
            expect(envRuleProblems(c.env)).toEqual(c.problems);
            expect(schemaProblems(c.env)).toEqual(c.problems.map((p) => p.message));
        },
    );

    it.each(TODAY.crossKeyOutcomes.map((c) => [c.name, c] as const))(
        'cross-key case %s: the boot, the preflight and the whole-schema parse give today’s text',
        (_name, c) => {
            expect(crossKeyProblems(c.env)).toEqual(c.crossKeyProblems);
            let thrown: string | null = null;
            try {
                assertEnvNumbers(c.env);
            } catch (err) {
                thrown = (err as Error).message;
            }
            expect(thrown).toBe(c.assertEnvNumbers);
            // Plan 27-17 (AC-28, AC-29): the settings stage also names a missing required key, so the
            // case's env (cross-key keys only) is read with the required keys present.
            expect(collectEnvProblems({ ...REQUIRED_PRESENT, ...c.env }).errors).toEqual(c.collectEnvProblemsErrors);
            expect(schemaProblems(c.env)).toEqual(c.collectEnvProblemsErrors.map((e) => e.message));
        },
    );
});

/**
 * Plan 27-17 (AC-28, OD-63, AUD-DB-011): the one change OD-63 makes to the required-key list (the fixture
 * keeps the list as it was): ALCHEMY_URL is no longer required on its own, it is the alias of ETH_RPC_URL,
 * which is required when eth is enabled; both descriptions say so.
 */
const OD63_TEXT_CHANGES: Readonly<Record<string, { required: boolean; description: string }>> = {
    ALCHEMY_URL: { required: false, description: 'Alias of ETH_RPC_URL (legacy name): read only when ETH_RPC_URL is unset' },
    ETH_RPC_URL: { required: false, description: 'Ethereum HTTP RPC URL (required when eth is enabled; ALCHEMY_URL is its alias)' },
};
/** Plan 27-17: every key the boot's presence check requires (eth enabled by default), each with a valid value. */
const REQUIRED_PRESENT: NodeJS.ProcessEnv = {
    PRIVATE_KEY: `0x${'1'.repeat(64)}`,
    ETH_RPC_URL: 'http://127.0.0.1:1',
    TELEGRAM_BOT_TOKEN: 'fixture-token',
    TELEGRAM_CHAT_ID: '1',
    TELEGRAM_API_ID: '1',
    TELEGRAM_API_HASH: 'fixture-hash',
    TELEGRAM_SESSION: 'fixture-session',
    DASHBOARD_API_KEY: 'fixture-dashboard-key-0123456789',
    // The three Telegram listener keys above make TELEGRAM_ALLOW_MODE required (a case's own value wins).
    TELEGRAM_ALLOW_MODE: 'either',
};
/** Plan 27-17 (OD-63): the numeric spec descriptions that named the removed legacy CONFIG (description only; NAC-7: no default or range). */
const OD63_DESCRIPTION_CHANGES: Readonly<Record<string, { description: string }>> = {
    DELIBERATE_BUY_SLIPPAGE_PCT: { description: 'slippage (%) for the deliberate PUBLIC buy; the default is the routine buy slippage (5%)' },
};
const afterOd63 = <T extends { name: string; required: boolean; description: string }>(e: T): T => ({ ...e, ...(OD63_TEXT_CHANGES[e.name] ?? {}) });

describe('the required-key list as schema parts: the env list, the boot presence check and the text settings (27-15 Task 3)', () => {
    const textKeys = TODAY.requiredEnvVars
        .map(afterOd63)
        .filter(
            (e) =>
                !Object.prototype.hasOwnProperty.call(ENV_NUMBER_SPECS, e.name) &&
                !Object.keys(CHAIN_ENV_NUMBER_SPECS).some((s) => CHAIN_PREFIXES.some((p) => e.name === `${p}_${s}`)),
        );

    it('the boot checks exactly today’s required keys, in today’s order, each with today’s description (ALCHEMY_URL no longer, OD-63)', () => {
        expect(REQUIRED_SETTINGS).toEqual(
            TODAY.requiredEnvVars
                .map(afterOd63)
                .filter((e) => e.required)
                .map((e) => ({ name: e.name, description: e.description })),
        );
        expect(REQUIRED_SETTINGS.map((r) => r.name)).not.toContain('ALCHEMY_URL');
    });

    it('every key the required-key list named is a schema setting; each text key keeps its required flag and description and is marked secret by its name', () => {
        const entries = new Map(SCHEMA_ENTRIES.map((e) => [e.key, e.meta]));
        expect(TODAY.requiredEnvVars.filter((e) => !entries.has(e.name)).map((e) => e.name)).toEqual([]);
        expect(textKeys).toHaveLength(48);
        for (const e of textKeys) {
            const meta = entries.get(e.name);
            expect(meta, e.name).toEqual({
                kind: 'string',
                spec: expect.objectContaining({ required: e.required, description: e.description }) as unknown,
                secret: isSecretSettingName(e.name),
            });
        }
        expect(
            SCHEMA_ENTRIES.filter((e) => e.meta.kind === 'string')
                .map((e) => e.key)
                .sort(),
        ).toEqual([...textKeys.map((e) => e.name), ...ADDED_BY_27_16].sort());
    });

    // Phase 27 plan 27-16 (F-27-16-01, AC-27): the schema lists every setting the bot reads. A key
    // .env.example lists is either a schema setting or one of the tool keys below, which the bot never
    // reads. 27-15 had left six settings the bot reads out of the schema (ADDED_BY_27_16).
    it('every key .env.example lists is a schema setting, apart from the deploy, verification and capture tool keys (AC-27)', () => {
        const listed = new Set<string>();
        for (const line of fs.readFileSync(path.join(REPO_ROOT, '.env.example'), 'utf8').split(/\r?\n/)) {
            const m = /^#?\s*([A-Z][A-Z0-9_]*)=/.exec(line);
            if (m) listed.add(must(m[1], 'the key'));
        }
        expect(listed.size).toBeGreaterThan(100);
        const schema = new Set(SCHEMA_ENTRIES.map((e) => e.key));
        expect([...listed].filter((k) => !schema.has(k) && !Object.prototype.hasOwnProperty.call(NOT_BOT_SETTINGS, k))).toEqual([]);
        // Each tool key is still listed (a stale entry fails) and is not a schema setting.
        for (const k of Object.keys(NOT_BOT_SETTINGS)) {
            expect(listed.has(k), `${k} is listed in .env.example`).toBe(true);
            expect(schema.has(k), `${k} is not a schema setting`).toBe(false);
        }
    });

    it('a malformed value of a secret text key (private key, API key, RPC URL, Telegram credential) is refused naming the key, never the value (NAC-8)', () => {
        const secrets: Record<string, unknown> = {
            PRIVATE_KEY: 74_198_352_610_457,
            DASHBOARD_API_KEY: 90_210_334_871,
            ETH_RPC_URL: ['https://fixture-rpc.invalid/k3y-7Q2'],
            TELEGRAM_BOT_TOKEN: { token: 'tg-fixture-0xDEADBEEF' },
        };
        const r = ENV_SCHEMA.safeParse(secrets);
        expect(r.success).toBe(false);
        const issues = must(r.error, 'the parse error').issues;
        expect(issues.map((i) => i.path[0]).sort()).toEqual(Object.keys(secrets).sort());
        for (const i of issues) {
            expect('input' in i, String(i.path[0])).toBe(false);
            expect(i.message, String(i.path[0])).toContain(String(i.path[0]));
        }
        const shown = JSON.stringify(issues) + must(r.error, 'the parse error').message;
        for (const fragment of ['74198352610457', '90210334871', 'k3y-7Q2', '0xDEADBEEF']) expect(shown).not.toContain(fragment);
    });
});

describe('no refusal of a secret-named key carries its value (NAC-8, T-27-29)', () => {
    const SECRET = 'sk-live-0123456789abcdef';
    const spec: EnvNumberSpec = { default: 5, min: 0, max: 10, integer: true, allowZero: true, unit: 'units', description: 'fixture secret-named numeric key' };

    it('the zod issues of a refused value name the key and never hold the value (reportInput stays off)', () => {
        const r = numberField('FIXTURE_API_KEY', spec, 5).safeParse(SECRET);
        expect(r.success).toBe(false);
        const error = must(r.error, 'the parse error');
        expect(error.issues).toHaveLength(1);
        const issue = must(error.issues[0], 'the first issue');
        expect(issue.message).toContain('FIXTURE_API_KEY');
        expect('input' in issue).toBe(false);
        expect(JSON.stringify(error.issues)).not.toContain(SECRET);
    });

    it('the EnvNumberError readEnvNumber throws names the key and holds the value nowhere', () => {
        let caught: unknown;
        try {
            readEnvNumber('FIXTURE_API_KEY', { FIXTURE_API_KEY: SECRET }, { FIXTURE_API_KEY: spec });
        } catch (err) {
            caught = err;
        }
        expect(caught).toBeInstanceOf(EnvNumberError);
        const e = caught as EnvNumberError;
        expect(e.message).toContain('FIXTURE_API_KEY');
        expect(JSON.stringify({ message: e.message, key: e.key, value: e.value, code: e.code, name: e.name })).not.toContain(SECRET);
    });
});
