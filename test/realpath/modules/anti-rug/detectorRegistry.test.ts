// test/realpath/modules/anti-rug/detectorRegistry.test.ts
// Phase 28 plan 28-21 (TEST-06, D-07, D-08): the anti-rug position registry and its block subscription
// (src/anti-rug/detector.ts registerAntiRugPosition and startChainAntiRugListener, src/anti-rug/registry.ts
// getRegisteredPositions and unregisterAntiRugPosition, src/anti-rug/backfill.ts getLogsForBackfill) on the real path:
// the held position of a real snipe, more positions written through the bot's own statements (insertTrade, the real
// snapshotLpBaseline over reads the fake chain answers), the real WebSocket subscription on the fake node and the
// real dispatch of a real liquidity pull. Rewritten from test/unit/anti-rug/detectorRegistry.test.ts, which faked
// the providers, the LP baseline and the database and replaced the evaluator through _setEvaluateRugSignalsForTesting.
//
// Observed: the registry's entries, the logs subscription the node holds (its addresses and topics), the confirm
// gates the real evaluator schedules per position, the eth_getLogs requests and their result, log lines and alerts.
// Merged (28-PRUNE-LIST.md): the routing case into the same-pair dispatch case, the V2, V3 and union topic cases into
// the address-union case.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, Wallet, ZeroAddress, ethers, getAddress } from 'ethers';
import { encodeResult, labelAddress, type CallLogEntry } from '../../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { heldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { pullLiquidity } from '../../triage/fixtures/AUD-EXIT-014-rug.ts';
import { must } from '../../../helpers/must.ts';

// A real snipe plus the cold import of the bot graph.
const HELD_TIMEOUT_MS = 90_000;

const PAIR_EVENTS = new Interface(['event Transfer(address indexed from, address indexed to, uint256 value)']);
const ACTOR = new Wallet(ethers.id('realpath.28-21.detectorRegistry.actor'));

async function lpBaseline(): Promise<typeof import('../../../../src/anti-rug/lpBaseline.ts')> {
    return import('../../../../src/anti-rug/lpBaseline.ts');
}
async function events(): Promise<typeof import('../../../../src/anti-rug/events.ts')> {
    return import('../../../../src/anti-rug/events.ts');
}

type Dex = Scenario['ctx']['chain']['dexes'][number];

/**
 * Another open position of the chain, written by the bot's own statements: a buy row and the LP baseline the real
 * snapshot reads from `pool` on the fake chain. Returns its trade id.
 */
async function writtenPosition(sc: Scenario, dex: Dex, token: string, pool: string, feeTier: number | null): Promise<number> {
    const tradeId = Number(
        sc.graph.dbModule.insertTrade.run({
            token: token.toLowerCase(),
            chain: sc.chain,
            action: 'buy',
            txHash: `0x${token.slice(2, 10).padEnd(64, '5')}`,
            block: null,
            timestamp: Math.floor(Date.now() / 1000) - 60,
            amountIn: '10000000000000000',
            amountOut: null,
            gasCost: null,
            priceAtAction: null,
            status: 'pending',
            poolType: dex.dexType,
            feeTier,
            dexName: dex.name,
        }).lastInsertRowid,
    );
    const { snapshotLpBaseline } = await lpBaseline();
    await stepUntil(snapshotLpBaseline(sc.ctx, dex, tradeId, pool, feeTier));
    return tradeId;
}

/** A V2 pair the fake chain answers at healthy reserves and LP supply. */
function servePair(sc: Scenario, pair: string): void {
    sc.node.setRead(pair, 'getReserves()', encodeResult(['uint112', 'uint112', 'uint32'], [10n ** 21n, 10n ** 24n, 1_700_000_000]));
    sc.node.setRead(pair, 'totalSupply()', encodeResult(['uint256'], [10n ** 22n]));
}

interface RugFilter {
    addresses: string[];
    topics: string[];
}

/** The V2 Burn topic, the one the anti-rug logs subscription alone carries (src/anti-rug/events.ts). */
const RUG_SUBSCRIPTION_TOPIC = ethers.id('Burn(address,uint256,uint256,address)');

/**
 * The anti-rug logs subscription the node holds (the one whose topics carry the V2 Burn topic), if any, with its
 * distinct addresses. The bot lists a pair once per position on it (src/anti-rug/subscription.ts maps the registered
 * positions), so two positions on one pair send that address twice; an address filter matches either way.
 */
function rugSubscription(sc: Scenario): RugFilter | undefined {
    const subs = sc.node.subscriptions
        .filter((s) => s.kind === 'logs')
        .map((s) => s.filter as { address?: string | string[]; topics?: Array<string | string[] | null> })
        .filter((f) => [f.topics?.[0] ?? []].flat().includes(RUG_SUBSCRIPTION_TOPIC));
    const last = subs.at(-1);
    if (!last) return undefined;
    return {
        addresses: [...new Set([last.address ?? []].flat().map((a) => a.toLowerCase()))].sort(),
        topics: [last.topics?.[0] ?? []].flat().filter((t): t is string => typeof t === 'string'),
    };
}

