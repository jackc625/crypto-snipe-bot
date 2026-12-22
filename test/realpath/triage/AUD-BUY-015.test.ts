// test/realpath/triage/AUD-BUY-015.test.ts
// Phase 23 plan 23-05 Task 3 (AUDIT-02): AUD-BUY-015, the V3 minimum-liquidity check only proves
// the quoter did not revert. src/bot.ts checkMinLiquidity quotes 0.001 native and then the full
// threshold (ETH: 0.5) through QuoterV2 quoteExactInputSingle, ignores both answers, and returns
// true when neither reverted. It is the only depth gate on a V3 snipe.
//
// Proven here, the gate half: a real V3 launch on a THIN pool goes through the real listener and
// the real gate. The pool holds 0.001 ETH against 200 tokens, the same price as the scenario's
// ordinary pool (5 ETH : 1 000 000 tokens), built by scaling the scenario's own reserves before
// the launch, so the quoter, the swap, the launch's Mint and the pool's token balance all answer
// for the same thin pool; its liquidity() read is set to match. The read table answers the
// threshold-size quote with a real-shaped (uint256, uint160, uint32, uint256): about 199.6 tokens,
// worth about 0.001 ETH at the pool price, far below the 0.5 ETH threshold. The gate passes and
// the bot buys (claim thin-pool-passes-min-liquidity-gate).
//
// Not proven here, and flagged for the Phase 25 fork run (AC-16): that the real QuoterV2 answers
// a threshold-size exact-input quote on a thin pool without reverting (the finding: it reverts
// only when nothing fills). That is the deployed quoter's behavior on a real pool, which the
// simulated node does not execute.
//
// The fork half ran in plan 24-04 (UFV-07, verdict agrees): QuoterV2 answered a 0.5 ETH exact-input
// quote without reverting on a fork-built pool holding 0.01 WETH in range.
//
// Fixed by plan 24-11 Task 6 (OD-30, D-14; UFV-07, D-49): the one V3 liquidity gate (v3LiquidityGate)
// measures the WETH the pool can pay a seller of the token: quoteExactOutputSingle(token -> WETH,
// amount = <PREFIX>_MIN_LIQUIDITY, no price limit), which reverts when the pool cannot pay it, then
// quoteExactInputSingle of the returned token input, which must deliver at least the threshold; a
// pool below it is skipped with reason liquidity-v3-depth and the measured depth logged. The claim
// is a fixedBug call (correct unchanged); a plain case shows a Telegram V3 alpha drop for the same
// thin pool skipped by the same measure.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it, expect } from 'vitest';
import { Interface, getAddress, parseEther } from 'ethers';
import { encodeResult } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { botAlphaDropHandlers, deliverTelegramMessage } from '../harness/telegram.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { must } from '../../helpers/must.ts';

const V3_QUOTER = new Interface([
    'function quoteExactInputSingle(tuple(address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
    'function quoteExactOutputSingle(tuple(address tokenIn, address tokenOut, uint256 amount, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountIn, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
]);
const QUOTE_SELECTOR = must(V3_QUOTER.getFunction('quoteExactInputSingle'), "V3_QUOTER.getFunction('quoteExactInputSingle')").selector;
const QUOTE_OUT_SELECTOR = must(V3_QUOTER.getFunction('quoteExactOutputSingle'), "V3_QUOTER.getFunction('quoteExactOutputSingle')").selector;
const ZERO = '0x0000000000000000000000000000000000000000';

/** The scenario's pool made thin (0.001 ETH : 200 tokens, the ordinary pool's price) before the launch. */
function thinPool(sc: Scenario): bigint {
    const price = sc.reserves.token / sc.reserves.weth;
    sc.reserves.weth = parseEther('0.001');
    sc.reserves.token = sc.reserves.weth * price;
    expect(sc.reserves.token).toBe(parseEther('200'));
    sc.node.setRead(sc.pair, 'liquidity()', encodeResult(['uint128'], [isqrt(sc.reserves.weth * sc.reserves.token)]));
    return price;
}

function msgLogged(msg: string): boolean {
    return recordedLogs().some((l) => l.msg === msg);
}

function opLogged(op: string): boolean {
    return recordedLogs().some((l) => l.obj?.op === op);
}

function isqrt(n: bigint): bigint {
    if (n < 2n) return n;
    let x = n;
    let y = (x + 1n) / 2n;
    while (y < x) {
        x = y;
        y = (x + n / x) / 2n;
    }
    return x;
}

async function listen(sc: Scenario): Promise<void> {
    await sc.graph.bot.startDexListener(sc.ctx, sc.dex);
    await stepUntilTrue(
        () =>
            sc.node.subscriptions.some(
                (s) => s.kind === 'logs' && String((s.filter as { address?: string }).address).toLowerCase() === sc.dex.factoryAddress.toLowerCase(),
            ),
        { what: 'the listener subscribing to the V3 factory' },
    );
}

