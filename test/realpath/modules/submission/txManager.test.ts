// test/realpath/modules/submission/txManager.test.ts
// Phase 28 plan 28-20 (TEST-06, D-07, D-08; the tx-manager half of AUD-TESTI-002): sendTxWithRetry
// (src/submission/txManager.ts), the bot's one submit entry for a ChainContext, through the chain's real strategy to
// the FakeNode and its relay, inside the wallet's real withNonceLock. Rewritten from
// test/integration/txManager.test.ts, which replaced the three strategies with a class whose sendTransaction was a
// vi.fn (asserting the arguments it was called with), faked the Flashbots library, ethers' FetchRequest, axios and the
// database, and fed the strategy the happy-path mock provider (the shared test helper deleted in 28-22: every receipt status
// 1, no replacement, no reorg; AUD-TESTI-002).
//
// Here each case reads what reached the node or relay (the signed attempts, their nonces and fees, the relay calls)
// and what sendTxWithRetry returned or threw; the reorg case reads the inclusion re-check's log and alert after the
// node takes the mined block out. The createMevStrategy dispatch and health cases are in mevStrategies.test.ts
// beside it (28-PRUNE-LIST.md).
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { parseEther } from 'ethers';
import { must } from '../../../helpers/must.ts';
import { recordedAlerts } from '../../harness/capture.ts';
import { createScenario, type Scenario } from '../../harness/world.ts';
import { bundles, drive, firstParam, graphModules, ops, relayCalls, track, type Run } from './sendRun.ts';

const GWEI = 1_000_000_000n;
const DEAD = '0x000000000000000000000000000000000000dEaD';
const TX = { to: DEAD, value: 0n, data: '0x', gasLimit: 200_000n };

async function funded(): Promise<Scenario> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
    sc.node.setBalance(sc.wallet.address, parseEther('10'));
    return sc;
}

/** sendTxWithRetry inside the wallet lock: `retries` as its third argument (undefined = its default), `mult` as its gas multiplier. */
async function send(sc: Scenario, retries?: number, mult?: number): Promise<Run<string>> {
    const m = await graphModules();
    return track(
        m.lock.withNonceLock(
            sc.ctx.chain.name,
            sc.ctx.wallet.address,
            () => m.tx.sendTxWithRetry(async () => ({ ...TX }), sc.ctx, retries, undefined, undefined, mult),
            { op: 'buy.snipe' },
        ),
    );
}

/** Signed attempts: the library's own eth_sendBundle, one per attempt (the fan-out calls carry a builders field). A
 * later send's attempt at the same nonce and tip signs the same bytes as an earlier one, so hashes are not counted. */
function attempts(sc: Scenario): number {
    return relayCalls(sc, 'eth_sendBundle').filter((c) => firstParam(c).builders === undefined).length;
}

function signedTxs(sc: Scenario) {
    return sc.node.submitted.filter((s) => s.route === 'bundle').map((s) => s.tx);
}

