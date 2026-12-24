// test/realpath/modules/buy/intentRecovery.test.ts
// Phase 28 plan 28-52 (TEST-10): a landed buy that no trades row records yet, recovered from chain truth and armed
// (src/execution/intentArm.ts, src/execution/intentCommon.ts): what the bot does when its DEX is gone, a pool read fails, the
// database refuses a write, or the position closes meanwhile. The plain recoveries are characterization/decideIntent.test.ts
// and the kill-point tests.
//
// Each case leaves the buy intent as an earlier run of the bot left it, mines the real buy it names, and runs the real boot pass
// (reconcileBuyIntents) or the running bot's per-block re-check (startBuyIntentWatchers). Refused writes are real SQLite errors.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { ZeroAddress } from 'ethers';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { REVERT_EMPTY, encodeResult } from '../../harness/chain.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario, type ScenarioDexType } from '../../harness/world.ts';
import { exitStateRow, opEntries, opLogged, subscribedTo } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';
import { alertsSince, memoryPosition, oneOp, refuseBuyRows, startSell, walletBalance } from '../exit/exitWorld.ts';
import { buyTx, intentRow, reconcileAtBoot, seedIntent, tradeLines } from './buyWorld.ts';

const TIMEOUT_MS = 120_000;

/** A buy an earlier run of the bot signed, with its intent; mined now unless `lands` is 'later'. */
async function earlierBuy<D extends ScenarioDexType>(
    dexType: D,
    opts: { lands?: 'now' | 'later'; dexName?: string } = {},
): Promise<{ sc: Scenario<D>; hash: string; id: number }> {
    const sc = await createScenario({ chain: 'eth', dexType });
    const buy = await buyTx(sc);
    const createdBlock = sc.node.head;
    if (opts.lands !== 'later') sc.node.mine({ include: [buy.hash] });
    const id = seedIntent(sc, [{ ...buy, lastTargetBlock: createdBlock + 50 }], {
        createdBlock,
        ...(opts.dexName !== undefined ? { dexName: opts.dexName } : {}),
    });
    return { sc, hash: buy.hash, id };
}

function baselineOf(sc: Scenario, tradeId: number): unknown {
    return sc.graph.db.prepare('SELECT pair_or_pool_address AS pool FROM lp_baseline WHERE trade_id = ?').get(tradeId);
}

/** The buy row's id. */
function tradeOf(sc: Scenario): number {
    return must(tradeLines(sc)[0], 'the buy row').id;
}

describe('a recovered buy whose DEX is no longer configured', () => {
    it(
        'at the start its row is written, no pool is read through another DEX, and the operator is told it has no anti-rug',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, hash, id } = await earlierBuy('v2', { dexName: 'retired-dex' });
            await reconcileAtBoot(sc);
            expect(tradeLines(sc)).toMatchObject([{ status: 'pending', tx_hash: hash }]);
            expect(intentRow(sc, id)).toMatchObject({ state: 'landed', trade_id: tradeOf(sc) });
            expect(baselineOf(sc, tradeOf(sc))).toBeUndefined();
            expect(sc.node.callLog.filter((c) => c.to === sc.pair.toLowerCase())).toEqual([]);
            expect(
                recordedAlerts().filter((a) => a.message.startsWith('*[ANTI-RUG NOT ARMED]*') && a.message.includes('no configured DEX retired-dex')),
            ).toHaveLength(1);
        },
    );

    it('with its row refused too, nothing is armed in memory and the operator is told to check the wallet by hand', { timeout: TIMEOUT_MS }, async () => {
        const { sc, id } = await earlierBuy('v2', { dexName: 'retired-dex' });
        refuseBuyRows(sc);
        await reconcileAtBoot(sc);
        expect(opLogged('buy.intent.armed-in-memory')).toBe(false);
        expect(opEntries('buy.intent.arm-failed')).toMatchObject([{ intentId: id }]);
        expect(
            recordedAlerts().filter((a) => a.message.includes('its trades row cannot be written and its DEX is unknown; check the wallet by hand')),
        ).toHaveLength(1);
        expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(false);
        expect(intentRow(sc, id).state).toBe('signed');
    });

    it('landing while the bot runs, it is recorded but not armed, once, with an alert naming the trade', { timeout: TIMEOUT_MS }, async () => {
        const { sc, hash } = await earlierBuy('v2', { dexName: 'retired-dex', lands: 'later' });
        await reconcileAtBoot(sc);
        sc.graph.bot.startBuyIntentWatchers();
        sc.node.mine({ include: [hash] });
        await stepUntilTrue(() => opLogged('buy.intent.arm-failed'), { what: 'the arming giving up', maxSteps: 3_000 });
        await stepFor(24_000, 100);
        expect(opEntries('buy.intent.arm-failed')).toMatchObject([{ tradeId: tradeOf(sc) }]);
        expect(recordedAlerts().some((a) => a.message.includes(`(trade ${String(tradeOf(sc))})`) && a.message.includes('LANDED BUY NOT ARMED'))).toBe(true);
        expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(false);
    });
});

