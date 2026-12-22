// test/realpath/modules/buy/closedBeforeRow.test.ts
// Phase 28 plan 28-52 (TEST-10): the boot writes the records of a position that closed before its trades row could be written
// (src/execution/closedRecords.ts reconcileClosedBeforeRowIntents), from chain truth only: the buy receipt among the
// intent's hashes, and the sells its resolution names.
//
// Each case leaves the intent as an earlier run of the bot left it (its own statements; the reason text is
// onIntentPositionClosed's) and mines the real transactions it names, then runs the real boot pass. The same writer in
// a running bot is buyRecord.test.ts and buyShutdown.test.ts.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { ethers } from 'ethers';
import { recordedAlerts } from '../../harness/capture.ts';
import { labelAddress, type LogInput } from '../../harness/chain.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';
import { alertsSince, oneOp } from '../exit/exitWorld.ts';
import { BUY_VALUE, buyTx, intentRow, reconcileAtBoot, seedIntent, tradeLines, transferLog, walletTx } from './buyWorld.ts';

const TIMEOUT_MS = 120_000;
const WRITTEN = 'buy.intent.closed-records-written';

/** An intent resolved by its position's close, with no trades row. */
function closedIntent(sc: Scenario, hashes: Parameters<typeof seedIntent>[1], reason: string, over: Parameters<typeof seedIntent>[2] = {}): number {
    const id = seedIntent(sc, hashes, over);
    sc.graph.dbModule.resolveBuyIntent.run({ id, state: 'landed', reason: `closed-before-row: ${reason}` });
    return id;
}

/** A mined transaction of the wallet to the router standing for a sell, with the logs its receipt carries. */
async function minedSale(sc: Scenario<'v2'>, logs: (hash: string) => LogInput[]): Promise<string> {
    const hash = await walletTx(sc, { to: labelAddress('28-52.sell-router') });
    sc.node.mine({ include: [hash], logs: logs(hash) });
    return hash;
}

async function boughtBuy(sc: Scenario<'v2'>, amount: bigint): Promise<{ hash: string; nonce: number }> {
    const buy = await buyTx(sc);
    sc.node.mine({ include: [buy.hash], logs: [transferLog(sc, { hash: buy.hash, from: sc.pair, to: sc.wallet.address, amount })] });
    return buy;
}

