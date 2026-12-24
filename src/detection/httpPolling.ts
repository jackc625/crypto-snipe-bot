import { ethers, Contract } from 'ethers';
import { chunkRanges, getLogsChunked } from '../infra/logRange.ts';
import { FACTORY_ABI, V3_FACTORY_ABI } from '../infra/abis.ts';
import { chainPoller, isChainStopped, registerChainPoller, type ChainPollerHandle } from '../chain/chainStop.ts';
import { type DexConfig, type DexConfigV2, type DexConfigV3, type ChainContext, isDexV3 } from '../chain/index.ts';
import { contain } from '../infra/escalate.ts';
import { dexAlertQuietly } from './dexAlert.ts';
import { handleNewPairForChain } from '../execution/snipeV2.ts';
import { handleNewV3PoolForChain } from '../execution/snipeV3.ts';
import { clear, every, type TimerHandle } from '../infra/timers.ts';

// ---------------------------------------------------------------------------
// HTTP polling fallback for chains without WebSocket
// ---------------------------------------------------------------------------

/** The bound of a poller's set of evaluated pairs or pools (D-16: de-duplicated by pair, bounded). */
const FACTORY_EVALUATED_CAP = 10_000;

/** A bounded set of lowercase keys; adding past the cap drops the key added longest ago. */
function boundedKeySet(cap: number): { has(key: string): boolean; add(key: string): void } {
    const keys = new Set<string>();
    return {
        has: (key) => keys.has(key),
        add: (key) => {
            keys.delete(key);
            keys.add(key);
            while (keys.size > cap) keys.delete(keys.values().next().value as string);
        },
    };
}

/** Plan 28-11 (QUAL-01): an event's topic; an ABI without the event throws by name (was getEvent(name)!.topicHash). */
export function eventTopic(iface: ethers.Interface, eventName: string): string {
    const fragment = iface.getEvent(eventName);
    if (fragment === null) throw new Error(`the ABI has no ${eventName} event`);
    return fragment.topicHash;
}

/**
 * Plan 24-11 Task 8 (AUD-BUY-019, OD-33, D-16): the factory logs of the rescan range behind the head,
 * [head - <PREFIX>_FACTORY_RESCAN_BLOCKS, lastBlock], read with the shared chunked eth_getLogs helper
 * (C11, chunk = the chain's anti-rug backfill cap). Factory events are still acted on at the head
 * (the poll's own lastBlock+1..head read); this re-reads the blocks already behind it, so a log the
 * head read never returned (a replaced block, a skipped poll, a start one block late) is still seen.
 */
async function rescanFactoryLogs(
    ctx: ChainContext,
    factoryAddress: string,
    abi: readonly string[],
    eventName: 'PairCreated' | 'PoolCreated',
    currentBlock: number,
    lastBlock: number,
    floor = 0,
): Promise<Array<{ args: ReadonlyArray<unknown>; blockNumber: number }>> {
    const rescan = ctx.chain.factoryRescanBlocks;
    if (!Number.isSafeInteger(rescan) || rescan <= 0) return [];
    // Plan 24-18 Task 2 (D-46): a poller started again after a dashboard Stop never rescans below its
    // start (floor), so a launch made while the chain was stopped is not bought late.
    const from = Math.max(0, currentBlock - rescan, floor);
    if (lastBlock < from) return [];
    const iface = new ethers.Interface(abi);
    const topic = eventTopic(iface, eventName);
    const logs = await getLogsChunked(ctx.httpProvider, { address: factoryAddress, topics: [topic] }, from, lastBlock, ctx.chain.antiRug.backfillCapBlocks);
    const out: Array<{ args: ReadonlyArray<unknown>; blockNumber: number }> = [];
    for (const log of logs) {
        const parsed = iface.parseLog(log);
        if (parsed) out.push({ args: parsed.args, blockNumber: log.blockNumber });
    }
    return out;
}

/**
 * Start the HTTP poller of a DEX on a chain without a WebSocket URL. Plan 24-18 Task 2 (AUD-BUY-011,
 * OD-29, D-46): one poller per chain:dex, registered with src/chainStop.ts; the dashboard Stop stops it
 * (its interval is cleared) and the next Start starts the same poller again, so a second Start never
 * adds a second poller (was: a setInterval whose handle was discarded, so Stop could not stop it and
 * each Start stacked one more).
 */
export async function startHttpPollingListener(ctx: ChainContext, dex: DexConfig): Promise<void> {
    let poller = chainPoller(ctx.chain.name, dex.name);
    if (!poller) {
        poller = createHttpPoller(ctx, dex);
        registerChainPoller(ctx.chain.name, dex.name, poller);
    }
    await poller.start();
}

