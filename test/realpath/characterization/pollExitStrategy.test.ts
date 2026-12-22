// test/realpath/characterization/pollExitStrategy.test.ts
// Phase 27 plan 27-24 Task 3 (STRUCT-06, AC-16): characterization pins for pollExitStrategy
// (src/exit/pollStrategy.ts 189-405), written before its break-up (27-31). Each test runs the real exit poll of a
// real position (the monitor's 5 s interval, started by the running bot or by the real resume after a restart) on
// the real-path harness, moves the market with another wallet's real router trades (foreignTrade), and asserts
// what today's poll does: the trigger it enqueues (trailing stop, stop-loss, urgency), the partial sell it
// dispatches or not, its baseline, the exit_state it persists, and the log ops.
//
// Branch lines pinned here (ids of src/exit/pollStrategy.ts at the 27-23 measurement): 208:4 (its implicit else),
// 214:39; and, so the pin set stays this one file, every other arm and nested function of the span the rest of the
// suite reached (204's false arm, 207, 208's true arm, 217, 225-227, 247, 260, 275-278, 293, 295, 323, 330, 332, 356,
// 382). Not pinned (not-reachable candidates for the operator, see the 27-24 notes): 202:4 (every close marks the
// monitor closed and clears the token's poll interval in one synchronous step, so no tick starts on a closed
// monitor), 204:4 and 206:42 (every monitor state reaches the poll with a probe: startExitMonitor sets one, and
// resumeExitMonitor re-baselines a row with none before its first poll, src/exit/monitor.ts 220; the legacy test
// below shows that resume path) and 242:4's implicit else (a price is non-null only when the decimals are).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything. Faults are the node's own
// answers (a failed decimals read, a router quote of 0, a held quote) and the chain's own moves.

import { describe, expect, it, onTestFinished } from 'vitest';
import { Interface } from 'ethers';
import { encodeResult, type HoldHandle } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntilTrue, v2AmountOut, type Scenario } from '../harness/world.ts';
import { heldPosition, type HeldPosition } from '../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { foreignTrade } from '../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, opEntries } from '../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

const ROUTER = new Interface([
    'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
]);

async function held(overrides: Record<string, string> = {}, file = false): Promise<{ sc: Scenario<'v2'>; pos: HeldPosition }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides, ...(file ? { db: { file: createTempDbFile() } } : {}) });
    const pos = await heldPosition(sc);
    return { sc, pos };
}

/** The router's quote on the scenario reserves (as the scenario answers it), or 0 out while `zero()` holds. */
function routerQuote(sc: Scenario<'v2'>, zero: () => boolean): void {
    sc.node.setRead(sc.dex.routerAddress, 'getAmountsOut(uint256,address[])', ({ args }) => {
        const amountIn = args[0] as bigint;
        const path = (args[1] as string[]).map((a) => a.toLowerCase());
        const selling = path[0] === sc.token.toLowerCase();
        const out = zero()
            ? 0n
            : selling
              ? v2AmountOut(amountIn, sc.reserves.token, sc.reserves.weth)
              : v2AmountOut(amountIn, sc.reserves.weth, sc.reserves.token);
        return encodeResult(['uint256[]'], [[amountIn, out]]);
    });
}

