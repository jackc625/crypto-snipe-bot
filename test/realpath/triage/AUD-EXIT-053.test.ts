// test/realpath/triage/AUD-EXIT-053.test.ts
// Phase 24 plan 24-31 Task 4 (AUD-EXIT-053, 24-REVIEW.md WR-71; card OD-42, ruling D-36): a landed sale recorded from
// chain truth skips the close rules of the live path.
//
// The sites: src/exitEngine.ts recordAttemptFromChain (the boot pass and the per-block re-checks). Its partial branch
// writes the partial_sell row and completes the tiers but never re-reads the balance, so a partial that sold the
// whole remainder leaves the position pending and monitored (WR-15's harm, fixed on the live path by AUD-EXIT-040);
// its full branch sets the buy row sold and starts the finality re-check without beginPendingClose.
//
// Proof on the real path, claim recovered-whole-partial-leaves-position-open (ETH V2, a temp-file database; the world
// of AUD-EXIT-040.test.ts): a position bought and armed with one partial tier (2x:50); the token then reports the
// wallet holding 40 percent of what it bought (less every mined sell), and a foreign buy doubles the price. The real
// poll's partial sell asks for 50 percent, is clamped to the 40 percent held and lands as a Flashbots bundle, leaving
// 0. The bot is replaced at the first receipt read after the bundle mined (before the live path records anything);
// the restarted bot runs the boot's order: reconcileExitAttempts (the sale recorded from chain truth), then
// resumeMultiChainMonitoring, then two exit polls. Correct: the boot pass closes the position (its buy row sold), as
// the live path closes it, and the partial sale stays its only sale row (no poll sells the empty wallet again).
//
// Converted to fixedBug with the fix (D-36): the chain-truth recorder re-reads the balance after a partial sale and, at
// or below dust, closes the position as the live path does (beginPendingClose, exit_state deleted when the sale is
// final at the confirmation depth); its full branch calls beginPendingClose before the finality re-check.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, onTestFinished } from 'vitest';
import { encodeResult, type HoldHandle } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, type Scenario } from '../harness/world.ts';
import { driveChain, heldPosition, sellsSince } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { decodeSellRaw, foreignTrade, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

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

describe('AUD-EXIT-053: a landed sale recorded from chain truth skips the close rules', () => {
    it(
        'recovered-whole-partial-leaves-position-open: a partial that sold the whole remainder, recorded from chain truth after a restart, leaves the position pending and armed',
        { timeout: 240_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() }, overrides: { PARTIAL_SELL_TARGETS: '2x:50' } });
            const { node } = sc;
            const pos = await heldPosition(sc);
            shrinkHolding(sc, pos.bought, 40n);
            const fromSubmit = node.submitted.length;
            const minedSells = () => sellsSince(sc, fromSubmit).filter((s) => node.isMined(s.hash));
            // The kill point: the first receipt read once the partial sell is in a block.
            const hold: HoldHandle = node.hold('eth_getTransactionReceipt', { after: () => minedSells().length > 0 });
            await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
            await driveChain(sc, { mode: 'land', until: () => hold.parkedNow > 0, what: 'the partial sell mined and its receipt read' });
            // Preconditions: one partial sell, clamped to the 40 percent held, mined; nothing recorded yet.
            const sells = minedSells();
            expect(sells.map((s) => decodeSellRaw(s.raw, sellRouterOf(sc), sc.token)?.amountIn)).toEqual([(pos.bought * 40n) / 100n]);
            expect(sc.graph.db.prepare("SELECT action FROM trades WHERE action != 'buy'").all()).toEqual([]);

            await restartGraph(sc);
            const fromLog = recordedLogs().length;
            await stepUntil(sc.graph.exitEngine.reconcileExitAttempts([sc.ctx]), { maxSteps: 20_000 });
            // The sale was recorded from chain truth, once.
            expect(
                recordedLogs()
                    .slice(fromLog)
                    .some((l) => l.obj?.op === 'exit.attempt.recovered-partial'),
            ).toBe(true);
            expect(sc.graph.db.prepare("SELECT action, tx_hash FROM trades WHERE action != 'buy'").all()).toEqual([
                { action: 'partial_sell', tx_hash: must(sells[0], 'sells[0]').hash },
            ]);
            // The position as the boot pass left it, then the boot's resume and 10 s of polls (two exit polls).
            const buyStatus = buyRow(sc)?.status ?? null;
            const resumeErrors: unknown[] = [];
            sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]).catch((e: unknown) => resumeErrors.push(e));
            onTestFinished(() => {
                expect(resumeErrors).toEqual([]);
            });
            await stepFor(10_000, 100);
            const saleRows = (
                sc.graph.db.prepare("SELECT action, tx_hash FROM trades WHERE action != 'buy' ORDER BY id").all() as Array<{
                    action: string;
                    tx_hash: string | null;
                }>
            ).map((r) => `${r.action}:${r.tx_hash === null ? 'no-hash' : r.tx_hash === must(sells[0], 'sells[0]').hash ? 'the-partial' : 'other'}`);

            // closes-finding: AUD-EXIT-053
            fixedBug(ctx, 'AUD-EXIT-053', {
                claim: 'recovered-whole-partial-leaves-position-open',
                correct: { buyStatus: 'sold', saleRows: ['partial_sell:the-partial'] },
                actual: { buyStatus, saleRows },
            });
        },
    );
});