function dispatchFactoryEvent(
    ctx: ChainContext,
    dex: DexConfig,
    v3: boolean,
    evaluated: ReturnType<typeof boundedKeySet>,
    args: ReadonlyArray<unknown>,
    blockNumber: number,
    from: 'head' | 'rescan',
): void {
    if (v3) {
        const pool = String(args[4]);
        const poolKey = pool.toLowerCase();
        if (evaluated.has(poolKey)) return;
        evaluated.add(poolKey);
        const feeTier = Number(args[2]); // fee is the 3rd arg
        if (from === 'rescan') ctx.log.info({ op: 'dex.rescan.found', dex: dex.name, pool, feeTier }, 'Factory rescan found a pool the head read missed');
        // AUD-BUY-005 (D-01): un-awaited dispatch, contained per pool.
        contain(
            handleNewV3PoolForChain(ctx, dex as DexConfigV3, String(args[0]), String(args[1]), feeTier, pool, blockNumber),
            ctx,
            'dex.v3.pool-handler-failed',
            `V3 POOL HANDLER FAILED for pool ${pool} on ${dex.name}: the pool was skipped, polling continues`,
            { dex: dex.name, pool, feeTier },
        );
        return;
    }
    const pair = String(args[2]);
    const pairKey = pair.toLowerCase();
    if (evaluated.has(pairKey)) return;
    evaluated.add(pairKey);
    if (from === 'rescan') ctx.log.info({ op: 'dex.rescan.found', dex: dex.name, pair }, 'Factory rescan found a pair the head read missed');
    // AUD-BUY-005 (D-01): un-awaited dispatch, contained per pair.
    contain(
        handleNewPairForChain(ctx, dex as DexConfigV2, String(args[0]), String(args[1]), pair),
        ctx,
        'dex.v2.pair-handler-failed',
        `V2 PAIR HANDLER FAILED for pair ${pair} on ${dex.name}: the pair was skipped, polling continues`,
        { dex: dex.name, pair },
    );
}

function reportHeadGapTooLarge(ctx: ChainContext, dex: DexConfig, before: number, currentBlock: number, missed: number): void {
    ctx.log.error(
        {
            dex: dex.name,
            fromBlock: before + 1,
            toBlock: currentBlock,
            missed,
            maxBackfillBlocks: ctx.chain.antiRug.maxBackfillBlocks,
            op: 'dex.poll.gap-too-large',
        },
        'HTTP poll catch-up skipped: the gap is longer than the backfill bound',
    );
    dexAlertQuietly(
        ctx,
        `*[DEX GAP]* ${dex.name} on ${ctx.chain.name} missed ${missed} blocks (${before + 1}-${currentBlock}) while the RPC was unreachable; launches in that window were not replayed`,
    );
}

/**
 * The HTTP poller of one DEX (V2 PairCreated or V3 PoolCreated).
 *
 * Plan 24-10 Task 6 (AUD-BUY-004, OD-28, D-13, TH-BUY-10): a tick is skipped while the previous one
 * still runs (lastBlock advances only after its loop, so an overlapping tick read the same range and
 * dispatched the same event again), and a pair or pool is dispatched once per tick.
 * Plan 24-11 Task 8 (AUD-BUY-019, OD-33, D-16): each tick acts on the head range and also rescans the
 * last <PREFIX>_FACTORY_RESCAN_BLOCKS blocks; a pair or pool is evaluated once ever (bounded set).
 * Plan 24-18 Task 2 (AUD-BUY-011, D-46): stop() clears the interval; a tick that was running when the
 * poller was stopped (or stopped and started again) dispatches nothing and leaves lastBlock alone (its
 * generation is over). A start after a stop reads from the head at that start, and its rescan never
 * reaches below it: a launch made while the chain was stopped is not bought after Start (the WebSocket
 * listener's resume replays nothing either). The set of evaluated pairs is kept across a stop.
 * Plan 24-19 Task 6 (AUD-BUY-036, D-41, D-52): the head range [lastBlock + 1, head] is read with the
 * shared chunked eth_getLogs helper (chunk = the chain's anti-rug backfill cap, the provider's
 * log-range limit), each chunk's launches dispatched and lastBlock advanced per chunk, so after an
 * RPC outage the poller catches up in provider-sized requests and a failed chunk resumes from the last
 * finished one (was: one queryFilter over the whole range, refused on every tick once the gap was
 * wider than the provider limit). A gap above maxBackfillBlocks is not read, as the WebSocket
 * listener's reconnect backfill does not (24-07): a launch older than that bound is not bought late;
 * the operator is told ([DEX GAP]) and the poller resumes at the head.
 */
