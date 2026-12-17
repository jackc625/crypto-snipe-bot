// test/unit/config/schemaParity.test.ts
// Phase 27 plan 27-15 (QUAL-04, AC-27; D-05, D-06, D-19, NAC-7, NAC-8): the zod config schema
// (src/config/schema.ts) gives today's result for every setting it defines: the same value for an
// accepted input, the same refusal text for a refused one (D-06), unset, '' and whitespace-only read
// as the default (D-19), and no refusal of a secret-named key carries the value (NAC-8).
//
// "Today" is literal text here, or test/unit/config/fixtures/envSpecs.today.json: the spec tables,
// the rule keys, the REQUIRED_ENV_VARS list and the rule and cross-key outcomes, written from the
// code before this plan changed it, so a value that moves in the schema fails here (NAC-7).

import { describe, expect, it } from 'vitest';
import { ENV_SCHEMA } from '../../../src/config/schema.ts';
import { numberField } from '../../../src/config/schema/fields.ts';
import { EnvNumberError, readEnvNumber, type EnvNumberSpec } from '../../../src/config/envNumber.ts';

type Outcome = { value: number | null } | { refused: string[] };

/** The schema field's result for one raw value: the parsed value, or every issue message. */
function viaSchema(key: string, raw: string | undefined): Outcome {
    const field = (ENV_SCHEMA.shape as Record<string, (typeof ENV_SCHEMA.shape)[keyof typeof ENV_SCHEMA.shape] | undefined>)[key];
    if (field === undefined) throw new Error(`${key} is not a field of ENV_SCHEMA`);
    const r = field.safeParse(raw);
    return r.success ? { value: r.data as number | null } : { refused: r.error.issues.map((i) => i.message) };
}

/** readEnvNumber's result for the same raw value: the value, or the EnvNumberError message. */
function viaReader(key: string, raw: string | undefined): Outcome {
    try {
        return { value: readEnvNumber(key, raw === undefined ? {} : { [key]: raw }) };
    } catch (err) {
        if (err instanceof EnvNumberError) return { refused: [err.message] };
        throw err;
    }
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

describe('no refusal of a secret-named key carries its value (NAC-8, T-27-29)', () => {
    const SECRET = 'sk-live-0123456789abcdef';
    const spec: EnvNumberSpec = { default: 5, min: 0, max: 10, integer: true, allowZero: true, unit: 'units', description: 'fixture secret-named numeric key' };

    it('the zod issues of a refused value name the key and never hold the value (reportInput stays off)', () => {
        const r = numberField('FIXTURE_API_KEY', spec, 5).safeParse(SECRET);
        expect(r.success).toBe(false);
        expect(r.error!.issues).toHaveLength(1);
        expect(r.error!.issues[0].message).toContain('FIXTURE_API_KEY');
        expect('input' in r.error!.issues[0]).toBe(false);
        expect(JSON.stringify(r.error!.issues)).not.toContain(SECRET);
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
