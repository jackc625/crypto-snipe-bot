// test/unit/config/od63Rules.test.ts
//
// Phase 27 plan 27-17 (QUAL-04; OD-63 ruled typed-schema, D-25; AC-28, NAC-8; AUD-DB-011): the OD-63
// behavior rules of the config module.
//
// AC-28, the eth RPC URL: ETH_RPC_URL is the documented key, required when eth is enabled, and
// ALCHEMY_URL is its alias, read only when ETH_RPC_URL is unset or blank. One resolver in the config
// module (resolveEthRpcUrl) gives every reader, the bot and every script, the same value. When both
// are set and differ, ETH_RPC_URL wins and the preflight's settings stage warns once, naming both keys
// and neither value (NAC-8: an RPC URL can carry an API key).
//
// AC-29, every setting against its schema entry (AUD-DB-016), table-driven over the schema
// (SCHEMA_ENTRIES): unset, '' and whitespace-only mean the default; a malformed value is refused with a
// message naming the key, by the boot's validation (invalidSettings, which src/config/requiredEnv.ts
// runs after the presence check) and by the preflight's settings stage (collectEnvProblems); a numeric
// key's min and max are accepted and one step outside is refused. A secret key's refusal names the key
// and holds no part of the value (NAC-8). Text keys with no malformed form are FREE_TEXT, each with
// its reason; every other key refuses `abc`.

import { describe, expect, it } from 'vitest';
import * as ts from 'typescript';
import * as config from '../../../src/config/envNumber.ts';
import { SCHEMA_ENTRIES, settingField } from '../../../src/config/schema.ts';
import { validateCrossEnvRules } from '../../../src/ops/preflight/index.ts';
import { loadRepoModules, moduleGroupExporting } from '../../helpers/sourceGraph.ts';
import { must } from '../../helpers/must.ts';

// Distinctive, inert values (never dialed): a refusal or a warning that printed one would show it.
const ETH_URL = 'https://eth-primary.example.invalid/v2/SENTINEL-ETH-KEY-0123';
const ALIAS_URL = 'https://alias.example.invalid/v2/SENTINEL-ALIAS-KEY-4567';

/** The OD-63 readers of the config surface (asserted present, so a missing one fails as an assertion). */
interface Od63Surface {
    missingRequiredSettings(env?: NodeJS.ProcessEnv): string[];
    resolveEthRpcUrl(env?: NodeJS.ProcessEnv): string | undefined;
    invalidSettings(env?: NodeJS.ProcessEnv): string[];
}
function od63<K extends keyof Od63Surface>(name: K): Od63Surface[K] {
    expect(typeof (config as Record<string, unknown>)[name], `the config module exports ${name}`).toBe('function');
    return (config as unknown as Od63Surface)[name];
}
const missingRequiredSettings = (env: NodeJS.ProcessEnv): string[] => od63('missingRequiredSettings')(env);
const resolveEthRpcUrl = (env: NodeJS.ProcessEnv): string | undefined => od63('resolveEthRpcUrl')(env);
const invalidSettings = (env: NodeJS.ProcessEnv): string[] => od63('invalidSettings')(env);
const { collectEnvProblems } = config;

/** The test process's env (test/.env.test, every required key set) with the given keys set or removed. */
function envWith(over: Record<string, string | undefined>): NodeJS.ProcessEnv {
    const e: NodeJS.ProcessEnv = { ...process.env };
    for (const [k, v] of Object.entries(over)) {
        if (v === undefined) Reflect.deleteProperty(e, k);
        else e[k] = v;
    }
    return e;
}

/** The boot's missing-key lines that concern the eth RPC URL. */
const ethRpcMissing = (env: NodeJS.ProcessEnv): string[] =>
    missingRequiredSettings(env).filter((line) => line.startsWith('ETH_RPC_URL') || line.startsWith('ALCHEMY_URL'));

/** The preflight's settings-stage warnings that concern the eth RPC URL. */
const ethRpcWarnings = (env: NodeJS.ProcessEnv): Array<{ key: string; message: string }> =>
    collectEnvProblems(env).warnings.filter((w) => w.key === 'ETH_RPC_URL' || w.key === 'ALCHEMY_URL');

