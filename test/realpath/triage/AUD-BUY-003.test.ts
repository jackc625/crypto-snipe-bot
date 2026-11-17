// test/realpath/triage/AUD-BUY-003.test.ts
// Phase 23 plan 23-05 Task 2 (AUDIT-02, RC-02): AUD-BUY-003, the snipe buy's minimum output fails
// open. When the quote read fails, src/bot.ts catches it, keeps minOut = 0n and still sends the
// swap: V2 handleNewPairForChain (getAmountsOut, then swapExactETHForTokens(amountOutMin = minOut))
// and V3 handleNewV3PoolForChain (QuoterV2 quoteExactInputSingle, then SwapRouter02
// multicall(deadline, [exactInputSingle(amountOutMinimum = minOut)])). One root cause, two sites,
// one test each (D-10, AC-11).
//
// Each test drives the real snipe from a real PairCreated or PoolCreated through the real
// listener, detection and safety bank. The quote read for the snipe amount fails with a real node
// answer, and keeps failing for the whole decision window (every matching call from the moment the
// bot logged that every safety check passed until the window closes, review CR-07): a one-shot
// fault let a fix that retries the read once read "looks fixed" while a quote that fails twice
// still sent an unbounded swap. The fault names the method's selector and its target, and is armed
// only after the bot logged that every safety check passed, so it cannot hit a safety-bank or
// liquidity read (the V3 liquidity gate calls the same quoter); it is closed before the buy is
// mined, so the exit monitor's own quotes are answered. The submitted transaction is decoded with
// real ethers (Transaction.from and the router ABI).
//
// What is measured: whether a swap was sent without a real output floor. The floor is judged
// against the router's own answer for the snipe amount at the pool's reserves of the moment
// (v2AmountOut / v3AmountOut on the scenario's reserves, which nothing moves before the buy), less
// the configured 5 percent slippage (src/config.ts hard-codes slippagePercent 5; the bot's own
// formula keeps at least 95 percent of the quote): amountOutMin >= quote * 95 / 100. Correct is
// that no swap below that floor was sent: either the snipe is skipped (fail closed, like the
// deliberate public leg, src/bot.ts buy.fallback.quote-failed) or it is sent with that floor. Both
// fixes read as "looks fixed" (D-08). "Any floor above zero" is not enough (review WR-13): a dust
// floor (minOut 1), a floor from the wrong decimals or from a stale quote accepts almost any output
// and reads as the bug. The decoded amountOutMin is asserted right after the marker.
//
// Not proven here: the fractional-slippage RangeError path (BigInt() of a fractional percent
// thrown into the same catch). It is latent today because slippagePercent is hard-coded 5
// (src/config.ts), so no configuration reaches it; recorded as in the finding.
//
// Plan 24-11 Task 4 (RED first, committed before AUD-BUY-003's first fix commit, AC-14; OD-15, D-09,
// D-27): the deliberate buy's two legs are sibling sites of the same root cause, each its own claim,
// driven by calling the real executeDeliberateBuy directly on a live V2 pair:
//   deliberate-private-leg-minout-zero  the private leg's quote fails: it is sent as a private bundle
//                                       with amountOutMin 0 (IN-03's "defaulting to 0");
//   deliberate-public-leg-zero-quote    the private leg does not land, and the public getAmountsOut
//                                       answers [amountIn, 0]: computePublicMinOut(0, pct) is 0 and
//                                       the public swap is sent with amountOutMin 0.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it, expect } from 'vitest';
import { Interface, Transaction, getAddress, parseEther } from 'ethers';
import { encodeResult } from '../harness/chain';
import { recordedAlerts, recordedLogs } from '../harness/capture';
import { fixedBug } from '../harness/fixedBug';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepFor, stepUntilTrue, v2AmountOut, v3AmountOut, type Scenario } from '../harness/world';

const V2_ROUTER = new Interface([
    'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
    'function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable',
]);
const V3_ROUTER = new Interface([
    'function exactInputSingle(tuple(address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
    'function multicall(uint256 deadline, bytes[] data) payable returns (bytes[] results)',
]);
const V2_QUOTE = new Interface(['function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[] amounts)']);
const V2_QUOTE_SELECTOR = V2_QUOTE.getFunction('getAmountsOut')!.selector;
const V3_QUOTER = new Interface([
    'function quoteExactInputSingle(tuple(address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
]);
const V3_QUOTE_SELECTOR = V3_QUOTER.getFunction('quoteExactInputSingle')!.selector;