describe('a recovered buy whose pool read fails before its row is written', () => {
    it.each([
        { dexType: 'v2' as const, read: 'getReserves()' },
        { dexType: 'v3' as const, read: 'liquidity()' },
    ])('$dexType: the row is written without a baseline, and the second read stores one', { timeout: TIMEOUT_MS }, async ({ dexType, read }) => {
        const { sc, id } = await earlierBuy(dexType);
        const fault = sc.node.failNext('eth_call', { to: sc.pair, selector: read });
        await reconcileAtBoot(sc);
        expect(fault.fired).toBe(1);
        expect(opEntries('antirug.baseline-read-failed')).toMatchObject([{ intentId: id }]);
        expect(baselineOf(sc, tradeOf(sc))).toEqual({ pool: sc.pair.toLowerCase() });
        expect(recordedAlerts().filter((a) => a.message.includes('ANTI-RUG NOT ARMED'))).toEqual([]);
    });
});

describe('a landed buy held in memory because its row is refused', () => {
    it(
        'found by the balance only (no receipt yet): once the row can be written it is, still unconfirmed, and the receipt then confirms it',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, hash, id } = await earlierBuy('v2');
            sc.node.hideReceipt(hash, 1_000);
            const allow = refuseBuyRows(sc);
            await reconcileAtBoot(sc);
            expect(opEntries('buy.intent.armed-in-memory')).toMatchObject([{ intentId: id, hash }]);
            await stepUntilTrue(() => subscribedTo(sc, sc.pair), { what: 'anti-rug arming' });
            sc.graph.bot.startBuyIntentWatchers();
            allow();
            await stepUntilTrue(() => opLogged('buy.intent.rebound'), { what: 'the row being written', maxSteps: 3_000 });
            expect(oneOp('buy.intent.rebound', 0)).toMatchObject({ held: true, monitor: true, antiRug: true, tradeId: tradeOf(sc) });
            expect(intentRow(sc, id)).toMatchObject({ state: 'held-receipt-pending', trade_id: tradeOf(sc) });
            expect(tradeLines(sc)).toMatchObject([{ status: 'pending', buy_gas_wei: null }]);
            sc.node.hideReceipt(hash, 1);
            await stepUntilTrue(() => opLogged('buy.intent.receipt-confirmed'), { what: 'the receipt confirming it', maxSteps: 4_000 });
            expect(intentRow(sc, id)).toMatchObject({ state: 'landed', trade_id: tradeOf(sc) });
            expect(tradeLines(sc)).toHaveLength(1);
        },
    );

    it(
        'its pool cannot be read: only the exit monitor runs, the operator is told, and the row is written later without a baseline',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, id } = await earlierBuy('v2');
            const allow = refuseBuyRows(sc);
            sc.node.setRead(sc.pair, 'getReserves()', REVERT_EMPTY);
            await reconcileAtBoot(sc);
            expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token, `intent:${String(id)}`)).toBe(true);
            expect(sc.graph.registry.getRegisteredPositions(sc.chain)).toEqual([]);
            expect(recordedAlerts().filter((a) => a.message.includes(`(buy intent ${String(id)}, no trade row yet) has NO anti-rug protection`))).toHaveLength(
                1,
            );
            sc.graph.bot.startBuyIntentWatchers();
            allow();
            await stepUntilTrue(() => opLogged('buy.intent.rebound'), { what: 'the row being written', maxSteps: 3_000 });
            expect(oneOp('buy.intent.rebound', 0)).toMatchObject({ monitor: true, antiRug: false });
            expect(exitStateRow(sc, tradeOf(sc))).toBeDefined();
            expect(baselineOf(sc, tradeOf(sc))).toBeUndefined();
        },
    );

    it(
        'the position closes while its re-check waits on the node: no open row is written for it, only its closed records',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, ref, intentId, clearFault } = await memoryPosition();
            const recheck = sc.node.hold('eth_getTransactionReceipt');
            await stepUntilTrue(() => recheck.parkedNow > 0, { what: "the intent's per-block re-check", maxSteps: 3_000 });
            walletBalance(sc, () => 0n);
            const sell = startSell(sc, 'stop-loss', ref);
            await stepUntilTrue(sell.done, { what: 'the position closing' });
            clearFault();
            const fromAlert = recordedAlerts().length;
            recheck.release();
            await stepUntilTrue(() => opLogged('buy.intent.closed-records-written'), { what: 'the closed records' });
            await stepFor(25_000, 100);
            expect(tradeLines(sc).map((r) => [r.action, r.status])).toEqual([
                ['buy', 'sold'],
                ['sell', 'sold'],
            ]);
            expect(intentRow(sc, intentId)).toMatchObject({ state: 'landed', trade_id: tradeOf(sc) });
            expect(opEntries('buy.intent.trades-write-failed').filter((e) => e.intentId === intentId).length).toBeGreaterThanOrEqual(2);
            expect(opLogged('buy.intent.recovered')).toBe(false);
            expect(alertsSince(fromAlert).filter((m) => m.startsWith('*[BUY RECOVERED]*'))).toEqual([]);
        },
    );
});