describe('AC-28: ETH_RPC_URL is required when eth is enabled, with ALCHEMY_URL as its alias (OD-63, AUD-DB-011)', () => {
    it('eth enabled, ETH_RPC_URL set, ALCHEMY_URL unset: boots, and ETH_RPC_URL is the eth RPC URL', () => {
        const env = envWith({ ENABLED_CHAINS: 'eth', ETH_RPC_URL: ETH_URL, ALCHEMY_URL: undefined });
        expect(ethRpcMissing(env)).toEqual([]);
        expect(resolveEthRpcUrl(env)).toBe(ETH_URL);
        expect(ethRpcWarnings(env)).toEqual([]);
    });

    it("eth enabled, only ALCHEMY_URL set: boots, and ALCHEMY_URL's value is the eth RPC URL", () => {
        for (const unsetForm of [undefined, '', '   ']) {
            const env = envWith({ ENABLED_CHAINS: 'eth', ETH_RPC_URL: unsetForm, ALCHEMY_URL: ALIAS_URL });
            expect(ethRpcMissing(env), `ETH_RPC_URL ${JSON.stringify(unsetForm)}`).toEqual([]);
            expect(resolveEthRpcUrl(env), `ETH_RPC_URL ${JSON.stringify(unsetForm)}`).toBe(ALIAS_URL);
            expect(ethRpcWarnings(env)).toEqual([]);
        }
    });

    it('eth enabled, neither set: refused with a message naming ETH_RPC_URL and its alias ALCHEMY_URL, and no value', () => {
        for (const enabled of ['eth', 'eth,bsc', undefined, '']) {
            for (const unsetForm of [undefined, '', '  ']) {
                const env = envWith({ ENABLED_CHAINS: enabled, ETH_RPC_URL: unsetForm, ALCHEMY_URL: unsetForm });
                const lines = ethRpcMissing(env);
                expect(lines, `ENABLED_CHAINS ${JSON.stringify(enabled)}, both ${JSON.stringify(unsetForm)}`).toHaveLength(1);
                expect(lines[0]).toMatch(/^ETH_RPC_URL: /);
                expect(lines[0]).toContain('ALCHEMY_URL');
                expect(lines[0]).not.toMatch(/https?:|wss?:/);
                expect(resolveEthRpcUrl(env)).toBeUndefined();
            }
        }
    });

    it('eth not enabled, neither set: not required', () => {
        const env = envWith({ ENABLED_CHAINS: 'bsc', ETH_RPC_URL: undefined, ALCHEMY_URL: undefined });
        expect(ethRpcMissing(env)).toEqual([]);
    });

    it('both set and different: ETH_RPC_URL is used, and the preflight warns once, naming both keys and neither value', () => {
        const env = envWith({ ENABLED_CHAINS: 'eth', ETH_RPC_URL: ETH_URL, ALCHEMY_URL: ALIAS_URL });
        expect(resolveEthRpcUrl(env)).toBe(ETH_URL);
        expect(ethRpcMissing(env)).toEqual([]);
        const warnings = ethRpcWarnings(env);
        expect(warnings).toHaveLength(1);
        const warning = must(warnings[0], 'the warning');
        expect(warning.key).toBe('ETH_RPC_URL');
        expect(warning.message).toContain('ETH_RPC_URL');
        expect(warning.message).toContain('ALCHEMY_URL');
        // NAC-8: no part of either value, anywhere in the settings stage's output.
        const all = JSON.stringify(collectEnvProblems(env));
        for (const secret of [ETH_URL, ALIAS_URL, 'SENTINEL-ETH-KEY', 'SENTINEL-ALIAS-KEY', 'example.invalid']) expect(all).not.toContain(secret);
        // The same value under both keys is no conflict.
        expect(ethRpcWarnings(envWith({ ETH_RPC_URL: ETH_URL, ALCHEMY_URL: ETH_URL }))).toEqual([]);
    });

    it("the bot's preflight cross-env rule accepts an ALCHEMY_URL-only setup and refuses one with neither key", () => {
        const saved = { ENABLED_CHAINS: process.env.ENABLED_CHAINS, ETH_RPC_URL: process.env.ETH_RPC_URL, ALCHEMY_URL: process.env.ALCHEMY_URL };
        const rpcRule = () => validateCrossEnvRules().filter((r) => (r.details as { rule?: string } | undefined)?.rule === 'per-chain-rpc-url');
        try {
            process.env.ENABLED_CHAINS = 'eth';
            delete process.env.ETH_RPC_URL;
            process.env.ALCHEMY_URL = ALIAS_URL;
            expect(rpcRule()).toEqual([]);
            delete process.env.ALCHEMY_URL;
            const refused = rpcRule();
            expect(refused).toHaveLength(1);
            const refusal = must(refused[0], 'the refusal');
            expect(refusal.reason).toContain('ETH_RPC_URL');
            expect(refusal.reason).toContain('ALCHEMY_URL');
        } finally {
            for (const [k, v] of Object.entries(saved)) {
                if (v === undefined) Reflect.deleteProperty(process.env, k);
                else process.env[k] = v;
            }
        }
    });

    // The src/ and scripts/ walk: measured 1.5 s alone (2026-12-17); under a parallel run it exceeded the 5 s
    // default, so it gets the walk's usual 60 s (as envExampleReadSync's SLOW cases).
    it(
        'invariant: outside the config module nothing reads ALCHEMY_URL or ETH_RPC_URL directly; the chain registry and the scripts take the eth RPC URL from resolveEthRpcUrl',
        { timeout: 60_000 },
        () => {
            const mods = loadRepoModules(['src', 'scripts']);
            const inConfig = (file: string): boolean => file.startsWith('src/config/');
            const aliasReads: string[] = [];
            // T-27-34 (D-55): a direct read of ETH_RPC_URL is a reader called with the key first (readEnvText('ETH_RPC_URL')),
            // or the key taken from an environment object (process.env.X, env['X'], settingsEnv().X, or destructured from one).
            const directReads: string[] = [];
            const isEnvObject = (text: string): boolean => /(^|\.)(env|settingsEnv\(\))$/.test(text);
            const resolverCallers = new Set<string>();
            for (const m of mods.values()) {
                const at = (node: ts.Node): string => `${m.file}:${m.sf.getLineAndCharacterOfPosition(node.getStart(m.sf)).line + 1}`;
                const readsEthUrl = (node: ts.Node): boolean => {
                    const isKey = (n: ts.Node | undefined): boolean =>
                        n !== undefined && (ts.isStringLiteralLike(n) || ts.isIdentifier(n)) && n.text === 'ETH_RPC_URL';
                    if (ts.isCallExpression(node)) {
                        const first = node.arguments[0];
                        return first !== undefined && ts.isStringLiteralLike(first) && isKey(first);
                    }
                    if (ts.isPropertyAccessExpression(node)) return isKey(node.name) && isEnvObject(node.expression.getText(m.sf));
                    if (ts.isElementAccessExpression(node)) return isKey(node.argumentExpression) && isEnvObject(node.expression.getText(m.sf));
                    if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer)
                        return isEnvObject(node.initializer.getText(m.sf)) && node.name.elements.some((e) => isKey(e.propertyName ?? e.name));
                    return false;
                };
                const visit = (node: ts.Node): void => {
                    if (!inConfig(m.file) && readsEthUrl(node)) directReads.push(at(node));
                    if (ts.isCallExpression(node)) {
                        const callee = node.expression.getText(m.sf);
                        if (callee === 'resolveEthRpcUrl' || callee.endsWith('.resolveEthRpcUrl')) resolverCallers.add(m.file);
                        if (!inConfig(m.file) && node.arguments.some((a) => ts.isStringLiteralLike(a) && a.text === 'ALCHEMY_URL')) {
                            aliasReads.push(at(node));
                        }
                    }
                    ts.forEachChild(node, visit);
                };
                visit(m.sf);
            }
            expect(aliasReads, 'a read of ALCHEMY_URL outside the config module').toEqual([]);
            expect(directReads, 'a direct read of ETH_RPC_URL outside the config module (use resolveEthRpcUrl)').toEqual([]);
            const registry = moduleGroupExporting(mods, 'buildChainRegistry');
            expect(
                registry.members.some((m) => resolverCallers.has(m.file)),
                'the chain registry resolves the eth RPC URL through resolveEthRpcUrl',
            ).toBe(true);
            expect([...resolverCallers].filter((f) => f.startsWith('scripts/')).length, 'scripts that read the eth RPC URL use the resolver').toBeGreaterThan(
                0,
            );
        },
    );
});

