// test/realpath/triage/AUD-EXIT-022.test.ts
// Phase 24 plan 24-09 Task 5 (OD-46, D-22): AUD-EXIT-022, the dust floor is a fixed 1000 raw token
// units, so for a token with very few decimals a small whole position counts as dust.
//
// The site (src/exitEngine.ts computeDustThreshold): a balance at or under max(the relative
// threshold EXIT_DUST_THRESHOLD_BPS of the original token amount, an absolute floor of 1000 raw
// units) is a genuine close, whatever the token's decimals. Every balance-truth check of a full
// exit uses it; the failed-exit catch path tears a position whose re-read balance is at or under it
// down as closed (status sold, exit_state deleted, anti-rug unregistered).
//
// Reachability: the snipe path buys only tokens with 6 to 18 decimals (src/utils/tokenSafety.ts
// checkTokenMetadata refuses decimals < 6), so the lowest-decimal position the bot can snipe is a
// 6-decimal one; a token with fewer decimals (the finding's 2-decimal example) is reachable only
// through the deliberate buy, which has no metadata gate and is suspended until 24-13. At 6 decimals
// the fixed 1000-unit floor is 0.001 tokens, where a decimals-aware floor (1/10000 of a whole token)
// is 100 raw units.
//
// Proof on the real path. A real ETH V2 snipe of a 6-decimal token on a temp database file (the
// AC-01 path): the token answers decimals() 6, and the wallet's balanceOf is the position the buy
// received, 50000 raw units (0.05 tokens), less every mined sell (the sell side of the chain is
// fixtures/AUD-EXIT-001-sell-path.ts; the balance is 0 until the bot's buy is mined). With
// PARTIAL_SELL_TARGETS 2x:99, another wallet buys with half the pool's ETH (the price rises about
// 2.25x), the 2x tier sells 99 percent (49500 raw) and its bundle lands: the wallet holds 500 raw
// units, 0.0005 tokens. Another wallet then dumps 60 percent of the pool's tokens (the price falls
// about 61 percent from its peak), the real poll loop fires a full exit, its private attempts miss
// their slots and its public fallback swap is refused at gas estimation (geth code 3,
// "TransferHelper: TRANSFER_FROM_FAILED"), so the catch path re-reads the balance: 500 raw units.
// EXIT_ROUTINE_MAX_FAILURES is 1, so a still-held position pauses routine retries after that one
// failure and no further sell is sent.
//   - fixed-dust-floor-ignores-decimals: correct: 500 raw units are not dust (the relative
//     threshold is 50000 x 1 bps = 5 raw units; a decimals-aware floor of 1/10000 of a whole token is
//     100 raw units for 6 decimals), so the position stays tracked: its exit_state row stays and the
//     buy row is not marked sold. Today: 500 <= the fixed 1000-unit floor, so the position is torn
//     down as a genuine close while the wallet still holds it.
//
// What is measured: whether the position is still tracked after the failed exit (the harm: a held
// position loses its exit monitor and anti-rug). Only the harness mocks are in use
// (harness/setup.ts); nothing here mocks anything.
//
// Fixed by plan 24-09 Task 5 (OD-46, D-22): the floor is one ten-thousandth of a whole token, at
// least 1 raw unit, from the position's decimals (read once, cached with the position). The claim is
// a fixedBug call with its knownBug `correct` byte for byte; each later pin of the buggy shape has its
// counterpart. A plain case (decimals-unknown-not-dust) guards a mechanism the fix creates: a failed
// decimals read treats no balance as dust and alerts (its RED under a named mutation is in the
// 24-09 SUMMARY).

