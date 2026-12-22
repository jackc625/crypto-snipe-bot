// test/realpath/modules/exit/reorgedSell.test.ts
// Phase 28 plan 28-52 (TEST-10): a landed sell that a reorg takes out of the chain before the confirmation depth while the wallet
// still holds the position (src/exit/reorg.ts; D-04, D-36): when the sell can no longer land its row goes, and the position is
// restored as held with whatever its records still allow.
//
// Each case runs the real executeFullSell on a real position bought by the bot, lands the sell, and drops it with
// FakeNode.reorg. The plain cases (a private sell gone for good, one that lands again, a passed swap deadline) are
// characterization/fullSellLocked.test.ts and triage/AUD-TX-031; an arm that is not bound is antiRugArmUnbound.test.ts.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { driveChain, heldPosition, type BundleMode } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import type { DecodedSell } from '../../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, exitQuotes, exitStateRow, opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { saleRecordedAtRestart } from '../../triage/fixtures/AUD-EXIT-055-recorded-sale.ts';
import { settleAntiRugArming } from '../../triage/fixtures/AUD-TX-002-lock.ts';
import type { PositionRef } from '../../../../src/exit/exitEngine.ts';
import {
    alertsSince,
    allowanceInPlace,
    antiRugRegistrations,
    armedV2,
    attemptRows,
    blockOf,
    emptyBlocksUntil,
    memoryPosition,
    minedSell,
    minedSold,
    oneOp,
    sellRows,
    startSell,
    walletBalance,
    walletElsewhere,
} from './exitWorld.ts';

const TIMEOUT_MS = 180_000;
const RESTORED = 'exit.sell.reorged-restored';

/** Sell the position ('miss': by the public fallback; 'land': by the private bundle), then drop the mined sell in a reorg. */
async function sellAndReorg(sc: Scenario, ref: PositionRef, mode: BundleMode): Promise<{ sell: DecodedSell; fromLog: number; fromAlert: number }> {
    const from = sc.node.submitted.length;
    const run = startSell(sc, 'stop-loss', ref);
    await driveChain(sc, { mode, until: run.done, what: 'the exit ending' });
    const sell = minedSell(sc, from);
    const fromLog = recordedLogs().length;
    const fromAlert = recordedAlerts().length;
    sc.node.reorg({ fromBlock: blockOf(sc, sell.hash), drop: [sell.hash] });
    await stepFor(500, 50);
    return { sell, fromLog, fromAlert };
}

describe('a reorged-out sell whose nonce another transaction of the wallet uses', () => {
    it(
        'used before the depth: the sell is read as gone at the depth, its row is removed and the position restored in one step',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, pos } = await armedV2();
            allowanceInPlace(sc);
            const { sell, fromLog, fromAlert } = await sellAndReorg(sc, { kind: 'trade', tradeId: pos.tradeId }, 'miss');
            expect(sell.route).toBe('public');
            sc.node.mine({ include: [await walletElsewhere(sc, sell.nonce)] });
            await emptyBlocksUntil(sc, () => opLogged(RESTORED, fromLog), 'the position being restored');
            expect(oneOp('mev.inclusion.reorged', fromLog)).toMatchObject({ outcome: 'reorged-out', nonceConsumedByOther: true });
            expect(opLogged('exit.sell.reorged-row-removed', fromLog)).toBe(true);
            expect(sellRows(sc)).toEqual([]);
            expect(attemptRows(sc).find((a) => a.kind === 'fallback')?.state).toBe('reorged-out');
            expect(alertsSince(fromAlert).filter((m) => m.includes('restored as held (pending)') && m.includes('The sell can no longer land'))).toHaveLength(1);
            expect(buyRow(sc)?.status).toBe('pending');
            await settleAntiRugArming(sc, antiRugRegistrations());
        },
    );

    it(
        'used after the depth, inside the swap deadline: the row is kept while the sell could land and removed at the block that uses the nonce',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, pos } = await armedV2();
            allowanceInPlace(sc);
            const { sell, fromLog, fromAlert } = await sellAndReorg(sc, { kind: 'trade', tradeId: pos.tradeId }, 'miss');
            await emptyBlocksUntil(sc, () => opLogged(RESTORED, fromLog), 'the position being restored');
            expect(sellRows(sc)).toMatchObject([{ tx_hash: sell.hash }]);
            expect(alertsSince(fromAlert).some((m) => m.includes('The sell could still land'))).toBe(true);
            sc.node.mine({ include: [await walletElsewhere(sc, sell.nonce)] });
            await stepUntilTrue(() => sellRows(sc).length === 0, { what: 'the sale row being removed', maxSteps: 3_000 });
            expect(alertsSince(fromAlert).filter((m) => m.includes(`sell ${sell.hash} was reorged out and can no longer land`))).toHaveLength(1);
            expect(attemptRows(sc).find((a) => a.kind === 'fallback')?.state).toBe('reorged-out');
            await settleAntiRugArming(sc, antiRugRegistrations());
        },
    );
});

