// test/realpath/modules/submission/inclusionGaps.test.ts
// Phase 28 plan 28-53 (TEST-10): the inclusion decision and its re-check at depth (src/submission/mev/inclusion.ts), and
// what the private escalation reports from them (reconciliation.steps.ts), when a receipt is late, has no status or is
// gone, when a read fails, and when another transaction used the nonce.
//
// Every transaction is signed with the scenario wallet's key and mined, hidden or dropped by the simulated node; the
// functions are called with the bot's own provider and wallet, as the strategies call them. The escalations run inside
// the wallet's real lock against the simulated relay.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, parseEther } from 'ethers';
import { REVERT_EMPTY, encodeResult, labelAddress } from '../../harness/chain.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { must } from '../../../helpers/must.ts';
import { walletTx } from '../buy/buyWorld.ts';
import { alertsSince, walletElsewhere } from '../exit/exitWorld.ts';
import { recordedAlerts } from '../../harness/capture.ts';
import { bundles, drive, graphModules, ops, publicSends, relayCalls, underLock, type Run } from './sendRun.ts';
import type { FinalityOutcome } from '../../../../src/submission/mev/types.ts';

const TIMEOUT_MS = 60_000;
const TARGET = labelAddress('28-53.inclusion.target');
const APPROVE = new Interface(['function approve(address,uint256)']).encodeFunctionData('approve', [TARGET, 1n]);
const DEPTH = 3;
const BLOCK_MS = 12_000;

type InclusionModule = typeof import('../../../../src/submission/mev/inclusion.ts');
const inclusion = async (): Promise<InclusionModule> => import('../../../../src/submission/mev/inclusion.ts');

async function world(): Promise<Scenario> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
    sc.node.setBalance(sc.wallet.address, parseEther('10'));
    return sc;
}

/** One 0-value transaction of the wallet at its next nonce, in the public pool. */
async function pending(sc: Scenario): Promise<{ hash: string; nonce: number }> {
    const nonce = sc.node.minedCount(sc.wallet.address);
    return { hash: await walletTx(sc, { to: TARGET, nonce }), nonce };
}

/** The wallet's nonce used by another transaction of the wallet, mined now; its hash. */
async function usedByAnother(sc: Scenario, nonce: number): Promise<string> {
    const hash = await walletElsewhere(sc, nonce);
    sc.node.mine({ include: [hash] });
    return hash;
}

interface Watched {
    alerts: string[];
    outcomes: FinalityOutcome[];
}

/** The re-check of an included transaction at depth 3, with or without a finality handler. */
async function recheck(sc: Scenario, tx: { hash: string; nonce: number }, withHandler: boolean, blockNumber?: number): Promise<Watched> {
    const w: Watched = { alerts: [], outcomes: [] };
    const receipt = blockNumber === undefined ? null : await stepUntil(sc.ctx.httpProvider.getTransactionReceipt(tx.hash));
    expect(receipt?.blockNumber).toBe(blockNumber);
    (await inclusion()).startInclusionRecheck({
        hash: tx.hash,
        submittedNonce: tx.nonce,
        receipt,
        lastTargetBlock: null,
        wallet: sc.ctx.wallet,
        provider: sc.ctx.httpProvider,
        finality: {
            depth: DEPTH,
            blockTimeMs: BLOCK_MS,
            alert: (m) => {
                w.alerts.push(m);
                return Promise.resolve();
            },
        },
        ...(withHandler
            ? {
                  onFinality: (o: FinalityOutcome) => {
                      w.outcomes.push(o);
                  },
              }
            : {}),
    });
    return w;
}

async function mineEmpty(sc: Scenario, n: number): Promise<void> {
    for (let i = 0; i < n; i++) {
        await stepFor(BLOCK_MS, 100);
        sc.node.mine({ include: [] });
    }
    await stepFor(BLOCK_MS + 1_000, 100);
}