describe('AUD-BUY-015: the V3 minimum-liquidity gate only proves the quoter did not revert', () => {
    it('thin-pool-passes-min-liquidity-gate: a pool with 0.001 ETH of depth against a 0.5 ETH threshold passes the gate and the bot buys', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        const { node, dex } = sc;
        const threshold = parseEther(sc.ctx.chain.minLiquidityThreshold);
        expect(threshold).toBe(parseEther('0.5'));

        // The thin pool: the scenario's reserves scaled down at the same price, before the launch.
        thinPool(sc);

        await listen(sc);
        const launch = await sc.fireNewPool();
        await stepUntilTrue(() => msgLogged('V3 pool below min liquidity threshold, skipping') || msgLogged('All V3 safety checks passed, buying'), {
            what: 'the V3 gates deciding',
            maxSteps: 20_000,
        });
        const refused = msgLogged('V3 pool below min liquidity threshold, skipping');

        // closes-finding: AUD-BUY-015
        fixedBug(ctx, 'AUD-BUY-015', {
            claim: 'thin-pool-passes-min-liquidity-gate',
            correct: { thinPoolRefused: true },
            actual: { thinPoolRefused: refused },
        });

        // Counterparts (old -> new, plan 24-11 Task 6, D-14): "the gate's two exact-input WETH -> token
        // quotes (0.001 native, then the threshold) both answered, no below-threshold line, the buy
        // submitted, mined and armed" -> the gate's exact-output quote asked the pool to pay the
        // threshold (0.5 ETH) in WETH to a token seller and was refused (the pool holds 0.001 ETH);
        // no exact-input buy-direction quote at the threshold; the skip line carries reason
        // liquidity-v3-depth with measured depth 0 and the threshold; nothing submitted, no trades row.
        const outQuotes = node.callLog
            .filter((c) => c.method === 'eth_call' && c.to === dex.quoterAddress.toLowerCase() && c.selector === QUOTE_OUT_SELECTOR)
            .map(
                (c) =>
                    V3_QUOTER.decodeFunctionData('quoteExactOutputSingle', must(c.data, 'c.data'))[0] as unknown as {
                        tokenIn: string;
                        tokenOut: string;
                        amount: bigint;
                        fee: bigint;
                    },
            );
        expect(outQuotes.map((q) => [getAddress(q.tokenIn), getAddress(q.tokenOut), q.amount, Number(q.fee)])).toEqual([
            [getAddress(sc.token), getAddress(sc.weth), threshold, sc.feeTier],
        ]);
        const inQuotes = node.callLog
            .filter((c) => c.method === 'eth_call' && c.to === dex.quoterAddress.toLowerCase() && c.selector === QUOTE_SELECTOR)
            .map((c) => V3_QUOTER.decodeFunctionData('quoteExactInputSingle', must(c.data, 'c.data'))[0] as unknown as { tokenIn: string; amountIn: bigint });
        expect(inQuotes.filter((q) => getAddress(q.tokenIn) === getAddress(sc.weth) && q.amountIn === threshold)).toHaveLength(0);
        const skip = recordedLogs().filter((l) => l.msg === 'V3 pool below min liquidity threshold, skipping');
        expect(skip.map((l) => ({ reason: l.obj?.reason, measured: l.obj?.measured, threshold: l.obj?.threshold }))).toEqual([
            { reason: 'liquidity-v3-depth', measured: '0', threshold: sc.ctx.chain.minLiquidityThreshold },
        ]);
        expect(opLogged('buy.skip.liquidity-v3-depth')).toBe(true);
        await stepFor(12_000);
        expect(node.submitted).toHaveLength(0);
        expect(sc.graph.db.prepare('SELECT 1 FROM trades').get()).toBeUndefined();
        expect(launch.block).toBe(node.head);
    });

    it('a Telegram V3 alpha drop for the same thin pool is skipped by the same depth measure (alpha.v3.liquidity-low, reason liquidity-v3-depth)', async () => {
        const sc = await createScenario({
            chain: 'eth',
            dexType: 'v3',
            overrides: { TELEGRAM_ALLOW_MODE: 'sender', TELEGRAM_ALLOWED_SENDERS: '111222333', TELEGRAM_ALLOWED_CHANNELS: '' },
        });
        const { node, dex } = sc;
        thinPool(sc);
        // The pool was launched blocks ago; no DEX listener runs, so the bot learns of it only from Telegram.
        await sc.fireNewPool();
        for (let i = 0; i < 3; i++) node.mine({});
        for (const d of sc.ctx.chain.dexes) {
            if (d.dexType === 'v2') node.setRead(d.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [ZERO]));
        }
        node.setRead(dex.factoryAddress, 'getPool(address,address,uint24)', ({ args }) =>
            encodeResult(['address'], [Number(args[2]) === sc.feeTier && String(args[0]).toLowerCase() === sc.token.toLowerCase() ? sc.pair : ZERO]),
        );
        await sc.graph.telegramListener.startTelegramListener([sc.ctx], { alphaDropHandlers: botAlphaDropHandlers(sc.graph) });
        await stepUntil(deliverTelegramMessage({ text: `alpha ${sc.token}`, senderId: '111222333', chatId: '-1009876543210' }));
        await stepFor(20_000);

        const low = recordedLogs().filter((l) => l.obj?.op === 'alpha.v3.liquidity-low');
        expect(low.map((l) => ({ reason: l.obj?.reason, measured: l.obj?.measured }))).toEqual([{ reason: 'liquidity-v3-depth', measured: '0' }]);
        expect(opLogged('buy.skip.liquidity-v3-depth')).toBe(true);
        expect(msgLogged('New V3 pool detected')).toBe(false);
        expect(node.submitted).toHaveLength(0);
    });
});
