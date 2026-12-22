// test/realpath/contractResult.test.ts
// Plan 28-08 Task 2 (OD-20, AC-10, AC-11, D-05, D-06, NAC-4): a contract answer outside its declared type is a
// failed read. On the real path (the bot's own V2/V3 handlers and executeFullSell on the fake chain), with raw
// answers written by hand (encodeResult would encode a valid value):
//   (a) buy: the V3 buy quote's sqrtPriceX96After over uint160 refuses the buy with nothing signed, one
//       contract-read.bad-result log line (chain, address, function) and one alert;
//   (b) sell: a held V3 position whose sell-floor quote is over range signs nothing and takes the not-sent path;
//       a second bad poll adds no alert; a good answer lets the sell complete; a bad answer after that alerts again;
//   (c) a candidate's pair reserves over range: the buy is refused and logged, no alert (D-06);
//   (d) a token answering its optional maxWallet probes with an empty answer: no log, no alert, bought as today.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256, getAddress, id, toBeHex } from 'ethers';
import { encodeResult } from './harness/chain.ts';
import { recordedAlerts, recordedLogs } from './harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, v3AmountOut, type Scenario } from './harness/world.ts';
import { driveChain, heldPosition } from './triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { buyRow, opEntries, opLogged } from './triage/fixtures/AUD-EXIT-002-position.ts';

const OP = 'contract-read.bad-result';
const QUOTE_IN = 'quoteExactInputSingle((address,address,uint256,uint24,uint160))';

/** One 32-byte ABI word, without 0x. */
function word(v: bigint): string {
    return toBeHex(v, 32).slice(2);
}

/** A QuoterV2 answer whose sqrtPriceX96After is one past the largest uint160. */
function overRangeQuote(amountOut: bigint): string {
    return '0x' + word(amountOut) + word(1n << 160n) + word(1n) + word(80_000n);
}

/** The V3 quoter on the scenario reserves; a raw over-range answer for the direction `bad` names. */
function quoter(sc: Scenario<'v3'>, bad: (dir: 'buy' | 'sell') => boolean): void {
    const fee = sc.feeTier ?? 3000;
    sc.node.setRead(sc.dex.quoterAddress, QUOTE_IN, ({ args }) => {
        const params = Array.from(args[0] as ArrayLike<unknown>);
        const tokenIn = String(params[0]);
        const amountIn = params[2];
        if (typeof amountIn !== 'bigint') throw new Error('quoter: amountIn is not a bigint');
        const buy = tokenIn.toLowerCase() === sc.weth.toLowerCase();
        const out = buy ? v3AmountOut(amountIn, sc.reserves.weth, sc.reserves.token, fee) : v3AmountOut(amountIn, sc.reserves.token, sc.reserves.weth, fee);
        if (bad(buy ? 'buy' : 'sell')) return overRangeQuote(out);
        return encodeResult(['uint256', 'uint160', 'uint32', 'uint256'], [out, 1n << 96n, 1, 80_000n]);
    });
}

/** The alerts of the bad-answer report sent at or after `from`. */
function readAlerts(from: number): string[] {
    return recordedAlerts()
        .slice(from)
        .map((a) => a.message)
        .filter((m) => m.includes(OP));
}

function topicAddress(topics: readonly string[], i: number): string {
    const t = topics[i];
    if (t === undefined) throw new Error(`topicAddress: no topic ${String(i)}`);
    return getAddress('0x' + t.slice(26));
}

/** Mine the V3 launch; the returned function starts the bot's V3 handler on its PoolCreated, as the listener does. */
async function launchV3(sc: Scenario<'v3'>): Promise<() => Promise<string>> {
    const l = await sc.fireNewPool();
    const topics = l.poolCreated.topics;
    const fee = Number(BigInt(topics[3] ?? '0x0'));
    return () => sc.graph.bot.handleNewV3PoolForChain(sc.ctx, sc.dex, topicAddress(topics, 1), topicAddress(topics, 2), fee, sc.pair, l.block);
}