describe('sendTxWithRetry (ETH, Flashbots)', () => {
    it('returns the hash of the one transaction it signed, once that transaction is mined', { timeout: 60_000 }, async () => {
        const sc = await funded();
        const run = await send(sc, 3);
        await drive(
            sc,
            () => bundles(sc).length === 1,
            'the bundle',
            120_000,
            () => false,
        );
        const h = must(bundles(sc)[0], 'the signed bundle transaction');
        sc.node.mine({ include: [h] });
        await drive(sc, () => run.done(), 'the send ending');
        expect(run.value()).toBe(h);
        expect(bundles(sc)).toEqual([h]);
    });

    it('makes maxRetries + 1 attempts when none lands: two for an explicit 1, and four for the default of 3, then rejects', { timeout: 120_000 }, async () => {
        const sc = await funded();
        const one = await send(sc, 1);
        await drive(sc, () => one.done(), 'the send with 1 retry ending', 600_000);
        expect(one.value()).toBeInstanceOf(Error);
        expect(attempts(sc)).toBe(2);
        const byDefault = await send(sc);
        await drive(sc, () => byDefault.done(), 'the send with the default retries ending', 900_000);
        expect(byDefault.value()).toBeInstanceOf(Error);
        expect(attempts(sc)).toBe(6);
        expect(String(byDefault.value())).toContain('not included after 4 attempt(s)');
    });

    it(
        'a send whose first two attempts are not mined re-signs both later attempts at the same re-read nonce (never base + attempt), and the third attempt lands',
        { timeout: 120_000 },
        async () => {
            const sc = await funded();
            const nonce = sc.node.minedCount(sc.wallet.address);
            const run = await send(sc, 3);
            await drive(sc, () => bundles(sc).length === 3, 'the third attempt', 600_000);
            const h2 = must(bundles(sc)[2], 'the third attempt');
            sc.node.mine({ include: [h2] });
            await drive(sc, () => run.done(), 'the send ending');
            expect(signedTxs(sc).map((t) => t.nonce)).toEqual([nonce, nonce, nonce]);
            expect(run.value()).toBe(h2);
        },
    );

    it('passes its gas multiplier to the strategy: at 2.0 the bundle is signed at twice the 1 gwei market tip', { timeout: 60_000 }, async () => {
        const sc = await funded();
        const run = await send(sc, 0, 2.0);
        await drive(
            sc,
            () => bundles(sc).length === 1,
            'the bundle',
            120_000,
            () => false,
        );
        expect(signedTxs(sc).map((t) => t.maxPriorityFeePerGas)).toEqual([2n * GWEI]);
        sc.node.mine({ include: [must(bundles(sc)[0], 'the bundle')] });
        await drive(sc, () => run.done(), 'the send ending');
    });

    it('a relay that refuses the bundle rejects the send with the Flashbots error, with no second send of the same nonce', { timeout: 60_000 }, async () => {
        const sc = await funded();
        sc.node.failNext('eth_sendBundle', { error: { code: -32000, message: 'Bundle rejected' } });
        const run = await send(sc, 2);
        await drive(sc, () => run.done(), 'the send ending');
        expect(String(run.value())).toMatch(/Flashbots error: Bundle rejected/);
        expect(relayCalls(sc, 'eth_sendBundle')).toHaveLength(1);
        expect(signedTxs(sc)).toEqual([]);
    });

    it('a bundle the relay simulation reports reverting is never sent or escalated: the send rejects naming the revert', { timeout: 60_000 }, async () => {
        const sc = await funded();
        sc.node.setRelay('eth_callBundle', (params) => {
            const txs = (params as Array<{ txs?: string[] }>)[0]?.txs ?? [];
            return {
                result: {
                    bundleGasPrice: '0',
                    bundleHash: '0x' + '11'.repeat(32),
                    coinbaseDiff: '0',
                    ethSentToCoinbase: '0',
                    gasFees: '0',
                    results: txs.map(() => ({ gasUsed: 21_000, error: 'execution reverted', revert: '0xdeadbeef' })),
                    stateBlockNumber: 0,
                    totalGasUsed: 21_000,
                },
            };
        });
        const run = await send(sc, 2);
        await drive(sc, () => run.done(), 'the send ending');
        expect(String(run.value())).toMatch(/revert/i);
        expect(relayCalls(sc, 'eth_callBundle')).toHaveLength(1);
        expect(relayCalls(sc, 'eth_sendBundle')).toEqual([]);
    });

    it(
        'reorg: a landed send whose block is then reorged out for good is logged mev.inclusion.reorged (reorged-out) by the inclusion re-check, with an alert',
        { timeout: 60_000 },
        async () => {
            const sc = await funded();
            const run = await send(sc, 3);
            await drive(
                sc,
                () => bundles(sc).length === 1,
                'the bundle',
                120_000,
                () => false,
            );
            const h = must(bundles(sc)[0], 'the signed bundle transaction');
            const block = sc.node.mine({ include: [h] });
            await drive(
                sc,
                () => run.done(),
                'the send ending',
                120_000,
                () => false,
            );
            expect(run.value()).toBe(h);
            const fromAlert = recordedAlerts().length;
            expect(sc.node.reorg({ fromBlock: block, drop: [h] }).dropped).toEqual([h]);
            await drive(sc, () => ops('mev.inclusion.reorged').length > 0, 'the inclusion re-check', 120_000);
            expect(ops('mev.inclusion.reorged')).toEqual([expect.objectContaining({ outcome: 'reorged-out', hash: h, fromBlock: block })]);
            expect(recordedAlerts().length).toBeGreaterThan(fromAlert);
        },
    );
});
