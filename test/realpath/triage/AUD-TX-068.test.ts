// test/realpath/triage/AUD-TX-068.test.ts
// Phase 27 plan 27-33 (operator ruling D-43): AUD-TX-068, registered from the 27-24 D-13 finding F27-TX-001 (its
// Phase 27 alias). On settleUnderLock's consumed-nonce scan path, when the transaction read of a found anti-rug taker
// hash fails, the settle does not "decide at the next check": it ends nonce-consumed by the taker's hash and sends no
// TAKEN OVER BY ANTI-RUG alert. A routine sell lender then counts a failed exit instead of a preemption. Nothing of the
// lender executes either way.
//
// The sites: src/submission/txSettle.steps.ts takenOverOutcome returns undefined when the taker's transaction cannot be
// read ('unknown'); the main check (receiptOutcome) turns that into 'undecided', but the scan's consumerOutcome falls
// through to its other checks and finishes nonce-consumed by the found hash.
//
// Proof on the real path, moved here from test/realpath/characterization/settleUnderLock.test.ts (27-24, commit
// eae32f08; D-43), with the same harness, the same assertion and the same recorded values: a public transaction sent
// from the scenario's bot wallet through its HTTP provider to the FakeNode inside the graph's real withNonceLock and
// settled inside that same lock; an anti-rug waiter queued through the same real lock takes the nonce over, its
// transaction mines with its receipt hidden twice and its transaction read fails once. The helpers below are the pin
// file's own, copied unchanged. The pin case (682:24) keeps a plain assertion of today's value, so the branch stays
// pinned there.
//
// Card OD-83 (operator ruling D-46, fix-now): the knownBug call (claim scan-found-taker-undecided-read-as-nonce-consumed)
// is now a plain assertion of the correct behavior: the scan leaves an undecided takeover to the next check, which reads
// the taker's receipt and transaction and ends the settle preempted-by-antirug by the taker's hash with one TAKEN OVER
// BY ANTI-RUG alert. It fails until the behavior(27-findings) fix lands; the pin case flips with it.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Transaction, parseEther, type TransactionResponse } from 'ethers';
import { labelAddress } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { must } from '../../helpers/must.ts';

type TxSettleModule = typeof import('../../../src/submission/txSettle.ts');
type NonceAuthorityModule = typeof import('../../../src/infra/concurrency/nonceAuthority.ts');
type ReconciliationModule = typeof import('../../../src/submission/mev/reconciliation.ts');
type SettleOpts = Parameters<TxSettleModule['settleUnderLock']>[4];
type Leg = 'buy' | 'sell' | 'antirug-sell';

const GWEI = 1_000_000_000n;
const TARGET = labelAddress('char-settle.target');

/** The graph's own module instances (loadGraph ran vi.resetModules first; see fixtures/AUD-TX-002-lock.ts). */
async function graphModules(): Promise<{ settle: TxSettleModule; lock: NonceAuthorityModule; rec: ReconciliationModule }> {
    return {
        settle: await import('../../../src/submission/txSettle.ts'),
        lock: await import('../../../src/infra/concurrency/nonceAuthority.ts'),
        rec: await import('../../../src/submission/mev/reconciliation.ts'),
    };
}

interface Run {
    sent: TransactionResponse;
    done(): boolean;
    value(): unknown;
}

type Fees = { maxFee: bigint; tip: bigint } | { gasPrice: bigint };

/** Send one public transaction from the bot wallet inside its real wallet lock and settle it there. */
async function sendAndSettle(
    sc: Scenario,
    fees: Fees,
    opts: SettleOpts = {},
    leg: Leg = 'buy',
    tx: { to: string; data: string; value: bigint } = { to: TARGET, data: '0x', value: parseEther('0.001') },
): Promise<Run> {
    const { settle, lock } = await graphModules();
    let sentResolve!: (t: TransactionResponse) => void;
    const sentP = new Promise<TransactionResponse>((r) => (sentResolve = r));
    let done = false;
    let value: unknown;
    const before = sc.node.submitted.length;
    lock.withNonceLock(sc.ctx.chain.name, sc.ctx.wallet.address, async () => {
        const fee =
            'gasPrice' in fees
                ? { type: 0, gasPrice: fees.gasPrice * GWEI }
                : { type: 2, maxFeePerGas: fees.maxFee * GWEI, maxPriorityFeePerGas: fees.tip * GWEI };
        const t = await sc.ctx.wallet.sendTransaction({ ...tx, gasLimit: 60_000n, ...fee });
        sentResolve(t);
        return settle.settleUnderLock(t, sc.ctx.wallet, sc.ctx, leg, opts);
    }).then(
        (v) => {
            done = true;
            value = v;
        },
        (e: unknown) => {
            done = true;
            value = e;
        },
    );
    await stepUntilTrue(() => sc.node.submitted.length > before, { what: 'the transaction reaching the node', maxSteps: 2_000 });
    const sent = await sentP;
    return { sent, done: () => done, value: () => value };
}

