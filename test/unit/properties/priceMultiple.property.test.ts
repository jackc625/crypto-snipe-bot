// test/unit/properties/priceMultiple.property.test.ts
// Phase 28 plan 28-46 (TEST-08, SPEC R10, AC-29): the exit monitor's price multiple and its partial sells. The multiple
// is the one the real poll (src/exit/pollStrategy.ts) computes, from the baseline poll and a second one, for any two
// quotes, any probe size and any token decimals; the partial sells of any targets the parser accepts, over any run of
// prices, never add up to more than the position (src/exit/strategyMath.ts).
//
// The poll runs on the real eth chain context, its provider a real JsonRpcProvider on a loopback node that answers the
// router's quotes; its log is a real pino logger the test reads the multiple from. The position's place in the exit
// queue is taken by the test, so the queue's own duplicate check refuses the stop-loss a falling price queues: nothing
// is ever sold.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AbiCoder } from 'ethers';
import * as fc from 'fast-check';
import pino from 'pino';
import { buildChainRegistry, createChainContext, type ChainContext } from '../../../src/chain/index.ts';
import { parsePartialSellTargets } from '../../../src/config/envNumber.ts';
import { pollExitStrategy } from '../../../src/exit/pollStrategy.ts';
import { VolatilityTracker, calculatePartialSellAmount, getUnfilledTiers, type ExitStateData } from '../../../src/exit/strategyMath.ts';
import { releasePositionQueue, tryEnqueuePosition } from '../../../src/infra/concurrency/exitManager.ts';
import { startLoopbackRpc, type LoopbackRpc } from '../../helpers/loopbackRpc.ts';
import { must } from '../../helpers/must.ts';
import { propertyParams } from './seed.ts';

const MAX_UINT256 = (1n << 256n) - 1n;
const TOKEN = '0x000000000000000000000000000000000000abcd';
const DEX = {
    dexType: 'v2' as const,
    name: 'uniswap-v2',
    factoryAddress: '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f',
    routerAddress: '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D',
};

interface PollLine {
    priceMultiple?: string;
    detail?: string;
}

let node: LoopbackRpc;
let ctx: ChainContext;
let quote = 0n;
let lines: PollLine[] = [];

beforeAll(async () => {
    node = await startLoopbackRpc((call) =>
        call.method === 'eth_call'
            ? { result: AbiCoder.defaultAbiCoder().encode(['uint256[]'], [[1n, quote]]) }
            : { error: { code: -32601, message: `unexpected method ${call.method}` } },
    );
    const base = createChainContext({ ...must(buildChainRegistry().get('eth'), 'the eth chain config'), wsRpcUrl: null });
    const log = pino({ level: 'debug' }, { write: (line: string) => void lines.push(JSON.parse(line) as PollLine) });
    ctx = { ...base, httpProvider: node.provider(1), log };
    expect(tryEnqueuePosition(ctx.chain.name, TOKEN)).toBe(true);
});

afterAll(async () => {
    releasePositionQueue(ctx.chain.name, TOKEN);
    await node.close();
});

/** The multiples the polls computed, as they logged them: on the poll's own line, or in the stop-loss it triggered. */
function loggedMultiples(): number[] {
    return lines.flatMap((l) => {
        const text = l.priceMultiple ?? /at (\S+)x \(/.exec(l.detail ?? '')?.[1];
        return text === undefined ? [] : [Number(text)];
    });
}

describe("the exit monitor's price multiple and partial sells", () => {
    it('the multiple is a finite number, never NaN, from the smallest price to the largest', { timeout: 30_000 }, async () => {
        const amount = fc.bigInt({ min: 0n, max: MAX_UINT256 });
        let position = 0;
        await fc.assert(
            fc.property(amount, amount, fc.bigInt({ min: 1n, max: MAX_UINT256 }), fc.integer({ min: 0, max: 255 }), async (entry, current, probe, decimals) => {
                position += 1;
                lines = [];
                // Known by its buy intent, so its state stays in memory (no database row).
                const state: ExitStateData = {
                    tradeId: 0,
                    ref: { kind: 'intent', intentId: position },
                    entryPrice: null,
                    highWaterMark: null,
                    trailingActivated: false,
                    completedTierIndices: new Set(),
                    originalTokenAmount: probe,
                    urgencyStartTs: Date.now(),
                    volatilityTracker: new VolatilityTracker(),
                    probeAmountRaw: probe,
                    tokenDecimals: decimals,
                };
                for (quote of [entry, current]) await pollExitStrategy(ctx, DEX, TOKEN, null, 1n, state);
                const multiples = loggedMultiples();
                // A baseline is a price above 0; from then on every poll with a price has a multiple.
                expect(multiples.length > 0).toBe(state.entryPrice !== null);
                expect(multiples.filter((m) => !Number.isFinite(m) || m < 0)).toEqual([]);
            }),
            {
                ...propertyParams(),
                // The limits on every run: no price at first, a price that falls to 0, the smallest and the largest price.
                examples: [
                    [0n, 1n, 1n, 18],
                    [1n, 0n, 1n, 18],
                    [1n, MAX_UINT256, MAX_UINT256, 0],
                    [MAX_UINT256, 1n, 1n, 18],
                ],
            },
        );
    });

    it('the tiers chosen are the reached ones not yet sold, and the partial sells never total more than the position', async () => {
        const targets = fc
            .array(fc.tuple(fc.integer({ min: 101, max: 100_000 }), fc.integer({ min: 1, max: 99 })), { minLength: 1, maxLength: 6 })
            .filter((tiers) => tiers.reduce((sum, [, percent]) => sum + percent, 0) < 100)
            .map((tiers) => tiers.map(([hundredths, percent]) => `${hundredths / 100}x:${percent}`).join(','));
        const multiples = fc.array(fc.double({ min: 0, max: 2_000, noNaN: true }), { minLength: 1, maxLength: 10 });
        await fc.assert(
            fc.property(targets, fc.bigInt({ min: 0n, max: MAX_UINT256 }), multiples, (text, held, prices) => {
                const tiers = parsePartialSellTargets(text);
                const done = new Set<number>();
                let sold = 0n;
                for (const multiple of prices) {
                    const chosen = getUnfilledTiers(tiers, done, multiple);
                    const reached = tiers.flatMap((tier, index) => (tier.multiple <= multiple && !done.has(index) ? [index] : []));
                    expect(chosen.map((c) => c.index)).toEqual(reached);
                    const amount = calculatePartialSellAmount(held, chosen);
                    expect(amount >= 0n).toBe(true);
                    sold += amount;
                    for (const { index } of chosen) done.add(index);
                }
                expect(sold <= held).toBe(true);
            }),
            propertyParams(),
        );
    });
});