describe('a reorged-out private sell on a chain that stops producing blocks', () => {
    it('its last target block never comes, so it could always still land: after the one-hour watch its row is removed', { timeout: TIMEOUT_MS }, async () => {
        const { sc, pos } = await armedV2({ overrides: { MEV_BUY_TARGET_BLOCKS: '8' } });
        allowanceInPlace(sc);
        const { sell, fromLog } = await sellAndReorg(sc, { kind: 'trade', tradeId: pos.tradeId }, 'land');
        expect(sell.route).toBe('bundle');
        await emptyBlocksUntil(sc, () => opLogged(RESTORED, fromLog), 'the position being restored');
        const halted = sc.node.head;
        await stepFor(59 * 60_000, 1_000);
        expect(sellRows(sc)).toMatchObject([{ tx_hash: sell.hash }]);
        await stepFor(2 * 60_000, 1_000);
        expect(sc.node.head).toBe(halted);
        expect(sellRows(sc)).toEqual([]);
        expect(oneOp('exit.sell.reorged-row-removed', fromLog).hash).toBe(sell.hash);
    });
});

describe('restoring the held position of a reorged-out sell (restoreHeldAfterReorg)', () => {
    it("a V3 position is monitored again in its own fee tier's pool", { timeout: TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        const pos = await heldPosition(sc);
        sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
        allowanceInPlace(sc);
        const { fromLog } = await sellAndReorg(sc, { kind: 'trade', tradeId: pos.tradeId }, 'land');
        await emptyBlocksUntil(sc, () => opLogged(RESTORED, fromLog), 'the position being restored');
        expect(oneOp(RESTORED, fromLog)).toMatchObject({ antiRug: true, tradeId: pos.tradeId });
        // The quoter of the scenario answers only for the pool's own fee: a priced poll is a poll with that fee.
        const fromCall = sc.node.callLog.length;
        const polled = recordedLogs().length;
        await stepUntilTrue(() => opEntries('exit.poll.cycle', polled).length >= 1, { what: 'the restored poll' });
        expect(exitQuotes(sc, fromCall).length).toBeGreaterThanOrEqual(1);
        expect(opLogged('exit.quote.null', polled)).toBe(false);
        expect(sc.graph.registry.getRegisteredPositions(sc.chain)).toMatchObject([{ tradeId: pos.tradeId, feeTier: 3000 }]);
        await settleAntiRugArming(sc, antiRugRegistrations());
    });

    it(
        'a position whose DEX is no longer configured is recorded held again but not monitored, and the operator is told so',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, pos, sale } = await saleRecordedAtRestart({
                beforeBoot: (s) => {
                    s.graph.db.prepare("UPDATE trades SET dex_name = 'retired-dex' WHERE action = 'buy'").run();
                },
            });
            const fromAlert = recordedAlerts().length;
            const fromLog = recordedLogs().length;
            sc.node.reorg({ fromBlock: sale.block, drop: [sale.hash] });
            await emptyBlocksUntil(sc, () => opLogged('exit.sell.reorged-restore-failed', fromLog), 'the restore finding no DEX');
            expect(oneOp('exit.dex.unresolved', fromLog)).toMatchObject({ tradeId: pos.tradeId, dexName: 'retired-dex', where: 'reorg restore' });
            expect(alertsSince(fromAlert).some((m) => m.includes('its DEX is not configured, so it is NOT monitored'))).toBe(true);
            expect(buyRow(sc)?.status).toBe('pending');
            expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(false);
            expect(opLogged(RESTORED, fromLog)).toBe(false);
        },
    );

    it(
        'a position with no saved exit state and no LP baseline gets a new exit monitor at the current price, and the alert says anti-rug is not armed',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, pos } = await armedV2();
            allowanceInPlace(sc);
            sc.graph.db.prepare('DELETE FROM exit_state WHERE trade_id = ?').run(pos.tradeId);
            sc.graph.db.prepare('DELETE FROM lp_baseline WHERE trade_id = ?').run(pos.tradeId);
            const { fromLog, fromAlert } = await sellAndReorg(sc, { kind: 'trade', tradeId: pos.tradeId }, 'land');
            await emptyBlocksUntil(sc, () => opLogged(RESTORED, fromLog), 'the position being restored');
            expect(oneOp('exit.monitor.started', fromLog)).toMatchObject({ tradeId: pos.tradeId });
            const state = exitStateRow(sc, pos.tradeId);
            expect(state).toMatchObject({ original_token_amount: pos.bought.toString() });
            expect(state?.entry_price).toBeGreaterThan(0);
            expect(oneOp(RESTORED, fromLog).antiRug).toBe(false);
            expect(alertsSince(fromAlert).some((m) => m.includes('anti-rug NOT re-armed (no LP baseline; inspect by hand)'))).toBe(true);
        },
    );

    it('a sale that left tokens, so its position is still polled: the restore keeps the running poll', { timeout: TIMEOUT_MS }, async () => {
        const { sc, pos } = await armedV2();
        allowanceInPlace(sc);
        // The token moves only half of what the sale names.
        walletBalance(sc, () => (minedSold(sc) > 0n ? pos.bought / 2n : pos.bought));
        const { sell, fromLog } = await sellAndReorg(sc, { kind: 'trade', tradeId: pos.tradeId }, 'land');
        expect(sellRows(sc)).toMatchObject([{ action: 'partial_sell', tx_hash: sell.hash }]);
        expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(true);
        await emptyBlocksUntil(sc, () => opLogged(RESTORED, fromLog), 'the position being restored');
        expect(opLogged('exit.monitor.resumed', fromLog)).toBe(false);
        expect(sellRows(sc)).toEqual([]);
        const fromCall = sc.node.callLog.length;
        await stepFor(10_500, 50);
        expect(exitQuotes(sc, fromCall)).toHaveLength(2);
        await settleAntiRugArming(sc, antiRugRegistrations());
    });

    it(
        'the database closes (a shutdown) while anti-rug is being registered again: the failure is logged and alerted with its message',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, pos } = await armedV2();
            allowanceInPlace(sc);
            const { fromLog, fromAlert } = await sellAndReorg(sc, { kind: 'trade', tradeId: pos.tradeId }, 'land');
            const catchUp = sc.node.hold('eth_getLogs', { after: () => opLogged('antirug.register', fromLog) });
            await emptyBlocksUntil(sc, () => catchUp.parkedNow > 0, "the new registration's catch-up read");
            sc.graph.dbModule.closeDb();
            catchUp.release();
            await stepUntilTrue(() => opLogged(RESTORED, fromLog), { what: 'the restore ending' });
            expect((oneOp('exit.sell.reorged-restore-antirug-failed', fromLog).err as Error).message).toBe('The database connection is not open');
            expect(
                alertsSince(fromAlert).some((m) =>
                    m.includes('anti-rug NOT re-armed (re-registration failed: The database connection is not open; inspect by hand)'),
                ),
            ).toBe(true);
        },
    );
});