/** Step fake time, mining an empty block every 12 s, until `pred()` holds or `windowMs` passed (a bounded wait). */
async function blocksUntil(sc: Scenario, pred: () => boolean, windowMs: number, baseFeeGwei?: bigint): Promise<void> {
    const end = Date.now() + windowMs;
    let next = Date.now() + 12_000;
    while (!pred() && Date.now() < end) {
        await stepFor(250, 50);
        if (Date.now() >= next) {
            sc.node.mine({ include: [], ...(baseFeeGwei !== undefined ? { baseFeePerGas: baseFeeGwei * GWEI } : {}) });
            next = Date.now() + 12_000;
        }
    }
}

function ops(op: string): Array<Record<string, unknown>> {
    return recordedLogs()
        .filter((l) => l.obj?.op === op)
        .map((l) => must(l.obj, 'l.obj'));
}

function alertsMatching(re: RegExp): string[] {
    return recordedAlerts()
        .map((a) => a.message)
        .filter((m) => re.test(m));
}

/** A priority waiter on the bot wallet, queued now through the graph's real withNonceLock with `op`. */
async function queueWaiter(
    sc: Scenario,
    op: string,
    body: () => Promise<unknown> = async () => 'ran',
    signal?: AbortSignal,
): Promise<{ started(): boolean; done(): boolean; value(): unknown }> {
    const { lock } = await graphModules();
    let started = false;
    let done = false;
    let value: unknown;
    lock.withNonceLock(
        sc.ctx.chain.name,
        sc.ctx.wallet.address,
        async () => {
            started = true;
            return body();
        },
        { lane: 'priority', op, ...(signal ? { signal } : {}) },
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
    await stepFor(0, 1);
    return { started: () => started, done: () => done, value: () => value };
}

/** Sign (not send) a transaction at the takeover grant's nonce with the takeover bid over the lender's. */
async function signTakeover(
    sc: Scenario,
    t: NonNullable<ReturnType<TxSettleModule['currentTakeover']>>,
    tx: { to: string; data: string; value: bigint },
    market: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } | { gasPrice: bigint } = t.payload.previousBid,
): Promise<{ raw: string; hash: string }> {
    const { rec } = await graphModules();
    const r = rec.replacementBid(t.payload.previousBid, market, t.payload.ceilings, t.payload.feeMarket, { takeover: true });
    if (r.kind !== 'bid') throw new Error(`signTakeover: no valid takeover bid (${r.field})`);
    const raw = await sc.ctx.wallet.signTransaction({ chainId: sc.ctx.chain.chainId, nonce: t.grant.nonce, gasLimit: 60_000n, ...tx, ...r.bid });
    return { raw, hash: must(Transaction.from(raw).hash, 'Transaction.from(raw).hash') };
}

/**
 * Park the consumed-nonce scan's first block read (the first eth_getBlockByNumber once `after()` holds) for 300 ms of
 * fake time, past ethers' 250 ms request cache: the scan's receipt read of the hash it finds then reaches the node
 * instead of reusing the main check's answer from a moment before.
 */
async function parkScanRead(sc: Scenario, after: () => boolean): Promise<void> {
    const h = sc.node.hold('eth_getBlockByNumber', { after });
    await stepUntilTrue(() => h.parkedNow > 0, { what: 'the consumed-nonce scan reading a block', maxSteps: 20_000 });
    await stepFor(300, 50);
    h.release();
}

describe('AUD-TX-068: the consumed-nonce scan finds an anti-rug taker whose transaction cannot be read', () => {
    it(
        'leaves the takeover to the next check, which ends the settle preempted by the taker hash with one TAKEN OVER BY ANTI-RUG alert (alias F27-TX-001)',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { settle } = await graphModules();
            const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n });
            sc.node.neverMine(run.sent.hash);
            await blocksUntil(sc, () => false, 3_000);
            let takerHash = '';
            let hidden: { readonly hidden: number } | undefined;
            const taker = await queueWaiter(sc, 'antirug.sell', async () => {
                const t = must(
                    settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address),
                    'settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address)',
                );
                const s = await signTakeover(sc, t, { to: labelAddress('char-settle.antirug'), data: '0x', value: 0n });
                t.payload.recordSigned(s.hash, t.grant.nonce);
                await sc.ctx.httpProvider.broadcastTransaction(s.raw);
                takerHash = s.hash;
                sc.node.mine({ include: [s.hash] });
                hidden = sc.node.hideReceipt(s.hash, 2);
                sc.node.failNext('eth_getTransactionByHash');
                t.grant.settle({ status: 'taken', hash: s.hash });
                return 'taken';
            });
            await parkScanRead(sc, () => (hidden?.hidden ?? 0) >= 2);
            await blocksUntil(sc, () => taker.done() && run.done(), 30_000);
            expect(must(hidden, 'hidden').hidden).toBe(2);
            const v = run.value() as { kind: string; takeoverHash?: string };
            // Correct behavior (OD-83): decided at the next check, as the main check already does for an undecided takeover.
            expect({ kind: v.kind, takenOverAlerts: alertsMatching(/TAKEN OVER BY ANTI-RUG/).length }).toStrictEqual({
                kind: 'preempted-by-antirug',
                takenOverAlerts: 1,
            });
            expect(v.takeoverHash).toBe(takerHash);
            expect(ops('tx.settle.read-failed').some((o) => String(o.what) === `transaction ${takerHash}`)).toBe(true);
        },
    );
});
