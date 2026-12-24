import type { ChainContext } from '../chain/index.ts';
import { PAIR_BURN_TOPIC, PAIR_TRANSFER_TOPIC, POOL_BURN_TOPIC, POOL_COLLECT_TOPIC } from './events.ts';
import { setAntiRugHealthSource } from './health.ts';
import { upsertChainState, getChainState } from '../infra/db/index.ts';
import { chunkRanges, getLogsChunked } from '../infra/logRange.ts';
import { getRegisteredPositions } from './registry.ts';
import { log, alertQuietly } from './detectorLog.ts';
import {
    HTTP_POLL_INTERVAL_MS,
    HTTP_POLL_UNPROTECTED_FAILURES,
    type ChainAntiRugState,
    chainState,
    antiRugHealth,
    broadcastAntiRugHealth,
} from './chainState.ts';
import { checkpointFor, persistedCheckpoint, noteBootCheckpoint, writeCheckpoint, fullyEvaluatedThrough } from './checkpoints.ts';
import { closeCompleteRugEvents } from './rugEvents.ts';
import { dispatchEvent } from './dispatch.ts';
import { clear, every } from '../infra/timers.ts';
import { readNow } from '../infra/guardReads.ts';

/**
 * HTTP polling fallback for chains without a WS endpoint configured.
 *
 * Pattern mirrors src/bot.ts:758-810 startHttpPollingListener:
 *   - Every HTTP_POLL_INTERVAL_MS, call getBlockNumber() + getLogs() over the
 *     (lastBlock+1, currentBlock) window with the registered address+topic union.
 *   - For each event, route through dispatchEvent → evaluateRugSignals — same
 *     LIVE path as WS (HTTP polling is LIVE, not BACKFILL).
 *   - After each poll, upsertChainState so a future WS reconnect knows the
 *     correct last-seen-block.
 *
 * Unlike the WS path, HTTP polling has no heartbeat — the loop self-detects
 * RPC issues via the try/catch on getBlockNumber+getLogs. Errors are logged
 * but the interval continues.
 *
 * Phase 24 plan 24-19 Task 5 (AUD-ANTIRUG-018, OD-48, D-41): the outstanding range
 * [lastBlock + 1, head] is read in chunks of backfillCapBlocks (the provider's log-range
 * limit; logRange.ts), each chunk's logs dispatched and its events closed before the next,
 * and lastBlock and the processed checkpoint advance chunk by chunk, so a restart after a
 * long gap catches up in provider-sized requests and a failed chunk resumes from the last
 * finished one (before: one eth_getLogs over the whole range, refused on every tick once
 * the gap was wider than the provider limit). One tick runs at a time per poller (a
 * catch-up over many chunks can outlast the interval).
 */