describe('arming a buy that landed while the bot runs (ensureArmedWithRetry)', () => {
    /** The running bot finds the buy landed and records it. */
    async function landsLive(before: (sc: Scenario<'v2'>) => void): Promise<{ sc: Scenario<'v2'>; hash: string }> {
        const { sc, hash } = await earlierBuy('v2', { lands: 'later' });
        await reconcileAtBoot(sc);
        sc.graph.bot.startBuyIntentWatchers();
        before(sc);
        sc.node.mine({ include: [hash] });
        await stepUntilTrue(() => opEntries('buy.outcome.arm-retry').length === 1, { what: 'the first arming failing', maxSteps: 3_000 });
        return { sc, hash };
    }

    it('the position closes before the next try: nothing is armed for it', { timeout: TIMEOUT_MS }, async () => {
        const { sc } = await landsLive((s) => {
            s.node.failNext('eth_call', { to: s.token, selector: 'balanceOf(address)', after: () => tradeLines(s).length > 0 });
        });
        await stepFor(500, 50);
        walletBalance(sc, () => 0n);
        const sell = startSell(sc, 'operator-sell', { kind: 'trade', tradeId: tradeOf(sc) });
        await stepUntilTrue(sell.done, { what: 'the position closing' });
        expect(tradeLines(sc)[0]?.status).toBe('sold');
        const fromLog = recordedLogs().length;
        await stepFor(25_000, 100);
        expect(opLogged('exit.monitor.started')).toBe(false);
        expect(opLogged('buy.outcome.arm-retry', fromLog)).toBe(false);
        expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(false);
    });

    it("anti-rug's own checkpoint write fails after the registration: the next try keeps that registration and finishes", { timeout: TIMEOUT_MS }, async () => {
        const { sc } = await landsLive((s) => {
            s.graph.db.exec(
                "CREATE TRIGGER csb_test_checkpoint_fault BEFORE INSERT ON chain_state BEGIN SELECT RAISE(ABORT, 'test: checkpoint write fault'); END;",
            );
        });
        expect((oneOp('buy.outcome.arm-retry', 0).err as Error).message).toBe('test: checkpoint write fault');
        expect(sc.graph.registry.getRegisteredPositions(sc.chain)).toHaveLength(1);
        sc.graph.db.exec('DROP TRIGGER csb_test_checkpoint_fault');
        await stepUntilTrue(() => opLogged('buy.outcome.armed'), { what: 'the second arming', maxSteps: 3_000 });
        expect(opEntries('antirug.register')).toHaveLength(1);
        expect(opEntries('exit.monitor.started')).toHaveLength(1);
        expect(sc.graph.registry.getRegisteredPositions(sc.chain)).toMatchObject([{ tradeId: tradeOf(sc) }]);
        expect(must(tradeLines(sc)[0], 'the buy row').buy_gas_wei).not.toBeNull();
    });
});

