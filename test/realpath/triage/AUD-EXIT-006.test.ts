// test/realpath/triage/AUD-EXIT-006.test.ts
// Phase 24 plan 24-03 Task 8 (R3, AC-16; card OD-39 / D-34): AUD-EXIT-006, private V2 sells (full
// and partial) use the non-fee-on-transfer swapExactTokensForETH, and V3 has no path for
// transfer-taxed tokens. This file is the CALLDATA half, on the harness; the real-token half (does a
// real taxed token revert under swapExactTokensForETH and sell under the supporting variant) is
// contract execution the fake node cannot run, so the finding carries needs_fork with fork_ref D-34,
// answered by plan 24-04's taxed-token check (24-03 reachability rule).
//
// The sites (re-read at HEAD), src/exitEngine.ts: buildV2SellTx encodes swapExactTokensForETH(amount,
// 0, path, wallet, deadline) for the private leg of executeFullSell and for executePartialSell (which
// has no public fallback); only the public fallback (executePublicFallbackSell) uses
// swapExactTokensForETHSupportingFeeOnTransferTokens. The V3 sell (buildV3SellTx) is
// exactInputSingle, and the V3 fallback branch says "V3 has no fee-on-transfer-safe public router
// analog wired here". The buy gate admits a token up to <PREFIX>_MAX_SELL_TAX_BPS (ETH 1000).
//
// Proof on the real path, one claim per test (the plan names private-v2-sell-not-fot-safe; its
// partial-sell half is its own claim, so each can fail on its own label):
//   - private-v2-sell-not-fot-safe: a real ETH V2 snipe, bought and armed; another wallet dumps 30
//     percent of the pool's tokens, the price falls about 41 percent and the real stop-loss sends
//     the private full sell to the relay. Its signed calldata, decoded with real ethers from the
//     node's accepted transaction and from the relay's eth_sendBundle body, calls
//     swapExactTokensForETH. Correct: the supporting variant.
//   - private-v2-partial-sell-not-fot-safe: the same with PARTIAL_SELL_TARGETS 2x:25 and another
//     wallet's buy that lifts the price about 2.25x: the 2x tier's private partial sell calls
//     swapExactTokensForETH. Correct: the supporting variant.
//   - v3-taxed-token-has-no-path: a real ETH V3 launch whose HoneypotChecker round trip reports a 5
//     percent sell tax (RoundtripResultV3(0, 500, 0x07), the checker's own encoding), under the 10
//     percent ETH maximum: the bot buys it, though no V3 sell path handles a transfer tax. Correct
//     (D-34): a taxed token is refused on V3. Whether the deployed checker reports a tax for a real
//     taxed token on V3 (rather than reverting) is contract execution as well; the ruled gate is
//     the same either way, and the SUMMARY of 24-03 names it for the D-34 fork row.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, Transaction, getAddress } from 'ethers';
import { revertWith } from '../harness/chain';
import { recordedLogs } from '../harness/capture';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepFor, stepUntilTrue, v2AmountOut, type Scenario } from '../harness/world';
import { decodeSellRaw, foreignTrade, installSellPath, landNextSell, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path';
import { buyAndMine, buyRow, listen, opLogged, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position';

const FOT_SAFE = 'swapExactTokensForETHSupportingFeeOnTransferTokens';
const CHECKER_V3 = new Interface(['error RoundtripResultV3(uint256 buyTaxBps, uint256 sellTaxBps, uint8 status)']);

/** Buy and arm a V2 position, move the price with another wallet's trade, land the private sell. */
async function privateV2Sell(sc: Scenario, move: 'dump' | 'pump'): Promise<{ submittedCall: string; relayBodyCall: string; trigger: string }> {
    const { node } = sc;
    await listen(sc);
    const { buy } = await buyAndMine(sc);
    await waitAntiRugArmed(sc);
    installSellPath(sc, { bought: v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token) });
    const fromLog = recordedLogs().length;
    const fromSubmit = node.submitted.length;
    if (move === 'dump') await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
    else await foreignTrade(sc, { buyEth: sc.reserves.weth / 2n });
    const { sell } = await landNextSell(sc, { fromSubmit });
    expect(sell.route).toBe('bundle');
    const bodies = node.relay
        .filter((r) => r.method === 'eth_sendBundle')
        .flatMap((r) => ((r.params as Array<{ txs?: string[] }>)[0]?.txs ?? []))
        .filter((raw) => Transaction.from(raw).hash === sell.hash);
    expect(bodies.length).toBeGreaterThanOrEqual(1);
    const fromBody = decodeSellRaw(bodies[0], sellRouterOf(sc), sc.token)!;
    const triggers = recordedLogs()
        .slice(fromLog)
        .map((l) => String(l.obj?.op ?? ''))
        .filter((op) => op === 'exit.full.submitted' || op === 'exit.partial.submitted');
    expect(sell.to).toBe(getAddress(sc.dex.routerAddress));
    return { submittedCall: sell.call, relayBodyCall: fromBody.call, trigger: triggers[0] };
}

describe('AUD-EXIT-006: fee-on-transfer sells (calldata half)', () => {
    it('private-v2-sell-not-fot-safe: a V2 stop-loss sell is sent privately as swapExactTokensForETH, which a transfer-taxed token reverts', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const c = await privateV2Sell(sc, 'dump');
        expect(c.trigger).toBe('exit.full.submitted');

        knownBug(ctx, 'AUD-EXIT-006', {
            claim: 'private-v2-sell-not-fot-safe',
            correct: { submitted: FOT_SAFE, relayBody: FOT_SAFE },
            observed: { submitted: 'swapExactTokensForETH', relayBody: 'swapExactTokensForETH' },
            actual: { submitted: c.submittedCall, relayBody: c.relayBodyCall },
            expectedPlain: 'A private V2 full sell uses swapExactTokensForETHSupportingFeeOnTransferTokens, so a token that takes a transfer tax can still be sold privately.',
            actualPlain: 'The V2 stop-loss sell went out in the Flashbots bundle as swapExactTokensForETH, the router call a transfer-taxed token reverts.',
        });
        await stepUntilTrue(() => buyRow(sc)!.status === 'sold', { what: 'the position closing', maxSteps: 20_000 });
    });

    it('private-v2-partial-sell-not-fot-safe: a V2 take-profit partial sell is sent privately as swapExactTokensForETH', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { PARTIAL_SELL_TARGETS: '2x:25' } });
        const c = await privateV2Sell(sc, 'pump');
        expect(c.trigger).toBe('exit.partial.submitted');

        knownBug(ctx, 'AUD-EXIT-006', {
            claim: 'private-v2-partial-sell-not-fot-safe',
            correct: { submitted: FOT_SAFE, relayBody: FOT_SAFE },
            observed: { submitted: 'swapExactTokensForETH', relayBody: 'swapExactTokensForETH' },
            actual: { submitted: c.submittedCall, relayBody: c.relayBodyCall },
            expectedPlain: 'A private V2 partial sell uses the fee-on-transfer-safe router call, so a transfer-taxed position can take partial profit.',
            actualPlain: 'The V2 2x take-profit partial sell went out in the Flashbots bundle as swapExactTokensForETH; partial sells have no public fallback, so a taxed token never takes partial profit.',
        });
        await stepUntilTrue(() => opLogged('exit.partial.executed'), { what: 'the partial sell confirming', maxSteps: 20_000 });
    });

    it('v3-taxed-token-has-no-path: a V3 token whose round trip reports a 5 percent sell tax passes the safety bank and is bought', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        const { node } = sc;
        node.setRead(sc.checker, 'checkV3(address,address,address,uint256,uint24)', ({ args }) => {
            if (String(args[2]).toLowerCase() !== sc.token.toLowerCase() || Number(args[4]) !== sc.feeTier) return revertWith(CHECKER_V3.encodeErrorResult('RoundtripResultV3', [0n, 0n, 0]));
            return revertWith(CHECKER_V3.encodeErrorResult('RoundtripResultV3', [0n, 500n, 7]));
        });
        // The setup's fact: the tax is under the chain's maximum, so only a V3-specific rule refuses it.
        expect(Number(process.env.ETH_MAX_SELL_TAX_BPS)).toBeGreaterThan(500);
        await listen(sc);
        await sc.fireNewPool();
        await stepFor(20_000);
        const bought = node.submitted.length > 0;
        if (bought) {
            node.mine({ include: [node.submitted[0].hash] });
            await waitAntiRugArmed(sc);
        }

        knownBug(ctx, 'AUD-EXIT-006', {
            claim: 'v3-taxed-token-has-no-path',
            correct: { taxedV3TokenBought: false },
            observed: { taxedV3TokenBought: true },
            actual: { taxedV3TokenBought: bought },
            expectedPlain: 'A token whose round trip shows a transfer tax is refused on V3, because no V3 router path sells a fee-on-transfer token.',
            actualPlain: 'The V3 launch\'s round trip reported a 5 percent sell tax, under the 10 percent maximum; the bot bought it although none of its V3 sell paths handles a transfer tax.',
        });
        expect(buyRow(sc)?.pool_type).toBe('v3');
    });
});