// ---------------------------------------------------------------------------------------------
// AC-29: every setting against its schema entry (AUD-DB-016)
// ---------------------------------------------------------------------------------------------

/** Text settings with no malformed form: any non-blank text is a value the reader uses as it is. */
const FREE_TEXT: Readonly<Record<string, string>> = {
    DB_PATH: 'a file path; any text names a path',
    BLOXROUTE_AUTH_HEADER: 'an opaque auth header bloXroute issues',
    TELEGRAM_BOT_TOKEN: 'an opaque credential Telegram issues (the test sentinels are not in its format)',
    TELEGRAM_CHAT_ID: 'a numeric chat ID or an @channel username, both accepted by Telegram',
    TELEGRAM_API_HASH: 'an opaque credential Telegram issues',
    TELEGRAM_SESSION: 'an opaque session string',
    TELEGRAM_ALLOWED_SENDERS: 'IDs or usernames, compared as text',
    TELEGRAM_ALLOWED_CHANNELS: 'IDs or usernames, compared as text',
    DASHBOARD_API_KEY: "an opaque key (its strength is the preflight cross-env rule's)",
    DASHBOARD_ALLOWED_ORIGINS: "origins compared as text with the request's Origin header",
    DASHBOARD_HOST: 'a host name or address the server binds to',
    NODE_ENV: 'only production has a meaning; any other value means not production',
    MEV_BUILDERS: 'builder name-tags, free text',
};

