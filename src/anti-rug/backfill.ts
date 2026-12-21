import type { Log } from 'ethers';
import type { ChainContext } from '../chain/index.ts';
import { PAIR_BURN_TOPIC, PAIR_TRANSFER_TOPIC, POOL_BURN_TOPIC, POOL_COLLECT_TOPIC } from './events.ts';
// Plan 19-04c — WS lifecycle dependencies (heartbeat + reconnect + backfill
// + HTTP polling fallback + tiered D-VIS-WS-HEALTH alerts).
import { sendCtxAlert } from '../infra/notifier.ts';
import { broadcast } from '../infra/broadcast.ts';
import { chunkRanges, getLogsChunked } from '../infra/logRange.ts';
import { getRegisteredPositions } from './registry.ts';
import { log, alertQuietly } from './detectorLog.ts';
import { type ChainAntiRugState, rugSocket } from './chainState.ts';
import {
    type CheckpointState,
    COVERAGE_OVERLAP_BLOCKS,
    checkpointFor,
    persistedCheckpoint,
    noteBootCheckpoint,
    writeCheckpoint,
    fullyEvaluatedThrough,
} from './checkpoints.ts';
import { closeCompleteRugEvents } from './rugEvents.ts';
import { dispatchEvent } from './dispatch.ts';
import { refreshRugLogSubscription } from './subscription.ts';

/**
 * The live stream's advance (WebSocket path, each healthy heartbeat): the checkpoint moves to the
 * last live block - 1, held below anything not fully evaluated; nothing moves while a gap is open,
 * and a failed backfill is retried instead.
 */
export function advanceCheckpointFromLive(ctx: ChainContext, state: ChainAntiRugState): void {
    const chainName = ctx.chain.name;
    const cp = checkpointFor(chainName);
    if (cp.running) return;
    if (cp.gap) {
        if (cp.failed) {
            void backfillSinceLastSeen(ctx).catch((err: unknown) => {
                log.error(
                    { chain: chainName, err: err instanceof Error ? err.message : String(err), op: 'antirug.backfill.failed' },
                    'Anti-rug backfill retry failed',
                );
            });
        }
        return;
    }
    // Plan 24-24 Task 3 (AUD-ANTIRUG-031, WR-18): the live stream advances the checkpoint only while an
    // acknowledged rug-log subscription on the current connection covers every registered position;
    // otherwise the uncovered blocks are read over HTTP (a backfill), the subscription is retried and
    // one [ANTI-RUG UNPROTECTED] alert is sent per uncovered streak.
    if (!rugLogsCovered(ctx, state)) {
        onRugLogsUncovered(ctx, state);
        return;
    }
    state.alertedUnprotected = false;
    // Plan 24-24 Task 3 (AUD-ANTIRUG-032, WR-19): a new subscription is proven by one overlapping backfill
    // before the next live advance (the blocks between the backfill's HTTP head and the moment the node
    // applied the subscription are read by neither path otherwise).
    if (cp.proof) {
        const owner = state.wsOwner;
        if (getRegisteredPositions(chainName).length === 0) {
            cp.proof = null;
        } else {
            if (cp.proof.mustReach === null) {
                // Wait for a block delivered on the subscription's own connection.
                if (!owner || owner.lastLiveBlock === null || owner.lastLiveGeneration !== owner.generation) return;
                cp.proof.mustReach = owner.lastLiveBlock;
            }
            log.info(
                { chain: chainName, mustReach: cp.proof.mustReach, overlapBlocks: COVERAGE_OVERLAP_BLOCKS, op: 'antirug.coverage.proving' },
                'Anti-rug coverage of the new subscription is proven by one overlapping backfill before the live stream advances',
            );
            void backfillSinceLastSeen(ctx).catch((err: unknown) => {
                log.error(
                    { chain: chainName, err: err instanceof Error ? err.message : String(err), op: 'antirug.backfill.failed' },
                    'Anti-rug coverage-proving backfill failed',
                );
            });
            return;
        }
    }
    const observed = state.wsOwner?.lastLiveBlock ?? null;
    if (observed === null) return;
    const stored = persistedCheckpoint(chainName);
    noteBootCheckpoint(chainName, stored);
    if (stored === null) return;
    const through = fullyEvaluatedThrough(chainName, observed - 1);
    if (through <= stored) return;
    writeCheckpoint(chainName, through);
}