describe('pollExitStrategy characterization (src/exit/pollStrategy.ts 189-405)', () => {
    it(
        'pins 260:8, 275:8 (false arm), 293:8, 295:12 and 323:15 (both arms): at 2x the trailing stop activates (no partial tiers configured); a pullback past it enqueues the trailing-stop exit',
        { timeout: 120_000 },
        async () => {
            const { sc } = await held();
            const fromLog = recordedLogs().length;
            await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
            await stepUntilTrue(() => opEntries('exit.trailing.activated', fromLog).length > 0, { what: 'the trailing stop activating at 2x' });
            await stepFor(6_000, 100);
            expect(opEntries('exit.trigger.trailing-stop', fromLog)).toEqual([]);
            await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
            await stepUntilTrue(() => opEntries('exit.trigger.trailing-stop', fromLog).length > 0, { what: 'the trailing stop firing' });
            expect(opEntries('exit.trigger.stop-loss', fromLog)).toEqual([]);
            expect(must(opEntries('exit.trigger.trailing-stop', fromLog)[0], "opEntries('exit.trigger.trailing-stop', fromLog)[0]").detail).toMatch(
                /^Trailing stop: peak \d+, pullback [\d.]+% \(threshold [\d.]+%\) \| [\d.]+x \(\+[\d.]+%\)$/,
            );
        },
    );

    it('pins 330:8 and 332:12 (true arms): below 2x a drop past the stop-loss enqueues the stop-loss exit', { timeout: 120_000 }, async () => {
        const { sc } = await held();
        const fromLog = recordedLogs().length;
        await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
        await stepUntilTrue(() => opEntries('exit.trigger.stop-loss', fromLog).length > 0, { what: 'the stop-loss firing' });
        expect(must(opEntries('exit.trigger.stop-loss', fromLog)[0], "opEntries('exit.trigger.stop-loss', fromLog)[0]").detail).toMatch(
            /^Fixed stop-loss at 0\.\d+x \(-[\d.]+%\)$/,
        );
        expect(opEntries('exit.trailing.activated', fromLog)).toEqual([]);
    });

    it('pins 356:8 (true arm): with a flat price, 30 minutes after the buy the urgency exit is enqueued', { timeout: 180_000 }, async () => {
        await held();
        const fromLog = recordedLogs().length;
        await stepUntilTrue(() => opEntries('exit.trigger.urgency', fromLog).length > 0, {
            what: 'the urgency exit at 30 minutes',
            stepMs: 1_000,
            maxSteps: 1_900,
        });
        expect(must(opEntries('exit.trigger.urgency', fromLog)[0], "opEntries('exit.trigger.urgency', fromLog)[0]").detail).toMatch(
            /^Urgency market sell at 30min deadline \| [\d.]+x \([+-]?[\d.]+%\)$/,
        );
        expect(opEntries('exit.trigger.stop-loss', fromLog)).toEqual([]);
    });

    it(
        'pins 275:8 and 278:12 (both arms) and 382:8 (true arm): with a 2x:50 tier, the polls below 2x dispatch nothing; at 2x the partial sell is dispatched (off the poll) after the full-exit checks',
        { timeout: 120_000 },
        async () => {
            const { sc } = await held({ PARTIAL_SELL_TARGETS: '2x:50' });
            const fromLog = recordedLogs().length;
            await stepFor(11_000, 100);
            expect(opEntries('exit.partial.submitted', fromLog)).toEqual([]);
            await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
            await stepUntilTrue(() => opEntries('exit.partial.submitted', fromLog).length > 0, { what: 'the partial sell dispatched at 2x' });
            expect(opEntries('exit.trailing.activated', fromLog)).toHaveLength(1);
        },
    );

    it(
        'pins 208:4 (both arms), 214:39 (true arm), 226-227 (the null quote and the rejected 0 quote), 247:8 and 277:12 (true arm): a pre-Phase-24 exit_state row resumed after a restart is re-baselined (by the resume, before its first poll); the polls with no decimals and with a 0 quote set no baseline; the first good quote baselines it, the decimals are stored, and its legacy tiers sell nothing at 2x',
        { timeout: 180_000 },
        async () => {
            const { sc, pos } = await held({ PARTIAL_SELL_TARGETS: '2x:50' }, true);
            await restartGraph(sc);
            // The row as a pre-Phase-24 build left it: no stored probe or decimals, its tiers as a legacy index list.
            sc.graph.db
                .prepare(
                    "UPDATE exit_state SET probe_amount_raw = NULL, token_decimals = NULL, partial_tiers_completed = '[1]', partial_tiers_completed_targets = NULL WHERE trade_id = ?",
                )
                .run(pos.tradeId);
            let zero = true;
            routerQuote(sc, () => zero);
            const decimalsFault = sc.node.failNext('eth_call', { to: sc.token, selector: 'decimals()', times: 1 });
            const fromLog = recordedLogs().length;
            const resumeErrors: unknown[] = [];
            sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]).catch((e: unknown) => resumeErrors.push(e));
            onTestFinished(() => {
                expect(resumeErrors).toEqual([]);
            });
            await stepUntilTrue(() => opEntries('exit.monitor.legacy-rebaselined', fromLog).length > 0, { what: 'the legacy row re-baselined' });
            await stepUntilTrue(() => opEntries('exit.baseline.rejected', fromLog).length > 0, { what: 'a 0 quote rejected' });
            expect(decimalsFault.fired).toBe(1);
            expect(opEntries('exit.price.decimals-unknown', fromLog)).toHaveLength(1);
            expect(opEntries('exit.monitor.baselined', fromLog)).toEqual([]);
            zero = false;
            await stepUntilTrue(() => opEntries('exit.monitor.baselined', fromLog).length > 0, { what: 'the first good quote baselining the monitor' });
            const row = sc.graph.db.prepare('SELECT probe_amount_raw, token_decimals, tiers_legacy FROM exit_state WHERE trade_id = ?').get(pos.tradeId) as {
                probe_amount_raw: string | null;
                token_decimals: number | null;
                tiers_legacy: number;
            };
            expect(row.probe_amount_raw).not.toBeNull();
            expect(row.token_decimals).toBe(18);
            expect(row.tiers_legacy).toBe(1);
            await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
            await stepUntilTrue(() => opEntries('exit.trailing.activated', fromLog).length > 0, { what: 'the trailing stop activating at 2x' });
            await stepFor(6_000, 100);
            expect(opEntries('exit.partial.submitted', fromLog)).toEqual([]);
            expect(buyRow(sc)?.status).toBe('pending');
        },
    );

    it(
        'pins 217:8 (true arm): a poll whose quote is in flight while the position closes (its landed sale recorded by the per-block attempt re-check) ends with no trigger and no exit_state write',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await held();
            // The whole position is sold by a transaction of the wallet recorded in an exit attempt (as a sale the
            // bot was not tracking); the next exit poll's quote is held while the per-block re-check records it.
            const nonce = sc.node.minedCount(sc.wallet.address);
            const raw = await sc.wallet.signTransaction({
                type: 2,
                chainId: sc.node.chainId,
                nonce,
                to: sc.dex.routerAddress,
                data: ROUTER.encodeFunctionData('swapExactTokensForETHSupportingFeeOnTransferTokens', [
                    pos.bought,
                    1n,
                    [sc.token, sc.weth],
                    sc.wallet.address,
                    BigInt(Math.floor(Date.now() / 1000) + 3_600),
                ]),
                value: 0n,
                gasLimit: 300_000n,
                maxFeePerGas: 200_000_000_000n,
                maxPriorityFeePerGas: 2_000_000_000n,
            });
            let sale = '';
            void sc.ctx.httpProvider.broadcastTransaction(raw).then((t) => (sale = t.hash));
            await stepUntilTrue(() => sale !== '', { what: 'the sale broadcast' });
            sc.node.mine({ include: [sale] });
            const id = Number(
                sc.graph.db
                    .prepare(
                        `INSERT INTO exit_attempts (trade_id, intent_id, kind, tier_target, amount_raw, nonce, signed_hashes, state, created_block, created_at)
                         VALUES (?, NULL, 'full', NULL, ?, ?, ?, 'signed', ?, ?)`,
                    )
                    .run(
                        pos.tradeId,
                        pos.bought.toString(),
                        nonce,
                        JSON.stringify([{ hash: sale, nonce, deadlineTs: 1 }]),
                        sc.node.head - 1,
                        Math.floor(Date.now() / 1000),
                    ).lastInsertRowid,
            );
            let armed = false;
            const quote: HoldHandle = sc.node.hold('eth_call', { to: sc.dex.routerAddress, selector: 'getAmountsOut(uint256,address[])', after: () => armed });
            const fromLog = recordedLogs().length;
            armed = true;
            await stepUntilTrue(() => quote.parkedNow > 0, { what: 'the next exit poll quoting' });
            sc.graph.exitEngine.watchExitAttempt(sc.ctx, id);
            // The sale recorded, then the close (pending its depth) clears the token's poll interval.
            await stepUntilTrue(
                () => opEntries('exit.attempt.recovered-sell', fromLog).length > 0 && !sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token),
                {
                    what: 'the re-check recording the sale and closing the position',
                },
            );
            expect(buyRow(sc)?.status).toBe('sold');
            quote.release();
            await stepUntilTrue(() => opEntries('exit.poll.closed-skip', fromLog).length > 0, { what: 'the in-flight poll ending' });
            expect(opEntries('exit.trigger.stop-loss', fromLog)).toEqual([]);
            expect(opEntries('exit.trigger.trailing-stop', fromLog)).toEqual([]);
        },
    );
});
