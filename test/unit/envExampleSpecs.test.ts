// test/unit/envExampleSpecs.test.ts
// Phase 24 plan 24-02 Task 10 (AC-62; D-ENV-EXAMPLE [USER-BINDING]): every key the shared numeric parser
// (src/utils/envNumber.ts) or a new rule reads is documented in .env.example: present on an active
// `KEY=<value>` line (a commented `# KEY=<value>` counts only for an [OPTIONAL] key), with a one-line
// description of at least 5 words on the same line's comment (or the `#` line directly above it),
// and, for a numeric key, `(default: <the spec's default as written>)` (`(default: <unsetText>)` for
// an optional key with no numeric default); a key with a requiredWhen rule shows `[<requiredLabel>]`
// and every allowed value. The checker is run on the real file and on inline fixtures, so the gate
// is shown able to fail. Read with fs only (no dotenv into process.env, no git).
//
// Phase 27 plan 27-15 (AC-27, D-05): the keys and what each must show come from the merged zod config
// schema (src/config/schema.ts SCHEMA_ENTRIES, its numeric, per-chain and rule settings), the one
// place every setting is defined; the checks and their expected values are unchanged.
//
// Phase 27 plan 27-17 (AC-27, D-ENV-EXAMPLE [USER-BINDING]; OD-63, AUD-DB-016): the text settings too,
// so .env.example holds every schema key and the check fails when the schema and the file differ. A
// text key shows `[REQUIRED ...]` when the boot requires it (always, or by its requiredWhen rule) and
// otherwise `[OPTIONAL]` with a `(default: ...)` clause; a choice names every allowed value; a key and
// its alias name each other (ETH_RPC_URL and ALCHEMY_URL); a private-key setting's template value is
// no key (never 64 hex digits). With the five tool keys the schema does not define (the 27-16 check),
// the file's keys are exactly the schema's.
//
// Word counting rule (plan check round 1): take the comment text after `#`, remove every bracketed
// tag such as [OPTIONAL] or [REQUIRED when ...] and the (default: ...) clause, trim, split on
// whitespace; each non-empty piece is one word.

import { must } from '../helpers/must.ts';
import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { SCHEMA_ENTRIES } from '../../src/config/schema.ts';
import {
    CHAIN_ENV_NUMBER_SPECS,
    CHAIN_PREFIXES,
    CROSS_KEY_RULES,
    ENV_RULE_KEYS,
    crossKeyProblems,
    envRuleProblems,
    telegramListenerConfigured,
    type EnvNumberSpec,
    type EnvRuleKey,
} from '../../src/config/envNumber.ts';
import type { EnvStringSpec } from '../../src/config/schema/base.ts';

const REPO = path.resolve(import.meta.dirname, '..', '..');

interface Documented {
    key: string;
    numeric?: EnvNumberSpec & { defaultShown: number | null };
    rule?: EnvRuleKey;
    /** Plan 27-17: a text setting, with its spec (required or requiredWhen, alias, format, allowed values). */
    text?: EnvStringSpec;
}

/** Every key the parser and the new rules read, with what .env.example must show for it: the schema's numeric, per-chain and rule settings. */
function documentedKeys(): Documented[] {
    const out: Documented[] = [];
    for (const { key, meta } of SCHEMA_ENTRIES) {
        if (meta.kind === 'number') out.push({ key, numeric: { ...meta.spec, defaultShown: meta.spec.default } });
        else if (meta.kind === 'chainNumber') {
            const chain = meta.prefix.toLowerCase() as 'eth' | 'bsc' | 'base' | 'arb';
            out.push({ key, numeric: { ...meta.spec, defaultShown: meta.spec.defaults ? meta.spec.defaults[chain] : meta.spec.default } });
        } else if (meta.kind === 'rule') out.push({ key, rule: meta.rule });
        else out.push({ key, text: meta.spec });
    }
    return out;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The comment of a `KEY=value  # comment` line (text after the first `#` preceded by whitespace), or null. */
function inlineComment(rest: string): string | null {
    const m = /(?:^|\s)#(.*)$/.exec(rest);
    return m ? must(m[1], 'the comment') : null;
}

/** The plan's word count: tags and the default clause removed, then whitespace-separated pieces. */
export function descriptionWords(comment: string): number {
    const text = comment
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/\(default:[^)]*\)/g, ' ')
        .trim();
    return text ? text.split(/\s+/).filter(Boolean).length : 0;
}

