// test/realpath/characterization/submitWithReconciliation.test.ts
// Phase 27 plan 27-24 Task 2 (STRUCT-06, AC-16): characterization pins for submitWithReconciliation
// (src/submission/mev/reconciliation.ts 106-737), written before its break-up (27-28). Each test runs a real private
// send on the ETH world: the real escalatePrivateSell or escalatePrivateBuy (src/submission/txManager.ts), through
// sendTxWithRetry and the Flashbots strategy, to the FakeNode's relay, inside the graph's real withNonceLock; priority
// waiters queue through the same real lock. Each test asserts what today's code does at one or more branch points the
// rest of the real-path suite never reached (27-MONEY-PATH.md, the submitWithReconciliation table). The ids each test
// pins are named on the test, as `<line>:<column>` ids of src/submission/mev/reconciliation.ts at the 27-23
// measurement.
//
// Several cases need an attempt that was decided "can no longer land" and then turns out to have landed. A bundle
// cannot be mined after its last target block, so the attempt's bundle lands in one of its target blocks and that
// block is reorged out at once (no read saw it); a transaction a reorg took out of its block can be mined again in any
// later block, which is when the case lets it land.
//
// Branch lines pinned here (27-23 gap ids): 182:8, 190:8, 259:8, 265:8, 266:8, 271:12 (its true arm), 271:16, 271:29,
// 297:8, 299:12, 324:8, 336:44, 336:81, 338:12, 357:19, 368:12, 374:12, 378:16, 386:19, 386:46, 549:12, 580:26,
// 580:38, 591:20, 598:23, 651:8, 668:85, 671:18, 679:45, 683:44; and, so the pin set stays small, the other arm of
// 251:8, 260:8, 265:12, 265:34, 265:66, 299:16, 299:48, 421:8, 517:8, 593:27, 606:8, 657:8 and 715:4.
// submitWithReconciliation's AC16 pins (27-MONEY-PATH.md) are this file plus the cited real-path triage tests AUD-TX-010
// (a buy held at its tip ceiling, alerted by the helper), AUD-TX-016 (a send with no broadcast handle, so no leg),
// AUD-TX-018 (a same-nonce replacement below the bump), AUD-TX-020 (a native confirmation whose receipt is status 0) and
// AUD-TX-050 (a bloXroute takeover that loses the race inside the confirm window). Not reached by any test and not on
// the approved list (reasons in the 27-24 slice notes): 123:44, 123:56, 137:8, 145:8, 271:12 (its false arm), 492:60,
// 627:12.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything. Faults are the node's own
// answers (a held read, a hidden receipt, a reorg, a read that reverts once the bundle is simulated).

import { describe, expect, it } from 'vitest';
import { Interface, parseEther, type TransactionResponse } from 'ethers';
import { REVERT_EMPTY, encodeResult, labelAddress } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { must } from '../../helpers/must.ts';

type TxManagerModule = typeof import('../../../src/submission/txManager.ts');
type NonceAuthorityModule = typeof import('../../../src/infra/concurrency/nonceAuthority.ts');
type TxSettleModule = typeof import('../../../src/submission/txSettle.ts');
type SellTxModule = typeof import('../../../src/exit/sellTx.ts');

const GWEI = 1_000_000_000n;
const DEAD = '0x000000000000000000000000000000000000dEaD';
const TARGET = labelAddress('char-recon.target');
const ERC20 = new Interface(['function approve(address,uint256)']);
const SELL = { to: DEAD, value: 0n, data: '0x', gasLimit: 200_000n };
const BUY = { to: DEAD, value: parseEther('0.01'), data: '0x', gasLimit: 200_000n };

/** The graph's own module instances (loadGraph ran vi.resetModules first). */
async function graphModules(): Promise<{ tx: TxManagerModule; lock: NonceAuthorityModule; settle: TxSettleModule; sellTx: SellTxModule }> {
    return {
        tx: await import('../../../src/submission/txManager.ts'),
        lock: await import('../../../src/infra/concurrency/nonceAuthority.ts'),
        settle: await import('../../../src/submission/txSettle.ts'),
        sellTx: await import('../../../src/exit/sellTx.ts'),
    };
}

interface Run {
    done(): boolean;
    /** The resolved value, or the rejection reason (unknown: a rejection can be any value). */
    value(): unknown;
}