describe('closed-before-row intents at the start (reconcileClosedBeforeRowIntents)', () => {
    it(
        "two buy hashes, one sell and two partial sells, one partial's receipt not visible yet: nothing is written until it is, then the buy and its three sells are, with what each receipt says the wallet sent",
        { timeout: TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const wallet = sc.wallet.address;
            const buy = await boughtBuy(sc, 1_000n);
            const sent = (hash: string, amount: bigint): LogInput => transferLog(sc, { hash, from: wallet, to: sc.pair, amount });
            const first = await minedSale(sc, (hash) => [sent(hash, 200n)]);
            const second = await minedSale(sc, (hash) => [sent(hash, 300n)]);
            const topic = (l: LogInput, topics: string[]): LogInput => ({ ...l, topics });
            const last = await minedSale(sc, (hash) => {
                const t = sent(hash, 1n);
                return [
                    // Another token leaving the wallet, a token event with one topic, the sale's Approval, and the pair's own transfer.
                    transferLog(sc, { hash, from: wallet, to: sc.pair, amount: 9n, token: sc.weth }),
                    topic(t, [ethers.id('Reflected(uint256)')]),
                    topic(t, [ethers.id('Approval(address,address,uint256)'), ...t.topics.slice(1)]),
                    transferLog(sc, { hash, from: sc.pair, to: labelAddress('28-52.tax-wallet'), amount: 5n }),
                    sent(hash, 450n),
                    sent(hash, 50n),
                ];
            });
            const id = closedIntent(
                sc,
                [
                    { hash: ethers.id('28-52.missed-attempt'), nonce: buy.nonce, lastTargetBlock: sc.node.head },
                    { ...buy, lastTargetBlock: sc.node.head },
                ],
                `${last} partials=${first},${second}`,
            );
            sc.node.hideReceipt(second, 1);
            const fromAlert = recordedAlerts().length;
            await reconcileAtBoot(sc);
            await stepUntilTrue(() => opLogged('buy.intent.closed-records-retry'), { what: 'the first try ending' });
            expect((oneOp('buy.intent.closed-records-retry', 0).err as Error).message).toContain(`no receipt for its sell ${second} yet`);
            expect(tradeLines(sc)).toEqual([]);
            expect(intentRow(sc, id).trade_id).toBeNull();

            await stepUntilTrue(() => opLogged(WRITTEN), { what: 'the records being written at the next block' });
            const rows = tradeLines(sc);
            const buyId = must(rows[0], 'the buy row').id;
            expect(rows).toMatchObject([
                { action: 'buy', status: 'sold', tx_hash: buy.hash, amount_in: BUY_VALUE.toString(), position_token_units: '1000' },
                { action: 'partial_sell', tx_hash: first, amount_in: '200', buy_trade_id: buyId },
                { action: 'partial_sell', tx_hash: second, amount_in: '300', buy_trade_id: buyId },
                { action: 'sell', tx_hash: last, amount_in: '500', buy_trade_id: buyId },
            ]);
            expect(intentRow(sc, id)).toMatchObject({ state: 'landed', trade_id: buyId });
            expect(alertsSince(fromAlert).map((m) => m.split('*')[1])).toEqual(['[CLOSED POSITION NOT RECORDED YET]', '[CLOSED POSITION RECORDED]']);
        },
    );

    it('a close that names no sell is recorded as one with no proceeds', { timeout: TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const buy = await boughtBuy(sc, 1_000n);
        closedIntent(sc, [{ ...buy, lastTargetBlock: sc.node.head }], 'no-sell');
        await reconcileAtBoot(sc);
        await stepUntilTrue(() => opLogged(WRITTEN), { what: 'the records being written' });
        const rows = tradeLines(sc);
        expect(rows).toMatchObject([
            { action: 'buy', status: 'sold', tx_hash: buy.hash },
            { action: 'sell', tx_hash: null, amount_in: '1000', buy_trade_id: must(rows[0], 'the buy row').id },
        ]);
    });

    it('no buy receipt is visible for any hash: nothing is written, and it is tried again each block', { timeout: TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const buy = await boughtBuy(sc, 1_000n);
        sc.node.hideReceipt(buy.hash, 2);
        closedIntent(sc, [{ ...buy, lastTargetBlock: sc.node.head }], 'no-sell');
        await reconcileAtBoot(sc);
        await stepFor(12_500, 50);
        expect(opEntries('buy.intent.closed-records-retry').map((e) => (e.err as Error).message)).toEqual([
            expect.stringContaining('no landed buy receipt among its recorded hashes'),
            expect.stringContaining('no landed buy receipt among its recorded hashes'),
        ]);
        expect(tradeLines(sc)).toEqual([]);
        await stepUntilTrue(() => opLogged(WRITTEN), { what: 'the records once the receipt shows' });
        expect(tradeLines(sc)).toHaveLength(2);
    });

    it('intents of a chain that is not enabled at this start, open or closed, are left as they are and named in the log', { timeout: TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const hash = { hash: ethers.id('28-52.bsc-buy'), nonce: 0, deadlineTs: 1 };
        const open = seedIntent(sc, [hash], { chain: 'bsc', dexName: 'pancakeswap-v2' });
        const closed = closedIntent(sc, [hash], 'no-sell', { chain: 'bsc', dexName: 'pancakeswap-v2', token: labelAddress('28-52.bsc-token') });
        const fromCall = sc.node.callLog.length;
        await reconcileAtBoot(sc);
        expect(opEntries('buy.intent.no-chain')).toMatchObject([
            { intentId: open, chain: 'bsc' },
            { intentId: closed, chain: 'bsc' },
        ]);
        expect(intentRow(sc, open)).toMatchObject({ state: 'signed', trade_id: null });
        expect(intentRow(sc, closed)).toMatchObject({ state: 'landed', trade_id: null });
        expect(sc.node.callLog.slice(fromCall).filter((c) => c.method === 'eth_getTransactionReceipt')).toEqual([]);
    });
});