/**
 * Plan 27-17: text keys the chain registry requires for an enabled chain (it refuses that chain's boot
 * without them), so .env.example labels them `[REQUIRED when <chain> is enabled]` though the boot's
 * presence check does not list them (moving that refusal into the presence check would change the env
 * recordings of their unset cases, which NAC-7 keeps equal).
 */
const REGISTRY_REQUIRED: Readonly<Record<string, string>> = {
    BSC_RPC_URL: 'bsc',
    BASE_RPC_URL: 'base',
    ARB_RPC_URL: 'arb',
    FLASHBOTS_AUTH_KEY: 'eth',
    BLOXROUTE_AUTH_HEADER: 'bsc',
};

/** Every problem with the given .env.example text for the given keys (empty = documented). */
export function envExampleProblems(text: string, keys: Documented[]): string[] {
    const lines = text.split(/\r?\n/);
    const problems: string[] = [];
    for (const d of keys) {
        const re = new RegExp(`^\\s*(#\\s*)?${escapeRe(d.key)}\\s*=(.*)$`);
        const idx = lines.findIndex((l) => re.test(l));
        if (idx < 0) {
            problems.push(`${d.key}: missing from .env.example (every key the parser or a new rule reads is documented there, AC-62)`);
            continue;
        }
        // String.match, not re.exec: the spawn-site gate (test/unit/rails/spawnSites.test.ts) accepts
        // .exec() only on a RegExp literal or a listed receiver name.
        const m = must(must(lines[idx], `the ${d.key}= line`).match(re), `the ${d.key}= line match`);
        const commented = !!m[1];
        const rest = must(m[2], `the ${d.key}= value part`);
        const own = inlineComment(rest);
        const prevLine = idx > 0 ? must(lines[idx - 1], `the line above ${d.key}=`) : '';
        const above = idx > 0 && /^\s*#/.test(prevLine) && !new RegExp(`^\\s*#\\s*[A-Z][A-Z0-9_]*\\s*=`).test(prevLine) ? prevLine.replace(/^\s*#/, '') : null;
        const comment = own !== null && own.trim() !== '' ? own : above;
        if (comment === null || comment.trim() === '') {
            problems.push(`${d.key}: no description on its line or on the # line directly above it`);
            continue;
        }
        if (commented && !/\[OPTIONAL\]/.test(comment))
            problems.push(`${d.key}: only a commented "# ${d.key}=" line; a commented key counts only when it is [OPTIONAL]`);
        const words = descriptionWords(comment);
        if (words < 5) problems.push(`${d.key}: its description has ${words} word(s); at least 5 are needed (AC-62)`);
        if (d.numeric) {
            const want = d.numeric.defaultShown !== null ? String(d.numeric.defaultShown) : (d.numeric.unsetText ?? '');
            const def = /\(default:\s*([^)]*)\)/.exec(comment);
            if (!def) problems.push(`${d.key}: no "(default: ${want})" clause`);
            else if (must(def[1], 'the default').trim() !== want)
                problems.push(`${d.key}: shows (default: ${must(def[1], 'the default').trim()}) but the parser's default is ${want}`);
        }
        if (d.rule) {
            if (d.rule.requiredWhen && d.rule.requiredLabel && !comment.includes(`[${d.rule.requiredLabel}]`))
                problems.push(`${d.key}: no "[${d.rule.requiredLabel}]" label`);
            for (const v of d.rule.allowed ?? [])
                if (!new RegExp(`(?<![A-Za-z0-9_-])${escapeRe(v)}(?![A-Za-z0-9_-])`).test(comment))
                    problems.push(`${d.key}: does not name the allowed value ${v}`);
        }
        if (d.text) {
            const required = d.text.required || d.text.requiredWhen !== undefined || d.key in REGISTRY_REQUIRED;
            if (required && !/\[REQUIRED[^\]]*\]/.test(comment)) problems.push(`${d.key}: no "[REQUIRED ...]" label (the boot requires it)`);
            const chain = REGISTRY_REQUIRED[d.key];
            if (chain !== undefined && !comment.includes(`[REQUIRED when ${chain} is enabled]`))
                problems.push(`${d.key}: no "[REQUIRED when ${chain} is enabled]" label`);
            if (!required) {
                if (!/\[OPTIONAL\]/.test(comment)) problems.push(`${d.key}: no "[OPTIONAL]" label`);
                if (!/\(default:[^)]*\)/.test(comment)) problems.push(`${d.key}: no "(default: ...)" clause`);
            }
            if (d.text.format === 'choice')
                for (const v of d.text.allowed ?? [])
                    if (!new RegExp(`(?<![A-Za-z0-9_-])${escapeRe(v)}(?![A-Za-z0-9_-])`).test(comment))
                        problems.push(`${d.key}: does not name the allowed value ${v}`);
            if (d.text.alias !== undefined && !comment.includes(d.text.alias)) problems.push(`${d.key}: does not name its alias ${d.text.alias}`);
            if (d.text.format === 'privateKey' && /^\s*(0x)?[0-9a-fA-F]{64}\s*(#|$)/.test(rest)) problems.push(`${d.key}: the template holds a key value`);
        }
    }
    // An alias line names the key it stands in for.
    for (const d of keys)
        if (d.text?.alias !== undefined) {
            const aliasLine = lines.find((l) => new RegExp(`^\\s*(#\\s*)?${escapeRe(must(d.text?.alias, `the alias of ${d.key}`))}\\s*=`).test(l));
            if (aliasLine !== undefined && !(inlineComment(aliasLine.replace(/^[^=]*=/, '')) ?? '').includes(d.key))
                problems.push(`${d.text.alias}: does not say it is the alias of ${d.key}`);
        }
    return problems;
}

