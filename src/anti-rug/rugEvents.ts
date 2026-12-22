import type { Log } from 'ethers';
import type { ChainContext } from '../chain/index.ts';
import { PAIR_BURN_TOPIC, rugEventIdOf } from './events.ts';
import { positionKey, positionLabel, positionLogFields } from '../chain/positionRef.ts';
import type { RugEvaluation } from './types.ts';
import { rugEvents, offBlockListener, type RegisteredPosition, type RugEventState } from './registry.ts';
import { log, alertQuietly } from './detectorLog.ts';
import { pendingV3Burn, rugEventHandle } from './eventState.ts';
import { markInFlight } from './checkpoints.ts';
import { evaluateV2MultiSignal } from './signals/evaluate.ts';
import { mayBeMissing } from '../infra/guardReads.ts';

/** Per chain: the block listener that closes complete events, installed while any event is kept. */
export const rugEventTickers = new Map<string, { provider: ChainContext['httpProvider']; handler: (block: number) => void }>();

/** The log's event for the position, created on its first log. */
export function rugEventFor(ctx: ChainContext, position: RegisteredPosition, logEvent: Log): RugEventState {
    const chainName = ctx.chain.name;
    let perChain = rugEvents.get(chainName);
    if (!perChain) {
        perChain = new Map();
        rugEvents.set(chainName, perChain);
    }
    let perPosition = perChain.get(position);
    if (!perPosition) {
        perPosition = new Map();
        perChain.set(position, perPosition);
    }
    const id = rugEventIdOf(positionKey(position.ref), logEvent);
    let ev = perPosition.get(id);
    if (!ev) {
        ev = {
            id,
            txHash: (mayBeMissing(logEvent.transactionHash) ?? '').toLowerCase(),
            blockNumber: logEvent.blockNumber,
            logs: [],
            status: 'open',
            awaitingBurn: null,
            retry: null,
            evaluating: 0,
        };
        perPosition.set(id, ev);
    }
    ensureRugEventTicker(ctx);
    return ev;
}

/**
 * Close every open event whose block is below `block` (its block's logs are complete) as
 * handled-safe, and forget handled events older than the backfill ceiling (no replay reaches them).
 * An event whose V3 Burn still waits for its Collect or grace timeout stays open.
 *
 * Plan 24-24 Task 2 (AUD-ANTIRUG-029, OD-48, CR-11): an event with an evaluation owed (its reads threw:
 * unknown) is not closed: it stays open and the evaluation runs again once per new block, for at most
 * retryBlocks blocks; then the event is closed 'closed-unevaluated' with one alert (an endless hold
 * would outgrow maxBackfillBlocks). Before, an unknown was closed as handled-safe at the next block,
 * so one RPC error while a rug's logs were evaluated lost the rug. An unrecognised-topic unknown owes
 * no evaluation and still closes safe.
 *
 * Plan 24-31 Task 13 (AUD-ANTIRUG-040, CR-26, D-40): `replay` is a chunk end of a historical read (the
 * backfill and the HTTP poller), not a new block: it closes complete events and may start an owed
 * evaluation again, but it never counts toward retryBlocks. Only the real heads the ticker sees count,
 * so a long restart backfill no longer uses up the retry window before one real block has passed.
 */
export function closeCompleteRugEvents(ctx: ChainContext, block: number, opts: { replay?: boolean } = {}): void {
    const replay = opts.replay === true;
    const chainName = ctx.chain.name;
    // Plan 24-24 Task 2 (AUD-ANTIRUG-037): a V3 grace watcher whose block listener could not be
    // installed times out on the blocks this closer sees.
    for (const p of [...pendingV3Burn.values()]) {
        if (p.watcherFailed && p.position.chain === chainName && block >= p.timeoutBlockNumber) {
            void Promise.resolve()
                .then(() => p.runTimeout(block))
                .catch((err: unknown) => {
                    logTickerFailed(ctx, err);
                });
        }
    }
    const perChain = rugEvents.get(chainName);
    if (!perChain) return;
    const retention = Math.max(ctx.chain.antiRug.maxBackfillBlocks, 1);
    const waitingV3 = new Set<string>();
    for (const p of pendingV3Burn.values()) waitingV3.add((mayBeMissing(p.burnEvent.transactionHash) ?? '').toLowerCase());
    for (const [position, perPosition] of perChain) {
        for (const [id, ev] of perPosition) {
            // Plan 24-31 Task 13 (AUD-ANTIRUG-039, CR-25): an event with an evaluation still running stays open.
            if (ev.status === 'open' && ev.evaluating === 0 && ev.blockNumber < block && !waitingV3.has(ev.txHash)) {
                // Plan 24-19 Task 3 (AUD-ANTIRUG-021): an LP Transfer that waited for a Burn which never
                // came is judged by its own `to`, as every Transfer was before (fail-closed). Plan 24-24
                // Task 2: that evaluation is owed like any other, so the event stays open until it ends.
                const transfer = ev.awaitingBurn;
                if (transfer && !ev.logs.some((l) => l.topics[0] === PAIR_BURN_TOPIC)) {
                    ev.awaitingBurn = null;
                    const handle = rugEventHandle(ev);
                    const rerun = (): Promise<RugEvaluation> => evaluateV2MultiSignal(ctx, position, transfer, handle, { ownDestination: true });
                    ev.retry = { rerun, due: true, blocksSeen: 0, lastBlock: null, inFlight: false };
                }
                if (ev.retry) {
                    retryRugEvent(ctx, position, id, ev, ev.retry, block, replay);
                } else {
                    ev.status = 'closed-safe';
                    logEventClosedSafe(chainName, position, id, ev);
                }
            }
            if (ev.status !== 'open' && block - ev.blockNumber > retention) perPosition.delete(id);
        }
        if (perPosition.size === 0) perChain.delete(position);
    }
    if (perChain.size === 0) {
        rugEvents.delete(chainName);
        const ticker = rugEventTickers.get(chainName);
        if (ticker) {
            offBlockListener(ticker.provider, ticker.handler, chainName, 'antirug.rug-events.ticker-off-failed');
            rugEventTickers.delete(chainName);
        }
    }
}