describe('the pool of an open position whose records name none (factoryPool, at the anti-rug resume)', () => {
    /** A recovered V3 position whose baseline and intent lost the pool, resumed by the bot's own anti-rug resume. */
    async function resumeWithoutPool(
        prepare: (sc: Scenario<'v3'>, tradeId: number) => void,
    ): Promise<{ sc: Scenario<'v3'>; tradeId: number; fromAlert: number }> {
        const { sc } = await earlierBuy('v3');
        await reconcileAtBoot(sc);
        const tradeId = tradeOf(sc);
        sc.graph.db.prepare('DELETE FROM lp_baseline WHERE trade_id = ?').run(tradeId);
        sc.graph.db.prepare('UPDATE buy_intents SET pair_or_pool = NULL WHERE trade_id = ?').run(tradeId);
        prepare(sc, tradeId);
        const fromAlert = recordedAlerts().length;
        await stepUntil(sc.graph.bot.resumeAntiRugMonitoring([sc.ctx]), { maxSteps: 20_000 });
        return { sc, tradeId, fromAlert };
    }
    const GET_POOL = 'getPool(address,address,uint24)';

    it('is asked of the V3 factory with its fee tier, and anti-rug is armed on it', { timeout: TIMEOUT_MS }, async () => {
        const asked: unknown[] = [];
        const { sc, tradeId } = await resumeWithoutPool((s) => {
            s.node.setRead(s.dex.factoryAddress, GET_POOL, ({ args }) => {
                asked.push([String(args[0]).toLowerCase(), String(args[1]).toLowerCase(), args[2]]);
                return encodeResult(['address'], [s.pair]);
            });
        });
        expect(asked).toEqual([[sc.weth.toLowerCase(), sc.token.toLowerCase(), 3000n]]);
        expect(oneOp('antirug.resume.rebaselined', 0)).toMatchObject({ tradeId });
        expect(baselineOf(sc, tradeId)).toEqual({ pool: sc.pair.toLowerCase() });
        expect(sc.graph.registry.getRegisteredPositions(sc.chain)).toMatchObject([{ tradeId, pairOrPoolAddress: sc.pair.toLowerCase(), feeTier: 3000 }]);
    });

    it.each([
        {
            what: 'an old row with no fee tier',
            prepare: (s: Scenario<'v3'>, tradeId: number): void => {
                s.graph.db.prepare('UPDATE trades SET fee_tier = NULL WHERE id = ?').run(tradeId);
            },
            why: 'the V3 trade has no fee tier recorded',
        },
        {
            what: 'a factory that knows no pool',
            prepare: (s: Scenario<'v3'>): void => {
                s.node.setRead(s.dex.factoryAddress, GET_POOL, encodeResult(['address'], [ZeroAddress]));
            },
            why: 'the uniswap-v3 factory has no pool for the token',
        },
    ])('$what: anti-rug is not armed, the operator is told why once, and it is tried again each block', { timeout: TIMEOUT_MS }, async ({ prepare, why }) => {
        const { sc, tradeId, fromAlert } = await resumeWithoutPool(prepare);
        await stepFor(13_000, 100);
        const failed = opEntries('antirug.resume.rebaseline-failed');
        expect(failed.map((e) => [e.tradeId, (e.err as Error).message])).toEqual([
            [tradeId, why],
            [tradeId, why],
        ]);
        expect(alertsSince(fromAlert).filter((m) => m.startsWith('*[ANTI-RUG NOT ARMED]*'))).toEqual([expect.stringContaining(why)]);
        expect(sc.graph.registry.getRegisteredPositions(sc.chain)).toEqual([]);
    });
});
