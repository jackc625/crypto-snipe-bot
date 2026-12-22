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
// Phase 24 plan 24-16 Task 3 (OD-39, D-34; the D-34 fork premise agrees, 24-FORK-RESULTS.json): fixed.
// Every V2 sell (private full, private partial, public fallback) is
// swapExactTokensForETHSupportingFeeOnTransferTokens, and a V3 launch whose round trip reports a
// transfer tax is refused (skip reason v3-taxed-token). The two private claims read their actual by
// decoding the signed calldata with the V2 router interface (Interface.parseTransaction), never by a
// selector or source-text match; the plain case public-fallback-v2-sell-fot-safe decodes the public
// fallback's signed sell the same way (its RED under the named mutation "the fallback encodes plain
// swapExactTokensForETH" is in the 24-16 SUMMARY).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, Transaction, getAddress } from 'ethers';
import { revertWith } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { v2Dex } from '../harness/v2Dex.ts';
import { createScenario, stepFor, stepUntilTrue, v2AmountOut, type Scenario } from '../harness/world.ts';
import { driveSlots } from '../scenarios/driver.ts';
import { foreignTrade, installSellPath, landNextSell } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyAndMine, buyRow, listen, opEntries, opLogged, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

const FOT_SAFE = 'swapExactTokensForETHSupportingFeeOnTransferTokens';
const CHECKER_V3 = new Interface(['error RoundtripResultV3(uint256 buyTaxBps, uint256 sellTaxBps, uint8 status)']);
/** The Uniswap V2 router's two sell-for-ETH functions, as its ABI declares them. */
const V2_ROUTER_SELLS = new Interface([
    'function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)',
    'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
]);

/**
 * The router function a signed raw transaction calls when it sells `token` through `router`,
 * decoded with the V2 router interface (null when it is not such a sell).
 */
function v2SellFunction(raw: string, router: string, token: string): string | null {
    const tx = Transaction.from(raw);
    if (!tx.to || getAddress(tx.to) !== getAddress(router)) return null;
    let call: ReturnType<Interface['parseTransaction']>;
    try {
        call = V2_ROUTER_SELLS.parseTransaction({ data: tx.data, value: tx.value });
    } catch {
        return null;
    }
    if (!call) return null;
    const path = (call.args[2] as string[]).map((a) => getAddress(a));
    return path[0] === getAddress(token) ? call.name : null;
}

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
        .flatMap((r) => (r.params as Array<{ txs?: string[] }>)[0]?.txs ?? [])
        .filter((raw) => Transaction.from(raw).hash === sell.hash);
    expect(bodies.length).toBeGreaterThanOrEqual(1);
    const router = getAddress(v2Dex(sc.dex).routerAddress);
    const submitted = must(
        node.submitted.find((x) => x.hash === sell.hash),
        'node.submitted.find((x) => x.hash === sell.hash)',
    );
    const triggers = recordedLogs()
        .slice(fromLog)
        // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a log field of any type: String() keeps the text the bot logged
        .map((l) => String(l.obj?.op ?? ''))
        .filter((op) => op === 'exit.full.submitted' || op === 'exit.partial.submitted');
    expect(sell.to).toBe(getAddress(v2Dex(sc.dex).routerAddress));
    return {
        submittedCall: must(v2SellFunction(submitted.raw, router, sc.token), 'v2SellFunction(submitted.raw, router, sc.token)'),
        relayBodyCall: must(v2SellFunction(must(bodies[0], 'bodies[0]'), router, sc.token), 'v2SellFunction(bodies[0], router, sc.token)'),
        trigger: must(triggers[0], 'the exit trigger op'),
    };
}

