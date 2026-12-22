// test/realpath/triage/fixtures/AUD-API-004-emergency.ts
// Phase 24 plan 24-18 Task 6 (AUD-API-004, OD-65, D-48): helpers for the Emergency Sell All job claims
// and cases. Lives beside its tests (the harness is read-only for triage plans). Everything goes through
// the public harness API: the real dashboard server on loopback (fixtures/AUD-BUY-011-dashboard.ts), the
// real login, plain node:http requests (so the caller drives the fake clock itself), the graph's own
// nonce lock (fixtures/AUD-TX-002-lock.ts) for a test op that holds the wallet.

import * as http from 'node:http';
import { getAddress, parseEther, type TransactionResponse } from 'ethers';
import { labelAddress, type Submitted } from '../../harness/chain.ts';
import { stepFor, type Scenario } from '../../harness/world.ts';
import { driveChain, openDashboard, type BundleMode } from './AUD-API-001-dashboard-sell.ts';
import type { Dashboard } from './AUD-BUY-011-dashboard.ts';
import { graphWithNonceLock } from './AUD-TX-002-lock.ts';
import { must } from '../../../helpers/must.ts';

export const GWEI = 1_000_000_000n;
const APPROVE_SELECTOR = '0x095ea7b3';

export interface Reply {
    status: number;
    body: unknown;
}

/** One HTTP request to the real dashboard, answered as real I/O (the caller keeps the clock moving). */
function rawRequest(port: number, method: 'GET' | 'POST', urlPath: string, cookie: string): Promise<Reply> {
    return new Promise((resolve, reject) => {
        const body = method === 'POST' ? '{}' : '';
        const headers: Record<string, string | number> = { connection: 'close', cookie };
        if (method === 'POST') Object.assign(headers, { 'content-type': 'application/json', 'content-length': body.length });
        const req = http.request({ host: '127.0.0.1', port, path: urlPath, method, agent: false, headers }, (res) => {
            let text = '';
            res.on('data', (c: Buffer) => (text += c.toString('utf8')));
            res.on('end', () => {
                let parsed: unknown = text;
                try {
                    parsed = text === '' ? null : JSON.parse(text);
                } catch {
                    /* keep the text */
                }
                resolve({ status: res.statusCode ?? 0, body: parsed });
            });
        });
        req.on('error', reject);
        req.end(body);
    });
}

export interface Pending {
    done(): boolean;
    reply(): Reply | null;
}

/** Start a request without waiting for it; the caller drives the chain until done(). */
export function startRequest(port: number, method: 'GET' | 'POST', urlPath: string, cookie: string): Pending {
    let r: Reply | null = null;
    rawRequest(port, method, urlPath, cookie).then(
        (v) => (r = v),
        (e: unknown) => (r = { status: -1, body: String(e) }),
    );
    return { done: () => r !== null, reply: () => r };
}

export interface Dash {
    port: number;
    cookie: string;
    /** POST /api/controls/emergency-sell, not awaited. */
    press(): Pending;
    /** GET a path, stepping the fake clock 10 ms per real turn until the answer arrives. */
    get(urlPath: string): Promise<Reply>;
}

/** The job id in an Emergency Sell All reply, or null (no reply yet, or no job). */
export function jobIdOf(p: Pending | Reply | null): string | null {
    const r = p === null ? null : 'done' in p ? p.reply() : p;
    const id = (r?.body as { jobId?: unknown } | null | undefined)?.jobId;
    return typeof id === 'string' ? id : null;
}

export async function openEmergencyDash(sc: Scenario): Promise<Dash> {
    const { dash, cookie } = await openDashboard(sc);
    const port = Number(new URL(dash.baseUrl).port);
    return {
        port,
        cookie,
        press: () => startRequest(port, 'POST', '/api/controls/emergency-sell', cookie),
        get: async (urlPath) => {
            const p = startRequest(port, 'GET', urlPath, cookie);
            for (let i = 0; i < 20_000 && !p.done(); i++) {
                await stepFor(10, 10);
                await new Promise<void>((resolve) => REAL_SET_IMMEDIATE(resolve));
            }
            if (!p.done()) throw new Error(`GET ${urlPath}: no answer`);
            return must(p.reply(), 'p.reply()');
        },
    };
}

const REAL_SET_IMMEDIATE: (cb: () => void) => unknown = globalThis.setImmediate;

/** The job record at GET /api/controls/jobs/:id (null id: a path no job has). */
export interface JobPosition {
    tradeId: number;
    token: string;
    state: string;
    reason: string | null;
    late: boolean;
    txHash: string | null;
    budgetStartedAt?: string | null;
}
export interface JobRecord {
    jobId: string;
    status: string;
    positions: JobPosition[];
}