function logEventClosedSafe(chainName: string, position: RegisteredPosition, id: string, ev: RugEventState): void {
    log.info(
        {
            ...positionLogFields(position.ref),
            chain: chainName,
            rugEventId: id,
            blockNumber: ev.blockNumber,
            logs: ev.logs.length,
            op: 'antirug.event.closed-safe',
        },
        'Anti-rug event complete with no unsafe verdict; later logs of it are ignored',
    );
}

/**
 * Plan 24-24 Task 2 (AUD-ANTIRUG-029): one new block for an open event with an evaluation owed. An
 * evaluation that ended with a verdict since (none owed, none in flight) closes the event as safe (an
 * unsafe verdict claimed it already); otherwise the owed evaluation runs again, one run at a time,
 * until retryBlocks blocks have passed, and then the event is closed unevaluated and alerted once.
 */
function retryRugEvent(
    ctx: ChainContext,
    position: RegisteredPosition,
    id: string,
    ev: RugEventState,
    r: NonNullable<RugEventState['retry']>,
    block: number,
    replay = false,
): void {
    const chainName = ctx.chain.name;
    // Plan 24-31 Task 13 (AUD-ANTIRUG-040): a replayed chunk end is not a block; it neither counts nor
    // moves lastBlock (closeCompleteRugEvents).
    if (!replay) {
        if (r.lastBlock !== null && block <= r.lastBlock) return;
        r.lastBlock = block;
    }
    if (!r.due && !r.inFlight) {
        ev.retry = null;
        ev.status = 'closed-safe';
        logEventClosedSafe(chainName, position, id, ev);
        return;
    }
    if (!replay) r.blocksSeen += 1;
    const retryBlocks = ctx.chain.antiRug.retryBlocks;
    if (r.blocksSeen > retryBlocks) {
        ev.retry = null;
        ev.status = 'closed-unevaluated';
        log.error(
            {
                ...positionLogFields(position.ref),
                chain: chainName,
                token: position.tokenAddress,
                rugEventId: id,
                blockNumber: ev.blockNumber,
                txHash: ev.txHash,
                retryBlocks,
                op: 'antirug.event.evaluation-failed',
            },
            'Anti-rug event could not be evaluated within retryBlocks blocks — closed unevaluated',
        );
        alertQuietly(
            ctx,
            `*[ANTI-RUG EVALUATION FAILED]* ${chainName} — token ${position.tokenAddress.toLowerCase()} (${positionLabel(position.ref)}): the liquidity event in transaction ${ev.txHash} (block ${ev.blockNumber}) could not be evaluated for ${retryBlocks} blocks (RPC errors), so it is not acted on. The position is still held and the exit monitor still runs; check it now.`,
        );
        return;
    }
    if (r.inFlight) return;
    r.due = false;
    r.inFlight = true;
    log.info(
        { ...positionLogFields(position.ref), chain: chainName, rugEventId: id, block, attempt: r.blocksSeen, retryBlocks, op: 'antirug.event.retry' },
        'Anti-rug evaluation without a verdict run again on a new block',
    );
    // The event's block stays in flight while the evaluation runs (the checkpoint stays below it).
    markInFlight(chainName, ev.blockNumber, true);
    void Promise.resolve()
        .then(r.rerun)
        .catch((err: unknown) => {
            log.error(
                {
                    ...positionLogFields(position.ref),
                    chain: chainName,
                    rugEventId: id,
                    err: err instanceof Error ? err.message : String(err),
                    op: 'antirug.event.retry-failed',
                },
                'Anti-rug evaluation retry threw',
            );
            if (ev.status === 'open') r.due = true;
        })
        .finally(() => {
            r.inFlight = false;
            markInFlight(chainName, ev.blockNumber, false);
        });
}

function ensureRugEventTicker(ctx: ChainContext): void {
    const chainName = ctx.chain.name;
    if (rugEventTickers.has(chainName)) return;
    const handler = (block: number): void => {
        closeCompleteRugEvents(ctx, block);
    };
    // The ticker only closes complete events; a provider that cannot deliver blocks must never stop
    // the log from being evaluated (its events then stay open, so later logs are still evaluated).
    try {
        void Promise.resolve(ctx.httpProvider.on('block', handler)).catch((err: unknown) => {
            logTickerFailed(ctx, err);
        });
        rugEventTickers.set(chainName, { provider: ctx.httpProvider, handler });
    } catch (err) {
        logTickerFailed(ctx, err);
    }
}

function logTickerFailed(ctx: ChainContext, err: unknown): void {
    log.error(
        { chain: ctx.chain.name, err: err instanceof Error ? err.message : String(err), op: 'antirug.event.ticker-failed' },
        'Anti-rug event block listener could not be installed; events stay open',
    );
}