describe('the re-check of an included transaction at depth', () => {
    it('starts before the receipt is visible: it waits for it, follows its block to the depth and reports it final', { timeout: TIMEOUT_MS }, async () => {
        const sc = await world();
        const tx = await pending(sc);
        const hidden = sc.node.hideReceipt(tx.hash, 1);
        sc.node.mine({ include: [tx.hash] });
        const w = await recheck(sc, tx, true);
        await mineEmpty(sc, DEPTH);
        expect(hidden.hidden).toBe(1);
        expect(w).toEqual({ alerts: [], outcomes: [{ kind: 'final' }] });
    });

    it('never sees a receipt: after three times the depth it gives up with one alert, and decides nothing', { timeout: TIMEOUT_MS }, async () => {
        const sc = await world();
        const tx = await pending(sc);
        const w = await recheck(sc, tx, true);
        await mineEmpty(sc, DEPTH * 3);
        expect(w.outcomes).toEqual([]);
        expect(w.alerts).toHaveLength(1);
        expect(w.alerts[0]).toContain(`Inclusion re-check could not complete for ${tx.hash}`);
        expect(ops('mev.inclusion.recheck-timeout')).toMatchObject([{ hash: tx.hash, inclusionBlock: null }]);
    });

    it(
        'with no finality handler, a transaction that lands again in another block is alerted once and followed to the depth there',
        { timeout: TIMEOUT_MS },
        async () => {
            const sc = await world();
            const tx = await pending(sc);
            const block = sc.node.mine({ include: [tx.hash] });
            const w = await recheck(sc, tx, false, block);
            sc.node.reorg({ fromBlock: block, drop: [tx.hash] });
            const again = sc.node.mine({ include: [tx.hash] });
            await mineEmpty(sc, DEPTH * 2);
            expect(again).toBe(block + 1);
            expect(w.alerts).toEqual([expect.stringContaining(`was reorged out of block ${String(block)} and landed again in block ${String(again)}`)]);
            expect(ops('mev.inclusion.reorged')).toMatchObject([{ outcome: 'relanded', fromBlock: block, toBlock: again }]);
        },
    );

    it('a transaction reorged out whose nonce another transaction used: the alert says so', { timeout: TIMEOUT_MS }, async () => {
        const sc = await world();
        const tx = await pending(sc);
        const block = sc.node.mine({ include: [tx.hash] });
        const w = await recheck(sc, tx, false, block);
        sc.node.reorg({ fromBlock: block, drop: [tx.hash] });
        await usedByAnother(sc, tx.nonce);
        await mineEmpty(sc, DEPTH);
        expect(w.alerts).toEqual([expect.stringContaining('has no receipt now (its nonce was used by another transaction)')]);
        expect(ops('mev.inclusion.reorged')).toMatchObject([{ outcome: 'reorged-out', nonceConsumedByOther: true }]);
    });
});