/**
 * GET /api/controls/jobs/:jobId. `job` is the record only when the answer is one (status 200 and a JSON body
 * with a positions array); before plan 24-18 Task 6 there is no such route and the dashboard's SPA catch-all
 * answers the path with its index page.
 */
export async function readJob(d: Dash, jobId: string | null): Promise<{ status: number; job: JobRecord | null }> {
    const r = await d.get(`/api/controls/jobs/${jobId ?? 'no-job'}`);
    const body = r.body as Partial<JobRecord> | null;
    const isJob = r.status === 200 && body !== null && typeof body === 'object' && Array.isArray(body.positions);
    return { status: r.status, job: isJob ? (body as JobRecord) : null };
}

export function positionOf(job: JobRecord | null, tradeId: number): JobPosition | null {
    return job?.positions.find((p) => p.tradeId === tradeId) ?? null;
}

const SENDER = new WeakMap<Submitted, string>();
/** Transaction.from recovers the sender on every read: read it once per submission. */
export function senderOf(s: Submitted): string {
    let from = SENDER.get(s);
    if (from === undefined) {
        from = (s.tx.from ?? '').toLowerCase();
        SENDER.set(s, from);
    }
    return from;
}

export function isApproveOf(s: Submitted, token: string): boolean {
    return s.tx.to !== null && getAddress(s.tx.to) === getAddress(token) && s.tx.data.startsWith(APPROVE_SELECTOR);
}

/** At least 12.5% higher (the D-57/D-58 takeover bid floor). */
export function bumped(prev: bigint | null | undefined, next: bigint | null | undefined): boolean {
    return prev !== null && prev !== undefined && next !== null && next !== undefined && next * 8n >= prev * 9n;
}

export function gweiWei(text: string): bigint {
    const [i, f = ''] = text.split('.');
    return BigInt(must(i, 'the integer part')) * GWEI + BigInt((f + '000000000').slice(0, 9));
}

export interface LockHolder {
    /** True once the test op holds the wallet's lock. */
    holding(): boolean;
    /** End the test op's hold. */
    release(): void;
}

/**
 * Queue a test op on the graph's own nonce lock for the scenario wallet (priority lane, op `opName`). It
 * holds the lock from its grant until release(), signing nothing.
 */
export async function holdWalletLock(sc: Scenario, opName = 'test.holder', lane: 'priority' | 'routine' = 'priority'): Promise<LockHolder> {
    const withNonceLock = await graphWithNonceLock();
    let granted = false;
    let free!: () => void;
    const gate = new Promise<void>((r) => (free = r));
    void withNonceLock(
        sc.ctx.chain.name,
        sc.wallet.address,
        async () => {
            granted = true;
            await gate;
        },
        { lane, op: opName },
    ).catch(() => undefined);
    return {
        holding: () => granted,
        release: () => {
            free();
        },
    };
}

/** A plain public transaction a test op sends from the bot wallet and settles inside the wallet lock. */
export interface TestSettle {
    /** True once the test op holds the wallet's lock. */
    holding(): boolean;
    /** The sent transaction, once sent. */
    sent(): TransactionResponse | null;
    /** True once the settle (and the op) ended. */
    done(): boolean;
    /** The settle outcome, or the error the op ended with. */
    value(): unknown;
}

/**
 * Queue a test op (lock op `op`, lane `lane`) on the graph's own nonce lock for the scenario wallet. Once granted
 * (and once `gate` resolves, when given) it sends one plain public transaction (0.001 native to a labelled
 * address, the given fees) and settles it with the graph's own settleUnderLock on `leg` (kind `kind`), so the
 * real settle decides its replacements, its stuck mark and any takeover lending.
 */
export async function settleTestTx(
    sc: Scenario,
    opts: {
        op: string;
        lane: 'priority' | 'routine';
        leg: 'buy' | 'sell' | 'antirug-sell';
        kind?: 'buy' | 'approval' | 'sell';
        maxFeeWei: bigint;
        tipWei: bigint;
        gate?: Promise<void>;
    },
): Promise<TestSettle> {
    const withNonceLock = await graphWithNonceLock();
    const { settleUnderLock } = await import('../../../../src/submission/txSettle.ts');
    let granted = false;
    let sent: TransactionResponse | null = null;
    let done = false;
    let value: unknown;
    void withNonceLock(
        sc.ctx.chain.name,
        sc.wallet.address,
        async () => {
            granted = true;
            if (opts.gate) await opts.gate;
            // The wallet's next nonce inside its lock: every lower nonce is mined (the caller's precondition).
            sent = await sc.ctx.wallet.sendTransaction({
                to: TEST_SETTLE_TARGET,
                nonce: sc.node.minedCount(sc.wallet.address),
                value: parseEther('0.001'),
                gasLimit: 21_000n,
                type: 2,
                maxFeePerGas: opts.maxFeeWei,
                maxPriorityFeePerGas: opts.tipWei,
            });
            return settleUnderLock(sent, sc.ctx.wallet, sc.ctx, opts.leg, { kind: opts.kind, what: `test ${opts.op}` });
        },
        { lane: opts.lane, op: opts.op },
    ).then(
        (v) => {
            done = true;
            value = v;
        },
        (e: unknown) => {
            done = true;
            value = e;
        },
    );
    return { holding: () => granted, sent: () => sent, done: () => done, value: () => value };
}

