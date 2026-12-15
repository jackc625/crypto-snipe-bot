// test/realpath/triage/AUD-EXIT-040.test.ts
// Phase 24 plan 24-27 Task 3 (AUD-EXIT-040, 24-REVIEW.md WR-15): a partial sell that sells the whole
// remaining balance leaves the position open.
//
// The site: src/exitEngine.ts executePartialSell clamps the tier amount to the wallet's balance
// (`actualSellAmount = balance` when the tier asks for more, for example after a token took holders'
// tokens or an earlier fallback sold part). After that sell lands there is no balance-truth check: the
// position stays pending, monitored, counted in open positions and exposure, and shown open on the
// dashboard, until a later full trigger finds the 0 balance.
//
// Proof on the real path, claim whole-balance-partial-leaves-position-open: a real ETH V2 position,
// bought and armed by the running bot, with one partial tier (2x:50). The token then reports the
// wallet holding 40 percent of what it bought (a token that burns from holders; the wallet's
// balanceOf is re-served as 40 percent of the bought amount less every mined sell). A foreign buy
// doubles the price; the real poll's partial sell asks for 50 percent, is clamped to the 40 percent
// held and lands, leaving 0. Correct: the position is closed (its buy row sold, no poll armed, anti-rug
// unregistered).
//
// Converted to fixedBug with the fix: after the partial row, the balance is re-read; at or below dust the
// position is closed, its exit_state kept until the sale is final at the confirmation depth.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { encodeResult } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, type Scenario } from '../harness/world.ts';
import { driveChain, heldPosition, sellsSince } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { decodeSellRaw, foreignTrade, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, exitStateRow, opLogged } from './fixtures/AUD-EXIT-002-position.ts';

/** The token reports the wallet holding `heldPct` percent of `bought`, less every mined sell of it. */
function shrinkHolding(sc: Scenario, bought: bigint, heldPct: bigint): void {
    const { node, token, pair, reserves } = sc;
    const wallet = sc.wallet.address.toLowerCase();
    const router = sellRouterOf(sc);
    const sold = (): bigint =>
        node.submitted
            .filter((s) => s.status === 'mined' && (s.tx.from ?? '').toLowerCase() === wallet)
            .map((s) => decodeSellRaw(s.raw, router, token))
            .reduce((a, d) => a + (d?.amountIn ?? 0n), 0n);
    node.setRead(token, 'balanceOf(address)', ({ args }) => {
        const who = String(args[0]).toLowerCase();
        if (who === pair.toLowerCase()) return encodeResult(['uint256'], [reserves.token]);
        if (who === wallet) {
            const left = (bought * heldPct) / 100n - sold();
            return encodeResult(['uint256'], [left > 0n ? left : 0n]);
        }
        return encodeResult(['uint256'], [0n]);
    });
}

function registeredWithAntiRug(sc: Scenario, tradeId: number): boolean {
    return sc.graph.registry.getRegisteredPositions(sc.chain).some((p) => p.tradeId === tradeId);
}

describe('AUD-EXIT-040: a partial sell that sells the whole remaining balance leaves the position open', () => {
    it(
        'whole-balance-partial-leaves-position-open: a 50 percent tier clamped to the 40 percent held sells everything and the position stays open',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { PARTIAL_SELL_TARGETS: '2x:50' } });
            const { node } = sc;
            const pos = await heldPosition(sc);
            shrinkHolding(sc, pos.bought, 40n);
            const fromSubmit = node.submitted.length;
            const fromLog = recordedLogs().length;
            await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
            await driveChain(sc, {
                mode: 'land',
                until: () => opLogged('exit.partial.executed', fromLog) && sc.graph.exitManager.sellLockHolder('eth', sc.token) === null,
                what: 'the partial sell landing and ending',
            });
            await stepFor(5_000, 100);

            // Precondition: one partial sell, clamped to the 40 percent held, landed.
            const sells = sellsSince(sc, fromSubmit).filter((s) => node.isMined(s.hash));
            expect(sells.map((s) => decodeSellRaw(s.raw, sellRouterOf(sc), sc.token)?.amountIn)).toEqual([(pos.bought * 40n) / 100n]);
            expect(sc.graph.db.prepare("SELECT action FROM trades WHERE action != 'buy'").all()).toEqual([{ action: 'partial_sell' }]);

            // closes-finding: AUD-EXIT-040
            fixedBug(ctx, 'AUD-EXIT-040', {
                claim: 'whole-balance-partial-leaves-position-open',
                correct: { buyStatus: 'sold', pollArmed: false, antiRugRegistered: false },
                actual: {
                    buyStatus: buyRow(sc)?.status ?? null,
                    pollArmed: sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token),
                    antiRugRegistered: registeredWithAntiRug(sc, pos.tradeId),
                },
            });
            // The close waits for the confirmation depth (exit_state kept), then the row goes.
            expect(opLogged('exit.partial.closed-position', fromLog)).toBe(true);
            expect(exitStateRow(sc, pos.tradeId)).toBeDefined();
            for (let i = 0; i < 4; i++) {
                node.mine({ include: [] });
                await stepFor(12_000, 100);
            }
            expect(opLogged('exit.partial.final-teardown', fromLog)).toBe(true);
            expect(exitStateRow(sc, pos.tradeId)).toBeUndefined();
        },
    );
});