describe('the inclusion decision (reconcileInclusion)', () => {
    async function decide(sc: Scenario, tx: { hash: string; nonce: number }, windowMs: number, lenderHashes: string[] = []) {
        const { reconcileInclusion } = await inclusion();
        const run = reconcileInclusion(tx.hash, tx.nonce, sc.ctx.wallet, sc.ctx.httpProvider, windowMs, 1_000, { lenderHashes });
        return stepUntil(run, { maxSteps: 20_000 });
    }

    it('a receipt that carries no status decides nothing, inside the window and after it: neither included nor reverted', { timeout: TIMEOUT_MS }, async () => {
        const sc = await world();
        const tx = await pending(sc);
        sc.node.mine({ include: [tx.hash] });
        const real = sc.node.handle.bind(sc.node);
        let answered = 0;
        sc.node.handle = async (body, connection, via) => {
            const reply = await real(body, connection, via);
            const strip = (r: { result?: unknown }): unknown => {
                const receipt = r.result as { transactionHash?: string; status?: string } | null | undefined;
                if (receipt?.transactionHash !== tx.hash || receipt.status === undefined) return r;
                answered += 1;
                return { ...r, result: Object.fromEntries(Object.entries(receipt).filter(([k]) => k !== 'status')) };
            };
            return Array.isArray(reply) ? (reply as Array<{ result?: unknown }>).map(strip) : strip(reply as { result?: unknown });
        };
        expect(await decide(sc, tx, 3_000)).toEqual({ outcome: 'landed-not-ours' });
        expect(answered).toBeGreaterThanOrEqual(3);
    });

    it("the nonce of a takeover is used by a transaction that is neither ours nor the lender's: landed-not-ours", { timeout: TIMEOUT_MS }, async () => {
        const sc = await world();
        const lender = await pending(sc);
        const ours = { hash: '0x' + '1f'.repeat(32), nonce: lender.nonce };
        await usedByAnother(sc, ours.nonce);
        expect(await decide(sc, ours, 2_000, [lender.hash])).toEqual({ outcome: 'landed-not-ours' });
    });

    it("the lender's receipt appears only after the window: a lost race, naming the lender's transaction", { timeout: TIMEOUT_MS }, async () => {
        const sc = await world();
        const lender = await pending(sc);
        sc.node.mine({ include: [lender.hash] });
        // The window's one poll reads nothing; the reads after it, one second later, find the receipt.
        const hidden = sc.node.hideReceipt(lender.hash, 1);
        expect(await decide(sc, { hash: '0x' + '1f'.repeat(32), nonce: lender.nonce }, 1_000, [lender.hash])).toMatchObject({
            outcome: 'lost-race',
            hash: lender.hash,
        });
        expect(hidden.hidden).toBe(1);
    });

    it.each([
        ['used by another transaction', true, 'landed-not-ours'],
        ['still free', false, 'not-landed'],
    ])('the last nonce read of the window fails and the read after it finds the nonce %s', { timeout: TIMEOUT_MS }, async (_what, used, outcome) => {
        const sc = await world();
        const tx = await pending(sc);
        if (used) await usedByAnother(sc, tx.nonce);
        const fault = sc.node.failNext('eth_getTransactionCount', { to: sc.wallet.address });
        expect(await decide(sc, tx, 1_000)).toEqual({ outcome });
        expect(fault.fired).toBe(1);
        expect(ops('mev.reconcile.rpc-error')).toMatchObject([{ read: 'getTransactionCount' }]);
    });
});