/** Step until the node's anti-rug subscription covers exactly `addresses`. */
async function subscribedExactly(sc: Scenario, addresses: string[]): Promise<RugFilter> {
    const want = JSON.stringify(addresses.map((a) => a.toLowerCase()).sort());
    await stepUntilTrue(() => JSON.stringify(rugSubscription(sc)?.addresses) === want, { what: `the anti-rug subscription for ${want}`, maxSteps: 2_000 });
    const sub = rugSubscription(sc);
    if (!sub) throw new Error('subscribedExactly: no subscription');
    return sub;
}

/** A foreign transaction mined with one LP Transfer log on `address`; returns its block. */
async function mineTransferLog(sc: Scenario, address: string): Promise<number> {
    const { node } = sc;
    node.setBalance(ACTOR.address, ethers.parseEther('1'));
    const raw = await ACTOR.signTransaction({
        chainId: node.chainId,
        nonce: node.minedCount(ACTOR.address),
        to: labelAddress('28-21.detectorRegistry.sink'),
        value: 0n,
        gasLimit: 100_000n,
        type: 2,
        maxFeePerGas: 200_000_000_000n,
        maxPriorityFeePerGas: 2_000_000_000n,
    });
    const hash = node.addForeignTransaction(raw);
    const ev = PAIR_EVENTS.encodeEventLog('Transfer', [ACTOR.address, ZeroAddress, 1_000n]);
    return node.mine({ include: [hash], logs: [{ address, topics: ev.topics, data: ev.data, transactionHash: hash }] });
}

function getLogsRequests(sc: Scenario, fromCall: number): CallLogEntry[] {
    return sc.node.callLog.slice(fromCall).filter((c) => c.method === 'eth_getLogs');
}

function requestedRange(c: CallLogEntry): [number, number] {
    const f = must((c.params as Array<{ fromBlock: string; toBlock: string } | undefined>)[0], 'the eth_getLogs filter');
    return [Number(f.fromBlock), Number(f.toBlock)];
}