export async function startHttpPollingAntiRug(ctx: ChainContext): Promise<void> {
    const chainName = ctx.chain.name;
    const state = chainState.get(chainName);
    if (!state) return;

    // Plan 24-24 Task 5 (AUD-ANTIRUG-035, WR-22): one poller per chain. A later arm (another registration,
    // the restart resume) starts no other; a restart resume's boot checkpoint is handed to the running
    // poller, which reads from there at its next tick (AUD-ANTIRUG-028). Before, every arm added another
    // setInterval with its own lastBlock, so each new block was read and each rug log dispatched once per arm.
    // httpPolling is claimed before the first await, so an arm made while this one starts finds it.
    if (state.httpPolling) {
        const cp = checkpointFor(chainName);
        if (cp.resumeFrom !== null) {
            state.httpPollRewindTo = state.httpPollRewindTo === null ? cp.resumeFrom : Math.min(state.httpPollRewindTo, cp.resumeFrom);
            cp.resumeFrom = null;
            log.info(
                { chain: chainName, rewindTo: state.httpPollRewindTo, op: 'antirug.http-polling.rewind' },
                'Anti-rug HTTP poller already running; it reads from the boot checkpoint at its next tick',
            );
        }
        return;
    }
    state.httpPolling = true;

    // Seed lastBlock from chain_state or current block.
    let lastBlock: number;
    try {
        const chainStateRow = getChainState.get(chainName) as { last_seen_block: number; last_updated_ts: number } | undefined;
        noteBootCheckpoint(chainName, chainStateRow ? chainStateRow.last_seen_block : null);
        if (chainStateRow) {
            lastBlock = chainStateRow.last_seen_block;
            // Plan 24-24 Task 1 (AUD-ANTIRUG-028): the restart resume's poller reads from the boot
            // checkpoint when an earlier registration of this start moved the stored one past it.
            const cp = checkpointFor(chainName);
            if (cp.resumeFrom !== null && cp.resumeFrom < lastBlock) lastBlock = cp.resumeFrom;
            cp.resumeFrom = null;
        } else {
            lastBlock = await ctx.httpProvider.getBlockNumber();
            upsertChainState.run(chainName, lastBlock, Math.floor(Date.now() / 1000));
        }
    } catch (err) {
        // Not started: the next arm tries again.
        state.httpPolling = false;
        throw err;
    }
    // stopAntiRugHttpPollers ran while the head was read (shutdown): start nothing.
    if (!readNow(() => state.httpPolling)) return;

    // Phase 24 plan 24-07 (AUD-ANTIRUG-008, D-44): the fallback is "connected" only once a poll has
    // completed (was: 'connected' broadcast here, before any poll ran).
    state.lastSeenBlock = lastBlock;
    setAntiRugHealthSource(chainName, () => antiRugHealth(ctx));

    let tickRunning = false;
    const timer: NodeJS.Timeout = every('antirug.http-poll', HTTP_POLL_INTERVAL_MS, async () => {
        // A stopped poller (stopAntiRugHttpPollers) does nothing more, also after an await of a tick in flight.
        if (tickRunning || state.httpPollTimer !== timer) return;
        tickRunning = true;
        let failed = false;
        try {
            if (state.httpPollRewindTo !== null) {
                if (state.httpPollRewindTo < lastBlock) lastBlock = state.httpPollRewindTo;
                state.httpPollRewindTo = null;
            }
            const currentBlock = await ctx.httpProvider.getBlockNumber();
            if (state.httpPollTimer !== timer) return;
            if (!state.httpPollCompleted) {
                // The first completed poll (the head read; a range with no new block has nothing to scan).
                state.httpPollCompleted = true;
                state.healthState = 'connected';
                state.lastPongTs = Date.now();
                await broadcastAntiRugHealth(ctx, state);
            }
            if (currentBlock <= lastBlock) return;

            const addresses = getRegisteredPositions(chainName).map((p) => p.pairOrPoolAddress);
            if (addresses.length === 0) {
                lastBlock = currentBlock;
                upsertChainState.run(chainName, currentBlock, Math.floor(Date.now() / 1000));
                return;
            }

            const filter = { address: addresses, topics: [[PAIR_BURN_TOPIC, PAIR_TRANSFER_TOPIC, POOL_BURN_TOPIC, POOL_COLLECT_TOPIC]] };
            const cap = ctx.chain.antiRug.backfillCapBlocks;
            for (const [from, to] of chunkRanges(lastBlock + 1, currentBlock, cap)) {
                const events = await getLogsChunked(ctx.httpProvider, filter, from, to, cap);
                if (state.httpPollTimer !== timer) return;
                events.sort((x, y) => x.blockNumber - y.blockNumber || x.index - y.index);
                for (const event of events) {
                    // HTTP polling is LIVE — events through this path can fire
                    // triggerAntiRugExit (via the evaluator's confirm-blocks gate).
                    // dispatchEvent is the same router the WS path uses.
                    await dispatchEvent(ctx, event);
                }
                if (state.httpPollTimer !== timer) return;
                // Plan 24-19 Task 1 (D-40): the chunk returned whole blocks, so their events are complete.
                // Plan 24-31 Task 13 (AUD-ANTIRUG-040): a chunk end, never counted toward retryBlocks.
                closeCompleteRugEvents(ctx, to + 1, { replay: true });
                lastBlock = to;
                state.lastSeenBlock = to;
                // Task 5: the processed checkpoint (held below a V3 Burn still waiting for its Collect),
                // never moved backwards.
                const stored = persistedCheckpoint(chainName) ?? 0;
                writeCheckpoint(chainName, Math.max(stored, fullyEvaluatedThrough(chainName, to)));
            }
        } catch (err) {
            failed = true;
            log.error(
                {
                    err: err instanceof Error ? err.message : String(err),
                    chain: chainName,
                    op: 'antirug.http-polling.error',
                },
                'Anti-rug HTTP polling cycle failed — will retry next tick',
            );
        } finally {
            if (state.httpPollTimer === timer) await noteHttpPollResult(ctx, state, !failed);
            tickRunning = false;
        }
    });
    state.httpPollTimer = timer;

    log.info(
        {
            chain: chainName,
            startBlock: lastBlock,
            pollIntervalMs: HTTP_POLL_INTERVAL_MS,
            op: 'antirug.http-polling.started',
        },
        'Anti-rug HTTP polling fallback started',
    );
    await broadcastAntiRugHealth(ctx, state);
}