function track(p: Promise<unknown>): Run {
    let done = false;
    let value: unknown;
    p.then(
        (v) => {
            done = true;
            value = v;
        },
        (e: unknown) => {
            done = true;
            value = e;
        },
    );
    return { done: () => done, value: () => value };
}

/** The real private sell escalation (escalatePrivateSell), inside the wallet's routine lock as the exit's sell holds it. */
async function privateSell(sc: Scenario, attempts: number, opts: { upgradeRequested?: () => boolean; tx?: typeof SELL } = {}): Promise<Run> {
    const { tx, lock } = await graphModules();
    const req = opts.tx ?? SELL;
    return track(
        lock.withNonceLock(
            sc.ctx.chain.name,
            sc.ctx.wallet.address,
            () => tx.escalatePrivateSell(async () => ({ ...req }), sc.ctx, attempts, undefined, undefined, opts.upgradeRequested),
            { op: 'exit.sell' },
        ),
    );
}

/** The real private buy escalation (escalatePrivateBuy), inside the wallet's routine lock. */
async function privateBuy(sc: Scenario, attempts: number): Promise<Run> {
    const { tx, lock } = await graphModules();
    return track(
        lock.withNonceLock(sc.ctx.chain.name, sc.ctx.wallet.address, () => tx.escalatePrivateBuy(async () => ({ ...BUY }), sc.ctx, attempts), {
            op: 'buy.deliberate.private',
        }),
    );
}

/** A priority waiter on the bot wallet, queued now through the graph's real withNonceLock. */
async function queueWaiter(sc: Scenario, op: string, body: () => Promise<unknown> = async () => 'ran', signal?: AbortSignal): Promise<Run> {
    const { lock } = await graphModules();
    const r = track(lock.withNonceLock(sc.ctx.chain.name, sc.ctx.wallet.address, body, { lane: 'priority', op, ...(signal ? { signal } : {}) }));
    await stepFor(0, 1);
    return r;
}

/** Step fake time, mining an empty block every 12 s while `mining()` holds, until `until()` holds (throws past `maxMs`). */
async function drive(sc: Scenario, until: () => boolean, what: string, maxMs = 300_000, mining: () => boolean = () => true): Promise<void> {
    const end = Date.now() + maxMs;
    let next = Date.now() + 12_000;
    while (!until()) {
        if (Date.now() >= end) throw new Error(`drive: ${what} did not happen within ${String(maxMs)} virtual ms`);
        await stepFor(250, 50);
        if (Date.now() >= next) {
            if (mining()) sc.node.mine({ include: [] });
            next = Date.now() + 12_000;
        }
    }
}

/** The wallet's bundle transactions the relay received, in order (one entry per signed attempt). */
function bundles(sc: Scenario): string[] {
    return sc.node.submitted.filter((s) => s.route === 'bundle').map((s) => s.hash);
}

/** The strategy's attempt `n` returned to the helper (its per-builder stats call is its last relay call). */
function attemptReturned(sc: Scenario, n: number): boolean {
    return sc.node.relay.filter((r) => r.method === 'flashbots_getBundleStatsV2').length > n;
}

function ops(op: string): Array<Record<string, unknown>> {
    return recordedLogs()
        .filter((l) => l.obj?.op === op)
        .map((l) => must(l.obj, 'l.obj'));
}

/** The bundle transaction lands in the next block (one of its target blocks), and a reorg takes that block out at once. */
function landAndReorgOut(sc: Scenario, hash: string): void {
    const b = sc.node.mine({ include: [hash] });
    const r = sc.node.reorg({ fromBlock: b, drop: [hash] });
    if (r.dropped[0] !== hash) throw new Error('landAndReorgOut: the reorg did not drop the bundle transaction');
}

/** Park the next call of `method` once `after()` holds; returns the hold so the case can act while it is parked. */
async function parkNext(sc: Scenario, method: string, after: () => boolean, what: string): Promise<{ release(): void }> {
    const h = sc.node.hold(method, { after });
    await drive(sc, () => h.parkedNow > 0, what, 120_000);
    return h;
}

async function funded(overrides?: Record<string, string>): Promise<Scenario> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides });
    sc.node.setBalance(sc.wallet.address, parseEther('10'));
    return sc;
}

