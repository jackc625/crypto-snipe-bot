// test/realpath/harness/fixedBug.ts
// Phase 24 plan 24-02 Task 3 (AC-68, AC-09; RESEARCH Pattern 13): the fixed-bug assertion.
//
// fixedBug(ctx, id, { claim, correct, actual }) is what a finding's knownBug call becomes in the
// commit that fixes it. It makes exactly one assertion:
//   expect(actual, '<id> <claim>: correct behavior').toStrictEqual(correct)
// so a reversed fix fails on that labelled assertion (the R2 proof's RED run, scripts/revert-proof.ts,
// counts only failures carrying this label for the finding's own claims). On a pass it appends
// { id, claim } to ctx.task.meta.fixedClaims.
//
// It catches nothing: a setup error, a timeout or a type error stays a real failure, which the proof
// counts as a failed proof (AC-09), never as RED.
//
// Usage is validated before the assertion, as knownBug does: the same ID and claim shapes, and the
// same (id, claim) refused twice in one test. ONE fixedBug call per it/test (check.ts and
// revert-proof.ts refuse a test holding two, "CLAIMS SHARE A TEST"): after conversion the first
// failing claim would stop the test and hide the next one.
//
// IDs: a converted test cites its finding's ID; the harness's own self-tests cite only the reserved
// literal HARNESS-SELFTEST (accepted outside test/realpath/triage/, read by no finding rule).
//
// BigInt: values are compared in a JSON-safe form in which a BigInt is its decimal text with an "n"
// suffix ("5n"), so BigInt values compare by value and a BigInt never equals a plain number or a
// plain decimal string.
//
// Do not change test/realpath/harness/knownBug.ts for this helper: Phase 23 tests keep using it until
// each one is converted by its fix.

import { expect } from 'vitest';
import { asUnknown, mayBeMissing } from '../../../src/infra/guardReads.ts';

/** One correct-behavior claim that passed, as stored on ctx.task.meta.fixedClaims. */
interface FixedClaimRecord {
    id: string;
    claim: string;
}

declare module 'vitest' {
    interface TaskMeta {
        fixedClaims?: FixedClaimRecord[];
    }
}

export interface FixedBugSpec<T> {
    /** The claim literal the finding's knownBug call carried (kebab-case). */
    claim: string;
    /** What correct behavior gives: byte-for-byte the knownBug's `correct`, or stricter (AC-68). */
    correct: T;
    /** What the code gave on this run. */
    actual: T;
}

/** Anything with Vitest's test context shape (the `ctx` argument of an `it` callback). */
export interface FixedBugContext {
    task: { name: string; meta: { fixedClaims?: FixedClaimRecord[] } };
}

const CLAIM_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CLAIM_MAX = 64;
const ID_RE = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/;

/** JSON-safe comparison form: BigInt as "<digits>n", arrays and plain objects copied, the rest as is. */
function stored(v: unknown): unknown {
    if (typeof v === 'bigint') return `${v.toString()}n`;
    if (Array.isArray(v)) return v.map(stored);
    if (v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
        const out: Record<string, unknown> = {};
        for (const [k, x] of Object.entries(v)) out[k] = stored(x);
        return out;
    }
    return v;
}

function usage(id: unknown, message: string): Error {
    return new Error(`fixedBug(${typeof id === 'string' ? id : String(id)}): ${message}`);
}

/**
 * Assert the correct behavior of finding `id`'s claim, labelled "<id> <claim>: correct behavior".
 * Records { id, claim } on ctx.task.meta.fixedClaims when it holds.
 */
export function fixedBug<T>(ctx: FixedBugContext, id: string, spec: FixedBugSpec<T>): void {
    // Usage errors first: a malformed call must never pass as a proof.
    if (!mayBeMissing(ctx) || !mayBeMissing(ctx.task) || typeof ctx.task.meta !== 'object' || asUnknown(ctx.task.meta) === null)
        throw usage(id, 'the first argument must be the test context (it callback ctx)');
    if (typeof id !== 'string' || !ID_RE.test(id))
        throw usage(id, `the id must be a finding ID such as AUD-BUY-002 (or HARNESS-SELFTEST), got ${JSON.stringify(id)}`);
    if (typeof mayBeMissing(spec)?.claim !== 'string' || !CLAIM_RE.test(spec.claim) || spec.claim.length > CLAIM_MAX) {
        throw usage(
            id,
            `claim must be a short kebab-case literal (a-z, 0-9, single hyphens, at most ${CLAIM_MAX} characters), got ${JSON.stringify(mayBeMissing(spec)?.claim)}`,
        );
    }
    for (const k of ['correct', 'actual'] as const) {
        if (!(k in spec)) throw usage(id, `spec.${k} is missing`);
    }
    const existing = ctx.task.meta.fixedClaims ?? [];
    if (existing.some((r) => r.id === id && r.claim === spec.claim)) throw usage(id, `claim ${spec.claim} is already asserted in this test`);

    // The one assertion (AC-68): its label is what the R2 proof's RED run must fail on (AC-09).
    expect(stored(spec.actual), `${id} ${spec.claim}: correct behavior`).toStrictEqual(stored(spec.correct));

    (ctx.task.meta.fixedClaims ??= []).push({ id, claim: spec.claim });
}