/**
 * Plan 24-24 Task 5 (AUD-ANTIRUG-035, WR-22): count one poll's result. HTTP_POLL_UNPROTECTED_FAILURES failed
 * polls in a row make the chain 'unprotected' (antiRugHealth), with one [ANTI-RUG UNPROTECTED] alert and a
 * health broadcast per streak; the next good poll ends the streak (logged, health broadcast). Before, the
 * fallback read 'connected' forever after its first good poll. Never throws (it runs from the poll timer).
 */
async function noteHttpPollResult(ctx: ChainContext, state: ChainAntiRugState, ok: boolean): Promise<void> {
    const chainName = ctx.chain.name;
    try {
        if (ok) {
            const wasUnprotected = state.httpPollFailures >= HTTP_POLL_UNPROTECTED_FAILURES;
            state.httpPollFailures = 0;
            state.httpPollAlerted = false;
            if (wasUnprotected) {
                log.info({ chain: chainName, op: 'antirug.http-polling.recovered' }, 'Anti-rug HTTP poller succeeded again after failed polls');
                await broadcastAntiRugHealth(ctx, state);
            }
            return;
        }
        state.httpPollFailures += 1;
        if (state.httpPollFailures < HTTP_POLL_UNPROTECTED_FAILURES || state.httpPollAlerted) return;
        state.httpPollAlerted = true;
        const positions = getRegisteredPositions(chainName).length;
        log.error(
            { chain: chainName, failures: state.httpPollFailures, positions, op: 'antirug.http-polling.unprotected' },
            'Anti-rug HTTP poller failed polls in a row; the chain is unprotected until a poll succeeds',
        );
        alertQuietly(
            ctx,
            `*[ANTI-RUG UNPROTECTED]* ${chainName} — the anti-rug HTTP poller (no WebSocket on this chain) failed ${state.httpPollFailures} polls in a row. Rug logs of ${positions} held position(s) are not read until a poll succeeds; check the RPC provider.`,
        );
        await broadcastAntiRugHealth(ctx, state);
    } catch (err) {
        log.error(
            { chain: chainName, err: err instanceof Error ? err.message : String(err), op: 'antirug.http-polling.result-failed' },
            'Counting an anti-rug HTTP poll result failed (caught)',
        );
    }
}

/**
 * Plan 24-24 Task 5 (AUD-ANTIRUG-035, WR-22): stop every chain's anti-rug HTTP poller (bot shutdown). A tick
 * in flight writes nothing more after its current await; a poller still starting starts nothing. A later
 * arm starts a new poller.
 */
export function stopAntiRugHttpPollers(): void {
    for (const [chainName, state] of chainState) {
        if (!state.httpPolling && !state.httpPollTimer) continue;
        if (state.httpPollTimer) clear(state.httpPollTimer);
        state.httpPollTimer = null;
        state.httpPolling = false;
        state.httpPollCompleted = false;
        state.httpPollFailures = 0;
        state.httpPollAlerted = false;
        state.httpPollRewindTo = null;
        log.info({ chain: chainName, op: 'antirug.http-polling.stopped' }, 'Anti-rug HTTP poller stopped');
    }
}