const KEYS = SCHEMA_ENTRIES.map((e) => e.key);
const isSecret = (key: string): boolean => config.isSecretSettingName(key);

/** A refusal that names `key` (as a whole name: ETH_RPC_URL does not name RPC_URL). Most builders start with the key; the partial-sell parser keeps its own words (D-06). */
const namesKey = (key: string) => (message: string) => new RegExp(`(^|[^A-Z0-9_])${key}([^A-Z0-9_]|$)`).test(message);

/** The value a blank numeric key reads as: its default (a per-chain key: its chain's default). */
function defaultOf(key: string): number | null | undefined {
    const e = must(
        SCHEMA_ENTRIES.find((x) => x.key === key),
        `the schema entry of ${key}`,
    );
    if (e.meta.kind === 'number') return e.meta.spec.default;
    if (e.meta.kind === 'chainNumber') {
        const chain = e.meta.prefix.toLowerCase() as 'eth' | 'bsc' | 'base' | 'arb';
        return e.meta.spec.defaults ? e.meta.spec.defaults[chain] : e.meta.spec.default;
    }
    return undefined;
}

/** Whether a rule key is required in `env` (its requiredWhen holds there). */
function ruleRequired(key: string, env: NodeJS.ProcessEnv): boolean {
    const e = must(
        SCHEMA_ENTRIES.find((x) => x.key === key),
        `the schema entry of ${key}`,
    );
    return e.meta.kind === 'rule' && e.meta.rule.requiredWhen?.(env) === true;
}