import { describe, expect, it } from 'vitest';
import { getAddress } from 'ethers';
import { encodeResult, revertReason } from '../harness/chain.ts';
import { recordedAlerts } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { v2Dex } from '../harness/v2Dex.ts';
import { createScenario, createTempDbFile, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { driveChain, exitStatusOf } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { decodeSellRaw, foreignTrade, installSellPath, landNextSell, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyAndMine, buyRow, exitStateRow, listen, opEntries, opLogged, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

/** The public fallback's swap (src/exitEngine.ts executePublicFallbackSell). */
const PUBLIC_FALLBACK_SWAP = 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)';

/** The claim's position: 50000 raw units, 0.05 tokens of a 6-decimal token. */
const POSITION = 50_000n;

/**
 * The wallet's token balance: 0 until the bot's buy is mined, then `position` less the amountIn of
 * every mined sell of the wallet through the sell router (re-served over installSellPath's read,
 * which counts the position from install time).
 */
function serveBalance(sc: Scenario, position: bigint): void {
    const wallet = sc.wallet.address.toLowerCase();
    const router = sellRouterOf(sc);
    const mined = (): typeof sc.node.submitted => sc.node.submitted.filter((s) => s.status === 'mined' && s.tx.from?.toLowerCase() === wallet);
    sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => {
        const who = String(args[0]).toLowerCase();
        if (who === sc.pair.toLowerCase()) return encodeResult(['uint256'], [sc.reserves.token]);
        if (who !== wallet) return encodeResult(['uint256'], [0n]);
        const bought = mined().some((s) => s.tx.value > 0n && s.tx.to !== null && getAddress(s.tx.to) === getAddress(v2Dex(sc.dex).routerAddress))
            ? position
            : 0n;
        const sold = mined()
            .map((s) => decodeSellRaw(s.raw, router, sc.token))
            .reduce((a, d) => a + (d?.amountIn ?? 0n), 0n);
        return encodeResult(['uint256'], [bought > sold ? bought - sold : 0n]);
    });
}

/**
 * See the file header: a 6-decimal position of `position` raw units, the 2x:99 tier sold and
 * landed, then a full exit whose private attempts miss and whose public fallback is refused, driven
 * until the catch path decided (still held, or closed). `beforeExit` runs right before the price
 * dump that triggers the exit.
 */
async function failedExitAfterPartial(
    position: bigint,
    beforeExit?: (sc: Scenario) => void,
    beforePartial?: (sc: Scenario) => void,
): Promise<{ sc: Scenario; tradeId: number }> {
    const sc = await createScenario({
        chain: 'eth',
        dexType: 'v2',
        db: { file: createTempDbFile() },
        overrides: { PARTIAL_SELL_TARGETS: '2x:99', EXIT_ROUTINE_MAX_FAILURES: '1' },
    });
    sc.node.setRead(sc.token, 'decimals()', encodeResult(['uint8'], [6]));
    // Plan 24-16 (AUD-EXIT-001, OD-14, D-28): the pool's token reserve is 10^18 raw units (10^12 tokens of this
    // 6-decimal token), so the router's quote of this small position is a real positive amount. At the scenario
    // default (10^24 raw) every quote of 50000 raw units rounds to 0 wei, and a routine sell with a 0 quote has no
    // floor and is never sent (D-28), so the partial sell this setup needs would not go out. 10^18 keeps today's
    // price probe (10^16 raw units, AUD-EXIT-003) at 1 percent of the reserve, so the 2x tier still fires.
    sc.reserves.token = 10n ** 18n;
    installSellPath(sc, { bought: position });
    serveBalance(sc, position);

    await listen(sc);
    await buyAndMine(sc);
    await waitAntiRugArmed(sc);
    expect(opLogged('exit.monitor.started')).toBe(true);
    const row = must(buyRow(sc), 'buyRow(sc)');
    expect(row.status).toBe('pending');
    expect(exitStateRow(sc, row.id)?.original_token_amount).toBe(position.toString());

    // The 2x tier sells 99 percent and lands: 1 percent of the position is left.
    const fromPartial = sc.node.submitted.length;
    beforePartial?.(sc);
    await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
    const { sell: partial } = await landNextSell(sc, { fromSubmit: fromPartial });
    expect(partial.amountIn).toBe((position * 99n) / 100n);
    await stepUntilTrue(() => opLogged('exit.partial.executed'), { what: 'the partial sell confirming', maxSteps: 20_000 });

    // A full exit whose private attempts miss and whose public fallback is refused.
    const revert = sc.node.failNext('eth_estimateGas', {
        selector: PUBLIC_FALLBACK_SWAP,
        to: sc.dex.routerAddress,
        error: {
            code: 3,
            message: 'execution reverted: TransferHelper: TRANSFER_FROM_FAILED',
            data: revertReason('TransferHelper: TRANSFER_FROM_FAILED').revert,
        },
    });
    beforeExit?.(sc);
    await foreignTrade(sc, { sellTokens: (sc.reserves.token * 6n) / 10n });
    await driveChain(sc, {
        mode: 'miss',
        until: () => opEntries('exit.failed.held').length + opEntries('exit.failed.but-closed').length >= 1,
        what: 'the full exit failing after the partial sell',
    });
    expect(revert.fired).toBe(1);
    expect((opEntries('exit.full.failed')[0]?.err as { message?: string } | null | undefined)?.message ?? '').toContain('TRANSFER_FROM_FAILED');
    return { sc, tradeId: row.id };
}