function createHttpPoller(ctx: ChainContext, dex: DexConfig): ChainPollerHandle {
    const v3 = isDexV3(dex);
    const eventName = v3 ? 'PoolCreated' : 'PairCreated';
    const abi = v3 ? V3_FACTORY_ABI : FACTORY_ABI;
    const factory = new Contract(dex.factoryAddress, abi, ctx.httpProvider);
    const evaluated = boundedKeySet(FACTORY_EVALUATED_CAP);
    let timer: TimerHandle | null = null;
    let starting: Promise<void> | null = null;
    let generation = 0;
    let startedBefore = false;
    let lastBlock = 0;
    let rescanFloor = 0;
    let polling = false;

    const dispatch = (args: ReadonlyArray<unknown>, blockNumber: number, from: 'head' | 'rescan'): void => {
        dispatchFactoryEvent(ctx, dex, v3, evaluated, args, blockNumber, from);
    };

    const tick = async (gen: number): Promise<void> => {
        if (polling) {
            ctx.log.debug(
                { op: 'dex.poll.skip-in-flight', dex: dex.name },
                v3 ? 'V3 HTTP poll tick skipped: the previous tick is still running' : 'HTTP poll tick skipped: the previous tick is still running',
            );
            return;
        }
        // D-46: a stopped chain's poller has no interval; this holds if a tick still fires. Plan 24-28 Task 4 (AUD-API-028,
        // D-259): the stopped set is read from the saved stops on first use, and that read can fail; the tick is then
        // skipped (fail closed, logged), never left to reject the un-awaited tick.
        let stoppedNow: boolean;
        try {
            stoppedNow = isChainStopped(ctx.chain.name);
        } catch (err) {
            ctx.log.error(
                { err, op: 'dex.poll.stop-read-failed', chain: ctx.chain.name, dex: dex.name },
                'HTTP poll tick skipped: the saved chain stops could not be read',
            );
            return;
        }
        if (stoppedNow) {
            ctx.log.info(
                { op: 'buy.skip.chain-stopped', chain: ctx.chain.name, dex: dex.name, source: 'http-poller' },
                'HTTP poll tick skipped: the chain is stopped from the dashboard',
            );
            return;
        }
        polling = true;
        try {
            const currentBlock = await ctx.httpProvider.getBlockNumber();
            if (gen !== generation || currentBlock <= lastBlock) return;

            // Plan 24-19 Task 6 (AUD-BUY-036): the head range in provider-sized chunks, lastBlock advanced per chunk.
            const before = lastBlock;
            const missed = currentBlock - before;
            if (missed > ctx.chain.antiRug.maxBackfillBlocks) {
                reportHeadGapTooLarge(ctx, dex, before, currentBlock, missed);
                lastBlock = currentBlock;
                return;
            }
            const topic = eventTopic(factory.interface, eventName);
            const cap = ctx.chain.antiRug.backfillCapBlocks;
            for (const [from, to] of chunkRanges(before + 1, currentBlock, cap)) {
                const logs = await getLogsChunked(ctx.httpProvider, { address: dex.factoryAddress, topics: [topic] }, from, to, cap);
                // Stopped (or stopped and started again) while this tick read: it dispatches nothing.
                if (gen !== generation) return;
                for (const log of logs) {
                    const parsed = factory.interface.parseLog(log);
                    if (parsed) dispatch(parsed.args, log.blockNumber, 'head');
                }
                lastBlock = to;
            }
            const rescanned = await rescanFactoryLogs(ctx, dex.factoryAddress, abi, eventName, currentBlock, before, rescanFloor);
            if (gen !== generation) return;
            for (const parsed of rescanned) dispatch(parsed.args, parsed.blockNumber, 'rescan');
        } catch (err) {
            ctx.log.error({ err, dex: dex.name }, v3 ? 'V3 HTTP polling error' : 'HTTP polling error');
        } finally {
            polling = false;
        }
    };

    const begin = async (): Promise<void> => {
        const head = await ctx.httpProvider.getBlockNumber();
        // A Stop pressed while the head was read: the poller stays stopped.
        if (isChainStopped(ctx.chain.name)) {
            ctx.log.info(
                { op: 'dex.http-poller.start-skipped', dex: dex.name, chain: ctx.chain.name },
                'HTTP poller not started: the chain was stopped from the dashboard while it started',
            );
            return;
        }
        generation += 1;
        const gen = generation;
        lastBlock = head;
        if (startedBefore) rescanFloor = head + 1;
        startedBefore = true;
        timer = every('dex.http-poll', 2000, () => void tick(gen)); // poll every 2 seconds
        ctx.log.info(
            { dex: dex.name, factory: dex.factoryAddress, startBlock: head },
            v3 ? 'Listening for V3 PoolCreated events via HTTP polling' : 'Listening for PairCreated events via HTTP polling',
        );
    };

    return {
        start: (): Promise<void> => {
            if (timer !== null) {
                ctx.log.info({ op: 'dex.http-poller.already-running', dex: dex.name, chain: ctx.chain.name }, 'HTTP poller already running, not started again');
                return Promise.resolve();
            }
            if (starting) return starting;
            starting = begin().finally(() => {
                starting = null;
            });
            return starting;
        },
        stop: (): void => {
            if (timer === null) return;
            clear(timer);
            timer = null;
            generation += 1;
            ctx.log.info(
                { op: 'dex.http-poller.stopped', dex: dex.name, chain: ctx.chain.name },
                'HTTP poller stopped: the chain was stopped from the dashboard',
            );
        },
    };
}