describe('a reorged-out sell of a position held only in memory (restoreHeldOrAlert)', () => {
    it.each([
        { what: 'with its sale row', refuseSale: false, note: / inspect the position by hand\. The sell can no longer land: its trade row \d+ is removed: / },
        { what: 'without one', refuseSale: true, note: / inspect the position by hand\.$/ },
    ])('$what: no trades row to restore, so the operator is told to inspect it', { timeout: TIMEOUT_MS }, async ({ refuseSale, note }) => {
        const { sc, ref, intentId } = await memoryPosition();
        allowanceInPlace(sc);
        if (refuseSale) {
            sc.graph.db.exec(
                "CREATE TRIGGER csb_test_sale_row_fault BEFORE INSERT ON trades WHEN NEW.action != 'buy' BEGIN SELECT RAISE(ABORT, 'test: sale row write fault'); END;",
            );
        }
        const { fromLog, fromAlert } = await sellAndReorg(sc, ref, 'land');
        expect(sellRows(sc)).toHaveLength(refuseSale ? 0 : 1);
        await emptyBlocksUntil(sc, () => opLogged('exit.sell.reorged-intent-position', fromLog), 'the reorged-out sale reaching its handler');
        const told = alertsSince(fromAlert).filter((m) => m.includes(`buy intent ${String(intentId)}`) && m.includes('a sell was reorged out (reorged-out)'));
        expect(told).toEqual([expect.stringMatching(note)]);
        expect(sellRows(sc)).toEqual([]);
        expect(opLogged(RESTORED, fromLog)).toBe(false);
    });
});
