// test/fork/phase24/forkResults.ts
// Phase 24 plan 24-04 (R8, AC-52, AC-53, Pitfall 9) — the helpers every Phase 24 fork check uses.
//
//   pinFork(provider, blockNumber, label)
//       Re-pins the local Hardhat fork (the node test/fork/setup.ts starts on 127.0.0.1:8545) to an
//       archive block with hardhat_reset. It THROWS on any failure: a null or non-integer block, a
//       reset error, or a node that does not report the pinned block afterwards. A fork check can
//       never skip and report green (AC-52). The error text is redacted (redactForkError), because
//       the archive URL travels in the reset's params and a provider error can echo it.
//   recordForkResult(ctx, { id, forkBlock, result, detail })
//       Appends a JSON-safe record to ctx.task.meta.forkResults; the Vitest JSON reporter carries it
//       to the report scripts/fork-results-extract.ts reads (AC-53). A record holding a URL is
//       refused.
//   validateForkFixture(file, requiredFields)
//       Reads a fixture and throws FORK_FIXTURE_INVALID <file> <field>: <null|malformed> for any
//       required field that is missing, null, or of the wrong shape (an address, a 32-byte hash, an
//       integer block). An array fixture is checked element by element. Every Phase 24 fork check
//       calls it on each fixture before its first pinFork, so a fixture-resolution failure is told
//       apart from a fork answer (review L107@0b6e6a0).
//
// The one rule that keeps AC-73 (nonLoopbackAllowed 0) true for the operator's run: the archive URL
// is read ONLY here, inside pinFork, as the hardhat_reset forking parameter. No Phase 24 fork test
// builds a provider from it; every read and transaction goes to the local Hardhat node, whose own
// archive fetches happen in the Hardhat child (the no-run ledger, UFV-04), not in a test worker.
//
// No runtime import from vitest (type imports only), so scripts and a plain-node pre-flight can load
// this module outside a test run (Task 9).

import * as fs from 'fs';
import { resolveForkRpcUrl } from '../helpers/forkRpcUrl.ts';
import { redactForkError } from '../helpers/redactForkUrl.ts';
// Type-only: lets the TaskMeta augmentation below merge into Vitest's own (erased at runtime).
import type {} from 'vitest';
import { asUnknown, mayBeMissing } from '../../../src/infra/guardReads.ts';

/** One recorded fork answer, as stored on ctx.task.meta.forkResults. */
interface ForkResultRecord {
    id: string;
    forkBlock: number;
    result: unknown;
    detail?: string;
}

declare module 'vitest' {
    interface TaskMeta {
        forkResults?: ForkResultRecord[];
    }
}

/** The part of an ethers JsonRpcProvider pinFork needs. */
export interface ForkRpc {
    send(method: string, params: unknown[]): Promise<unknown>;
}

/** Anything with Vitest's test context shape (the ctx argument of an it callback). */
export interface ForkResultContext {
    task: { meta: { forkResults?: ForkResultRecord[] } };
}

function pinError(label: string, block: unknown, reason: string): Error {
    return new Error(`FORK_PIN_FAILED ${label} at ${String(block)}: ${reason}`);
}

/**
 * Pin the local fork to `blockNumber` (archive state after that block). Throws FORK_PIN_FAILED on
 * any failure; returns the pinned block.
 */
export async function pinFork(provider: ForkRpc, blockNumber: number | null | undefined, label: string): Promise<number> {
    if (typeof blockNumber !== 'number' || !Number.isSafeInteger(blockNumber) || blockNumber <= 0) {
        throw pinError(
            label,
            blockNumber,
            `the block number is ${blockNumber === null ? 'null' : typeof blockNumber === 'number' ? 'not a positive integer' : 'missing'}`,
        );
    }
    let url: string;
    try {
        url = resolveForkRpcUrl();
    } catch (err) {
        throw pinError(label, blockNumber, redactForkError(err));
    }
    try {
        await provider.send('hardhat_reset', [{ forking: { jsonRpcUrl: url, blockNumber } }]);
    } catch (err) {
        throw pinError(label, blockNumber, `hardhat_reset failed: ${redactForkError(err, url)}`);
    }
    let head: unknown;
    try {
        head = await provider.send('eth_blockNumber', []);
    } catch (err) {
        throw pinError(label, blockNumber, `eth_blockNumber after the reset failed: ${redactForkError(err, url)}`);
    }
    const headNumber = typeof head === 'string' ? Number.parseInt(head, 16) : Number(head);
    if (headNumber !== blockNumber) {
        throw pinError(label, blockNumber, `the node reports block ${String(headNumber)} after the reset`);
    }
    return blockNumber;
}

