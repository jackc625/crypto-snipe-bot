// test/realpath/modules/buy/buyShutdown.test.ts
// Phase 28 plan 28-52 (TEST-10): what the buy side does once the bot's shutdown began (src/execution/buyState.ts and the per-block loops of
// intents.ts, intentArm.ts and closedRecords.ts): no new buy, a buy in flight is waited for and named when it is late,
// and every per-block loop ends.
//
// Each case begins the bot's own controlled shutdown (buyWorld.ts shutdownReady: the real shutdown object and the drain
// startMultiChainBot registers). SIGINT_GRACE_MS is raised where a loop's next block must fall inside the grace window,
// as it does by default on a chain with 2 or 3 s blocks. The whole signal path is test/realpath/buyShutdownDrain.test.ts.
//
// Only the harness mocks are in use (harness/setup.ts); the one spy is the permitted process.exit.

import { describe, expect, it } from 'vitest';
import { ethers } from 'ethers';
import { recordedLogs } from '../../harness/capture.ts';
import { REVERT_EMPTY, type HoldHandle } from '../../harness/chain.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { buyAndMine, exitStateRow, listen, opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';
import { memoryPosition, oneOp, startSell, walletBalance } from '../exit/exitWorld.ts';
import { buyTx, intentRow, reconcileAtBoot, seedIntent, shutdownReady, tradeLines } from './buyWorld.ts';

const TIMEOUT_MS = 120_000;
const LONG_GRACE = { SIGINT_GRACE_MS: '60000' };

/** A snipe whose buy landed and whose handler waits on a node read before it writes the trades row. */
async function buyInFlight(): Promise<{ sc: Scenario<'v2'>; read: HoldHandle; hash: string }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
    await listen(sc);
    let read: HoldHandle | undefined;
    const { buy } = await buyAndMine(sc, {
        beforeMine: (b) => {
            read = sc.node.hold('eth_call', { to: sc.pair, selector: 'getReserves()', after: () => sc.node.isMined(b.hash) });
        },
    });
    const held = must(read, 'the hold');
    await stepUntilTrue(() => held.parkedNow > 0, { what: 'the handler reading the pair' });
    return { sc, read: held, hash: buy.hash };
}

describe('a shutdown and the buys (buyState.ts)', () => {
    it('a launch seen after it began is not bought', { timeout: TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const shutdown = await shutdownReady();
        await listen(sc);
        shutdown.begin();
        await sc.fireNewPair();
        await stepUntilTrue(() => opLogged('buy.skip.shutting-down'), { what: 'the launch reaching the handler' });
        await stepFor(2_000, 50);
        expect(sc.node.submitted).toEqual([]);
        expect(sc.graph.db.prepare('SELECT COUNT(*) AS n FROM buy_intents').get()).toEqual({ n: 0 });
        shutdown.finish();
    });

    it(
        'a buy in flight that finishes in time is recorded and armed before the database closes; when only the shutdown alert is late, no buy is named as left',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, read, hash } = await buyInFlight();
            const shutdown = await shutdownReady();
            const fromLog = recordedLogs().length;
            shutdown.begin();
            expect(oneOp('shutdown.drain.in-flight-buys', fromLog).intents).toEqual([1]);
            read.release();
            await stepUntilTrue(() => opLogged('antirug.register', fromLog), { what: 'the buy being armed' });
            const [row] = tradeLines(sc);
            expect(row).toMatchObject({ status: 'pending', tx_hash: hash });
            expect(exitStateRow(sc, must(row, 'the buy row').id)).toBeDefined();
            expect(shutdown.exitCodes).toEqual([]);

            // The shutdown's own alert never answers: the drain deadline (three quarters of the 8 s grace) ends the wait.
            await stepUntilTrue(() => shutdown.exitCodes.length > 0, { what: 'the drain deadline' });
            expect(opLogged('shutdown.drains.deadline', fromLog)).toBe(true);
            expect(opLogged('shutdown.drain.in-flight-buys-left', fromLog)).toBe(false);
            expect(sc.graph.db.open).toBe(false);
            expect(shutdown.exitCodes).toEqual([1]);
        },
    );
});

