// test/realpath/triage/AUD-DB-003.test.ts
// Phase 23 plan 23-11 Task 2 (AUDIT-02): AUD-DB-003, a position the bot still holds after a failed
// sell drops out of the risk limits.
//
// The sites. The catch path of src/exitEngine.ts executeFullSell re-reads balanceOf and, when the
// tokens are still held, sets trades.status to 'failed' (updateTradeStatus.run('failed', ...)) and
// runs keepMonitoringFailedHeld, which stamps exit_state.exit_status 'exit_failed_held' and keeps
// monitoring the position. src/utils/db.ts getOpenPositionCount and getTotalExposure count only
// trades with status 'pending', so src/riskManager.ts canSnipe no longer sees the position in its
// open-position limit or its exposure cap, while the bot's own restart query
// (getResumeExitMonitorTrades) still counts it as open.
//
// Proof on the real path. A real ETH V2 snipe on a temp database file (the AC-01 path), bought and
// armed (fixtures/AUD-API-001-dashboard-sell.ts heldPosition). Another wallet dumps 30 percent of
// the pool's token reserve, so the real poll loop fires the stop-loss and the exit worker runs the
// real executeFullSell: its public approve is mined, its private Flashbots attempts miss their
// slots (empty blocks), and the public fallback swap is refused at gas estimation with the answer a
// real node gives for a token that blocks sells (geth code 3, "execution reverted: TransferHelper:
// TRANSFER_FROM_FAILED", as in AUD-API-001). The catch path then finds every token still held.
// EXIT_ROUTINE_MAX_FAILURES is 1, so routine retries pause after that one failure and no further
// sell is sent (the fatal exit.failed.held.routine-paused line is that forced setting; the
// mev.reconcile.not-landed, mev.escalation.ceiling-hit, exit.private.not-landed and exit.full.failed
// lines are the forced misses and refusal). Preconditions asserted: trades.status 'failed',
// exit_status 'exit_failed_held', the fault fired once, the tokens still held. Then the graph is
// reloaded on the same file (restartGraph) under one tight limit at a time, and the real canSnipe is
// asked for the next 0.01 ETH snipe:
//   - failed-held-not-counted-open: MAX_OPEN_POSITIONS 1 (exposure cap 10). Correct: the held
//     position fills the one slot and canSnipe refuses with max_positions.
//   - failed-held-not-counted-in-exposure: MAX_TOTAL_EXPOSURE 0.015 (open limit 10). Correct: the
//     held 0.01 ETH counts, 0.01 + 0.01 is over 0.015, and canSnipe refuses with exposure_cap.
// The restart is the realistic case (the bot restarted while the position is held) and empties the
// in-memory cooldown map, so the cooldown rule never decides the result; no sell row exists, so the
// daily-loss rule is clear.
//
// What is measured: the risk gate's answer (the harm). A fix that counts open positions from the
// exit lifecycle, as the finding recommends, reads "looks fixed" (D-08) on each claim separately.
// After the markers: both statements return 0 for the position and the restart query returns it.
//
// The daily-loss half (an unsold held position has no sell row) is the unrealized-loss question of
// card DB-01 and stays code-read. Only the harness mocks are in use (harness/setup.ts); nothing here
// mocks anything.
//
// Fixed by plan 24-09 Task 6 (OD-64, OD-58, D-23): a position the wallet still holds stays
// trades.status 'pending' after a failed exit (the failure is shown from exit_state), 'failed' is
// used only for a buy that never landed, schema version 9 moves every landed 'failed' buy row (one
// with an exit_state row) back to 'pending', and the resume's zero-balance branch records the
// position closed (buy row 'sold' by id, one synthetic sell row with close_kind 'zero-balance' and
// zero proceeds, an alert) instead of marking it 'failed'. Each claim is a fixedBug call with its
// knownBug `correct` byte for byte; each later pin of the buggy shape has its counterpart.
//   - zero-balance-landed-row-reopened-or-failed (added with the fix): a database written by the old
//     code holds two landed buy rows marked 'failed', each with its exit_state row stamped
//     exit_failed_held: token Z, which the wallet no longer holds, and the scenario's token, which it
//     still holds. The bot restarts on that database (schema 8, so the real migrations run version
//     9) and runs the real resume. Correct: Z ends 'sold' with one zero-balance sell row and one
//     alert, not counted open; the held token ends 'pending', monitored and counted open. With the
//     fix reversed: both stay 'failed', no sell row is written and the open count is 0.

