// test/realpath/modules/exit/exitMonitorGaps.test.ts
// Phase 28 plan 28-52 (TEST-10): the exit monitor of a position whose price cannot be computed yet
// (src/exit/monitor.ts startExitMonitor and resumeExitMonitor, src/exit/pricing.ts). It is armed without a baseline (D-29),
// never skipped, and takes its baseline from the first good quote.
//
// Each case holds a real position bought by the bot; a failed read is the node's own error answer. A failed first
// quote is triage/AUD-EXIT-002; the poll loop itself is exitMonitor.test.ts.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { MaxUint256, parseEther } from 'ethers';
import { encodeResult, type FaultHandle } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, createTempDbFile, restartGraph, stepUntil, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { driveChain, heldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { V3_QUOTER, buyAndMine, buyRow, exitStateRow, listen, opEntries, opLogged, waitAntiRugArmed } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';
import { armedV2, minedSold, sellsFrom, startSell, walletBalance } from './exitWorld.ts';

const TIMEOUT_MS = 180_000;

/** The token's next decimals() read fails once `after` holds. */
function failDecimals(sc: Scenario, after: () => boolean = () => true): FaultHandle {
    return sc.node.failNext('eth_call', { to: sc.token, selector: 'decimals()', after });
}

describe('an exit monitor armed while the price cannot be computed', () => {
    it(
        'decimals() fails when the monitor of a fresh buy starts: it is armed with no baseline and no stored decimals, and the next poll stores both',
        { timeout: TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            await listen(sc);
            let fault: FaultHandle | undefined;
            await buyAndMine(sc, {
                beforeMine: (buy) => {
                    fault = failDecimals(sc, () => sc.node.isMined(buy.hash));
                },
            });
            await stepUntilTrue(() => opLogged('exit.monitor.started'), { what: 'the exit monitor starting' });
            const tradeId = must(buyRow(sc), 'the buy row').id;
            expect(fault?.fired).toBe(1);
            expect(opEntries('exit.price.decimals-unknown')).toMatchObject([{ tradeId }]);
            expect(opEntries('exit.monitor.unbaselined')).toHaveLength(1);
            expect(opEntries('exit.monitor.started')).toMatchObject([{ entryPrice: null }]);
            expect(exitStateRow(sc, tradeId)).toMatchObject({ entry_price: null, high_water_mark: null, token_decimals: null });

            await waitAntiRugArmed(sc);
            await stepUntilTrue(() => opLogged('exit.monitor.baselined'), { what: 'the first good quote' });
            const row = must(exitStateRow(sc, tradeId), 'the exit_state row');
            expect(row.token_decimals).toBe(18);
            expect(row.entry_price).toBeGreaterThan(0);
            expect(row.high_water_mark).toBe(row.entry_price);
        },
    );

    it(
        'decimals() fails when a position with no saved exit state resumes after a restart: a new state is stored with the held balance and no baseline, and the monitor runs until the first good quote gives one',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, pos } = await armedV2({ db: { file: createTempDbFile() } });
            await restartGraph(sc);
            sc.graph.db.prepare('DELETE FROM exit_state WHERE trade_id = ?').run(pos.tradeId);
            const fault = failDecimals(sc);
            const fromLog = recordedLogs().length;
            await stepUntil(sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]), { maxSteps: 20_000 });
            expect(fault.fired).toBe(1);
            expect(opEntries('exit.monitor.unbaselined', fromLog)).toMatchObject([{ tradeId: pos.tradeId }]);
            expect(exitStateRow(sc, pos.tradeId)).toMatchObject({
                entry_price: null,
                high_water_mark: null,
                original_token_amount: pos.bought.toString(),
                probe_amount_raw: (pos.bought / 1000n).toString(),
                token_decimals: null,
            });
            expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token, `trade:${String(pos.tradeId)}`)).toBe(true);

            await stepUntilTrue(() => opLogged('exit.monitor.baselined', fromLog), { what: 'the first good quote' });
            expect(must(exitStateRow(sc, pos.tradeId), 'the exit_state row').entry_price).toBeGreaterThan(0);
        },
    );
});

describe('the amounts and the pool a price is computed from', () => {
    it('a V3 position whose row has no fee tier is listed without a value: no quote is asked for it', { timeout: TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        const pos = await heldPosition(sc);
        sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
        const { buildPositionsWithLivePrices } = await import('../../../../src/api/helpers/positions.ts');
        const quotes = (from: number): number =>
            sc.node.callLog.slice(from).filter((c) => c.selector === must(V3_QUOTER.getFunction('quoteExactInputSingle'), 'the quoter call').selector).length;
        const before = sc.node.callLog.length;
        const [priced] = await stepUntil(buildPositionsWithLivePrices([sc.ctx]));
        expect(must(priced, 'the listed position')).toMatchObject({ tradeId: pos.tradeId, feeTier: 3000, valueReason: null, priceStale: false });
        expect(quotes(before)).toBe(1);

        sc.graph.db.prepare('UPDATE trades SET fee_tier = NULL WHERE id = ?').run(pos.tradeId);
        const after = sc.node.callLog.length;
        const [listed] = await stepUntil(buildPositionsWithLivePrices([sc.ctx]));
        expect(must(listed, 'the listed position')).toMatchObject({ tradeId: pos.tradeId, valueWei: null, valueReason: 'quote-failed', priceStale: true });
        expect(quotes(after)).toBe(0);
    });

    it(
        'a held balance under 1000 raw units of a 4-decimal token (a deliberate buy): the probe quotes 1 unit, a sale that leaves 2 units leaves it held, and one that leaves 1 unit closes it',
        { timeout: TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            sc.node.setRead(sc.token, 'decimals()', encodeResult(['uint8'], [4]));
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            sc.node.setRead(sc.dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
            sc.reserves.token = 400_000n;
            let bought = false;
            sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, parseEther('0.01'), sc.dex).then(
                () => (bought = true),
                () => (bought = true),
            );
            await driveChain(sc, { mode: 'land', until: () => bought, what: 'the deliberate buy landing' });
            await waitAntiRugArmed(sc, { cursorAtLeast: 0 });
            const tradeId = must(buyRow(sc), 'the buy row').id;
            const row = must(exitStateRow(sc, tradeId), 'the exit_state row');
            const units = BigInt(row.original_token_amount);
            expect(units).toBeLessThan(1000n);
            expect(units).toBeGreaterThan(500n);
            expect(row).toMatchObject({ probe_amount_raw: '1', token_decimals: 4 });
            sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);

            let left = 2n;
            walletBalance(sc, () => (minedSold(sc) > 0n ? left : units));
            const ref = { kind: 'trade' as const, tradeId };
            const fromSubmit = sc.node.submitted.length;
            const first = startSell(sc, 'stop-loss', ref);
            await driveChain(sc, { mode: 'land', until: first.done, what: 'the first sale landing' });
            expect(first.result()).toBe(false);
            expect(sellsFrom(sc, fromSubmit).map((s) => s.amountIn)).toEqual([units]);
            expect(buyRow(sc)?.status).toBe('pending');

            left = 1n;
            const second = startSell(sc, 'anti-rug', ref);
            await driveChain(sc, { mode: 'land', until: second.done, what: 'the second sale ending' });
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );
});