describe('a shutdown and the per-block loops of the buy side', () => {
    it(
        'the re-check of an open intent stops: the node is asked nothing more about it, and the intent stays for the next start',
        { timeout: TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: LONG_GRACE });
            const shutdown = await shutdownReady();
            const id = seedIntent(sc, [{ hash: ethers.id('28-52.open-buy'), nonce: 0, lastTargetBlock: sc.node.head + 50 }]);
            await reconcileAtBoot(sc);
            sc.graph.bot.startBuyIntentWatchers();
            await stepFor(13_000, 100);
            const receiptReads = (): number => sc.node.callLog.filter((c) => c.method === 'eth_getTransactionReceipt').length;
            const before = receiptReads();
            expect(before).toBeGreaterThanOrEqual(2);
            shutdown.begin();
            await stepFor(30_000, 100);
            expect(receiptReads()).toBe(before);
            expect(intentRow(sc, id).state).toBe('signed');
            shutdown.finish();
        },
    );

    it('the arming of a recovered buy that keeps failing is not tried again', { timeout: TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: LONG_GRACE });
        const shutdown = await shutdownReady();
        const buy = await buyTx(sc);
        seedIntent(sc, [{ ...buy, lastTargetBlock: sc.node.head + 50 }]);
        await reconcileAtBoot(sc);
        sc.graph.bot.startBuyIntentWatchers();
        sc.node.setRead(sc.pair, 'getReserves()', REVERT_EMPTY);
        // It lands after the start, so the running bot records and arms it.
        sc.node.mine({ include: [buy.hash] });
        await stepUntilTrue(() => opEntries('buy.outcome.arm-retry').length === 1, { what: 'the first arming failing', maxSteps: 3_000 });
        const read = sc.node.hold('eth_call', { to: sc.pair, selector: 'getReserves()' });
        await stepUntilTrue(() => read.parkedNow > 0, { what: 'the second arming', maxSteps: 3_000 });
        shutdown.begin();
        read.release();
        await stepUntilTrue(() => opEntries('buy.outcome.arm-retry').length === 2, { what: 'the second arming failing' });
        const fromCall = sc.node.callLog.length;
        await stepFor(30_000, 100);
        expect(opEntries('buy.outcome.arm-retry')).toHaveLength(2);
        expect(sc.node.callLog.slice(fromCall).filter((c) => c.to === sc.pair.toLowerCase())).toEqual([]);
        expect(tradeLines(sc)).toMatchObject([{ status: 'pending', tx_hash: buy.hash }]);
        shutdown.finish();
    });

    it.each([
        { when: 'between two tries', duringTry: false },
        { when: 'during a try', duringTry: true },
    ])('the closed records that cannot be written are not tried again (begun $when)', { timeout: TIMEOUT_MS }, async ({ duringTry }) => {
        const { sc, ref, intentId } = await memoryPosition({ overrides: LONG_GRACE });
        const shutdown = await shutdownReady();
        const RETRY = 'buy.intent.closed-records-retry';
        // The buy row stays refused, so the position's closed records are too.
        walletBalance(sc, () => 0n);
        const sell = startSell(sc, 'stop-loss', ref);
        await stepUntilTrue(() => sell.done() && opEntries(RETRY).length === 1, { what: 'the first try failing' });
        let tries = 1;
        if (duringTry) {
            const read = sc.node.hold('eth_getTransactionReceipt');
            await stepUntilTrue(() => read.parkedNow > 0, { what: 'the second try reading the buy receipt', maxSteps: 3_000 });
            shutdown.begin();
            read.release();
            await stepUntilTrue(() => opEntries(RETRY).length === 2, { what: 'the second try failing' });
            tries = 2;
        } else {
            shutdown.begin();
        }
        await stepFor(30_000, 100);
        expect(opEntries(RETRY)).toHaveLength(tries);
        expect(intentRow(sc, intentId)).toMatchObject({ state: 'landed', resolution_reason: 'closed-before-row: no-sell', trade_id: null });
        shutdown.finish();
    });
});

describe('a buy still in flight at the drain deadline', () => {
    it('is named as left to the next start, with its intent row holding every signed hash, and the bot exits', { timeout: TIMEOUT_MS }, async () => {
        const { sc, hash } = await buyInFlight();
        const shutdown = await shutdownReady();
        const intent = sc.graph.db.prepare('SELECT state, signed_hashes FROM buy_intents WHERE id = 1').get() as { state: string; signed_hashes: string };
        expect(intent.state).toBe('signed');
        expect(intent.signed_hashes).toContain(hash);
        const fromLog = recordedLogs().length;
        shutdown.begin();
        shutdown.finish();
        await stepUntilTrue(() => shutdown.exitCodes.length > 0, { what: 'the drain deadline' });
        expect(oneOp('shutdown.drain.in-flight-buys-left', fromLog).intents).toEqual([1]);
        expect(shutdown.exitCodes).toEqual([1]);
    });
});