import { describe, expect, it } from 'vitest';
import { encodeResult, labelAddress, revertReason } from '../harness/chain';
import { recordedAlerts } from '../harness/capture';
import { fixedBug } from '../harness/fixedBug';
import { createScenario, createTempDbFile, restartGraph, stepUntil, type Scenario } from '../harness/world';
import { driveChain, exitStatusOf, heldPosition, sellsSince, type HeldPosition } from './fixtures/AUD-API-001-dashboard-sell';
import { reloadAndCheck } from './fixtures/AUD-DB-001-limits';
import { openPositionCount, totalExposure } from './fixtures/AUD-DB-002-risk';
import { foreignTrade } from './fixtures/AUD-EXIT-001-sell-path';
import { ERC20, buyRow, opEntries } from './fixtures/AUD-EXIT-002-position';
import { settleAntiRugArming } from './fixtures/AUD-TX-002-lock';
import { runDeliberateUpgrade } from './fixtures/deliberateUpgrade';

/** The public fallback's swap (src/exitEngine.ts executePublicFallbackSell). */
const PUBLIC_FALLBACK_SWAP = 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)';

async function heldBalance(sc: Scenario): Promise<bigint> {
    const data = ERC20.encodeFunctionData('balanceOf', [sc.wallet.address]);
    const res = await stepUntil(sc.ctx.httpProvider.call({ to: sc.token, data }));
    return ERC20.decodeFunctionResult('balanceOf', res)[0] as bigint;
}

/** A position driven to exit_failed_held by the real stop-loss whose sell cannot go through. */
async function failedHeldPosition(): Promise<{ sc: Scenario; pos: HeldPosition }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() }, overrides: { EXIT_ROUTINE_MAX_FAILURES: '1' } });
    const pos = await heldPosition(sc);
    const revert = sc.node.failNext('eth_estimateGas', {
        selector: PUBLIC_FALLBACK_SWAP,
        to: sc.dex.routerAddress,
        error: {
            code: 3,
            message: 'execution reverted: TransferHelper: TRANSFER_FROM_FAILED',
            data: revertReason('TransferHelper: TRANSFER_FROM_FAILED').revert,
        },
    });
    await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
    await driveChain(sc, {
        mode: 'miss',
        until: () => opEntries('exit.failed.held').length === 1,
        what: 'the stop-loss exit failing on a still-held position',
    });
    await settleAntiRugArming(sc, 1);

    // Preconditions: the real catch path ran on a still-held position.
    expect(revert.fired).toBe(1);
    expect(opEntries('exit.trigger.stop-loss').length).toBeGreaterThanOrEqual(1);
    expect(opEntries('exit.fallback.public.submit')).toHaveLength(1);
    expect(String((opEntries('exit.full.failed')[0]?.err as Error)?.message ?? '')).toContain('TRANSFER_FROM_FAILED');
    // The old precondition pinned the row 'failed'; whether it stays 'pending' (D-23) is what the
    // claims judge, so here only that the position was not closed (each test pins 'pending' after
    // its claim).
    expect(buyRow(sc)?.status).not.toBe('sold');
    expect(exitStatusOf(sc, pos.tradeId)).toEqual({ exit_status: 'exit_failed_held', exit_failure_count: 1 });
    expect(opEntries('exit.failed.held.routine-paused').map((o) => o.tradeId)).toEqual([pos.tradeId]);
    expect(await heldBalance(sc)).toBe(pos.bought);
    expect(sellsSince(sc, 0).every((s) => sc.node.statusOf(s.hash) !== 'mined')).toBe(true);
    return { sc, pos };
}

function resumable(sc: Scenario): number[] {
    return (sc.graph.dbModule.getResumeExitMonitorTrades.all() as Array<{ id: number }>).map((r) => r.id);
}