/** JSON-safe copy: bigint as its decimal string; refuses a string that looks like a URL. */
function jsonSafe(v: unknown, path: string): unknown {
    if (typeof v === 'bigint') return v.toString();
    if (typeof v === 'string') {
        if (/:\/\//.test(v) || /^https?:/i.test(v) || /^wss?:/i.test(v))
            throw new Error(`recordForkResult: ${path} looks like a URL; a fork result never holds one`);
        return v;
    }
    if (v === null || typeof v === 'number' || typeof v === 'boolean') {
        if (typeof v === 'number' && !Number.isFinite(v)) return String(v);
        return v;
    }
    if (v === undefined) return null;
    if (Array.isArray(v)) return v.map((x, i) => jsonSafe(x, `${path}[${i}]`));
    if (typeof v === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = jsonSafe(x, `${path}.${k}`);
        return out;
    }
    throw new Error(`recordForkResult: ${path} is a ${typeof v}, not JSON-safe`);
}

/** Record one fork answer on the test's meta (AC-53). */
export function recordForkResult(ctx: ForkResultContext, rec: { id: string; forkBlock: number; result: unknown; detail?: string }): void {
    if (!mayBeMissing(ctx) || !mayBeMissing(ctx.task) || typeof ctx.task.meta !== 'object' || asUnknown(ctx.task.meta) === null)
        throw new Error('recordForkResult: the first argument must be the test context');
    // Plan 24-16 Task 7: a segment after the first may hold lower-case letters (the post-fix replay's
    // case ids, e.g. POSTFIX-LADYS-routine, as 24-16 Task 9 reads them); the 24-04 ids still match.
    if (typeof rec.id !== 'string' || !/^[A-Z][A-Z0-9]*(?:-[A-Za-z0-9+]+)+$/.test(rec.id))
        throw new Error(`recordForkResult: bad id ${JSON.stringify(rec.id)}`);
    if (typeof rec.forkBlock !== 'number' || !Number.isSafeInteger(rec.forkBlock) || rec.forkBlock <= 0)
        throw new Error(`recordForkResult(${rec.id}): forkBlock must be the pinned block (a positive integer)`);
    const out: ForkResultRecord = { id: rec.id, forkBlock: rec.forkBlock, result: jsonSafe(rec.result, 'result') };
    if (rec.detail !== undefined) out.detail = jsonSafe(rec.detail, 'detail') as string;
    (ctx.task.meta.forkResults ??= []).push(out);
}

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const HASH_RE = /^0x[0-9a-fA-F]{64}$/;

type FieldKind = 'address' | 'hash' | 'block' | 'value';

function kindOf(field: string): FieldKind {
    if (/Hash$/.test(field)) return 'hash';
    if (/Address$/.test(field) || /^destinationOn/.test(field) || field === 'token' || field === 'pair' || field === 'pool') return 'address';
    if (/block/i.test(field)) return 'block';
    return 'value';
}

function checkField(file: string, where: string, field: string, value: unknown): void {
    const label = `FORK_FIXTURE_INVALID ${file} ${where}${field}`;
    if (value === undefined || value === null) throw new Error(`${label}: null`);
    const kind = kindOf(field);
    const bad =
        (kind === 'address' && !(typeof value === 'string' && ADDRESS_RE.test(value))) ||
        (kind === 'hash' && !(typeof value === 'string' && HASH_RE.test(value))) ||
        (kind === 'block' && !(typeof value === 'number' && Number.isSafeInteger(value) && value > 0)) ||
        (kind === 'value' && typeof value === 'string' && value.trim() === '');
    if (bad)
        throw new Error(
            `${label}: malformed (expected ${kind === 'address' ? 'a 0x address of 40 hex' : kind === 'hash' ? 'a 0x hash of 64 hex' : kind === 'block' ? 'a positive integer block' : 'a non-empty value'})`,
        );
}

/** The field names of a fixture shape `T` (of its elements when `T` is a list). */
export type FixtureField<T> = T extends readonly (infer E)[] ? keyof E & string : keyof T & string;

/**
 * Read `file` and check every required field (element by element for an array). Returns the parsed JSON as the
 * caller's fixture shape `T`, whose field names the required fields are checked against at compile time.
 */
export function validateForkFixture<T>(file: string, requiredFields: readonly FixtureField<T>[]): T {
    if (!fs.existsSync(file)) throw new Error(`FORK_FIXTURE_INVALID ${file} (file): missing`);
    let data: unknown;
    try {
        data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        throw new Error(`FORK_FIXTURE_INVALID ${file} (file): not valid JSON`);
    }
    if (Array.isArray(data)) {
        if (data.length === 0) throw new Error(`FORK_FIXTURE_INVALID ${file} (top level): empty list`);
        data.forEach((el, i) => {
            if (el === null || typeof el !== 'object' || Array.isArray(el))
                throw new Error(`FORK_FIXTURE_INVALID ${file} [${i}]: malformed (expected an object)`);
            for (const f of requiredFields) checkField(file, `[${i}].`, f, (el as Record<string, unknown>)[f]);
        });
    } else {
        if (data === null || typeof data !== 'object') throw new Error(`FORK_FIXTURE_INVALID ${file} (top level): malformed (expected an object)`);
        for (const f of requiredFields) checkField(file, '', f, (data as Record<string, unknown>)[f]);
    }
    return data as T;
}
