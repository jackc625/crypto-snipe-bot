// test/realpath/triage/AUD-EXIT-031.test.ts
// Phase 24 plan 24-27 Task 2 (24-REVIEW.md CR-06, ruling D-250): AUD-EXIT-031, the V2 public fallback
// floor uses the gross reserve quote, so a taxed token's fallback reverts.
//
// The site (src/exitEngine.ts executePublicFallbackSell): the fallback floors its sell at
// getAmountsOut(<the gross held amount>) less the reason's slippage. A fee-on-transfer token's pair
// receives only the amount net of its sell tax, so the router pays out less than that gross quote. With a
// sell tax above the routine 5 percent slippage the sell's output is under its floor and the router
// refuses it (INSUFFICIENT_OUTPUT_AMOUNT). The private sells of the same position already floor at the
// net quote (sellQuoteForFloor: the amount net of the measured sell tax, or the chain maximum).
//
// Proof on the real path. A real ETH Uniswap V2 snipe whose buy measured a 7 percent sell tax (the
// HoneypotChecker round trip RoundtripResult(0, 700, 0x07), under the ETH maximum of 10 percent), bought
// and armed by the running bot; the real stop-loss exit (executeFullSell, as the exit monitor's worker
// calls it), the real wallet lock (withNonceLock). The private Flashbots attempts pass without landing,
// so the exit reaches its public fallback. The router models the token's tax: its
// swapExactTokensForETHSupportingFeeOnTransferTokens pays getAmountOut(amountIn x 9300 / 10000) on the
// pool's reserves and reverts with INSUFFICIENT_OUTPUT_AMOUNT when that is under amountOutMin (for the
// gas estimate and for a mined transaction alike, as a real router). The wallet's balance counts only
// sells that executed.
// Correct: the fallback's floor is floorFromQuote(getAmountsOut(held x 9300 / 10000), 500 bps), its sell
// executes and the position is sold. At the finding: the floor is taken from the gross quote, the router
// refuses the sell (its gas estimate reverts with INSUFFICIENT_OUTPUT_AMOUNT, so it is never signed), the
// exit ends as exit-error and the position stays unsold.
//
// Plan 24-27 Task 2 (D-250): fixed. The V2 fallback floors at sellQuoteForFloor of the held amount with the
// position's ref (the measured tax, or the chain maximum), as the private sells already did.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface } from 'ethers';
import { encodeResult, revertReason, revertWith } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { v2Dex } from '../harness/v2Dex.ts';
import { createScenario, v2AmountOut, type Scenario } from '../harness/world.ts';
import { driveChain, heldPosition, sellsSince, type HeldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { decodeSellRaw, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, opEntries, opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

const CHECKER_V2 = new Interface(['error RoundtripResult(uint256 buyTaxBps, uint256 sellTaxBps, uint8 status)']);
const SELL_TAX_BPS = 700n;
const FOT_SELL_SIG = 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)';

/** The buy's honeypot round trip measures a 7 percent sell tax for the scenario token. */
function measureSellTax(sc: Scenario): void {
    sc.node.setRead(sc.checker, 'checkV2(address,address,uint256)', ({ args }) => {
        if (String(args[1]).toLowerCase() !== sc.token.toLowerCase()) return revertWith(CHECKER_V2.encodeErrorResult('RoundtripResult', [0n, 0n, 0]));
        return revertWith(CHECKER_V2.encodeErrorResult('RoundtripResult', [0n, SELL_TAX_BPS, 7]));
    });
}

/**
 * The token's sell tax on the router's fee-on-transfer sell: the pair receives amountIn less 7 percent,
 * and the router reverts when what that pays is under amountOutMin. The wallet's balance counts only sells
 * that executed (receipt status 1).
 */
function taxedSellPath(sc: Scenario, pos: HeldPosition): void {
    const router = sellRouterOf(sc);
    const wallet = sc.wallet.address.toLowerCase();
    sc.node.setRead(v2Dex(sc.dex).routerAddress, FOT_SELL_SIG, ({ args }) => {
        const amountIn = args[0] as bigint;
        const amountOutMin = args[1] as bigint;
        const out = v2AmountOut((amountIn * (10_000n - SELL_TAX_BPS)) / 10_000n, sc.reserves.token, sc.reserves.weth);
        if (out < amountOutMin) return revertReason('UniswapV2Router: INSUFFICIENT_OUTPUT_AMOUNT');
        return '0x';
    });
    sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => {
        const who = String(args[0]).toLowerCase();
        if (who === sc.pair.toLowerCase()) return encodeResult(['uint256'], [sc.reserves.token]);
        if (who !== wallet) return encodeResult(['uint256'], [0n]);
        let sold = 0n;
        for (const s of sc.node.submitted) {
            if ((s.tx.from ?? '').toLowerCase() !== wallet || !sc.node.succeeded(s.hash)) continue;
            const d = decodeSellRaw(s.raw, router, sc.token);
            if (d) sold += d.amountIn;
        }
        const left = pos.bought - sold;
        return encodeResult(['uint256'], [left > 0n ? left : 0n]);
    });
}