describe('AUD-DB-003: a still-held position whose exit failed drops out of the risk limits', () => {
    it('failed-held-not-counted-open: with one still-held failed-exit position and MAX_OPEN_POSITIONS 1, canSnipe allows the next snipe', async (ctx) => {
        const { sc, pos } = await failedHeldPosition();
        const check = await reloadAndCheck(sc, { MAX_OPEN_POSITIONS: '1', MAX_TOTAL_EXPOSURE: '10.0' });
        expect(check.loaded).toBe(true);
        const result = check.loaded ? check.result : null;

        // closes-finding: AUD-DB-003
        fixedBug(ctx, 'AUD-DB-003', {
            claim: 'failed-held-not-counted-open',
            correct: { openLimitRefuses: true },
            actual: { openLimitRefuses: result?.reason === 'max_positions' },
        });
        // Counterparts of the old pins (allowed, open count 0): refused, the held position counted open.
        expect(result).toEqual(expect.objectContaining({ allowed: false, reason: 'max_positions' }));
        expect(openPositionCount(sc)).toBe(1);
        expect(buyRow(sc)?.status).toBe('pending');
        // The bot's own restart query counts the same position as open.
        expect(resumable(sc)).toEqual([pos.tradeId]);
        expect(exitStatusOf(sc, pos.tradeId)?.exit_status).toBe('exit_failed_held');
    });

    it('failed-held-not-counted-in-exposure: with one still-held failed-exit 0.01 ETH position and MAX_TOTAL_EXPOSURE 0.015, canSnipe allows the next 0.01 ETH snipe', async (ctx) => {
        const { sc, pos } = await failedHeldPosition();
        const check = await reloadAndCheck(sc, { MAX_OPEN_POSITIONS: '10', MAX_TOTAL_EXPOSURE: '0.015' });
        expect(check.loaded).toBe(true);
        const result = check.loaded ? check.result : null;
        expect(sc.ctx.chain.snipeAmount).toBe('0.01');

        // closes-finding: AUD-DB-003
        fixedBug(ctx, 'AUD-DB-003', {
            claim: 'failed-held-not-counted-in-exposure',
            correct: { exposureCapRefuses: true },
            actual: { exposureCapRefuses: result?.reason === 'exposure_cap' },
        });
        // Counterparts of the old pins (allowed, exposure 0): refused, the held position counted in
        // exposure (above 0; its unit is AUD-DB-002's, plan 24-09 Task 8).
        expect(result).toEqual(expect.objectContaining({ allowed: false, reason: 'exposure_cap' }));
        expect(await totalExposure(sc)).toBeGreaterThan(0);
        expect(buyRow(sc)?.status).toBe('pending');
        expect(resumable(sc)).toEqual([pos.tradeId]);
    });

    it(
        'zero-balance-landed-row-reopened-or-failed: after the migration a resume closes a zero-balance landed row as sold and keeps a still-held one open',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() } });
            const held = sc.token.toLowerCase();
            const gone = labelAddress('realpath.plan-24-09.zero-balance-token').toLowerCase();
            const wallet = sc.wallet.address.toLowerCase();
            // The chain: the wallet still holds 1000 tokens of the scenario's token and none of Z.
            sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => {
                const who = String(args[0]).toLowerCase();
                if (who === sc.pair.toLowerCase()) return encodeResult(['uint256'], [sc.reserves.token]);
                return encodeResult(['uint256'], [who === wallet ? 1000n * 10n ** 18n : 0n]);
            });
            sc.node.setRead(gone, 'balanceOf(address)', encodeResult(['uint256'], [0n]));

            // The rows the old code wrote: two landed buys marked 'failed', each exit_state row stamped
            // exit_failed_held (its failed exit) with one counted failure.
            const nowSec = Math.floor(Date.now() / 1000);
            const insertBuy = sc.graph.db.prepare(
                `INSERT INTO trades (token, chain, action, tx_hash, block, timestamp, amount_in, amount_out, gas_cost, price_at_action, status, pool_type, fee_tier, dex_name)
             VALUES (?, 'eth', 'buy', ?, NULL, ?, '0.01', NULL, NULL, NULL, 'failed', 'v2', NULL, ?)`,
            );
            const insertState = sc.graph.db.prepare(
                `INSERT INTO exit_state (trade_id, entry_price, high_water_mark, trailing_activated, partial_tiers_completed, original_token_amount, urgency_start_ts, volatility_samples, exit_failure_count, exit_status)
             VALUES (?, 1, 1, 0, '[]', ?, ?, '[]', 1, 'exit_failed_held')`,
            );
            const goneId = Number(insertBuy.run(gone, `0x${'a1'.repeat(32)}`, nowSec - 600, sc.dex.name).lastInsertRowid);
            insertState.run(goneId, '1000000', Date.now() - 600_000);
            const heldId = Number(insertBuy.run(held, `0x${'b2'.repeat(32)}`, nowSec - 600, sc.dex.name).lastInsertRowid);
            insertState.run(heldId, (1000n * 10n ** 18n).toString(), Date.now() - 600_000);
            // The database's user_version is 8, as the old build left it, so the restart runs the version 9
            // step. On the fixed tree this scenario's own load already added close_kind (the harness's
            // capture triggers name every column, so it cannot be dropped here): the step's column guard
            // skips the ALTER and its data step runs, which is what this claim exercises (the golden
            // migration tests cover the ALTER from a real version 4 database).
            const hasCloseKind = (): boolean =>
                (sc.graph.db.prepare("SELECT name FROM pragma_table_info('trades')").all() as Array<{ name: string }>).some((c) => c.name === 'close_kind');
            sc.graph.db.pragma('user_version = 8');

            // Plan 24-14 (AUD-DB-006, D-54): a start no longer migrates an older database (it refuses with
            // DB_REFUSED_OLDER_SCHEMA), so the deliberate upgrade runs first, as npm run db:upgrade does (the
            // real migrations, on its own connection); then restart on that database and run the real resume.
            runDeliberateUpgrade(sc.graph.db.name);
            await restartGraph(sc);
            const fromAlert = recordedAlerts().length;
            await stepUntil(sc.graph.bot.resumeMultiChainMonitoring([sc.ctx]));

            const statusOf = (id: number): string | undefined =>
                (sc.graph.db.prepare('SELECT status FROM trades WHERE id = ?').get(id) as { status: string } | undefined)?.status;
            const zeroBalanceCloseRows = hasCloseKind()
                ? Number(
                      (
                          sc.graph.db
                              .prepare(
                                  "SELECT COUNT(*) AS n FROM trades WHERE token = ? AND action = 'sell' AND close_kind = 'zero-balance' AND amount_out = '0'",
                              )
                              .get(gone) as { n: number }
                      ).n,
                  )
                : 0;
            const zeroAlerts = recordedAlerts()
                .slice(fromAlert)
                .filter((a) => String(a.message).includes('zero balance at resume')).length;
            // closes-finding: AUD-DB-003
            fixedBug(ctx, 'AUD-DB-003', {
                claim: 'zero-balance-landed-row-reopened-or-failed',
                correct: {
                    zeroBalance: { status: 'sold', zeroBalanceCloseRows: 1, alerts: 1 },
                    held: { status: 'pending', monitored: true },
                    openPositions: 1,
                },
                actual: {
                    zeroBalance: { status: statusOf(goneId), zeroBalanceCloseRows, alerts: zeroAlerts },
                    held: { status: statusOf(heldId), monitored: sc.graph.exitManager.hasExitMonitorTimer('eth', sc.token) },
                    openPositions: openPositionCount(sc),
                },
            });
            // The synthetic close row and the exit_state marks.
            expect(
                sc.graph.db
                    .prepare(
                        "SELECT tx_hash, amount_in, amount_out, gas_cost, status, pool_type, dex_name, close_kind FROM trades WHERE token = ? AND action = 'sell'",
                    )
                    .all(gone),
            ).toEqual([
                {
                    tx_hash: null,
                    amount_in: '1000000',
                    amount_out: '0',
                    gas_cost: '0',
                    status: 'sold',
                    pool_type: 'v2',
                    dex_name: sc.dex.name,
                    close_kind: 'zero-balance',
                },
            ]);
            expect(exitStatusOf(sc, goneId)?.exit_status).toBe('closed_zero_balance');
            expect(exitStatusOf(sc, heldId)).toEqual({ exit_status: 'exit_failed_held', exit_failure_count: 1 });
            expect(opEntries('resume.closed-zero-balance').map((o) => o.tradeId)).toEqual([goneId]);
            expect(resumable(sc)).toEqual([heldId]);
        },
    );
});
