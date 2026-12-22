// test/unit/properties/envParsers.property.test.ts
// Phase 28 plan 28-46 (TEST-08, SPEC R10, AC-29): the numeric settings parsers (src/config/envParse.ts) over every
// registered setting, global and per chain. Both range limits are accepted, any value one or more steps outside them is
// refused with the setting named, and a blank value reads as the documented default (null for an optional setting).
// Pure functions; the environment is the argument the parsers take, never process.env.

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
    CHAIN_ENV_NUMBER_SPECS,
    CHAIN_PREFIXES,
    ENV_NUMBER_SPECS,
    EnvNumberError,
    readChainEnvNumber,
    readEnvNumber,
    readOptionalEnvNumber,
    type EnvNumberSpec,
} from '../../../src/config/envNumber.ts';
import { must } from '../../helpers/must.ts';
import { propertyParams } from './seed.ts';

interface Setting {
    spec: EnvNumberSpec;
    /** What a blank value reads as. */
    blank: number | null;
    read: (text: string | undefined) => number | null;
}

/** Every registered numeric setting by its full key, read with the parser the bot reads it with. */
const SETTINGS = new Map<string, Setting>();
for (const [key, spec] of Object.entries(ENV_NUMBER_SPECS)) {
    const read = spec.default === null ? readOptionalEnvNumber : readEnvNumber;
    SETTINGS.set(key, { spec, blank: spec.default, read: (text) => read(key, { [key]: text }) });
}
for (const prefix of CHAIN_PREFIXES) {
    const chain = prefix.toLowerCase() as 'eth' | 'bsc' | 'base' | 'arb';
    for (const [suffix, spec] of Object.entries(CHAIN_ENV_NUMBER_SPECS)) {
        const key = `${prefix}_${suffix}`;
        SETTINGS.set(key, {
            spec,
            blank: spec.defaults ? spec.defaults[chain] : spec.default,
            read: (text) => readChainEnvNumber(prefix, suffix, { [key]: text }),
        });
    }
}
const KEYS = [...SETTINGS.keys()];

/** A number written as plain decimal text (no exponent), as units of 10^-places. */
function unitsOf(n: number, places: number): bigint {
    const [whole = '0', fraction = ''] = String(n).split('.');
    return BigInt(whole + fraction.padEnd(places, '0'));
}

function textOf(units: bigint, places: number): string {
    const digits = (units < 0n ? -units : units).toString().padStart(places + 1, '0');
    const whole = digits.slice(0, digits.length - places);
    return `${units < 0n ? '-' : ''}${whole}${places === 0 ? '' : `.${digits.slice(digits.length - places)}`}`;
}

/**
 * The limit moved `steps` steps (negative: down), as text. One step is 1 for an integer setting, else the smallest
 * decimal step the setting allows that still reads as another number than the limit: a finer one rounds to the limit
 * and is accepted (AUD-DB-052).
 */
function stepped(spec: EnvNumberSpec, limit: number, steps: number): string {
    for (let places = spec.integer ? 0 : (spec.maxDecimals ?? 9); places > 0; places--) {
        const one = textOf(unitsOf(limit, places) + BigInt(Math.sign(steps)), places);
        if (Number(one) !== limit) return textOf(unitsOf(limit, places) + BigInt(steps), places);
    }
    return textOf(unitsOf(limit, 0) + BigInt(steps), 0);
}

describe('the numeric settings parsers, for every registered setting', () => {
    it('both limits are accepted; a value outside them is refused with the setting named', async () => {
        await fc.assert(
            fc.property(fc.constantFrom(...KEYS), fc.integer({ min: 1, max: 1_000 }), (key, steps) => {
                const { spec, read } = must(SETTINGS.get(key), key);
                // A setting that allows no 0 starts one step above it.
                const lowest = spec.min === 0 && !spec.allowZero ? stepped(spec, 0, 1) : textOf(unitsOf(spec.min, 9), 9).replace(/\.0+$/, '');
                expect(read(lowest)).toBe(Number(lowest));
                expect(read(String(spec.max))).toBe(spec.max);
                const outside = [stepped(spec, spec.min, -steps), stepped(spec, spec.max, steps)];
                if (!spec.allowZero && spec.min === 0) outside.push('0');
                for (const text of outside) {
                    let refusal: unknown;
                    try {
                        refusal = `${key}=${text} was accepted as ${String(read(text))}`;
                    } catch (err) {
                        refusal = err;
                    }
                    expect(refusal).toBeInstanceOf(EnvNumberError);
                    expect(refusal).toMatchObject({ key, message: expect.stringContaining(key) as unknown });
                }
            }),
            // Every setting on every run, one step outside; then random settings and distances.
            { ...propertyParams(), examples: KEYS.map((key): [string, number] => [key, 1]), numRuns: KEYS.length + 100 },
        );
    });

    it('a blank value reads as the documented default, null for an optional setting', async () => {
        const blank = fc.option(fc.string({ unit: fc.constantFrom(' ', '\t', '\n', '\r') }), { nil: undefined });
        await fc.assert(
            fc.property(fc.constantFrom(...KEYS), blank, (key, text) => {
                const setting = must(SETTINGS.get(key), key);
                expect(setting.read(text)).toBe(setting.blank);
            }),
            { ...propertyParams(), examples: KEYS.map((key): [string, string | undefined] => [key, '']), numRuns: KEYS.length + 100 },
        );
    });
});