describe('AUD-EXIT-022: the dust floor is a fixed 1000 raw units whatever the decimals', () => {
    it(
        'fixed-dust-floor-ignores-decimals: 500 raw units of a 6-decimal token left after a partial sell are torn down as dust when an exit fails',
        { timeout: 120_000 },
        async (ctx) => {
            const { sc, tradeId } = await failedExitAfterPartial(POSITION);

            const tracked = exitStateRow(sc, tradeId) !== undefined && buyRow(sc)?.status !== 'sold';
            // closes-finding: AUD-EXIT-022
            fixedBug(ctx, 'AUD-EXIT-022', {
                claim: 'fixed-dust-floor-ignores-decimals',
                correct: { positionStillTracked: true },
                actual: { positionStillTracked: tracked },
            });
            // Counterparts of the old pins (torn down as closed with 500 held, marked sold, exit_state
            // deleted): no close; the catch path kept the still-held position (exit_failed_held, one
            // counted failure, the routine pause at EXIT_ROUTINE_MAX_FAILURES 1) with 500 raw units held.
            // The buy row is not 'sold' (its exact status is AUD-DB-003's, plan 24-09 Task 6).
            expect(opEntries('exit.failed.but-closed')).toEqual([]);
            expect(opEntries('exit.failed.held').map((o) => o.tradeId)).toEqual([tradeId]);
            expect(exitStatusOf(sc, tradeId)).toEqual({ exit_status: 'exit_failed_held', exit_failure_count: 1 });
            expect(buyRow(sc)?.status).not.toBe('sold');
            expect(opEntries('exit.dust.decimals-unknown')).toEqual([]);
        },
    );

    // Plain case (a mechanism the fix creates, so it cannot fail at the fix's parent for the right
    // reason): 50 raw units are left (a 5000-unit position), which the 6-decimal floor of 100 raw
    // units treats as dust. The token's decimals() read fails at both dust checks that follow: the
    // partial sell's own balance check (plan 24-27 AUD-EXIT-040: a partial that leaves dust closes the
    // position) and the catch path's, so no balance is treated as dust: the position stays tracked,
    // and the failure is logged at each and alerted once. Named mutation (24-09 SUMMARY): "a failed
    // decimals read falls back to the 6-decimal floor" closes the position and fails this case.
    it('decimals-unknown-not-dust: a failed decimals read treats no balance as dust and alerts', { timeout: 120_000 }, async () => {
        const fromAlert = recordedAlerts().length;
        let decimalsFault: ReturnType<Scenario['node']['failNext']> | undefined;
        const { sc, tradeId } = await failedExitAfterPartial(5_000n, undefined, (s) => {
            decimalsFault = s.node.failNext('eth_call', {
                selector: 'decimals()',
                to: s.token,
                times: 2,
                error: { code: 3, message: 'execution reverted', data: '0x' },
            });
        });
        expect(decimalsFault?.fired).toBe(2);
        expect(opEntries('exit.failed.but-closed')).toEqual([]);
        expect(opEntries('exit.failed.held').map((o) => o.tradeId)).toEqual([tradeId]);
        expect(exitStateRow(sc, tradeId)).toBeDefined();
        expect(buyRow(sc)?.status).not.toBe('sold');
        expect(opEntries('exit.dust.decimals-unknown').map((o) => o.tradeId)).toEqual([tradeId, tradeId]);
        const alerts = recordedAlerts()
            .slice(fromAlert)
            .map((a) => a.message)
            .filter((m) => m.includes('decimals could not be read'));
        expect(alerts).toHaveLength(1);
        expect(alerts[0]).toContain(sc.token);
    });
});