/** Every registered position of the chain is covered by an acknowledged rug-log subscription on the owner's current connection (none registered: covered). */
function rugLogsCovered(ctx: ChainContext, state: ChainAntiRugState): boolean {
    const addresses = getRegisteredPositions(ctx.chain.name).map((p) => p.pairOrPoolAddress.toLowerCase());
    if (addresses.length === 0) return true;
    const owner = state.wsOwner;
    const provider = owner?.current ?? null;
    if (!owner || !provider || owner.reconnecting || !owner.isUp()) return false;
    if (!state.rugSub || state.rugSub.id === null || state.subscribedOn !== provider || !state.activeFilter) return false;
    if (rugSocket(provider)?.destroyed ?? true) return false;
    const covered = new Set(state.activeFilter.address.map((a) => a.toLowerCase()));
    return addresses.every((a) => covered.has(a));
}

/** A heartbeat found the positions uncovered: alert once per streak, read the blocks over HTTP, retry the subscription. */
function onRugLogsUncovered(ctx: ChainContext, state: ChainAntiRugState): void {
    const chainName = ctx.chain.name;
    const positions = getRegisteredPositions(chainName).length;
    if (!state.alertedUnprotected) {
        state.alertedUnprotected = true;
        log.error(
            { chain: chainName, positions, op: 'antirug.listener.unprotected' },
            'Anti-rug rug-log subscription does not cover the positions — reading the blocks over HTTP each heartbeat and retrying the subscription',
        );
        alertQuietly(
            ctx,
            `*[ANTI-RUG UNPROTECTED]* ${chainName} — the live rug-log subscription for ${positions} held position(s) is not acknowledged by the node. Their blocks are read over HTTP on every heartbeat (about 30 s late) and the subscription is retried; check the WebSocket provider.`,
        );
    }
    void backfillSinceLastSeen(ctx).catch((err: unknown) => {
        log.error(
            { chain: chainName, err: err instanceof Error ? err.message : String(err), op: 'antirug.backfill.failed' },
            'Anti-rug HTTP catch-up of the uncovered blocks failed',
        );
    });
    const owner = state.wsOwner;
    if (!owner || state.resubscribing) return;
    state.resubscribing = true;
    void owner
        .serialize(async () => {
            const provider = owner.current;
            if (owner.reconnecting || !provider || owner.destroyed) return;
            await refreshRugLogSubscription(ctx, provider, state);
        })
        .catch((err: unknown) => {
            log.error(
                { chain: chainName, err: err instanceof Error ? err.message : String(err), op: 'antirug.listener.resubscribe-failed' },
                'Anti-rug rug-log re-subscribe threw',
            );
        })
        .finally(() => {
            state.resubscribing = false;
        });
}

/**
 * Replay what the bot missed: every matched log in [checkpoint + 1, head] (see CheckpointState).
 * Called after a reconnect, on each registration (startChainAntiRugListener) and as the retry of a
 * failed backfill. One runs per chain at a time; a request while one runs makes it run once more.
 *
 * D-41 (OD-48, card ANTIRUG-02): exit-if-held after a fresh live re-read. Each replayed log goes
 * through the same rug events as a live log (dispatchEvent): a log of an event already handled is
 * ignored (no second gate, exit or breaker count for one removal), and an unsafe verdict for a still
 * registered (held) position is the evaluator's own fresh read of the live reserves or liquidity,
 * confirmed again at the confirm-blocks gate, and its exit starts through the position's escape
 * (retried while it fails, one breaker count per event). Before, the backfill called the evaluator
 * without the event, logged 'too late' while the evaluator's gate still fired an exit, and counted
 * once per log.
 *
 * FAIL CLOSED (D-BACKFILL): a gap above maxBackfillBlocks is not read; the [GAP DETECTED] alert and
 * broadcast tell the operator, and the checkpoint moves to the head. No prior chain_state row: the
 * checkpoint is seeded with the head (nothing to replay).
 */
export async function backfillSinceLastSeen(ctx: ChainContext): Promise<void> {
    const cp = checkpointFor(ctx.chain.name);
    cp.again = true;
    if (cp.running) return cp.running;
    const run = (async () => {
        try {
            while (cp.again) {
                cp.again = false;
                await runBackfill(ctx, cp);
            }
        } finally {
            cp.running = null;
        }
    })();
    cp.running = run;
    return run;
}