describe('the private sell escalation', () => {
    /** A private sell of two attempts whose first attempt missed, parked at the second attempt's nonce read. */
    async function betweenAttempts(): Promise<{ sc: Scenario; sell: Run<unknown>; first: string; release: () => void; revert: () => void }> {
        const sc = await world();
        let reverts = false;
        sc.node.setRead(TARGET, 'approve(address,uint256)', () => (reverts ? REVERT_EMPTY : encodeResult(['bool'], [true])));
        const { tx } = await graphModules();
        const sell = await underLock<unknown>(sc, () =>
            tx.escalatePrivateSell(async () => ({ to: TARGET, value: 0n, data: APPROVE, gasLimit: 200_000n }), sc.ctx, 2),
        );
        await drive(sc, () => relayCalls(sc, 'flashbots_getBundleStatsV2').length > 0, 'the first attempt returning');
        // It lands in its target block and a reorg takes that block out at once, so it can still be mined later.
        const attempt = must(bundles(sc)[0], 'the first attempt');
        sc.node.reorg({ fromBlock: sc.node.mine({ include: [attempt] }), drop: [attempt] });
        const nonceRead = sc.node.hold('eth_getTransactionCount', { after: () => ops('mev.reconcile.not-landed').length > 0 });
        await drive(sc, () => nonceRead.parkedNow > 0, "the second attempt's nonce read", 120_000);
        return {
            sc,
            sell,
            first: attempt,
            release: () => {
                nonceRead.release();
            },
            revert: () => (reverts = true),
        };
    }

    /** Nothing further was signed, and the operator was told once. */
    function endedLoudly(sc: Scenario, first: string, from: number, text: string): void {
        expect(bundles(sc)).toEqual([first]);
        expect(alertsSince(from).filter((m) => m.includes(text))).toHaveLength(1);
    }

    it(
        'its earlier attempt is found mined and reverted before the next one is signed: it ends, alerts, and signs nothing more',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, sell, first, release, revert } = await betweenAttempts();
            const from = recordedAlerts().length;
            revert();
            sc.node.mine({ include: [first] });
            expect(sc.node.succeeded(first)).toBe(false);
            release();
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(ops('mev.reconcile.mined-but-reverted')).toMatchObject([{ signedTxHash: first, attempt: 1 }]);
            expect(sell.value()).not.toMatchObject({ landed: true });
            endedLoudly(sc, first, from, 'mined but REVERTED');
        },
    );

    it("another transaction used its earlier attempt's nonce: it ends, alerts, and signs nothing more", { timeout: TIMEOUT_MS }, async () => {
        const { sc, sell, first, release } = await betweenAttempts();
        const from = recordedAlerts().length;
        await usedByAnother(sc, sc.node.minedCount(sc.wallet.address));
        release();
        await drive(sc, () => sell.done(), 'the sell ending');
        expect(ops('mev.reconcile.landed-not-ours')).toMatchObject([{ signedTxHash: first, attempt: 1 }]);
        expect(sell.value()).not.toMatchObject({ landed: true });
        endedLoudly(sc, first, from, 'landed-not-ours');
    });

    it(
        'the block that used the nonce is reorged out while it decides: it ends rather than risk a second sell, and alerts',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, sell, first, release } = await betweenAttempts();
            const from = recordedAlerts().length;
            const other = await usedByAnother(sc, sc.node.minedCount(sc.wallet.address));
            await stepFor(500); // past ethers' 250 ms cache of the first attempt's last receipt read
            const receiptRead = sc.node.hold('eth_getTransactionReceipt', { after: () => ops('mev.reconcile.nonce-advanced').length > 0 });
            release();
            await stepUntilTrue(() => receiptRead.parkedNow > 0, { what: 'the decision reading the receipt', maxSteps: 2_000 });
            sc.node.reorg({ fromBlock: sc.node.head, drop: [other] });
            receiptRead.release();
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(sell.value()).not.toMatchObject({ landed: true });
            endedLoudly(sc, first, from, 'failing loudly to avoid a double-action');
        },
    );

    it(
        'on a public-only chain, its mined transaction is reorged out and the bump a replacement needs is above MEV_SELL_MAX_PRIORITY_FEE_GWEI: nothing more is signed, and the operator is told which setting blocked it',
        { timeout: TIMEOUT_MS },
        async () => {
            // The tip starts at Base's 0.01 gwei floor; a replacement needs 0.01125.
            const sc = await createScenario({ chain: 'base', dexType: 'v2', overrides: { MEV_SELL_MAX_PRIORITY_FEE_GWEI: '0.011' } });
            sc.node.setBalance(sc.wallet.address, parseEther('10'));
            const { tx } = await graphModules();
            const from = recordedAlerts().length;
            sc.node.setRead(TARGET, 'approve(address,uint256)', encodeResult(['bool'], [true]));
            const request = async () => ({ to: TARGET, value: 0n, data: APPROVE, gasLimit: 200_000n });
            const sell = await underLock<unknown>(sc, () => tx.sendTxWithRetry(request, sc.ctx, 1, undefined, undefined, undefined, { leg: 'sell' }));
            await stepUntilTrue(() => publicSends(sc).length === 1, { what: 'the public sell', maxSteps: 4_000 });
            const sent = must(publicSends(sc)[0], 'the public sell');
            // Each receipt read takes longer than ethers' 250 ms cache; the block goes away between the settle's and the next.
            const settleRead = sc.node.hold('eth_getTransactionReceipt');
            const block = sc.node.mine({ include: [sent] });
            await stepUntilTrue(() => settleRead.parkedNow > 0, { what: 'the settle reading the receipt', maxSteps: 4_000 });
            await stepFor(300, 50);
            const nextRead = sc.node.hold('eth_getTransactionReceipt', { after: () => ops('tx.settle.settled').length > 0 });
            settleRead.release();
            await stepUntilTrue(() => nextRead.parkedNow > 0, { what: 'the read after the settle', maxSteps: 4_000 });
            sc.node.reorg({ fromBlock: block, drop: [sent] });
            nextRead.release();
            await drive(sc, () => sell.done(), 'the sell ending');
            expect(ops('mev.replacement.below-bump')).toMatchObject([
                { attempt: 1, leg: 'sell', field: 'maxPriorityFeePerGas', knob: 'MEV_SELL_MAX_PRIORITY_FEE_GWEI', previousHash: sent },
            ]);
            expect(publicSends(sc)).toEqual([sent]);
            expect(String(sell.value())).toContain('stays pending and may still land');
            expect(alertsSince(from).filter((m) => m.includes('MEV_SELL_MAX_PRIORITY_FEE_GWEI'))).toHaveLength(1);
        },
    );
});