describe('AC-29: every setting is validated against its schema entry (OD-63, AUD-DB-016)', () => {
    it("the test process's settings (test/.env.test) are valid", () => {
        expect(invalidSettings(process.env)).toEqual([]);
    });

    it("unset, '' and whitespace-only mean the default for every key (a required rule key is refused naming it)", () => {
        const problems: string[] = [];
        for (const key of KEYS) {
            for (const blank of [undefined, '', '   ']) {
                const env = envWith({ [key]: blank });
                const messages = invalidSettings(env).filter(namesKey(key));
                const expected = ruleRequired(key, env) ? 1 : 0;
                if (messages.length !== expected) problems.push(`${key}=${JSON.stringify(blank)}: ${JSON.stringify(messages)}`);
                const field = must(settingField(key), `the schema field of ${key}`).safeParse(blank);
                const def = defaultOf(key);
                if (!field.success || (def !== undefined && field.data !== def))
                    problems.push(`${key}=${JSON.stringify(blank)} does not read as the default ${String(def)}`);
            }
        }
        expect(problems).toEqual([]);
    });

    it('a malformed value (abc) of every key outside FREE_TEXT is refused naming the key, by the boot and by the preflight settings stage', () => {
        const accepted: string[] = [];
        const unnamedInPreflight: string[] = [];
        for (const key of KEYS) {
            const env = envWith({ [key]: 'abc' });
            if (invalidSettings(env).filter(namesKey(key)).length === 0) accepted.push(key);
            else if (!collectEnvProblems(env).errors.some((e) => e.key === key && namesKey(key)(e.message))) unnamedInPreflight.push(key);
        }
        expect(accepted.sort(), 'keys that accept abc are exactly FREE_TEXT').toEqual(Object.keys(FREE_TEXT).sort());
        expect(unnamedInPreflight, 'the preflight settings stage names every refused key').toEqual([]);
    });

    it('a malformed secret value is refused naming the key, and no refusal holds any part of the value (NAC-8)', () => {
        const secretKeys = KEYS.filter((k) => isSecret(k) && !(k in FREE_TEXT));
        expect(secretKeys.length).toBeGreaterThan(10);
        const leaks: string[] = [];
        for (const key of secretKeys) {
            const value = 'leakSENTINELz9q-not-valid';
            const env = envWith({ [key]: value });
            const boot = invalidSettings(env);
            const pre = collectEnvProblems(env);
            if (!boot.some(namesKey(key))) leaks.push(`${key}: the boot does not name it`);
            for (const text of [JSON.stringify(boot), JSON.stringify(pre)]) if (/leakSENTINEL|z9q|not-valid/.test(text)) leaks.push(`${key}: the value shows`);
        }
        expect(leaks).toEqual([]);
    });

    it('a numeric key accepts its min and max and refuses one step outside (table-driven over the schema)', () => {
        const problems: string[] = [];
        for (const e of SCHEMA_ENTRIES) {
            if (e.meta.kind !== 'number' && e.meta.kind !== 'chainNumber') continue;
            const spec = e.meta.spec;
            const digits = spec.integer ? 0 : Math.min(spec.maxDecimals ?? 3, 6);
            const step = 10 ** -digits;
            const text = (n: number): string => n.toFixed(digits);
            const field = must(settingField(e.key), `the schema field of ${e.key}`);
            const low = spec.min === 0 && !spec.allowZero ? step : spec.min;
            for (const ok of [low, spec.max]) if (!field.safeParse(text(ok)).success) problems.push(`${e.key}: ${text(ok)} refused`);
            for (const bad of [spec.min - step, spec.max + step]) {
                const r = field.safeParse(text(bad));
                if (r.success) problems.push(`${e.key}: ${text(bad)} accepted`);
                else if (!namesKey(e.key)(must(r.error.issues[0], 'the first issue').message))
                    problems.push(`${e.key}: ${text(bad)} refused without naming the key`);
            }
            if (!spec.allowZero && spec.min <= 0 && field.safeParse('0').success) problems.push(`${e.key}: 0 accepted`);
        }
        expect(problems).toEqual([]);
    });

    it('a valid value of each text format is accepted', () => {
        const valid: Record<string, string> = {
            PRIVATE_KEY: `0x${'1'.repeat(64)}`,
            FLASHBOTS_AUTH_KEY: '2'.repeat(64),
            ETH_RPC_URL: 'https://eth.example.invalid/v2/k',
            ETH_WS_URL: 'wss://eth.example.invalid/v2/k',
            BSC_WS_URL: 'https://bsc.example.invalid/ws',
            ENABLED_CHAINS: ' ETH , bsc,arb ',
            LOG_LEVEL: 'silent',
            NETWORK: 'Mainnet',
            ETH_HONEYPOT_CHECKER_ADDRESS: `0x${'ab'.repeat(20)}`,
            ETH_ANTIRUG_ALLOWLIST_EXTRA: `0x${'cd'.repeat(20)}, 0x${'ef'.repeat(20)}`,
            ETH_ANTIRUG_LIVE_EXECUTE: 'false',
            DASHBOARD_TRUST_PROXY_PROTO: '1',
            MEV_RESERVE_SELL_GAS: 'FALSE',
            TELEGRAM_API_ID: '123456',
            PARTIAL_SELL_TARGETS: '2x:50, 5x:25',
        };
        const problems = Object.entries(valid).flatMap(([k, v]) => invalidSettings(envWith({ [k]: v })).filter(namesKey(k)));
        expect(problems).toEqual([]);
    });
});

// ---------------------------------------------------------------------------------------------
// F-27-17-01 (recorded in 27-17-SUMMARY.md): ENABLED_CHAINS whitespace-only. Registered as AUD-DB-048
// (alias F-27-17-01, D-43) and fixed under card OD-84 (D-47); test/realpath/triage/AUD-DB-048.test.ts
// asserts the same plainly.
// ---------------------------------------------------------------------------------------------

describe('F-27-17-01: a whitespace-only ENABLED_CHAINS is the default eth to the registry and to the schema (AUD-DB-048, OD-84)', () => {
    // D-19 / AC-29 say whitespace-only means the default (eth). The chain registry's parse, which
    // enabledChainNames shares, trims before its fallback (OD-84), so it agrees with the schema field.
    it('the registry parse and the schema field both read the default', () => {
        expect(config.enabledChainNames({ ENABLED_CHAINS: '   ' })).toEqual(['eth']);
        expect(config.enabledChainNames({ ENABLED_CHAINS: '' })).toEqual(['eth']);
        expect(must(settingField('ENABLED_CHAINS'), 'the ENABLED_CHAINS schema field').safeParse('   ')).toEqual({ success: true, data: undefined });
    });
});