const TEST_SETTLE_TARGET = labelAddress('emergency.test-settle.target');

/**
 * A public-only chain at the network's pace: one block per `blockMs`, holding every accepted public
 * transaction of the wallet except the `held` ones (copied from AUD-EXIT-004.test.ts drivePublic).
 */
export async function drivePublic(
    sc: Scenario,
    opts: { forMs: number; blockMs: number; held: Set<string>; seenAt: Map<string, number>; until?: () => boolean; holdIf?: (s: Submitted) => boolean },
): Promise<boolean> {
    const wallet = sc.wallet.address.toLowerCase();
    const end = Date.now() + opts.forMs;
    while (Date.now() < end) {
        if (opts.until?.()) return true;
        await stepFor(opts.blockMs, 50);
        const used = sc.node.minedCount(sc.wallet.address);
        const ready: Submitted[] = [];
        for (const s of sc.node.submitted) {
            if (!opts.seenAt.has(s.hash)) opts.seenAt.set(s.hash, Date.now());
            if (s.status !== 'accepted' || s.route !== 'public' || senderOf(s) !== wallet || s.tx.nonce < used) continue;
            if (opts.holdIf?.(s)) opts.held.add(s.hash);
            if (!opts.held.has(s.hash)) ready.push(s);
        }
        const nonces = new Set(ready.map((s) => s.tx.nonce));
        const include = ready
            .filter((s) => {
                for (let n = used; n < s.tx.nonce; n++) if (!nonces.has(n)) return false;
                return true;
            })
            .map((s) => s.hash);
        sc.node.mine({ include });
    }
    return opts.until?.() ?? false;
}

/**
 * Press Emergency Sell All on an open dashboard and drive the chain (driveChain, `mode`) until its job reads
 * finished; returns the press's answer and the finished job record. Throws if the press gives no job id or the
 * job does not finish within `maxVirtualMs`.
 */
export async function emergencyJobDriven(
    sc: Scenario,
    dash: Dashboard,
    cookie: string,
    mode: BundleMode,
    maxVirtualMs = 600_000,
): Promise<{ post: Reply; job: JobRecord }> {
    const port = Number(new URL(dash.baseUrl).port);
    const d: Dash = {
        port,
        cookie,
        press: () => startRequest(port, 'POST', '/api/controls/emergency-sell', cookie),
        get: async (urlPath) => {
            const p = startRequest(port, 'GET', urlPath, cookie);
            for (let i = 0; i < 20_000 && !p.done(); i++) {
                await stepFor(10, 10);
                await new Promise<void>((resolve) => REAL_SET_IMMEDIATE(resolve));
            }
            if (!p.done()) throw new Error(`GET ${urlPath}: no answer`);
            return must(p.reply(), 'p.reply()');
        },
    };
    const p = d.press();
    await driveChain(sc, { mode, until: () => p.done(), what: 'the Emergency Sell All answer' });
    const id = jobIdOf(p);
    if (id === null) throw new Error(`emergencyJobDriven: no job id in ${JSON.stringify(p.reply())}`);
    // One continuous drive (driveChain tracks each bundle's 12 s slot within one call): the job is read every
    // virtual second by a plain request answered as real I/O while the drive runs.
    let finished: JobRecord | null = null;
    /** finished as set by the poll (a read through a call, so tsc does not narrow it to null). */
    const finishedNow = (): JobRecord | null => finished;
    let last: Reply | null = null;
    let inflight = false;
    let lastPoll = -Infinity;
    const poll = (): void => {
        inflight = true;
        rawRequest(port, 'GET', `/api/controls/jobs/${id}`, cookie).then(
            (r) => {
                inflight = false;
                last = r;
                const body = r.body as Partial<JobRecord> | null;
                if (r.status === 200 && body !== null && body.status === 'finished' && Array.isArray(body.positions)) finished = body as JobRecord;
            },
            () => (inflight = false),
        );
    };
    await driveChain(sc, {
        mode,
        until: () => {
            if (finished !== null) return true;
            if (!inflight && Date.now() - lastPoll >= 1_000) {
                lastPoll = Date.now();
                poll();
            }
            return false;
        },
        what: `job ${id} finishing (last read: ${JSON.stringify(last)})`,
        maxVirtualMs,
    });
    return { post: must(p.reply(), 'p.reply()'), job: must(finishedNow(), 'the finished job record') };
}