describe('AC-62: every key the shared parser or a new rule reads is documented in .env.example', () => {
    it('the real .env.example documents every registered key with its default and a description', () => {
        const keys = documentedKeys();
        expect(keys.map((k) => k.key)).toContain('SIGINT_GRACE_MS');
        expect(envExampleProblems(fs.readFileSync(path.join(REPO, '.env.example'), 'utf8'), keys)).toEqual([]);
    });

    it("SIGINT_GRACE_MS's description counts 7 words under the counting rule", () => {
        expect(descriptionWords(' [OPTIONAL] two-stage SIGINT grace period (ms) before force-exit (default: 8000)')).toBe(7);
    });
});

// Plan 24-11 Task 1 (AUD-BUY-006, OD-16, D-10): TELEGRAM_ALLOW_MODE through the shared rule evaluator
// (envRuleProblems, the function the boot's assertEnvRules and 24-14's preflight read). It is required
// exactly when the Telegram LISTENER is configured (TELEGRAM_API_ID, TELEGRAM_API_HASH and
// TELEGRAM_SESSION set), never because the alert notifier's TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are.
describe('TELEGRAM_ALLOW_MODE: required exactly when the Telegram listener is configured (D-10)', () => {
    const LISTENER = { TELEGRAM_API_ID: '12345', TELEGRAM_API_HASH: 'fixture-hash', TELEGRAM_SESSION: 'fixture-session' };
    const ALERTS = { TELEGRAM_BOT_TOKEN: 'fixture-token', TELEGRAM_CHAT_ID: '42' };
    const MISSING = {
        key: 'TELEGRAM_ALLOW_MODE',
        message: 'TELEGRAM_ALLOW_MODE is required: set it to sender, channel, both or either (see .env.example)',
        label: 'REQUIRED when the Telegram listener is configured',
    };

    it('the rule entry: requiredWhen is the listener predicate, with its label and the four values (no required field)', () => {
        const rule = ENV_RULE_KEYS.find((r) => r.key === 'TELEGRAM_ALLOW_MODE');
        expect(rule).toBeDefined();
        const r = must(rule, 'the TELEGRAM_ALLOW_MODE rule');
        expect(r.requiredWhen).toBe(telegramListenerConfigured);
        expect(r.requiredLabel).toBe('REQUIRED when the Telegram listener is configured');
        expect(r.allowed).toEqual(['sender', 'channel', 'both', 'either']);
        expect(Object.keys(r)).not.toContain('required');
    });

    it('alerts only (bot token and chat id set, the three listener keys unset, no mode): no problem', () => {
        expect(envRuleProblems({ ...ALERTS })).toEqual([]);
    });

    it('listener without alerts (the three listener keys set, no bot token or chat id, no mode): TELEGRAM_ALLOW_MODE reported missing with its label', () => {
        expect(envRuleProblems({ ...LISTENER })).toEqual([MISSING]);
        expect(envRuleProblems({ ...LISTENER, TELEGRAM_ALLOW_MODE: '   ' })).toEqual([MISSING]);
    });

    it('the three listener keys with one of them empty and no mode: no problem (the listener does not start)', () => {
        for (const k of Object.keys(LISTENER)) expect(envRuleProblems({ ...ALERTS, ...LISTENER, [k]: '' }), k).toEqual([]);
    });

    it('the three listener keys and TELEGRAM_ALLOW_MODE=either: no problem; each allowed value passes, any other value is refused', () => {
        expect(envRuleProblems({ ...LISTENER, TELEGRAM_ALLOW_MODE: 'either' })).toEqual([]);
        for (const v of ['sender', 'channel', 'both', ' Either ']) expect(envRuleProblems({ ...LISTENER, TELEGRAM_ALLOW_MODE: v }), v).toEqual([]);
        expect(envRuleProblems({ ...LISTENER, TELEGRAM_ALLOW_MODE: 'all' })).toEqual([
            {
                key: 'TELEGRAM_ALLOW_MODE',
                message: 'TELEGRAM_ALLOW_MODE (set to all) is not valid: set it to sender, channel, both or either (see .env.example)',
            },
        ]);
    });
});

