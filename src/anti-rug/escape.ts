import type { ChainContext } from '../chain/index.ts';
import { positionKey, positionLabel, positionLogFields } from '../chain/positionRef.ts';
import type { RugEvaluation } from './types.ts';
import { dispatchAntiRugExit, type AntiRugDispatchOutcome } from './exitTrigger.ts';
import { escapeTickers, isRegistered, pendingEscapes, stopEscapeTickerIfIdle, type PendingEscape, type RegisteredPosition } from './registry.ts';
import { log, alertQuietly } from './detectorLog.ts';

/** A confirmed unsafe verdict starts (or joins) the position's escape. */
export async function startAntiRugEscape(
    ctx: ChainContext,
    position: RegisteredPosition,
    evaluation: RugEvaluation,
    rugEventId: string | undefined,
    eventBlock?: number,
): Promise<void> {
    const chainName = ctx.chain.name;
    let perChain = pendingEscapes.get(chainName);
    if (!perChain) {
        perChain = new Map();
        pendingEscapes.set(chainName, perChain);
    }
    let pending = perChain.get(position);
    if (pending) {
        // A later rug event takes the escape over: its id, its evidence, a fresh window.
        if (pending.rugEventId !== rugEventId) {
            pending.rugEventId = rugEventId;
            pending.eventBlock = eventBlock;
            pending.evaluation = evaluation;
            pending.blocksSeen = 0;
        }
        if (pending.inFlight) {
            log.info(
                { ...positionLogFields(position.ref), chain: chainName, rugEventId, op: 'antirug.escape.in-flight' },
                'Anti-rug escape already in flight for this position — no second attempt',
            );
            return;
        }
    } else {
        pending = { position, evaluation, rugEventId, eventBlock, attempts: 0, blocksSeen: 0, lastBlock: null, inFlight: false };
        perChain.set(position, pending);
    }
    await attemptAntiRugEscape(ctx, pending);
}

/** One attempt of a pending escape; on a failure with the position still held it stays pending. */
async function attemptAntiRugEscape(ctx: ChainContext, pending: PendingEscape): Promise<void> {
    const chainName = ctx.chain.name;
    const { position } = pending;
    pending.inFlight = true;
    pending.attempts += 1;
    let outcome: AntiRugDispatchOutcome;
    try {
        outcome = await dispatchAntiRugExit(ctx, position.dex, position.tokenAddress, position.feeTier, position.ref, pending.evaluation, {
            baselineSource: position.baselineSource,
            rugEventId: pending.rugEventId,
            pool: position.pairOrPoolAddress,
            eventBlock: pending.eventBlock,
        });
    } catch (err) {
        log.error(
            { ...positionLogFields(position.ref), chain: chainName, err: err instanceof Error ? err.message : String(err), op: 'antirug.escape.threw' },
            'Anti-rug escape threw — treated as a failed attempt',
        );
        outcome = 'failed';
    } finally {
        pending.inFlight = false;
    }
    const perChain = pendingEscapes.get(chainName);
    const stillPending = perChain?.get(position) === pending;
    // Ended: sold (the sale's own close already unregistered the position and dropped the pending
    // escape), a deliberate non-sell, or a position no longer held.
    if (outcome !== 'failed' || !isRegistered(position) || !stillPending) {
        if (stillPending) perChain?.delete(position);
        log.info(
            {
                ...positionLogFields(position.ref),
                chain: chainName,
                rugEventId: pending.rugEventId,
                outcome,
                attempts: pending.attempts,
                op: 'antirug.escape.done',
            },
            'Anti-rug escape ended',
        );
        stopEscapeTickerIfIdle(chainName);
        return;
    }
    log.warn(
        {
            ...positionLogFields(position.ref),
            chain: chainName,
            rugEventId: pending.rugEventId,
            attempts: pending.attempts,
            blocksSeen: pending.blocksSeen,
            retryBlocks: ctx.chain.antiRug.retryBlocks,
            op: 'antirug.escape.retry-pending',
        },
        'Anti-rug escape failed with the position still held — retried on the next block',
    );
    ensureEscapeTicker(ctx);
}

