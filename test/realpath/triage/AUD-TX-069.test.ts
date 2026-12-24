// test/realpath/triage/AUD-TX-069.test.ts
// Phase 27 code review WR-02 (operator ruling D-52, card OD-88): AUD-TX-069. While an anti-rug taker's mined transaction
// cannot be read, the settle that lent the nonce holds the wallet lock without any time bound.
//
// The sites: src/submission/txSettle.ts settleUnderLock sleeps and continues on an 'undecided' takeover before it reaches
// consumedOutcome, the only place the attribution deadline (PUBLIC_TX_WAIT_MS) is read; src/submission/txSettle.steps.ts
// consumerOutcome (OD-83) leaves the consumed-nonce scan's undecided takeover to that same loop. Nothing else signs on
// the wallet meanwhile, anti-rug exits included, and no alert is sent.
//
// The proof is AUD-TX-068's, with the taker's transaction read (eth_getTransactionByHash) failing every time instead of
// once: a public send of the scenario's bot wallet settling inside the graph's real withNonceLock, an anti-rug waiter
// that takes its nonce over and mines. The helpers below are that file's own, copied unchanged. Four cases:
//   - the taker's receipt is visible (the main check);
//   - its receipt is hidden twice, so the consumed-nonce scan finds it first;
//   - its receipt disappears again after the first failed read, so the deadline is reached on the scan path;
//   - a reorg un-mines the taker and it mines again: the clock starts again from there.
// Correct: at the deadline, not before, the settle ends preempted-by-antirug by the taker's hash with one TAKEN OVER BY
// ANTI-RUG alert that says the transaction could not be read, and the lock is free for the next op. Before the
// behavior(27-findings) fix the settle never ends in the first, second and fourth case, and in the third it ends
// nonce-consumed with no hash and no alert. One failed read is still decided at the next check (AUD-TX-068).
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
    done: () => boolean;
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

/** PUBLIC_TX_WAIT_MS, the attribution deadline (the default). */
const BOUND_MS = 60_000;

/**
 * A public send settling in its lock, taken over by an anti-rug op whose transaction mines and can never be read; its
 * first `hiddenReads` receipt reads are answered with null.
 */
async function unreadableTakeover(hiddenReads: number): Promise<{ sc: Scenario; run: Run; takerHash: string }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
    const { settle } = await graphModules();
    const run = await sendAndSettle(sc, { maxFee: 30n, tip: 2n });
    sc.node.neverMine(run.sent.hash);
    await blocksUntil(sc, () => false, 3_000);
    let takerHash = '';
    let hidden: { readonly hidden: number } | undefined;
    const taker = await queueWaiter(sc, 'antirug.sell', async () => {
        const t = must(settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address), 'settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address)');
        const s = await signTakeover(sc, t, { to: labelAddress('char-settle.antirug'), data: '0x', value: 0n });
        t.payload.recordSigned(s.hash, t.grant.nonce);
        await sc.ctx.httpProvider.broadcastTransaction(s.raw);
        takerHash = s.hash;
        sc.node.mine({ include: [s.hash] });
        if (hiddenReads > 0) hidden = sc.node.hideReceipt(s.hash, hiddenReads);
        sc.node.failNext('eth_getTransactionByHash', { times: 10_000 });
        t.grant.settle({ status: 'taken', hash: s.hash });
        return 'taken';
    });
    if (hiddenReads > 0) await parkScanRead(sc, () => (hidden?.hidden ?? 0) >= hiddenReads);
    await blocksUntil(sc, () => taker.done() && readFailures(takerHash) > 0, 30_000);
    expect(readFailures(takerHash)).toBeGreaterThan(0);
    return { sc, run, takerHash };
}

function readFailures(hash: string): number {
    return ops('tx.settle.read-failed').filter((o) => String(o.what) === `transaction ${hash}`).length;
}

/** The settle ended at the deadline as a takeover, alerted once, and the next op of the wallet got the lock. */
async function expectPreemptedAndFree(sc: Scenario, run: Run, takerHash: string): Promise<void> {
    const v = run.value() as { kind?: string; takeoverHash?: string; cancelledHashes?: string[] } | undefined;
    const taken = alertsMatching(/TAKEN OVER BY ANTI-RUG/);
    expect({ kind: v?.kind, takeoverHash: v?.takeoverHash, cancelled: v?.cancelledHashes, takenOverAlerts: taken.length }).toStrictEqual({
        kind: 'preempted-by-antirug',
        takeoverHash: takerHash,
        cancelled: [run.sent.hash],
        takenOverAlerts: 1,
    });
    expect(taken[0]).toContain('could not be read');
    expect(taken[0]).not.toContain('Nothing of the cancelled');
    const next = await queueWaiter(sc, 'antirug.sell');
    await blocksUntil(sc, () => next.done(), 2_000);
    expect(next.value()).toBe('ran');
}

describe('AUD-TX-069: an undecided anti-rug takeover holds the wallet lock only until the attribution deadline (OD-88)', () => {
    it("main check: the taker's receipt is visible and its transaction is never readable", { timeout: 60_000 }, async () => {
        const { sc, run, takerHash } = await unreadableTakeover(0);
        await blocksUntil(sc, run.done, BOUND_MS - 10_000);
        expect(run.done()).toBe(false);
        await blocksUntil(sc, run.done, 25_000);
        await expectPreemptedAndFree(sc, run, takerHash);
    });

    it('consumed-nonce scan: the taker is found by the scan first, and its transaction is never readable', { timeout: 60_000 }, async () => {
        const { sc, run, takerHash } = await unreadableTakeover(2);
        await blocksUntil(sc, run.done, BOUND_MS - 10_000);
        expect(run.done()).toBe(false);
        await blocksUntil(sc, run.done, 25_000);
        await expectPreemptedAndFree(sc, run, takerHash);
    });

    it("deadline on the scan path: the taker's receipt disappears again after the first failed read", { timeout: 60_000 }, async () => {
        const { sc, run, takerHash } = await unreadableTakeover(0);
        sc.node.hideReceipt(takerHash, 10_000);
        await blocksUntil(sc, run.done, BOUND_MS + 15_000);
        await expectPreemptedAndFree(sc, run, takerHash);
    });

    it('reorg: the taker is un-mined and mined again; the clock starts again from there', { timeout: 60_000 }, async () => {
        const { sc, run, takerHash } = await unreadableTakeover(0);
        const block = must(
            must(
                sc.node.submitted.find((s) => s.hash === takerHash),
                'sc.node.submitted.find((s) => s.hash === takerHash)',
            ).block,
            'sc.node.submitted.find((s) => s.hash === takerHash).block',
        );
        await blocksUntil(sc, run.done, 40_000);
        sc.node.reorg({ fromBlock: block, drop: [takerHash] });
        await blocksUntil(sc, run.done, 9_000);
        sc.node.mine({ include: [takerHash] });
        // 40 s + 9 s + 45 s is past the first sighting's deadline, but not 60 s from the second one.
        await blocksUntil(sc, run.done, BOUND_MS - 15_000);
        expect(run.done()).toBe(false);
        await blocksUntil(sc, run.done, 30_000);
        await expectPreemptedAndFree(sc, run, takerHash);
    });
});