describe('AUD-EXIT-006: fee-on-transfer sells (calldata half)', () => {
    it('private-v2-sell-not-fot-safe: a V2 stop-loss sell is sent privately as swapExactTokensForETH, which a transfer-taxed token reverts', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const c = await privateV2Sell(sc, 'dump');
        expect(c.trigger).toBe('exit.full.submitted');

        // closes-finding: AUD-EXIT-006
        fixedBug(ctx, 'AUD-EXIT-006', {
            claim: 'private-v2-sell-not-fot-safe',
            correct: { submitted: FOT_SAFE, relayBody: FOT_SAFE },
            actual: { submitted: c.submittedCall, relayBody: c.relayBodyCall },
        });
        await stepUntilTrue(() => must(buyRow(sc), 'buyRow(sc)').status === 'sold', { what: 'the position closing', maxSteps: 20_000 });
    });

    it('private-v2-partial-sell-not-fot-safe: a V2 take-profit partial sell is sent privately as swapExactTokensForETH', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { PARTIAL_SELL_TARGETS: '2x:25' } });
        const c = await privateV2Sell(sc, 'pump');
        expect(c.trigger).toBe('exit.partial.submitted');

        // closes-finding: AUD-EXIT-006
        fixedBug(ctx, 'AUD-EXIT-006', {
            claim: 'private-v2-partial-sell-not-fot-safe',
            correct: { submitted: FOT_SAFE, relayBody: FOT_SAFE },
            actual: { submitted: c.submittedCall, relayBody: c.relayBodyCall },
        });
        await stepUntilTrue(() => opLogged('exit.partial.executed'), { what: 'the partial sell confirming', maxSteps: 20_000 });
    });

    it('v3-taxed-token-has-no-path: a V3 token whose round trip reports a 5 percent sell tax passes the safety bank and is bought', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        const { node } = sc;
        node.setRead(sc.checker, 'checkV3(address,address,address,uint256,uint24)', ({ args }) => {
            if (String(args[2]).toLowerCase() !== sc.token.toLowerCase() || Number(args[4]) !== sc.feeTier)
                return revertWith(CHECKER_V3.encodeErrorResult('RoundtripResultV3', [0n, 0n, 0]));
            return revertWith(CHECKER_V3.encodeErrorResult('RoundtripResultV3', [0n, 500n, 7]));
        });
        // The setup's fact: the tax is under the chain's maximum, so only a V3-specific rule refuses it.
        expect(Number(process.env.ETH_MAX_SELL_TAX_BPS)).toBeGreaterThan(500);
        await listen(sc);
        await sc.fireNewPool();
        await stepFor(20_000);
        const bought = node.submitted.length > 0;
        if (bought) {
            node.mine({ include: [must(node.submitted[0], 'node.submitted[0]').hash] });
            await waitAntiRugArmed(sc);
        }

        // closes-finding: AUD-EXIT-006
        fixedBug(ctx, 'AUD-EXIT-006', {
            claim: 'v3-taxed-token-has-no-path',
            correct: { taxedV3TokenBought: false },
            actual: { taxedV3TokenBought: bought },
        });
        // Counterpart of the old pin (the V3 buy row was written): no buy row; the refusal is logged and alerted.
        expect(buyRow(sc)).toBeUndefined();
        expect(opEntries('buy.skip.v3-taxed-token')).toEqual([expect.objectContaining({ reason: 'v3-taxed-token', buyTaxBps: 0, sellTaxBps: 500 })]);
        expect(recordedAlerts().some((a) => a.message.includes('v3-taxed-token'))).toBe(true);
    });

    // Plain case (plan 24-16 Task 3, plan check round 3): the public fallback's V2 sell, decoded from
    // its signed calldata with the V2 router interface. The relay answers every bundle call 503, so
    // both routine private attempts fail at once and the stop-loss exit goes to the public fallback.
    // Correct: the supporting call. RED under the named mutation "the fallback encodes plain
    // swapExactTokensForETH" (24-16 SUMMARY).
    it(
        'public-fallback-v2-sell-fot-safe: a V2 stop-loss exit whose private attempts fail sells on the public fallback with the fee-on-transfer-safe call',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { node } = sc;
            await listen(sc);
            const { buy } = await buyAndMine(sc);
            await waitAntiRugArmed(sc);
            const bought = v2AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token);
            installSellPath(sc, { bought });
            for (const method of ['eth_callBundle', 'eth_sendBundle'])
                node.setRelay(method, () => ({ http: { status: 503, body: 'Service Unavailable', statusMessage: 'Service Unavailable' } }));
            const fromSubmit = node.submitted.length;
            await foreignTrade(sc, { sellTokens: (sc.reserves.token * 3n) / 10n });
            const router = getAddress(sc.dex.routerAddress);
            const publicSells = (): string[] =>
                node.submitted
                    .slice(fromSubmit)
                    .filter((x) => x.route === 'public')
                    .map((x) => v2SellFunction(x.raw, router, sc.token))
                    .filter((f): f is string => f !== null);
            const lastBlockAt = await driveSlots(sc, { until: () => publicSells().length > 0, what: 'the public fallback sell', maxVirtualMs: 120_000 });
            expect(opEntries('exit.fallback.public.submit').map((o) => o.reason)).toEqual(['stop-loss']);
            expect(publicSells()).toEqual([FOT_SAFE]);
            await driveSlots(sc, { until: () => buyRow(sc)?.status === 'sold', what: 'the position closing', maxVirtualMs: 120_000, lastBlockAt });
        },
    );
});