/** On each new block: retry every pending escape not in flight, within its window. */
function onEscapeBlock(ctx: ChainContext, block: number): void {
    const chainName = ctx.chain.name;
    const perChain = pendingEscapes.get(chainName);
    if (!perChain) return;
    const retryBlocks = ctx.chain.antiRug.retryBlocks;
    for (const pending of [...perChain.values()]) {
        if (pending.lastBlock !== null && block <= pending.lastBlock) continue;
        pending.lastBlock = block;
        const { position } = pending;
        if (!isRegistered(position)) {
            perChain.delete(position);
            continue;
        }
        // D-453 (AUD-ANTIRUG-038): the blocks of an attempt still running do not count toward the window.
        if (pending.inFlight) continue;
        pending.blocksSeen += 1;
        if (pending.blocksSeen > retryBlocks) {
            perChain.delete(position);
            log.error(
                {
                    ...positionLogFields(position.ref),
                    chain: chainName,
                    token: position.tokenAddress,
                    rugEventId: pending.rugEventId,
                    attempts: pending.attempts,
                    retryBlocks,
                    op: 'antirug.retry.exhausted',
                },
                'Anti-rug escape retries exhausted — position stays held and monitored',
            );
            alertQuietly(
                ctx,
                `*[ANTI-RUG RETRY EXHAUSTED]* ${chainName} — token ${position.tokenAddress.toLowerCase()} (${positionLabel(position.ref)}): the anti-rug escape failed ${pending.attempts} time(s) over ${retryBlocks} blocks. The position is still held and the exit monitor still runs; check it now.`,
            );
            continue;
        }
        log.info(
            {
                ...positionLogFields(position.ref),
                chain: chainName,
                rugEventId: pending.rugEventId,
                block,
                attempt: pending.attempts + 1,
                op: 'antirug.escape.retry',
            },
            'Anti-rug escape retried on a new block',
        );
        void attemptAntiRugEscape(ctx, pending);
    }
    stopEscapeTickerIfIdle(chainName);
}

function ensureEscapeTicker(ctx: ChainContext): void {
    const chainName = ctx.chain.name;
    if (escapeTickers.has(chainName)) return;
    const handler = (block: number): void => {
        onEscapeBlock(ctx, block);
    };
    try {
        void Promise.resolve(ctx.httpProvider.on('block', handler)).catch((err: unknown) => {
            logEscapeTickerFailed(ctx, err);
        });
        escapeTickers.set(chainName, { provider: ctx.httpProvider, handler });
    } catch (err) {
        logEscapeTickerFailed(ctx, err);
    }
}

function logEscapeTickerFailed(ctx: ChainContext, err: unknown): void {
    log.error(
        { chain: ctx.chain.name, err: err instanceof Error ? err.message : String(err), op: 'antirug.escape.ticker-failed' },
        'Anti-rug escape block listener could not be installed; a failed escape is not retried',
    );
    alertQuietly(
        ctx,
        `*[ANTI-RUG RETRY UNAVAILABLE]* ${ctx.chain.name} — a failed anti-rug escape cannot be retried (no block listener). Check the held position now.`,
    );
}

/** Test hook: the pending escape of a position (by position key), if any. */
export function _getPendingEscapeForTesting(
    chain: string,
    key: string,
): { attempts: number; blocksSeen: number; inFlight: boolean; rugEventId: string | undefined } | undefined {
    for (const p of pendingEscapes.get(chain)?.values() ?? []) {
        if (positionKey(p.position.ref) === key) return { attempts: p.attempts, blocksSeen: p.blocksSeen, inFlight: p.inFlight, rugEventId: p.rugEventId };
    }
    return undefined;
}
