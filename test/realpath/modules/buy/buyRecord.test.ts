// test/realpath/modules/buy/buyRecord.test.ts
// Phase 28 plan 28-52 (TEST-10): what the bot reads from the chain to record and arm a landed buy (src/execution/buyRecord.ts,
// armPosition.ts, intentCommon.ts), when the node answers late or the receipt holds more than the buy.
//
// Snipe cases run the real listener and handler on a real launch; recovered buys are intents an earlier run of the bot left,
// decided by the real boot pass (reconcileBuyIntents). The plain landings are the scenario and triage tests.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { encodeResult, labelAddress, type HoldHandle } from '../../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, v2AmountOut, type Scenario } from '../../harness/world.ts';
import {
    buyAndMine,
    buyRow,
    exitStateRow,
    listen,
    opEntries,
    opLogged,
    settleApproveAtBuy,
    subscribedTo,
} from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';
import { alertsSince, memoryPosition, oneOp, startSell, walletBalance } from '../exit/exitWorld.ts';
import { BUY_VALUE, buyTx, intentRow, reconcileAtBoot, seedIntent, tradeLines, transferLog } from './buyWorld.ts';

const TIMEOUT_MS = 120_000;

/** Park the LP baseline read that comes right before the buy receipt is read for the record, once `after` holds. */
function holdBaselineRead(sc: Scenario, after: () => boolean): HoldHandle {
    return sc.node.hold('eth_call', { to: sc.pair, selector: 'getReserves()', after });
}

describe('recording a landed snipe while the node lags', () => {
    it(
        'the buy receipt is not visible when the gas is read: the row is written and armed without its gas, and the gap is logged',
        { timeout: TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            await listen(sc);
            let read: HoldHandle | undefined;
            const { buy } = await buyAndMine(sc, {
                beforeMine: (b) => {
                    read = holdBaselineRead(sc, () => sc.node.isMined(b.hash));
                },
            });
            await stepUntilTrue(() => must(read, 'the hold').parkedNow > 0, { what: 'the baseline read of the landed buy' });
            // Past ethers' 250 ms request cache, so the receipt is read from the node again.
            await stepFor(300, 10);
            sc.node.hideReceipt(buy.hash, 1);
            must(read, 'the hold').release();
            await stepUntilTrue(() => opLogged('exit.monitor.started') && subscribedTo(sc, sc.pair), { what: 'the position being armed' });
            const [row] = tradeLines(sc);
            expect(oneOp('buy.gas.unrecorded', 0)).toMatchObject({ reason: 'no-receipt', hash: buy.hash, tradeId: must(row, 'the buy row').id });
            expect(row).toMatchObject({ status: 'pending', tx_hash: buy.hash, buy_gas_wei: null });
            expect(exitStateRow(sc, must(row, 'the buy row').id)).toBeDefined();
            await settleApproveAtBuy(sc);
        },
    );

    it('the balance read right after the buy still answers 0: the position is armed, and no approval of 0 is sent', { timeout: TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        walletBalance(sc, () => 0n);
        await listen(sc);
        const { buy } = await buyAndMine(sc);
        await stepUntilTrue(() => opLogged('exit.monitor.started') && opLogged('antirug.register'), { what: 'the position being armed' });
        await stepFor(5_000, 50);
        expect(buyRow(sc)?.status).toBe('pending');
        expect(opLogged('approval.at-buy.start')).toBe(false);
        expect(opLogged('approval.at-buy.failed')).toBe(false);
        expect(sc.node.submitted.map((s) => s.hash)).toEqual([buy.hash]);
    });
});

describe('a snipe whose price quote is 0 (skipBuyNoFloor)', () => {
    it('is skipped by name with one alert, and nothing is signed or recorded', { timeout: TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        await listen(sc);
        sc.node.setRead(sc.dex.routerAddress, 'getAmountsOut(uint256,address[])', ({ args }) => encodeResult(['uint256[]'], [[args[0], 0n]]));
        await sc.fireNewPair();
        await stepUntilTrue(() => opLogged('buy.skip.no-floor'), { what: 'the snipe being skipped', maxSteps: 20_000 });
        expect(oneOp('buy.skip.no-floor', 0)).toMatchObject({ route: 'v2', reason: 'quote-zero' });
        expect(recordedAlerts().filter((a) => a.message.startsWith('*Buy skipped: no price floor* (v2, quote-zero)'))).toHaveLength(1);
        expect(sc.node.submitted).toEqual([]);
        expect(tradeLines(sc)).toEqual([]);
    });
});