/** The floor a swap of `quote` must keep: the quote less the configured 5 percent slippage. */
function quoteFloor(quote: bigint): bigint {
    return (quote * 95n) / 100n;
}

function opLogged(op: string): boolean {
    return recordedLogs().some((l) => l.obj?.op === op);
}

function msgLogged(msg: string): boolean {
    return recordedLogs().some((l) => l.msg === msg);
}

async function listen(sc: Scenario): Promise<void> {
    await sc.graph.bot.startDexListener(sc.ctx, sc.dex, sc.registry);
    await stepUntilTrue(
        () => sc.node.subscriptions.some((s) => s.kind === 'logs' && String((s.filter as { address?: string }).address).toLowerCase() === sc.dex.factoryAddress.toLowerCase()),
        { what: 'the listener subscribing to the factory' },
    );
}

/** Let the buy finish (mined, recorded, armed) so the handler is done before teardown. */
async function mineAndArm(sc: Scenario, hash: string, block: number): Promise<void> {
    await stepFor(12_000);
    expect(sc.node.mine({ include: [hash] })).toBe(block);
    await stepUntilTrue(() => sc.graph.db.prepare('SELECT 1 FROM trades').get() !== undefined, { what: 'the trades row for the buy', maxSteps: 20_000 });
    const cursor = (): number | undefined => (sc.graph.db.prepare('SELECT last_seen_block AS b FROM chain_state WHERE chain = ?').get(sc.chain) as { b: number } | undefined)?.b;
    await stepUntilTrue(
        () => opLogged('exit.monitor.started') && sc.node.subscriptions.some((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(sc.pair.toLowerCase())) && cursor() === sc.node.head,
        { what: 'the position being armed' },
    );
}

/**
 * The decision window: how long the bot is given, after the quote fault first fired, to submit (it
 * takes well under a second of fake time). The quote read keeps failing for all of it.
 */
const SUBMIT_WINDOW_MS = 5_000;

describe('AUD-BUY-003: the snipe buy minOut fails open when the quote fails (RC-02)', () => {
    it('v2-quote-failure-sends-zero-amount-out-min: a failed getAmountsOut leaves minOut 0 and the V2 swap is still sent with amountOutMin 0', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node, dex } = sc;
        await listen(sc);
        // geth's answer from a load-balanced node that has not seen the launch block yet, on every
        // matching read during the decision window.
        let decisionWindow = true;
        const quote = node.failNext('eth_call', {
            selector: 'getAmountsOut(uint256,address[])',
            to: dex.routerAddress,
            after: () => decisionWindow && msgLogged('All safety checks passed, buying'),
            times: 1_000,
            error: { code: -32000, message: 'header not found' },
        });
        const launch = await sc.fireNewPair();
        await stepUntilTrue(() => quote.fired >= 1, { what: 'the snipe-size getAmountsOut read failing' });
        await stepFor(SUBMIT_WINDOW_MS);
        decisionWindow = false;

        // Setup facts: the failed read was the snipe-size quote on [WETH, token].
        const failed = node.callLog.filter((c) => c.method === 'eth_call' && c.to === dex.routerAddress.toLowerCase() && c.selector === V2_QUOTE_SELECTOR).at(-1)!;
        const quoted = V2_QUOTE.decodeFunctionData('getAmountsOut', failed.data!);
        expect(quoted[0]).toBe(parseEther(sc.ctx.chain.snipeAmount));
        expect((quoted[1] as string[]).map((a) => getAddress(a))).toEqual([getAddress(sc.weth), getAddress(sc.token)]);

        const sent = node.submitted.filter((s) => s.tx.to?.toLowerCase() === dex.routerAddress.toLowerCase());
        const decoded = sent.map((s) => {
            const tx = Transaction.from(s.raw);
            const call = V2_ROUTER.parseTransaction({ data: tx.data, value: tx.value })!;
            expect(call.name).toBe('swapExactETHForTokens');
            return { amountOutMin: call.args[0] as bigint, value: tx.value, hash: s.hash };
        });
        // The router's own answer for the snipe at the reserves of the moment (nothing moved them).
        const v2Quote = v2AmountOut(parseEther(sc.ctx.chain.snipeAmount), sc.reserves.weth, sc.reserves.token);
        // closes-finding: AUD-BUY-003
        fixedBug(ctx, 'AUD-BUY-003', {
            claim: 'v2-quote-failure-sends-zero-amount-out-min',
            correct: { swapSentBelowQuoteFloor: false },
            actual: { swapSentBelowQuoteFloor: decoded.some((d) => d.amountOutMin < quoteFloor(v2Quote)) },
        });
        // Counterparts (old -> new, plan 24-11 Task 4, D-09): "one decoded swap with amountOutMin 0 and
        // the whole snipe amount as value, 'defaulting to 0' logged, mined and armed" -> no swap at all,
        // one buy.skip.no-floor line (route v2, reason quote-failed), the skip alert, no trades row.
        expect(decoded).toHaveLength(0);
        expect(node.submitted).toHaveLength(0);
        expect(recordedLogs().filter((l) => l.obj?.op === 'buy.skip.no-floor').map((l) => ({ route: l.obj?.route, reason: l.obj?.reason, token: l.obj?.token }))).toEqual([{ route: 'v2', reason: 'quote-failed', token: sc.token }]);
        expect(recordedAlerts().some((a) => String(a.message).includes('*Buy skipped: no price floor* (v2, quote-failed)'))).toBe(true);
        expect(sc.graph.db.prepare('SELECT 1 FROM trades').get()).toBeUndefined();
        expect(launch.block).toBe(node.head);
    });

    it('v3-quote-failure-sends-zero-amount-out-minimum: a failed quoteExactInputSingle leaves minOut 0 and the V3 multicall still carries amountOutMinimum 0', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        const { node, dex } = sc;
        await listen(sc);
        // The quoter reverts with no data, as QuoterV2 does when the swap it simulates fails, on
        // every matching read during the decision window.
        let decisionWindow = true;
        const quote = node.failNext('eth_call', {
            selector: 'quoteExactInputSingle((address,address,uint256,uint24,uint160))',
            to: dex.quoterAddress,
            after: () => decisionWindow && msgLogged('All V3 safety checks passed, buying'),
            times: 1_000,
            error: { code: -32000, message: 'execution reverted' },
        });
        const launch = await sc.fireNewPool();
        await stepUntilTrue(() => quote.fired >= 1, { what: 'the snipe-size quoteExactInputSingle read failing' });
        await stepFor(SUBMIT_WINDOW_MS);
        decisionWindow = false;

        // Setup facts: the failed read was the snipe-size quote of WETH for the token at the pool's fee.
        const failed = node.callLog.filter((c) => c.method === 'eth_call' && c.to === dex.quoterAddress.toLowerCase() && c.selector === V3_QUOTE_SELECTOR).at(-1)!;
        const q = V3_QUOTER.decodeFunctionData('quoteExactInputSingle', failed.data!)[0] as unknown as { tokenIn: string; tokenOut: string; amountIn: bigint; fee: bigint };
        expect([getAddress(q.tokenIn), getAddress(q.tokenOut), q.amountIn, Number(q.fee)]).toEqual([getAddress(sc.weth), getAddress(sc.token), parseEther(sc.ctx.chain.snipeAmount), sc.feeTier]);

        const sent = node.submitted.filter((s) => s.tx.to?.toLowerCase() === dex.swapRouterAddress.toLowerCase());
        const decoded = sent.map((s) => {
            const tx = Transaction.from(s.raw);
            const outer = V3_ROUTER.parseTransaction({ data: tx.data, value: tx.value })!;
            expect(outer.name).toBe('multicall');
            const inner = (outer.args[1] as string[]).map((d) => V3_ROUTER.parseTransaction({ data: d, value: tx.value })!);
            const swap = inner.find((c) => c.name === 'exactInputSingle')!;
            const p = swap.args[0] as unknown as { amountIn: bigint; amountOutMinimum: bigint };
            return { amountOutMin: p.amountOutMinimum, amountIn: p.amountIn, value: tx.value, hash: s.hash };
        });
        // The quoter's own answer for the snipe at the pool's reserves of the moment (nothing moved them).
        const v3Quote = v3AmountOut(parseEther(sc.ctx.chain.snipeAmount), sc.reserves.weth, sc.reserves.token, sc.feeTier!);
        // closes-finding: AUD-BUY-003
        fixedBug(ctx, 'AUD-BUY-003', {
            claim: 'v3-quote-failure-sends-zero-amount-out-minimum',
            correct: { swapSentBelowQuoteFloor: false },
            actual: { swapSentBelowQuoteFloor: decoded.some((d) => d.amountOutMin < quoteFloor(v3Quote)) },
        });
        // Counterparts (old -> new, plan 24-11 Task 4, D-09): "one decoded multicall with
        // amountOutMinimum 0 and the snipe amount, 'defaulting minOut to 0' logged, mined and armed" ->
        // no multicall at all, one buy.skip.no-floor line (route v3, reason quote-failed), the skip
        // alert, no trades row.
        expect(decoded).toHaveLength(0);
        expect(node.submitted).toHaveLength(0);
        expect(recordedLogs().filter((l) => l.obj?.op === 'buy.skip.no-floor').map((l) => ({ route: l.obj?.route, reason: l.obj?.reason, token: l.obj?.token }))).toEqual([{ route: 'v3', reason: 'quote-failed', token: sc.token }]);
        expect(recordedAlerts().some((a) => String(a.message).includes('*Buy skipped: no price floor* (v3, quote-failed)'))).toBe(true);
        expect(sc.graph.db.prepare('SELECT 1 FROM trades').get()).toBeUndefined();
        expect(launch.block).toBe(node.head);
    });

    it('deliberate-private-leg-minout-zero: a deliberate buy whose private-leg quote fails is sent as a private bundle with amountOutMin 0', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node, dex, wallet } = sc;
        // A deliberate buy is made on a live pair; the factory answers getPair for it (record and arm).
        node.setRead(dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
        const amountIn = parseEther(sc.ctx.chain.snipeAmount);
        // The private leg's quote, the first getAmountsOut after the pre-buy balance snapshot, fails.
        const baselineRead = (): boolean => node.callLog.some((c) => c.method === 'eth_call' && c.to === sc.token.toLowerCase() && c.selector === '0x70a08231');
        const quote = node.failNext('eth_call', { selector: 'getAmountsOut(uint256,address[])', to: dex.routerAddress, after: baselineRead, error: { code: -32000, message: 'header not found' } });

        let settled = false;
        let buyError: unknown;
        sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, amountIn, dex).then(
            () => void (settled = true),
            (e: unknown) => {
                buyError = e;
                settled = true;
            },
        );
        await stepUntilTrue(() => node.submitted.length > 0 || settled, { what: 'the private leg sending (or the deliberate buy settling)', maxSteps: 20_000 });
        expect(quote.fired).toBe(1);

        const zeroFloor = node.submitted.filter((s) => {
            const call = V2_ROUTER.parseTransaction({ data: s.tx.data ?? '0x', value: s.tx.value ?? 0n });
            return call !== null && (call.args[0] as bigint) === 0n;
        });
        knownBug(ctx, 'AUD-BUY-003', {
            claim: 'deliberate-private-leg-minout-zero',
            correct: { sentWithZeroFloor: false, anythingBroadcast: false },
            observed: { sentWithZeroFloor: true, anythingBroadcast: true },
            actual: { sentWithZeroFloor: zeroFloor.length > 0, anythingBroadcast: node.submitted.length > 0 },
            expectedPlain: 'When the deliberate buy cannot quote its private leg, it refuses with a clear message and sends nothing.',
            actualPlain: 'When the private-leg quote failed, the deliberate buy still sent its private bundle with a minimum output of 0, accepting any price.',
        });
        // The bug's shape: one private bundle swapExactETHForTokens(0, [WETH, token], wallet, ...).
        expect(node.submitted).toHaveLength(1);
        expect(node.submitted[0].route).toBe('bundle');
        const tx = Transaction.from(node.submitted[0].raw);
        const call = V2_ROUTER.parseTransaction({ data: tx.data, value: tx.value })!;
        expect([call.name, call.args[0], getAddress(tx.from!)]).toEqual(['swapExactETHForTokens', 0n, getAddress(wallet.address)]);
        expect(opLogged('buy.deliberate.quote-failed')).toBe(true);
        // Let the private bundle land and the position be armed, so nothing is cancelled at teardown.
        await stepFor(12_000);
        node.mine({ include: [node.submitted[0].hash] });
        await stepUntilTrue(() => settled, { what: 'the deliberate buy settling', maxSteps: 30_000 });
        expect(buyError).toBeUndefined();
        await stepUntilTrue(
            () => opLogged('exit.monitor.started') && node.subscriptions.some((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(sc.pair.toLowerCase())),
            { what: 'the deliberate position being armed' },
        );
    });

    it('deliberate-public-leg-zero-quote: a deliberate buy whose private leg does not land and whose public quote is [amountIn, 0] sends the public swap with amountOutMin 0', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node, dex } = sc;
        node.setRead(dex.factoryAddress, 'getPair(address,address)', encodeResult(['address'], [sc.pair]));
        const amountIn = parseEther(sc.ctx.chain.snipeAmount);
        const head = node.head;
        // The router quotes at the pool's reserves until the public leg starts; from then on (the pair
        // drained mid-flight) its getAmountsOut answers [amountIn, 0].
        let publicPhase = false;
        node.setRead(dex.routerAddress, 'getAmountsOut(uint256,address[])', ({ args }) => {
            const amt = args[0] as bigint;
            const p = (args[1] as string[]).map((a) => a.toLowerCase());
            if (publicPhase && p[0] === sc.weth.toLowerCase()) return encodeResult(['uint256[]'], [[amt, 0n]]);
            const out = p[0] === sc.weth.toLowerCase() ? v2AmountOut(amt, sc.reserves.weth, sc.reserves.token) : v2AmountOut(amt, sc.reserves.token, sc.reserves.weth);
            return encodeResult(['uint256[]'], [[amt, out]]);
        });

        let settled = false;
        let buyResult: string | null | undefined;
        sc.graph.bot.executeDeliberateBuy(sc.ctx, sc.token, amountIn, dex).then(
            (v) => {
                buyResult = v;
                settled = true;
            },
            () => void (settled = true),
        );
        // Both private attempts are not included at their target blocks.
        await stepUntilTrue(() => node.submitted.length === 1, { what: 'private attempt 0' });
        await stepFor(12_000);
        node.mine({ include: [] });
        await stepUntilTrue(() => node.submitted.length === 2, { what: 'private attempt 1', maxSteps: 20_000 });
        publicPhase = true;
        await stepFor(12_000);
        node.mine({ include: [] });
        expect(node.head).toBe(head + 2);
        const publicSends = (): typeof node.submitted => node.submitted.filter((s) => s.route === 'public');
        await stepUntilTrue(() => publicSends().length > 0 || settled, { what: 'the public leg sending (or the deliberate buy settling)', maxSteps: 40_000 });
        expect(opLogged('buy.private.not-landed')).toBe(true);

        const zeroFloor = publicSends().filter((s) => {
            const call = V2_ROUTER.parseTransaction({ data: s.tx.data ?? '0x', value: s.tx.value ?? 0n });
            return call !== null && (call.args[0] as bigint) === 0n;
        });
        knownBug(ctx, 'AUD-BUY-003', {
            claim: 'deliberate-public-leg-zero-quote',
            correct: { publicSentWithZeroFloor: false, publicBroadcast: false },
            observed: { publicSentWithZeroFloor: true, publicBroadcast: true },
            actual: { publicSentWithZeroFloor: zeroFloor.length > 0, publicBroadcast: publicSends().length > 0 },
            expectedPlain: 'When the public quote of a deliberate buy is 0, no floor can be computed: the public buy is refused with an alert and nothing is broadcast.',
            actualPlain: 'The public getAmountsOut answered 0, computePublicMinOut turned it into a minimum output of 0, and the public swap was broadcast accepting any price.',
        });
        // The bug's shape: the public FoT-safe swap with amountOutMin 0; let it land and settle.
        expect(publicSends()).toHaveLength(1);
        const call = V2_ROUTER.parseTransaction({ data: publicSends()[0].tx.data!, value: publicSends()[0].tx.value })!;
        expect([call.name, call.args[0]]).toEqual(['swapExactETHForTokensSupportingFeeOnTransferTokens', 0n]);
        node.mine({ include: [publicSends()[0].hash] });
        await stepUntilTrue(() => settled, { what: 'the deliberate buy settling', maxSteps: 30_000 });
        expect(buyResult).toBe(publicSends()[0].hash);
        await stepUntilTrue(
            () => opLogged('exit.monitor.started') && node.subscriptions.some((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(sc.pair.toLowerCase())),
            { what: 'the deliberate position being armed' },
        );
    });
});