/** Mine the V2 launch; the returned function starts the bot's V2 handler on its PairCreated, as the listener does. */
async function launchV2(sc: Scenario<'v2'>): Promise<() => Promise<string>> {
    const l = await sc.fireNewPair();
    return () => sc.graph.bot.handleNewPairForChain(sc.ctx, sc.dex, topicAddress(l.log.topics, 1), topicAddress(l.log.topics, 2), sc.pair);
}

async function v3World(): Promise<Scenario<'v3'>> {
    return createScenario<'v3'>({ chain: 'eth', dexType: 'v3' });
}

/** The real executeFullSell of the position (stop-loss); `result()` is its answer once settled. */
function startSell(sc: Scenario, tradeId: number): { done: () => boolean; result: () => boolean | 'threw' } {
    let settled = false;
    let value: boolean | 'threw' = 'threw';
    sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, sc.feeTier, 'stop-loss', { kind: 'trade', tradeId }, 'contract result stop-loss').then(
        (v) => {
            settled = true;
            value = v;
        },
        () => {
            settled = true;
        },
    );
    return { done: () => settled, result: () => value };
}

describe('a contract answer outside its declared type is a failed read (plan 28-08, OD-20, AC-10, AC-11)', () => {
    it(
        '(a) buy: a V3 buy quote with sqrtPriceX96After over uint160 refuses the buy with nothing signed, logged and alerted once',
        { timeout: 60_000 },
        async () => {
            const sc = await v3World();
            quoter(sc, (dir) => dir === 'buy');
            const handle = await launchV3(sc);
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            expect(await stepUntil(handle(), { maxSteps: 2_000 })).toBe('evaluated');
            expect(sc.node.submitted).toHaveLength(0);
            expect(opEntries('buy.skip.no-floor', fromLog)).toEqual([expect.objectContaining({ route: 'v3' })]);
            expect(opEntries(OP, fromLog)).toEqual([
                expect.objectContaining({ chain: sc.ctx.chain.name, address: sc.dex.quoterAddress, fn: 'quoteExactInputSingle', role: 'shared' }),
            ]);
            const sent = readAlerts(fromAlert);
            expect(sent).toHaveLength(1);
            expect(sent[0]).toContain(sc.dex.quoterAddress);
            expect(sent[0]).toContain('quoteExactInputSingle');
        },
    );

    it(
        '(b) sell: an over-range sell-floor quote signs nothing and takes the not-sent path; a second bad poll adds no alert; a good answer sells; a bad answer after that alerts again',
        { timeout: 180_000 },
        async () => {
            const sc = await v3World();
            const pos = await heldPosition(sc);
            sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
            sc.node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));
            let bad = true;
            quoter(sc, (dir) => dir === 'sell' && bad);
            const fromAlert = recordedAlerts().length;
            const fromSubmit = sc.node.submitted.length;

            // Poll 1: the floor quote is refused, nothing is signed.
            const fromLog1 = recordedLogs().length;
            const poll1 = startSell(sc, pos.tradeId);
            await stepUntilTrue(poll1.done, { what: 'the first exit poll ending', maxSteps: 20_000 });
            expect(poll1.result()).toBe(false);
            expect(sc.node.submitted.length).toBe(fromSubmit);
            expect(opLogged('exit.sell-quote.failed', fromLog1)).toBe(true);
            expect(opEntries(OP, fromLog1)[0]).toMatchObject({ chain: sc.ctx.chain.name, address: sc.dex.quoterAddress, fn: 'quoteExactInputSingle' });
            expect(readAlerts(fromAlert)).toHaveLength(1);

            // Poll 2: refused again and logged again, no second alert.
            const fromLog2 = recordedLogs().length;
            const poll2 = startSell(sc, pos.tradeId);
            await stepUntilTrue(poll2.done, { what: 'the second exit poll ending', maxSteps: 20_000 });
            expect(poll2.result()).toBe(false);
            expect(sc.node.submitted.length).toBe(fromSubmit);
            expect(opLogged(OP, fromLog2)).toBe(true);
            expect(readAlerts(fromAlert)).toHaveLength(1);

            // A good answer: the sell completes (the check never blocks an exit, NAC-4).
            bad = false;
            const sale = startSell(sc, pos.tradeId);
            await driveChain(sc, { mode: 'land', until: sale.done, what: 'the V3 stop-loss exit selling' });
            expect(sale.result()).toBe(true);
            expect(buyRow(sc)?.status).toBe('sold');
            expect(readAlerts(fromAlert)).toHaveLength(1);

            // Bad again after a good answer: alerted again (D-05).
            bad = true;
            const fromAlert2 = recordedAlerts().length;
            const position = { dex: sc.dex, tokenAddress: sc.token, feeTier: sc.feeTier, ref: { kind: 'trade' as const, tradeId: pos.tradeId } };
            expect(await stepUntil(sc.graph.exitEngine.sellQuoteForFloor(sc.ctx, position, pos.bought), { maxSteps: 2_000 })).toBeNull();
            await stepFor(100);
            expect(readAlerts(fromAlert2)).toHaveLength(1);
        },
    );

    it("(c) a candidate's pair reserves over range: the buy is refused and logged, not alerted (D-06)", { timeout: 60_000 }, async () => {
        const sc = await createScenario<'v2'>({ chain: 'eth', dexType: 'v2' });
        // reserve0 all ones (over uint112), reserve1 and the timestamp in range.
        sc.node.setRead(sc.pair, 'getReserves()', '0x' + 'f'.repeat(64) + word(sc.reserves.weth) + word(1n));
        const fromLog = recordedLogs().length;
        const fromAlert = recordedAlerts().length;
        const handle = await launchV2(sc);
        expect(await stepUntil(handle(), { maxSteps: 2_000 })).toBe('evaluated');
        expect(sc.node.submitted).toHaveLength(0);
        expect(opEntries(OP, fromLog)).toEqual(
            expect.arrayContaining([expect.objectContaining({ chain: sc.ctx.chain.name, address: sc.pair, fn: 'getReserves', role: 'candidate' })]),
        );
        expect(readAlerts(fromAlert)).toEqual([]);
    });

    it('(d) a token whose optional maxWallet probes answer empty: no log, no alert, bought as today (D-06)', { timeout: 120_000 }, async () => {
        const sc = await v3World();
        for (const sig of ['maxWalletAmount()', 'maxWallet()', 'maxTxAmount()', 'maxTransactionAmount()']) sc.node.setRead(sc.token, sig, '0x');
        const fromLog = recordedLogs().length;
        const fromAlert = recordedAlerts().length;
        const handled = (await launchV3(sc))();
        await stepUntilTrue(() => sc.node.submitted.some((s) => s.route === 'bundle'), { what: 'the buy bundle reaching the relay', maxSteps: 20_000 });
        const buy = sc.node.submitted.find((s) => s.route === 'bundle');
        if (buy === undefined) throw new Error('no buy bundle');
        await stepFor(12_000);
        sc.node.mine({ include: [buy.hash] });
        expect(await stepUntil(handled, { maxSteps: 20_000 })).toBe('evaluated');
        expect(buyRow(sc)?.status).toBe('pending');
        // The probe was read and answered empty.
        const maxWallet = id('maxWallet()').slice(0, 10);
        expect(sc.node.callLog.some((c) => c.method === 'eth_call' && c.to === sc.token.toLowerCase() && c.selector === maxWallet)).toBe(true);
        expect(opEntries(OP, fromLog)).toEqual([]);
        expect(readAlerts(fromAlert)).toEqual([]);
    });
});