async function runBackfill(ctx: ChainContext, cp: CheckpointState): Promise<void> {
    const chainName = ctx.chain.name;
    // A gap closes only on a connected socket: a backfill that ran while the owner still reconnects
    // leaves the gap open for the backfill its reconnect runs.
    const gapClosed = (): boolean => !(ctx.wsOwner?.reconnecting ?? false);
    const stored = persistedCheckpoint(chainName);
    noteBootCheckpoint(chainName, stored);
    // Plan 24-24 Task 1 (AUD-ANTIRUG-028): a restart resume owes a read from the boot checkpoint, which
    // an earlier registration of this start may have moved past; the stored checkpoint never moves back.
    const resumeFrom = cp.resumeFrom;
    let lastSeen = stored !== null && resumeFrom !== null && resumeFrom < stored ? resumeFrom : stored;
    // Plan 24-24 Task 3 (AUD-ANTIRUG-032, WR-19): with a coverage proof owed, the read overlaps
    // COVERAGE_OVERLAP_BLOCKS below the checkpoint, and a run that reached the proof's block settles it.
    const proof = cp.proof;
    if (proof && lastSeen !== null) lastSeen = Math.max(0, lastSeen - COVERAGE_OVERLAP_BLOCKS);
    let readThrough: number | null = null;
    const done = (): void => {
        if (cp.resumeFrom === resumeFrom) cp.resumeFrom = null;
        if (proof && cp.proof === proof && proof.mustReach !== null && readThrough !== null && readThrough >= proof.mustReach) {
            cp.proof = null;
            log.info(
                { chain: chainName, readThrough, mustReach: proof.mustReach, op: 'antirug.coverage.proven' },
                'Anti-rug coverage of the new subscription proven',
            );
        }
        backfillDone(cp, gapClosed());
    };
    let currentBlock: number;
    try {
        currentBlock = await ctx.httpProvider.getBlockNumber();
    } catch (err) {
        backfillFailed(ctx, cp, lastSeen === null ? null : lastSeen + 1, null, err);
        return;
    }
    readThrough = currentBlock;

    if (lastSeen === null) {
        // No prior chain_state — first reconnect on this chain. Seed with the current block; nothing
        // to replay.
        writeCheckpoint(chainName, currentBlock);
        log.info({ chain: chainName, seedBlock: currentBlock, op: 'antirug.backfill.seed' }, 'Seeded chain_state.last_seen_block (no prior state)');
        done();
        return;
    }

    const gapBlocks = currentBlock - lastSeen;
    if (gapBlocks <= 0) {
        // No gap (or backwards — reorg / mock-time edge case). Idempotent refresh: update the
        // timestamp without changing the block.
        writeCheckpoint(chainName, stored ?? lastSeen);
        done();
        return;
    }

    if (gapBlocks > ctx.chain.antiRug.maxBackfillBlocks) {
        // FAIL CLOSED per D-BACKFILL — gap exceeds the maximum back-replay window. The operator must
        // review the missed-block window manually; we do NOT pull a partial window because that
        // would imply we have visibility into events we explicitly do not.
        log.error(
            {
                chain: chainName,
                gapBlocks,
                lastSeen,
                currentBlock,
                maxBackfillBlocks: ctx.chain.antiRug.maxBackfillBlocks,
                op: 'antirug.backfill.gap-detected',
            },
            '[GAP DETECTED] backfill skipped — gap exceeds maxBackfillBlocks',
        );
        await sendCtxAlert(
            ctx,
            `*[GAP DETECTED]* ${chainName} missed ${gapBlocks} blocks (${lastSeen}-${currentBlock}); backfill skipped per D-BACKFILL fail-closed; review anti-rug events manually`,
        );
        broadcast('antirug_event', { chain: chainName, kind: 'gap-detected', gapBlocks, fromBlock: lastSeen, toBlock: currentBlock, timestamp: Date.now() });
        // Move the checkpoint to the current block so the NEXT reconnect doesn't re-hit the same
        // gap. Operator review is informed via Telegram + dashboard.
        writeCheckpoint(chainName, currentBlock);
        done();
        return;
    }

    const addresses = getRegisteredPositions(chainName).map((p) => p.pairOrPoolAddress);
    if (addresses.length === 0) {
        // No positions registered — nothing to backfill.
        writeCheckpoint(chainName, currentBlock);
        done();
        return;
    }

    const filter = { address: addresses, topics: [[PAIR_BURN_TOPIC, PAIR_TRANSFER_TOPIC, POOL_BURN_TOPIC, POOL_COLLECT_TOPIC]] };
    const cap = ctx.chain.antiRug.backfillCapBlocks;
    let eventCount = 0;
    for (const [from, to] of chunkRanges(lastSeen + 1, currentBlock, cap)) {
        let logs: Log[];
        try {
            logs = await getLogsChunked(ctx.httpProvider, filter, from, to, cap);
        } catch (err) {
            backfillFailed(ctx, cp, from, currentBlock, err);
            return;
        }
        logs.sort((a, b) => a.blockNumber - b.blockNumber || a.index - b.index);
        for (const logEvent of logs) await dispatchEvent(ctx, logEvent, 'backfill');
        eventCount += logs.length;
        // The chunk returned whole blocks: their events are complete, and the chunk is processed.
        // Plan 24-31 Task 13 (AUD-ANTIRUG-040): a replayed chunk end, never counted toward retryBlocks.
        closeCompleteRugEvents(ctx, to + 1, { replay: true });
        writeCheckpoint(chainName, Math.max(stored ?? lastSeen, fullyEvaluatedThrough(chainName, to)));
    }

    log.info(
        { chain: chainName, fromBlock: lastSeen + 1, toBlock: currentBlock, gapBlocks, eventCount, op: 'antirug.backfill.window' },
        'Anti-rug backfill window replayed',
    );
    done();
}

