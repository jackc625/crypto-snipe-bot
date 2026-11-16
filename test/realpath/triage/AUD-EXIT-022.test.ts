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

import { describe, expect, it } from 'vitest';
import { getAddress } from 'ethers';
import { encodeResult, revertReason } from '../harness/chain';
import { knownBug } from '../harness/knownBug';
import { createScenario, createTempDbFile, stepUntilTrue, type Scenario } from '../harness/world';
import { driveChain } from './fixtures/AUD-API-001-dashboard-sell';
import { decodeSellRaw, foreignTrade, installSellPath, landNextSell, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path';
import { buyAndMine, buyRow, exitStateRow, listen, opEntries, opLogged, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position';

/** The public fallback's swap (src/exitEngine.ts executePublicFallbackSell). */
const PUBLIC_FALLBACK_SWAP = 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)';

/** The position the buy receives: 50000 raw units, 0.05 tokens of a 6-decimal token. */
const POSITION = 50_000n;

/**
 * The wallet's token balance: 0 until the bot's buy is mined, then POSITION less the amountIn of
 * every mined sell of the wallet through the sell router (re-served over installSellPath's read,
 * which counts the position from install time).
 */
function serveBalance(sc: Scenario): void {
    const wallet = sc.wallet.address.toLowerCase();
    const router = sellRouterOf(sc);
    const mined = (): typeof sc.node.submitted => sc.node.submitted.filter((s) => s.status === 'mined' && s.tx.from?.toLowerCase() === wallet);
    sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => {
        const who = String(args[0]).toLowerCase();
        if (who === sc.pair.toLowerCase()) return encodeResult(['uint256'], [sc.reserves.token]);
        if (who !== wallet) return encodeResult(['uint256'], [0n]);
        const bought = mined().some((s) => s.tx.value > 0n && s.tx.to !== null && getAddress(s.tx.to) === getAddress(sc.dex.routerAddress)) ? POSITION : 0n;
        const sold = mined().map((s) => decodeSellRaw(s.raw, router, sc.token)).reduce((a, d) => a + (d?.amountIn ?? 0n), 0n);
        return encodeResult(['uint256'], [bought > sold ? bought - sold : 0n]);
    });
}

describe('AUD-EXIT-022: the dust floor is a fixed 1000 raw units whatever the decimals', () => {
    it('fixed-dust-floor-ignores-decimals: 500 raw units of a 6-decimal token left after a partial sell are torn down as dust when an exit fails', { timeout: 120_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file: createTempDbFile() }, overrides: { PARTIAL_SELL_TARGETS: '2x:99', EXIT_ROUTINE_MAX_FAILURES: '1' } });
        sc.node.setRead(sc.token, 'decimals()', encodeResult(['uint8'], [6]));
        installSellPath(sc, { bought: POSITION });
        serveBalance(sc);

        await listen(sc);
        await buyAndMine(sc);
        await waitAntiRugArmed(sc);
        expect(opLogged('exit.monitor.started')).toBe(true);
        const row = buyRow(sc)!;
        expect(row.status).toBe('pending');
        expect(exitStateRow(sc, row.id)?.original_token_amount).toBe(POSITION.toString());

        // The 2x tier sells 99 percent and lands: 500 raw units (0.0005 tokens) are left.
        const fromPartial = sc.node.submitted.length;
        await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
        const { sell: partial } = await landNextSell(sc, { fromSubmit: fromPartial });
        expect(partial.amountIn).toBe((POSITION * 99n) / 100n);
        await stepUntilTrue(() => opLogged('exit.partial.executed'), { what: 'the partial sell confirming', maxSteps: 20_000 });

        // A full exit whose private attempts miss and whose public fallback is refused.
        const revert = sc.node.failNext('eth_estimateGas', {
            selector: PUBLIC_FALLBACK_SWAP,
            to: sc.dex.routerAddress,
            error: { code: 3, message: 'execution reverted: TransferHelper: TRANSFER_FROM_FAILED', data: revertReason('TransferHelper: TRANSFER_FROM_FAILED').revert },
        });
        await foreignTrade(sc, { sellTokens: (sc.reserves.token * 6n) / 10n });
        await driveChain(sc, {
            mode: 'miss',
            until: () => opEntries('exit.failed.held').length + opEntries('exit.failed.but-closed').length >= 1,
            what: 'the full exit failing after the partial sell',
        });
        expect(revert.fired).toBe(1);
        expect(String((opEntries('exit.full.failed')[0]?.err as Error)?.message ?? '')).toContain('TRANSFER_FROM_FAILED');

        const tracked = exitStateRow(sc, row.id) !== undefined && buyRow(sc)?.status !== 'sold';
        knownBug(ctx, 'AUD-EXIT-022', {
            claim: 'fixed-dust-floor-ignores-decimals',
            correct: { positionStillTracked: true },
            observed: { positionStillTracked: false },
            actual: { positionStillTracked: tracked },
            expectedPlain: 'The 500 raw units (0.0005 tokens) of a 6-decimal token left after a partial sell are above a dust floor scaled to the token decimals (100 raw units), so when the next exit fails the position stays tracked and monitored.',
            actualPlain: 'The failed exit re-read 500 raw units, which is under the fixed 1000-unit dust floor, so the position was torn down as closed (marked sold, exit_state deleted, anti-rug unregistered) while the wallet still holds them.',
        });
        expect(opEntries('exit.failed.but-closed').map((o) => o.heldBalance)).toEqual(['500']);
        expect(buyRow(sc)?.status).toBe('sold');
        expect(exitStateRow(sc, row.id)).toBeUndefined();
    });
});