describe('submitWithReconciliation characterization (27-24, AC-16)', () => {
    it(
        'pins 266:8, 271:12 (true), 271:16, 271:29, 598:23: a routine sell whose last attempt can no longer land while a priority op waits ends its escalation and clears the decided attempt from the handle',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const sell = await privateSell(sc, 1);
            await drive(sc, () => attemptReturned(sc, 0), "the sell's attempt returning to the helper");
            const waiter = await queueWaiter(sc, 'antirug.sell');
            await drive(sc, () => sell.done() && waiter.done(), 'the sell ending and the waiter running');
            expect(ops('mev.escalation.decided-not-landed')).toHaveLength(1);
            expect(ops('mev.escalation.step-aside')).toHaveLength(0);
            expect(sell.value()).toEqual({ landed: false, lastSignedHash: undefined, lastNonce: undefined, missed: { cause: 'budget', attempts: 1 } });
            expect(waiter.value()).toBe('ran');
        },
    );

    it(
        'pins 297:8, 299:12, 591:20: a sell that stepped aside in its confirm window finds, on resuming, that its decided attempt landed after all, and reports it landed',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const sell = await privateSell(sc, 2);
            await drive(sc, () => attemptReturned(sc, 0), "the sell's first attempt returning to the helper");
            const [h0] = bundles(sc);
            landAndReorgOut(sc, must(h0, 'h0'));
            const waiter = await queueWaiter(sc, 'antirug.sell', async () => {
                // The reorged-out bundle transaction is mined again while the sell has stepped aside.
                sc.node.mine({ include: [must(h0, 'h0')] });
                await new Promise((r) => setTimeout(r, 1_000));
                return 'ran';
            });
            await drive(sc, () => sell.done() && waiter.done(), 'the sell ending');
            expect(ops('mev.escalation.step-aside')).toHaveLength(1);
            expect(ops('mev.escalation.resumed')).toHaveLength(0);
            expect(sell.value()).toEqual({ landed: true, txHash: h0 });
            expect(bundles(sc)).toEqual([h0]);
        },
    );

    it(
        'pins 374:12, 378:16 (false): a priority op that queues just after a sell attempt was decided not landed is stepped aside for at the next attempt boundary; the sell resumes at the re-read nonce',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const sell = await privateSell(sc, 2);
            const nonceRead = await parkNext(sc, 'eth_getTransactionCount', () => ops('mev.reconcile.not-landed').length > 0, "the next attempt's nonce read");
            const waiter = await queueWaiter(sc, 'antirug.sell');
            nonceRead.release();
            await drive(sc, () => bundles(sc).length === 2, "the sell's second attempt");
            sc.node.mine({ include: [must(bundles(sc)[1], 'bundles(sc)[1]')] });
            await drive(sc, () => sell.done() && waiter.done(), 'the sell ending');
            expect(ops('mev.escalation.step-aside').map((o) => o.attempt)).toEqual([0]);
            expect(ops('mev.escalation.resumed').map((o) => o.attempt)).toEqual([0]);
            expect(sell.value()).toEqual({ landed: true, txHash: bundles(sc)[1] });
            expect(waiter.value()).toBe('ran');
        },
    );

    it(
        'pins 378:16 (true): stepped aside at the attempt boundary, the sell finds its previous attempt landed after all and reports it',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const sell = await privateSell(sc, 2);
            await drive(sc, () => attemptReturned(sc, 0), "the sell's first attempt returning to the helper");
            const [h0] = bundles(sc);
            landAndReorgOut(sc, must(h0, 'h0'));
            const nonceRead = await parkNext(sc, 'eth_getTransactionCount', () => ops('mev.reconcile.not-landed').length > 0, "the next attempt's nonce read");
            const waiter = await queueWaiter(sc, 'antirug.sell', async () => {
                sc.node.mine({ include: [must(h0, 'h0')] });
                await new Promise((r) => setTimeout(r, 1_000));
                return 'ran';
            });
            nonceRead.release();
            await drive(sc, () => sell.done() && waiter.done(), 'the sell ending');
            expect(ops('mev.escalation.step-aside').map((o) => o.attempt)).toEqual([0]);
            expect(sell.value()).toEqual({ landed: true, txHash: h0 });
            expect(bundles(sc)).toEqual([h0]);
        },
    );

    it(
        'pins 259:8, 386:19, 386:46: an upgraded sell whose previous attempt is found landed at the attempt boundary reports it landed instead of ending upgraded',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            let upgraded = false;
            const sell = await privateSell(sc, 2, { upgradeRequested: () => upgraded });
            await drive(sc, () => attemptReturned(sc, 0), "the sell's first attempt returning to the helper");
            const [h0] = bundles(sc);
            landAndReorgOut(sc, must(h0, 'h0'));
            const nonceRead = await parkNext(sc, 'eth_getTransactionCount', () => ops('mev.reconcile.not-landed').length > 0, "the next attempt's nonce read");
            upgraded = true;
            let released = false;
            nonceRead.release();
            released = true;
            // The boundary's head read is parked past ethers' request cache while the attempt is mined again.
            const head = await parkNext(sc, 'eth_blockNumber', () => released, "the boundary's head read");
            await stepFor(300, 50);
            sc.node.mine({ include: [must(h0, 'h0')] });
            head.release();
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(ops('mev.escalation.upgraded')).toHaveLength(0);
            expect(sell.value()).toEqual({ landed: true, txHash: h0 });
            expect(bundles(sc)).toEqual([h0]);
        },
    );

    it(
        'pins 324:8, 336:81, 357:19: the nonce advanced past the previous attempt before the next one signs; that attempt is reconciled with no resubmit and reported landed',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const sell = await privateSell(sc, 2);
            await drive(sc, () => attemptReturned(sc, 0), "the sell's first attempt returning to the helper");
            const [h0] = bundles(sc);
            landAndReorgOut(sc, must(h0, 'h0'));
            const nonceRead = await parkNext(sc, 'eth_getTransactionCount', () => ops('mev.reconcile.not-landed').length > 0, "the next attempt's nonce read");
            sc.node.mine({ include: [must(h0, 'h0')] });
            nonceRead.release();
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(ops('mev.reconcile.nonce-advanced').map((o) => o.attempt)).toEqual([1]);
            expect(sell.value()).toEqual({ landed: true, txHash: h0 });
            expect(bundles(sc)).toEqual([h0]);
        },
    );

    it(
        'pins 265:8 (and 265:12, 265:34, 265:66): a priority op that gives up while the sell waits for its attempt to stop being able to land leaves the sell to reconcile its full window',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const sell = await privateSell(sc, 1);
            await drive(sc, () => attemptReturned(sc, 0), "the sell's attempt returning to the helper");
            const quit = new AbortController();
            const waiter = await queueWaiter(sc, 'antirug.sell', async () => 'ran', quit.signal);
            const head = await parkNext(sc, 'eth_blockNumber', () => true, "the boundary's head read");
            quit.abort(new Error('characterization: the anti-rug exit gave up'));
            await stepFor(10, 1);
            head.release();
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(waiter.done()).toBe(true);
            expect(ops('mev.escalation.decided-not-landed')).toHaveLength(0);
            expect(ops('mev.escalation.step-aside')).toHaveLength(0);
            // The window's early stop was undone: a second full reconcile window ran before the attempt budget ended it.
            expect(ops('mev.escalation.budget-exhausted')).toHaveLength(1);
            expect(sell.value()).toMatchObject({ landed: false, lastSignedHash: bundles(sc)[0], missed: { cause: 'budget', attempts: 1 } });
        },
    );

    it(
        'pins 182:8, 580:38: a buy that an anti-rug op waits behind, whose attempt cannot be shown unable to land within the bound, does not yield yet; it yields at the next attempt boundary',
        { timeout: 60_000 },
        async () => {
            const sc = await funded({ NONCE_LOCK_PRIORITY_WAIT_MS: '600000' });
            let mining = true;
            const buy = await privateBuy(sc, 2);
            await drive(sc, () => attemptReturned(sc, 0), "the buy's first attempt returning to the helper");
            mining = false;
            const waiter = await queueWaiter(sc, 'antirug.sell');
            await drive(
                sc,
                () => ops('mev.escalation.yield-deferred').length > 0,
                'the yield being deferred',
                120_000,
                () => mining,
            );
            await drive(
                sc,
                () => ops('mev.reconcile.not-landed').length > 0,
                "the deferred attempt's full window",
                120_000,
                () => mining,
            );
            mining = true;
            await drive(sc, () => buy.done() && waiter.done(), 'the buy giving up and the waiter running');
            expect(ops('mev.escalation.yield-deferred').map((o) => o.attempt)).toEqual([0]);
            expect(ops('mev.escalation.preempted').map((o) => o.attempt)).toEqual([0]);
            expect((buy.value() as { code?: string }).code).toBe('NONCE_LOCK_PREEMPTED');
            expect(bundles(sc)).toHaveLength(1);
            expect(waiter.value()).toBe('ran');
        },
    );

    it(
        'pins 190:8, 580:26: a buy that yields in its confirm window finds its attempt landed after all and reports it landed',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const buy = await privateBuy(sc, 2);
            await drive(sc, () => attemptReturned(sc, 0), "the buy's first attempt returning to the helper");
            const [h0] = bundles(sc);
            landAndReorgOut(sc, must(h0, 'h0'));
            let queued = false;
            const waiter = await queueWaiter(sc, 'antirug.sell');
            queued = true;
            const head = await parkNext(sc, 'eth_blockNumber', () => queued, "the yield's head read");
            await stepFor(300, 50);
            sc.node.mine({ include: [must(h0, 'h0')] });
            head.release();
            await drive(sc, () => buy.done() && waiter.done(), 'the buy ending');
            expect(ops('mev.escalation.preempted')).toHaveLength(0);
            expect(buy.value()).toEqual({ landed: true, txHash: h0 });
            expect(waiter.value()).toBe('ran');
        },
    );

    it(
        'pins 368:12 (and 190:8): a buy that yields at the attempt boundary finds its previous attempt landed after all and reports it landed',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const buy = await privateBuy(sc, 2);
            await drive(sc, () => attemptReturned(sc, 0), "the buy's first attempt returning to the helper");
            const [h0] = bundles(sc);
            landAndReorgOut(sc, must(h0, 'h0'));
            const nonceRead = await parkNext(sc, 'eth_getTransactionCount', () => ops('mev.reconcile.not-landed').length > 0, "the next attempt's nonce read");
            const waiter = await queueWaiter(sc, 'antirug.sell');
            let released = false;
            nonceRead.release();
            released = true;
            const head = await parkNext(sc, 'eth_blockNumber', () => released, "the boundary's head read");
            await stepFor(300, 50);
            sc.node.mine({ include: [must(h0, 'h0')] });
            head.release();
            await drive(sc, () => buy.done() && waiter.done(), 'the buy ending');
            expect(ops('mev.escalation.preempted')).toHaveLength(0);
            expect(buy.value()).toEqual({ landed: true, txHash: h0 });
            expect(bundles(sc)).toEqual([h0]);
        },
    );

    it(
        'pins 549:12 (false): a native confirmation whose receipt read answers null is decided from chain state in the confirm window',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const sell = await privateSell(sc, 1);
            await drive(sc, () => bundles(sc).length === 1, "the sell's bundle");
            const [h0] = bundles(sc);
            // In its first target block, so the strategy confirms it natively; the helper's own receipt read (after
            // the stats call, held past ethers' request cache) answers null.
            sc.node.mine({ include: [must(h0, 'h0')] });
            const stats = await parkNext(sc, 'flashbots_getBundleStatsV2', () => true, 'the stats call');
            await stepFor(300, 50);
            const hidden = sc.node.hideReceipt(must(h0, 'h0'), 1);
            stats.release();
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(hidden.hidden).toBe(1);
            expect(ops('mev.native-confirm.no-receipt')).toHaveLength(1);
            expect(ops('mev.reconcile.included').map((o) => o.minedTxHash)).toEqual([h0]);
            expect(sell.value()).toEqual({ landed: true, txHash: h0 });
        },
    );

    it(
        'pins 651:8: an attempt that lands REVERTED in a later target block is reported mined-but-reverted, never resubmitted',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            let dead = false;
            sc.node.setRead(TARGET, 'approve(address,uint256)', () => (dead ? REVERT_EMPTY : encodeResult(['bool'], [true])));
            const sell = await privateSell(sc, 2, { tx: { to: TARGET, value: 0n, data: ERC20.encodeFunctionData('approve', [DEAD, 1n]), gasLimit: 200_000n } });
            await drive(sc, () => attemptReturned(sc, 0), "the sell's first attempt returning to the helper");
            const [h0] = bundles(sc);
            dead = true;
            sc.node.mine({ include: [must(h0, 'h0')] });
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(sc.node.succeeded(must(h0, 'h0'))).toBe(false);
            expect(ops('mev.reconcile.mined-but-reverted').map((o) => o.signedTxHash)).toEqual([h0]);
            expect(bundles(sc)).toEqual([h0]);
            expect(sell.value()).toMatchObject({ landed: false, lastSignedHash: h0 });
        },
    );

    it('pins 668:85: a sell bid held at MEV_SELL_MAX_PRIORITY_FEE_GWEI that does not land ends at the sell ceiling', { timeout: 60_000 }, async () => {
        const sc = await funded();
        sc.node.setFees({ maxPriorityFeePerGas: 50n * GWEI });
        const sell = await privateSell(sc, 2);
        await drive(sc, () => sell.done(), 'the sell ending');
        const [hit] = ops('mev.escalation.ceiling-hit');
        expect(hit).toMatchObject({ attempt: 0, leg: 'sell', boundBy: 'MEV_SELL_MAX_PRIORITY_FEE_GWEI', ceilingWei: (25n * GWEI).toString() });
        expect(bundles(sc)).toHaveLength(1);
        expect(sell.value()).toMatchObject({ landed: false, missed: { cause: 'ceiling', attempts: 1 } });
    });

    it(
        'pins 671:18, 679:45, 683:44: a sell whose wallet affords less than the tip floor bids at the affordability bound and ends there',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            // The sell's gas at the 10 gwei base fee plus a 0.5 gwei tip: the affordability bound is 0.5 gwei.
            sc.node.setBalance(sc.wallet.address, SELL.gasLimit * (10n * GWEI + GWEI / 2n));
            const sell = await privateSell(sc, 2);
            await drive(sc, () => sell.done(), 'the sell ending');
            const [hit] = ops('mev.escalation.ceiling-hit');
            expect(hit).toMatchObject({ attempt: 0, leg: 'sell', boundBy: 'affordability' });
            expect(recordedLogs().find((l) => l.obj?.op === 'mev.escalation.ceiling-hit')?.msg).toContain(
                `the bid is at what the wallet can afford (a ${(GWEI / 2n).toString()} wei priority fee, the affordability bound, below the ${(25n * GWEI).toString()} wei MEV_SELL_MAX_PRIORITY_FEE_GWEI ceiling)`,
            );
            expect(bundles(sc)).toHaveLength(1);
            expect(sell.value()).toMatchObject({ landed: false, missed: { cause: 'affordability', attempts: 1 } });
        },
    );

    it(
        'pins 336:44, 338:12: an anti-rug takeover whose bundle did not land loses the race to the settling transaction mined before its next attempt; it re-signs on the next nonce and lands',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const { settle, lock, tx, sellTx } = await graphModules();
            // The lender: a public transaction settling inside the wallet lock.
            let sent!: TransactionResponse;
            const lender = track(
                lock.withNonceLock(sc.ctx.chain.name, sc.ctx.wallet.address, async () => {
                    sent = await sc.ctx.wallet.sendTransaction({
                        to: TARGET,
                        value: 1n,
                        gasLimit: 60_000n,
                        maxFeePerGas: 30n * GWEI,
                        maxPriorityFeePerGas: 2n * GWEI,
                    });
                    return settle.settleUnderLock(sent, sc.ctx.wallet, sc.ctx, 'buy', {});
                }),
            );
            await stepUntilTrue(() => sc.node.submitted.length > 0, { what: "the lender's send", maxSteps: 2_000 });
            const token = labelAddress('char-recon.token');
            const taker = await queueWaiter(sc, 'antirug.sell', async () => {
                const t = settle.currentTakeover(sc.ctx.chain.name, sc.ctx.wallet.address);
                if (t === null) throw new Error('no takeover grant');
                return tx.escalatePrivateSell(
                    async () => ({ ...SELL }),
                    sc.ctx,
                    2,
                    undefined,
                    undefined,
                    undefined,
                    'antirug-sell',
                    sellTx.takeoverInput(t, token),
                );
            });
            const nonceRead = await parkNext(sc, 'eth_getTransactionCount', () => ops('mev.reconcile.not-landed').length > 0, "the taker's next nonce read");
            const takeoverHash = bundles(sc)[0];
            expect(ops('tx.takeover.not-landed').map((o) => o.hash)).toEqual([takeoverHash]);
            // The settling transaction mines before the taker's next attempt reads the nonce.
            sc.node.mine({ include: [sent.hash] });
            nonceRead.release();
            await drive(sc, () => bundles(sc).length === 2, "the taker's attempt on the next nonce");
            const h1 = must(bundles(sc)[1], 'bundles(sc)[1]');
            sc.node.mine({ include: [h1] });
            await drive(sc, () => taker.done() && lender.done(), 'the taker and the lender ending');
            expect(ops('mev.reconcile.lost-race').map((o) => ({ attempt: o.attempt, minedPriorHash: o.minedPriorHash }))).toEqual([
                { attempt: 1, minedPriorHash: sent.hash },
            ]);
            expect(taker.value()).toEqual({ landed: true, txHash: h1 });
            expect(lender.value()).toMatchObject({ kind: 'mined', hash: sent.hash });
        },
    );
    it(
        'pins 251:8: a sell whose attempt cannot be shown unable to land within the bound does not step aside for the waiting priority op yet; it reconciles its full window',
        { timeout: 60_000 },
        async () => {
            const sc = await funded({ NONCE_LOCK_PRIORITY_WAIT_MS: '600000' });
            let mining = true;
            const sell = await privateSell(sc, 1);
            await drive(sc, () => attemptReturned(sc, 0), "the sell's attempt returning to the helper");
            mining = false;
            const waiter = await queueWaiter(sc, 'antirug.sell');
            await drive(
                sc,
                () => sell.done(),
                'the sell ending',
                150_000,
                () => mining,
            );
            mining = true;
            await drive(sc, () => waiter.done(), 'the waiter running');
            expect(ops('mev.escalation.boundary-deferred').map((o) => o.attempt)).toEqual([0]);
            expect(ops('mev.escalation.decided-not-landed')).toHaveLength(0);
            expect(sell.value()).toMatchObject({ landed: false, lastSignedHash: bundles(sc)[0], missed: { cause: 'budget', attempts: 1 } });
            expect(waiter.value()).toBe('ran');
        },
    );

    it('pins 260:8: a sell upgraded by an anti-rug exit of its token ends at the attempt boundary as upgraded', { timeout: 60_000 }, async () => {
        const sc = await funded();
        let upgraded = false;
        const sell = await privateSell(sc, 2, { upgradeRequested: () => upgraded });
        await drive(sc, () => attemptReturned(sc, 0), "the sell's first attempt returning to the helper");
        upgraded = true;
        await drive(sc, () => sell.done(), 'the sell ending');
        expect(ops('mev.escalation.upgraded').map((o) => o.attempt)).toEqual([0]);
        expect(bundles(sc)).toHaveLength(1);
        expect(sell.value()).toMatchObject({ landed: false, upgraded: true, lastSignedHash: bundles(sc)[0] });
    });

    it(
        'pins 593:27, 606:8, 299:12 (false), 299:16, 299:48: a sell that stepped aside in its window for an op that consumed its nonce resumes on the next nonce, never reading that nonce as its own',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const sell = await privateSell(sc, 2);
            await drive(sc, () => attemptReturned(sc, 0), "the sell's first attempt returning to the helper");
            const n0 = sc.node.minedCount(sc.wallet.address);
            const waiter = await queueWaiter(sc, 'antirug.sell', async () => {
                const raw = await sc.wallet.signTransaction({
                    type: 2,
                    chainId: 1n,
                    nonce: n0,
                    to: labelAddress('char-recon.antirug'),
                    data: '0x',
                    value: 1n,
                    gasLimit: 21_000n,
                    maxFeePerGas: 40n * GWEI,
                    maxPriorityFeePerGas: 3n * GWEI,
                });
                sc.node.mine({ include: [sc.node.addForeignTransaction(raw)] });
                await new Promise((r) => setTimeout(r, 1_000));
                return 'ran';
            });
            await drive(sc, () => bundles(sc).length === 2, "the sell's attempt on the next nonce");
            const [h0, h1] = bundles(sc);
            expect(
                must(
                    sc.node.submitted.find((x) => x.hash === h1),
                    'sc.node.submitted.find((x) => x.hash === h1)',
                ).tx.nonce,
            ).toBe(n0 + 1);
            sc.node.mine({ include: [must(h1, 'h1')] });
            await drive(sc, () => sell.done() && waiter.done(), 'the sell ending');
            expect(ops('mev.escalation.step-aside').map((o) => o.attempt)).toEqual([0]);
            expect(ops('mev.escalation.resumed').map((o) => ({ attempt: o.attempt, nonce: o.nonce }))).toEqual([{ attempt: 0, nonce: n0 + 1 }]);
            expect(ops('mev.reconcile.landed-not-ours')).toHaveLength(0);
            expect(sell.value()).toEqual({ landed: true, txHash: h1 });
            expect(h0).not.toBe(h1);
        },
    );

    it('pins 657:8: an attempt whose nonce another transaction consumed is reported landed-not-ours, never resubmitted', { timeout: 60_000 }, async () => {
        const sc = await funded();
        const sell = await privateSell(sc, 2);
        await drive(sc, () => attemptReturned(sc, 0), "the sell's first attempt returning to the helper");
        const n0 = sc.node.minedCount(sc.wallet.address);
        const raw = await sc.wallet.signTransaction({
            type: 2,
            chainId: 1n,
            nonce: n0,
            to: labelAddress('char-recon.other-tool'),
            data: '0x',
            value: 1n,
            gasLimit: 21_000n,
            maxFeePerGas: 40n * GWEI,
            maxPriorityFeePerGas: 3n * GWEI,
        });
        sc.node.mine({ include: [sc.node.addForeignTransaction(raw)] });
        await drive(sc, () => sell.done(), 'the sell ending');
        expect(ops('mev.reconcile.landed-not-ours').map((o) => ({ attempt: o.attempt, submittedNonce: o.submittedNonce }))).toEqual([
            { attempt: 0, submittedNonce: n0 },
        ]);
        expect(bundles(sc)).toHaveLength(1);
        expect(sell.value()).toMatchObject({ landed: false, lastSignedHash: bundles(sc)[0], lastNonce: n0 });
    });

    it('pins 421:8: a wallet that cannot pay the attempt at any tip is refused as unaffordable before anything is signed', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        sc.node.setBalance(sc.wallet.address, 0n);
        const sell = await privateSell(sc, 2);
        await drive(sc, () => sell.done(), 'the sell ending');
        expect(ops('mev.escalation.unaffordable').map((o) => o.attempt)).toEqual([0]);
        expect(bundles(sc)).toEqual([]);
        expect(sell.value()).toEqual({
            landed: false,
            lastSignedHash: undefined,
            lastNonce: undefined,
            lastLenderHashes: undefined,
            lastTargetBlock: undefined,
            lastTargetPlannedAt: undefined,
        });
    });
    it(
        "pins 517:8: on a passthrough chain (Base) the strategy's public attempt mined REVERTED is reported mined-but-reverted, never resubmitted",
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'base', dexType: 'v2' });
            sc.node.setBalance(sc.wallet.address, parseEther('10'));
            let dead = false;
            sc.node.setRead(TARGET, 'approve(address,uint256)', () => (dead ? REVERT_EMPTY : encodeResult(['bool'], [true])));
            const sell = await privateSell(sc, 1, { tx: { to: TARGET, value: 0n, data: ERC20.encodeFunctionData('approve', [DEAD, 1n]), gasLimit: 200_000n } });
            const w = sc.wallet.address.toLowerCase();
            const publicSends = (): string[] =>
                sc.node.submitted.filter((x) => x.route === 'public' && (x.tx.from ?? '').toLowerCase() === w).map((x) => x.hash);
            await stepUntilTrue(() => publicSends().length === 1, { what: "the strategy's public send", maxSteps: 20_000 });
            const [h0] = publicSends();
            dead = true;
            sc.node.mine({ include: [must(h0, 'h0')] });
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(sc.node.succeeded(must(h0, 'h0'))).toBe(false);
            expect(ops('mev.reconcile.mined-but-reverted').map((o) => ({ signedTxHash: o.signedTxHash, minedTxHash: o.minedTxHash }))).toEqual([
                { signedTxHash: h0, minedTxHash: h0 },
            ]);
            expect(publicSends()).toEqual([h0]);
            expect(sell.value()).toMatchObject({ landed: false, lastSignedHash: h0 });
        },
    );
    it('pins 715:4: a private budget of 0 signs nothing and ends the escalation with no alert', { timeout: 60_000 }, async () => {
        const sc = await funded();
        const sell = await privateSell(sc, 0);
        await drive(sc, () => sell.done(), 'the sell ending');
        expect(ops('mev.escalation.no-private-attempts').map((o) => o.maxRetries)).toEqual([-1]);
        expect(ops('mev.escalation.budget-exhausted')).toHaveLength(0);
        expect(bundles(sc)).toEqual([]);
        expect(sell.value()).toMatchObject({ landed: false, lastSignedHash: undefined });
    });
});