describe('a buy recovered at the restart from its intent', () => {
    it(
        "the receipt also holds another contract's transfer and the token's transfer to a tax wallet: only what the wallet received counts",
        { timeout: TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const buy = await buyTx(sc);
            const bought = v2AmountOut(BUY_VALUE, sc.reserves.weth, sc.reserves.token);
            const wallet = sc.wallet.address;
            sc.node.mine({
                include: [buy.hash],
                logs: [
                    transferLog(sc, { hash: buy.hash, from: sc.dex.routerAddress, to: wallet, amount: 7n, token: sc.weth }),
                    transferLog(sc, { hash: buy.hash, from: sc.pair, to: labelAddress('28-52.tax-wallet'), amount: bought / 10n }),
                    transferLog(sc, { hash: buy.hash, from: sc.pair, to: wallet, amount: bought }),
                ],
            });
            const id = seedIntent(sc, [{ ...buy, lastTargetBlock: sc.node.head }]);
            await reconcileAtBoot(sc);
            expect(oneOp('buy.intent.recovered', 0)).toMatchObject({ intentId: id, hash: buy.hash, received: bought.toString() });
            expect(tradeLines(sc)).toMatchObject([{ action: 'buy', status: 'pending', tx_hash: buy.hash }]);
        },
    );

    it('its receipt is gone again when the gas is read: the position is recorded without its gas', { timeout: TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const buy = await buyTx(sc);
        sc.node.mine({ include: [buy.hash] });
        const id = seedIntent(sc, [{ ...buy, lastTargetBlock: sc.node.head }]);
        await stepFor(1_000, 100);
        const read = holdBaselineRead(sc, () => true);
        let done = false;
        void sc.graph.bot.reconcileBuyIntents([sc.ctx]).finally(() => (done = true));
        await stepUntilTrue(() => read.parkedNow > 0, { what: 'the baseline read' });
        await stepFor(300, 10);
        sc.node.hideReceipt(buy.hash, 1);
        read.release();
        await stepUntilTrue(() => done, { what: 'the boot pass ending' });
        const { trade_id: tradeId } = intentRow(sc, id);
        expect(oneOp('buy.gas.unrecorded', 0)).toMatchObject({ reason: 'no-receipt', tradeId, hash: buy.hash });
        expect(tradeLines(sc)).toMatchObject([{ id: tradeId, status: 'pending', buy_gas_wei: null }]);
    });

    it(
        'its nonce is used and no receipt is visible, a 4-decimal token: 1 unit is dust and leaves the intent open, 2 units are a held position',
        { timeout: TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            sc.node.setRead(sc.token, 'decimals()', encodeResult(['uint8'], [4]));
            const buy = await buyTx(sc);
            sc.node.mine({ include: [buy.hash] });
            sc.node.hideReceipt(buy.hash, 1_000);
            const id = seedIntent(sc, [{ ...buy, lastTargetBlock: sc.node.head }], { createdBlock: sc.node.head - 1 });
            let units = 1n;
            walletBalance(sc, () => units);
            await reconcileAtBoot(sc);
            expect(intentRow(sc, id).state).toBe('signed');
            expect(tradeLines(sc)).toEqual([]);

            units = 2n;
            await reconcileAtBoot(sc);
            expect(intentRow(sc, id)).toMatchObject({ state: 'held-receipt-pending' });
            expect(tradeLines(sc)).toMatchObject([{ status: 'pending', tx_hash: buy.hash }]);
            expect(opEntries('buy.intent.held-receipt-pending')).toMatchObject([{ intentId: id, balance: '2' }]);
        },
    );
});

describe('the closed records of a position that closed while held in memory', () => {
    it('the buy receipt is not visible when they are written: they are written without the gas', { timeout: TIMEOUT_MS }, async () => {
        const { sc, ref, intentId, clearFault } = await memoryPosition();
        const buyHash = must(sc.node.submitted[0], 'the buy').hash;
        walletBalance(sc, () => 0n);
        clearFault();
        sc.node.hideReceipt(buyHash, 1_000);
        const fromAlert = recordedAlerts().length;
        const sell = startSell(sc, 'stop-loss', ref);
        await stepUntilTrue(() => sell.done() && opLogged('buy.intent.closed-records-written'), { what: 'the closed records' });
        const [buy, close] = tradeLines(sc);
        expect(buy).toMatchObject({ action: 'buy', status: 'sold', tx_hash: buyHash, buy_gas_wei: null });
        expect(close).toMatchObject({ action: 'sell', buy_trade_id: must(buy, 'the buy row').id });
        expect(intentRow(sc, intentId)).toMatchObject({
            state: 'landed',
            resolution_reason: 'closed-before-row: no-sell',
            trade_id: must(buy, 'the buy row').id,
        });
        expect(alertsSince(fromAlert).filter((m) => m.startsWith('*[CLOSED POSITION RECORDED]*'))).toHaveLength(1);
        expect(recordedLogs().some((l) => l.obj?.op === 'buy.intent.closed-records-retry')).toBe(false);
    });
});