function backfillDone(cp: CheckpointState, gapClosed: boolean): void {
    cp.failed = false;
    cp.alertedFailure = false;
    if (gapClosed) cp.gap = false;
}

/** A backfill read failed: the checkpoint stays at its last fully evaluated chunk; retried later. */
function backfillFailed(ctx: ChainContext, cp: CheckpointState, fromBlock: number | null, toBlock: number | null, err: unknown): void {
    const chainName = ctx.chain.name;
    cp.gap = true;
    cp.failed = true;
    log.error(
        { err: err instanceof Error ? err.message : String(err), chain: chainName, fromBlock, toBlock, op: 'antirug.backfill.getlogs-failed' },
        'Anti-rug backfill getLogs failed — chain_state preserved for retry',
    );
    if (cp.alertedFailure) return;
    cp.alertedFailure = true;
    alertQuietly(
        ctx,
        `*[ANTI-RUG BACKFILL FAILED]* ${chainName} — the missed blocks${fromBlock !== null ? ` from ${fromBlock}` : ''} could not be read; retried on every heartbeat and reconnect; a rug in that window is not yet acted on`,
    );
}

// ---------------------------------------------------------------------------
// Public API: getLogsForBackfill — chunked getLogs primitive
// ---------------------------------------------------------------------------

/**
 * Chunked `eth_getLogs` primitive that respects each chain's per-call
 * block-range cap.
 *
 * Caller (Plan 19-04c's `backfillSinceLastSeen`) passes:
 *   - `fromBlock` / `toBlock` — INCLUSIVE block range to scan.
 *   - `addresses`             — the address-union currently registered.
 *   - `topics`                — typically `[[BURN, TRANSFER, BURN, COLLECT]]`,
 *                                the same union used in the WS subscription.
 *
 * Iteration math:
 *
 *     for (let chunkStart = fromBlock; chunkStart <= toBlock; chunkStart += cap) {
 *         const chunkEnd = Math.min(chunkStart + cap - 1, toBlock);
 *         const events = await ctx.httpProvider.getLogs({
 *             fromBlock: chunkStart, toBlock: chunkEnd,
 *             address: addresses, topics
 *         });
 *         allEvents.push(...events);
 *     }
 *
 * Example with cap=10 and [100, 150]: SIX chunks —
 *   [100, 109], [110, 119], [120, 129], [130, 139], [140, 149], [150, 150]
 *
 * The off-by-one is deliberate: `chunkStart + cap - 1` keeps each chunk's
 * EXCLUSIVE upper bound at `chunkStart + cap`, matching the standard
 * "cap blocks per call" Alchemy semantics. The final chunk shrinks to
 * `toBlock` whenever `chunkStart + cap - 1 > toBlock`.
 *
 * Errors propagate (no try/catch). Plan 19-04c's caller catches and
 * surfaces the FAIL CLOSED [GAP DETECTED] branch per D-BACKFILL.
 */
export async function getLogsForBackfill(
    ctx: ChainContext,
    fromBlock: number,
    toBlock: number,
    addresses: string[],
    topics: (string | string[])[],
): Promise<Log[]> {
    const cap = ctx.chain.antiRug.backfillCapBlocks;
    const allEvents: Log[] = [];
    for (let chunkStart = fromBlock; chunkStart <= toBlock; chunkStart += cap) {
        const chunkEnd = Math.min(chunkStart + cap - 1, toBlock);
        const events = await ctx.httpProvider.getLogs({
            address: addresses,
            fromBlock: chunkStart,
            toBlock: chunkEnd,
            topics,
        });
        for (const e of events) {
            allEvents.push(e);
        }
    }
    return allEvents;
}