describe('AUD-EXIT-031: the V2 public fallback floor uses the gross reserve quote', () => {
    it('taxed-v2-fallback-gross-floor-reverts: a stop-loss of a V2 position with a measured 7 percent sell tax reaches a public fallback whose gross-quote floor the router refuses, so the position is not sold', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        measureSellTax(sc);
        // The setup's fact: the tax is under the chain's maximum, so the buy goes through.
        expect(Number(process.env.ETH_MAX_SELL_TAX_BPS)).toBeGreaterThan(Number(SELL_TAX_BPS));
        const pos = await heldPosition(sc);
        taxedSellPath(sc, pos);
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        // The floor the fix gives: the quote of the amount the pair receives, less the routine 5 percent.
        const netQuote = v2AmountOut((pos.bought * (10_000n - SELL_TAX_BPS)) / 10_000n, sc.reserves.token, sc.reserves.weth);
        const netFloor = (netQuote * 9_500n) / 10_000n;

        let settled = false;
        const exit = sc.graph.exitEngine.executeFullSell(
            sc.ctx,
            sc.dex,
            sc.token,
            null,
            'stop-loss',
            { kind: 'trade', tradeId: pos.tradeId },
            'triage AUD-EXIT-031',
        );
        exit.then(
            () => (settled = true),
            () => (settled = true),
        );
        await driveChain(sc, { mode: 'miss', until: () => settled, what: 'the stop-loss exit ending' });
        const sold = await exit;

        // Setup facts, true under the bug and the fix: the private escalation ended unlanded and the
        // position's measured tax was the one the buy recorded.
        expect(opLogged('exit.private.not-landed', fromLog)).toBe(true);
        expect(opLogged('exit.sell-tax.assumed-max', fromLog)).toBe(false);
        const router = sellRouterOf(sc);
        const publicSells = sellsSince(sc, fromSubmit).filter((s) => s.route === 'public');
        const executed = publicSells.filter((s) => sc.node.succeeded(s.hash));
        const fallback = executed.length === 1 ? decodeSellRaw(must(executed[0], 'executed[0]').raw, router, sc.token) : null;

        // closes-finding: AUD-EXIT-031
        fixedBug(ctx, 'AUD-EXIT-031', {
            claim: 'taxed-v2-fallback-gross-floor-reverts',
            correct: { fallbackSellExecuted: true, amountOutMin: netFloor, positionStatus: 'sold' },
            actual: { fallbackSellExecuted: fallback !== null, amountOutMin: fallback?.minOut ?? null, positionStatus: buyRow(sc)?.status ?? null },
        });
        // After the marker: the one public sell is the fallback, mined; the floor is never above its net quote,
        // nor that above the gross quote (AC-37); no failed exit, no refusal.
        expect(publicSells).toHaveLength(1);
        // The exit's own success path recorded the sell under the fallback's hash (not a balance-is-truth close
        // of a refused or failed exit).
        expect(sold).toBe(true);
        const row = sc.graph.db
            .prepare("SELECT tx_hash FROM trades WHERE token = ? AND chain = ? AND action = 'sell' ORDER BY id DESC LIMIT 1")
            .get(sc.token.toLowerCase(), sc.chain) as { tx_hash: string | null } | undefined;
        expect(row?.tx_hash).toBe(must(executed[0], 'executed[0]').hash);
        expect(opEntries('exit.fallback.public.mined', fromLog).map((o) => o.txHash)).toEqual([must(executed[0], 'executed[0]').hash]);
        expect(netFloor <= netQuote && netQuote <= v2AmountOut(pos.bought, sc.reserves.token, sc.reserves.weth)).toBe(true);
        expect(opEntries('exit.failed.held', fromLog)).toEqual([]);
        expect(opEntries('exit.sell.no-floor', fromLog)).toEqual([]);
    });
});