describe('anti-rug registry and subscription on the real path', () => {
    it(
        'a held position is registered with its stored baseline; a registration with no LP baseline logs and alerts and registers nothing',
        { timeout: HELD_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const pos = await heldPosition(sc);
            const { loadLpBaseline } = await lpBaseline();

            const positions = sc.graph.registry.getRegisteredPositions('eth');
            expect(positions).toHaveLength(1);
            const first = must(positions[0], 'the registered position');
            expect(first).toMatchObject({
                ref: { kind: 'trade', tradeId: pos.tradeId },
                tradeId: pos.tradeId,
                baselineSource: 'stored',
                pairOrPoolAddress: sc.pair.toLowerCase(),
                poolType: 'v2',
            });
            expect(first.baseline).toEqual(loadLpBaseline(pos.tradeId));
            expect(first.baseline.poolType).toBe('v2');

            const missing = pos.tradeId + 1_000;
            expect(loadLpBaseline(missing)).toBeNull();
            const otherToken = labelAddress('28-21.detectorRegistry.no-baseline-token');
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            await stepUntil(
                sc.graph.detector.registerAntiRugPosition(
                    sc.ctx,
                    sc.dex,
                    otherToken,
                    labelAddress('28-21.detectorRegistry.no-baseline-pair'),
                    { kind: 'trade', tradeId: missing },
                    null,
                ),
            );

            expect(sc.graph.registry.getRegisteredPositions('eth')).toHaveLength(1);
            expect(opEntries('antirug.register.no-baseline', fromLog)).toEqual([expect.objectContaining({ tradeId: missing, chain: 'eth' })]);
            expect(
                recordedAlerts()
                    .slice(fromAlert)
                    .map((a) => a.message),
            ).toEqual([expect.stringContaining(`*[ANTI-RUG NOT ARMED]* eth — token ${otherToken.toLowerCase()}`)]);
        },
    );

    it(
        'unregistering a position by its trade removes it and its address; unregistering an unknown trade changes nothing',
        { timeout: HELD_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const pos = await heldPosition(sc);
            expect(sc.graph.registry.getRegisteredPositions('eth')).toHaveLength(1);

            sc.graph.registry.unregisterAntiRugPosition('eth', { kind: 'trade', tradeId: pos.tradeId });
            expect(sc.graph.registry.getRegisteredPositions('eth')).toEqual([]);

            expect(() => {
                sc.graph.registry.unregisterAntiRugPosition('eth', { kind: 'trade', tradeId: pos.tradeId + 999 });
            }).not.toThrow();
            expect(sc.graph.registry.getRegisteredPositions('eth')).toEqual([]);
        },
    );

    it(
        'one liquidity pull on a pair evaluates every position registered on it and none on another pair; a log on an address nobody holds reaches none',
        { timeout: HELD_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const pos = await heldPosition(sc);
            // Only the anti-rug path acts on the pull: the routine exit poll of the held token is stopped.
            sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
            const secondOnPair = await writtenPosition(sc, sc.dex, labelAddress('28-21.detectorRegistry.token-a2'), sc.pair, null);
            await stepUntil(
                sc.graph.detector.registerAntiRugPosition(
                    sc.ctx,
                    sc.dex,
                    labelAddress('28-21.detectorRegistry.token-a2'),
                    sc.pair,
                    { kind: 'trade', tradeId: secondOnPair },
                    null,
                ),
            );
            const pairB = labelAddress('28-21.detectorRegistry.pair-b');
            servePair(sc, pairB);
            const onPairB = await writtenPosition(sc, sc.dex, labelAddress('28-21.detectorRegistry.token-b'), pairB, null);
            await stepUntil(
                sc.graph.detector.registerAntiRugPosition(
                    sc.ctx,
                    sc.dex,
                    labelAddress('28-21.detectorRegistry.token-b'),
                    pairB,
                    { kind: 'trade', tradeId: onPairB },
                    null,
                ),
            );
            expect(
                sc.graph.registry
                    .getRegisteredPositions('eth')
                    .map((p) => p.tradeId)
                    .sort(),
            ).toEqual([pos.tradeId, secondOnPair, onPairB].sort());
            await subscribedExactly(sc, [sc.pair, pairB]);

            const fromLog = recordedLogs().length;
            const fromCall = sc.node.callLog.length;
            await pullLiquidity(sc, { removeBps: 9_500n });
            await stepUntilTrue(() => opEntries('antirug.confirm-gate.scheduled', fromLog).length >= 2, {
                what: 'both positions on the pair scheduling a confirm gate',
                maxSteps: 2_000,
            });
            await stepFor(1_000);

            expect(
                opEntries('antirug.confirm-gate.scheduled', fromLog)
                    .map((o) => o.tradeId)
                    .sort(),
            ).toEqual([pos.tradeId, secondOnPair].sort());
            expect(sc.node.callLog.slice(fromCall).filter((c) => c.method === 'eth_call' && c.to === pairB.toLowerCase())).toEqual([]);

            // A log on an address no position holds: the subscription does not carry it and nothing is evaluated.
            const unrelated = labelAddress('28-21.detectorRegistry.unrelated');
            const fromLog2 = recordedLogs().length;
            const fromCall2 = sc.node.callLog.length;
            await mineTransferLog(sc, unrelated);
            await stepFor(5_000);
            expect(
                recordedLogs()
                    .slice(fromLog2)
                    .filter((l) =>
                        JSON.stringify(l.obj ?? {})
                            .toLowerCase()
                            .includes(unrelated.toLowerCase()),
                    ),
            ).toEqual([]);
            expect(sc.node.callLog.slice(fromCall2).filter((c) => c.method === 'eth_call' && c.to === unrelated.toLowerCase())).toEqual([]);
            expect(opLogged('antirug.confirm-gate.scheduled', fromLog2)).toBe(false);
        },
    );

    it(
        'the logs subscription is the lower-cased union of every registered pair and pool with all four rug topics, for V2 only, V2 and V3, and V3 only',
        { timeout: HELD_TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const pos = await heldPosition(sc);
            const { PAIR_BURN_TOPIC, PAIR_TRANSFER_TOPIC, POOL_BURN_TOPIC, POOL_COLLECT_TOPIC } = await events();
            const all = [PAIR_BURN_TOPIC, PAIR_TRANSFER_TOPIC, POOL_BURN_TOPIC, POOL_COLLECT_TOPIC].sort();

            // V2 only.
            const v2Only = await subscribedExactly(sc, [sc.pair]);
            expect([...v2Only.topics].sort()).toEqual(all);

            // V2 and V3: a V3 position on a pool given in mixed case.
            const v3Dex = sc.ctx.chain.dexes.find((d) => d.dexType === 'v3');
            if (!v3Dex) throw new Error('the eth chain has a V3 DEX');
            const pool = getAddress(labelAddress('28-21.detectorRegistry.pool'));
            expect(pool).not.toBe(pool.toLowerCase());
            sc.node.setRead(pool, 'liquidity()', encodeResult(['uint128'], [10n ** 20n]));
            sc.node.setRead(
                pool,
                'slot0()',
                encodeResult(['uint160', 'int24', 'uint16', 'uint16', 'uint16', 'uint8', 'bool'], [2n ** 96n, 0, 0, 1, 1, 0, true]),
            );
            const v3Token = labelAddress('28-21.detectorRegistry.token-v3');
            const v3Trade = await writtenPosition(sc, v3Dex, v3Token, pool, 3000);
            await stepUntil(sc.graph.detector.registerAntiRugPosition(sc.ctx, v3Dex, v3Token, pool, { kind: 'trade', tradeId: v3Trade }, 3000));
            const both = await subscribedExactly(sc, [sc.pair, pool]);
            expect(both.addresses).toEqual([sc.pair.toLowerCase(), pool.toLowerCase()].sort());
            expect([...both.topics].sort()).toEqual(all);

            // V3 only, once the V2 position is unregistered and the subscription refreshed.
            sc.graph.registry.unregisterAntiRugPosition('eth', { kind: 'trade', tradeId: pos.tradeId });
            await stepUntil(sc.graph.detector.startChainAntiRugListener(sc.ctx));
            const v3Only = await subscribedExactly(sc, [pool]);
            expect([...v3Only.topics].sort()).toEqual(all);
        },
    );

    it(
        'getLogsForBackfill reads [from, from+50] at a cap of 10 in six ascending eth_getLogs chunks and returns the logs in block order',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            expect(sc.ctx.chain.antiRug.backfillCapBlocks).toBe(10);
            const { PAIR_TRANSFER_TOPIC } = await events();
            const from = sc.node.head + 1;
            const logBlocks: number[] = [];
            for (let i = 0; i <= 50; i++) {
                if (i === 0 || i === 25 || i === 50) logBlocks.push(await mineTransferLog(sc, sc.pair));
                else sc.node.mine({ include: [] });
            }
            expect(sc.node.head).toBe(from + 50);
            const fromCall = sc.node.callLog.length;

            const logs = await stepUntil(sc.graph.detector.getLogsForBackfill(sc.ctx, from, from + 50, [sc.pair], [[PAIR_TRANSFER_TOPIC]]));

            expect(getLogsRequests(sc, fromCall).map(requestedRange)).toEqual([
                [from, from + 9],
                [from + 10, from + 19],
                [from + 20, from + 29],
                [from + 30, from + 39],
                [from + 40, from + 49],
                [from + 50, from + 50],
            ]);
            expect(logs.map((l) => l.blockNumber)).toEqual(logBlocks);
            expect(logBlocks).toEqual([from, from + 25, from + 50]);
        },
    );

    it('getLogsForBackfill reads a range shorter than its cap in one eth_getLogs for the given addresses', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { ETH_ANTIRUG_BACKFILL_CAP_BLOCKS: '50' } });
        expect(sc.ctx.chain.antiRug.backfillCapBlocks).toBe(50);
        const { PAIR_TRANSFER_TOPIC } = await events();
        const from = sc.node.head + 1;
        const block = await mineTransferLog(sc, sc.pair);
        for (let i = 0; i < 10; i++) sc.node.mine({ include: [] });
        const fromCall = sc.node.callLog.length;

        const logs = await stepUntil(sc.graph.detector.getLogsForBackfill(sc.ctx, from, from + 10, [sc.pair], [[PAIR_TRANSFER_TOPIC]]));

        const requests = getLogsRequests(sc, fromCall);
        expect(requests.map(requestedRange)).toEqual([[from, from + 10]]);
        const filter = must((must(requests[0], 'the eth_getLogs request').params as Array<{ address: string | string[] } | undefined>)[0], 'its filter');
        expect([filter.address].flat().map((a) => a.toLowerCase())).toEqual([sc.pair.toLowerCase()]);
        expect(logs.map((l) => l.blockNumber)).toEqual([block]);
    });

    it('a getLogsForBackfill chunk the node refuses rejects the whole read, and no later chunk is requested', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { PAIR_TRANSFER_TOPIC } = await events();
        const from = sc.node.head + 1;
        for (let i = 0; i <= 50; i++) sc.node.mine({ include: [] });
        const fromCall = sc.node.callLog.length;
        // The second chunk's request fails (the node refuses it as a rate-limited provider does).
        const fault = sc.node.failNext('eth_getLogs', {
            after: () => getLogsRequests(sc, fromCall).length >= 2,
            error: { code: -32005, message: 'rate limit exceeded' },
        });

        await expect(stepUntil(sc.graph.detector.getLogsForBackfill(sc.ctx, from, from + 50, [sc.pair], [[PAIR_TRANSFER_TOPIC]]))).rejects.toThrow(
            /rate limit exceeded/,
        );

        expect(fault.fired).toBe(1);
        expect(getLogsRequests(sc, fromCall).map(requestedRange)).toEqual([
            [from, from + 9],
            [from + 10, from + 19],
        ]);
    });
});