describe('the checker fails on inline fixtures (it is able to fail)', () => {
    const num = (key: string, def: number | null, unsetText?: string): Documented => ({
        key,
        numeric: { default: def, defaultShown: def, unsetText, min: 0, max: 10, integer: true, allowZero: true, unit: 'u', description: 'fixture' },
    });

    it('a registered key missing from the file fails, naming that key', () => {
        const fixture = 'OTHER_KEY=1   # [OPTIONAL] an unrelated documented fixture key (default: 1)\n';
        const p = envExampleProblems(fixture, [num('FIXTURE_MISSING_KEY', 3)]);
        expect(p).toHaveLength(1);
        expect(p[0]).toContain('FIXTURE_MISSING_KEY');
        expect(p[0]).toContain('missing from .env.example');
    });

    it('a short description, a wrong default and a missing default clause fail', () => {
        const fixture = [
            'A_KEY=3   # [OPTIONAL] too short (default: 3)',
            'B_KEY=3   # [OPTIONAL] the fixture key with a long enough description (default: 4)',
            'C_KEY=3   # [OPTIONAL] the fixture key with no default clause at all',
            '',
        ].join('\n');
        const p = envExampleProblems(fixture, [num('A_KEY', 3), num('B_KEY', 3), num('C_KEY', 3)]);
        expect(p.some((x) => x.startsWith('A_KEY: its description has 2 word(s)'))).toBe(true);
        expect(p.some((x) => x.startsWith("B_KEY: shows (default: 4) but the parser's default is 3"))).toBe(true);
        expect(p.some((x) => x.startsWith('C_KEY: no "(default: 3)" clause'))).toBe(true);
    });

    it('a commented line counts only for an [OPTIONAL] key; the # line above may carry the description', () => {
        const fixture = [
            '# D_KEY=3   # the fixture key that is not optional here (default: 3)',
            '# the fixture key described on the line above it (default: 3)',
            'E_KEY=3',
            '# F_KEY=   # [OPTIONAL] the optional fixture key with no numeric default (default: no extra cap)',
            '',
        ].join('\n');
        const p = envExampleProblems(fixture, [num('D_KEY', 3), num('E_KEY', 3), num('F_KEY', null, 'no extra cap')]);
        expect(p).toEqual(['D_KEY: only a commented "# D_KEY=" line; a commented key counts only when it is [OPTIONAL]']);
    });

    it('a text key needs its label, a default clause when optional, every allowed value of a choice, its alias named, and no key value (plan 27-17)', () => {
        const text = (spec: Partial<EnvStringSpec>): EnvStringSpec => ({ required: false, type: 'text', description: 'fixture', ...spec });
        const keys: Documented[] = [
            { key: 'H_KEY', text: text({ required: true, format: 'privateKey' }) },
            { key: 'I_CHOICE', text: text({ format: 'choice', allowed: ['low', 'high'] }) },
            { key: 'J_URL', text: text({ requiredWhen: () => true, alias: 'K_URL' }) },
            { key: 'K_URL', text: text({}) },
        ];
        const bad = [
            `H_KEY=${'a'.repeat(64)}   # the fixture wallet key with no label here`,
            'I_CHOICE=low   # [OPTIONAL] the fixture choice that names only low',
            'J_URL=   # [REQUIRED when the fixture chain is enabled] the fixture endpoint with no alias named',
            'K_URL=   # [OPTIONAL] an older fixture endpoint key name (default: unset)',
            '',
        ].join('\n');
        const p = envExampleProblems(bad, keys);
        expect(p).toContain('H_KEY: no "[REQUIRED ...]" label (the boot requires it)');
        expect(p).toContain('H_KEY: the template holds a key value');
        expect(p).toContain('I_CHOICE: no "(default: ...)" clause');
        expect(p).toContain('I_CHOICE: does not name the allowed value high');
        expect(p).toContain('J_URL: does not name its alias K_URL');
        expect(p).toContain('K_URL: does not say it is the alias of J_URL');
        const good = [
            'H_KEY=your_key   # [REQUIRED] the fixture wallet key, a secret placeholder',
            'I_CHOICE=low   # [OPTIONAL] the fixture choice: low or high (default: low)',
            'J_URL=   # [REQUIRED when the fixture chain is enabled] the fixture endpoint; K_URL is its alias',
            'K_URL=   # [OPTIONAL] the alias of J_URL, read only when it is unset (default: unset)',
            '',
        ].join('\n');
        expect(envExampleProblems(good, keys)).toEqual([]);
    });

    it('a rule key needs its [REQUIRED ...] label and every allowed value', () => {
        const rule: EnvRuleKey = {
            key: 'G_MODE',
            requiredWhen: () => true,
            requiredLabel: 'REQUIRED when the fixture listener is configured',
            allowed: ['sender', 'channel'],
            description: 'fixture',
        };
        const bad = 'G_MODE=   # how the fixture listener matches its allowlist: sender only\n';
        const good = 'G_MODE=   # [REQUIRED when the fixture listener is configured] how the listener matches: sender or channel\n';
        const p = envExampleProblems(bad, [{ key: 'G_MODE', rule }]);
        expect(p).toContain('G_MODE: no "[REQUIRED when the fixture listener is configured]" label');
        expect(p).toContain('G_MODE: does not name the allowed value channel');
        expect(envExampleProblems(good, [{ key: 'G_MODE', rule }])).toEqual([]);
    });
});

// Plan 24-12 Task 5 (AUD-TX-019, OD-55, D-17; plan check round 2): no chain ships a default pair of
// gas-price ceilings that the cross-key rule refuses, so a D-57/D-58 takeover (12.5% above a
// transaction at the routine ceiling) always fits under the anti-rug ceiling on every chain.
describe('the cross-key rules on the shipped defaults (plan 24-12 Task 5)', () => {
    it('every prefix in CHAIN_ENV_NUMBER_SPECS passes CROSS_KEY_RULES on its defaults (empty env)', () => {
        expect(CROSS_KEY_RULES.length).toBeGreaterThan(0);
        for (const rule of CROSS_KEY_RULES) for (const key of rule.keys) expect(Object.keys(CHAIN_ENV_NUMBER_SPECS)).toContain(key);
        expect(CHAIN_PREFIXES).toEqual(['ETH', 'BSC', 'BASE', 'ARB']);
        const perPrefix = CHAIN_PREFIXES.map((prefix) => [prefix, crossKeyProblems({}, [prefix])]);
        expect(perPrefix).toEqual(CHAIN_PREFIXES.map((prefix) => [prefix, []]));
    });
});
