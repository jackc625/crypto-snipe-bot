import type { Log } from 'ethers';
import type { ChainContext } from '../../chain/index.ts';
import { positionKey, positionLabel, positionLogFields } from '../../chain/positionRef.ts';
import type { RugEvaluation, RugSignals } from '../types.ts';
import { isRegistered, type RegisteredPosition } from '../registry.ts';
import { log, alertQuietly } from '../detectorLog.ts';
import { type RugEventHandle, holdForGate, releaseGateHold } from '../eventState.ts';
import { startAntiRugEscape } from '../escape.ts';
import { evaluateV2Signals, evaluateV3Signals } from './rules.ts';
import { type ConfirmGateState, logDetripped, reReadFailed } from './confirmGate.steps.ts';

// ---------------------------------------------------------------------------
// Confirm-after-N-blocks gate
// ---------------------------------------------------------------------------

/**
 * Schedule a re-evaluation block watcher to confirm the unsafe verdict after
 * `ctx.chain.antiRug.confirmBlocks` blocks. Dispatches to triggerAntiRugExit
 * on confirmed re-evaluation; logs 'antirug.signal-detripped' on de-trip.
 *
 * When confirmBlocks=0, dispatches synchronously (Test 13).
 *
 * The re-evaluation reads the LIVE pool state at the confirm block. Implementation
 * note: we re-evaluate signals 1 + 3 only (signal-2 is the destination from the
 * ORIGINAL event — it doesn't change). If signal-1 OR signal-3 de-trips, the
 * gate aborts.
 *
 * Phase 24 plan 24-24 Task 2 (AUD-ANTIRUG-030, OD-45, CR-12; D-40): a re-read that throws keeps the
 * gate armed: it re-reads on each new block, and after retryBlocks failed re-reads it ends with one
 * [ANTI-RUG CONFIRM FAILED] alert. Only a successful re-read decides (confirm or de-trip). Before, one
 * RPC error at the confirm block aborted the gate, and the event was already claimed, so the rug was
 * never acted on. A throw before the gate exists (its getBlockNumber) reaches the evaluator, which
 * gives back its claim and retries the event (`retry`). A lazy confirm block (the first block event
 * seen + confirmBlocks) was rejected: ethers' block poll lag can confirm early and change when the
 * bot sells.
 *
 * Plan 24-24 Task 2 (AUD-ANTIRUG-037, IN-18): the block listener is installed contained (D-01), as the
 * rug-event and escape tickers' are. A failed install alerts once, gives back the claim and marks the
 * event for retry; it never dispatches at once (that would skip the D-40 confirmation).
 */
export async function scheduleConfirmBlocksGate(
    ctx: ChainContext,
    position: RegisteredPosition,
    evaluation: RugEvaluation,
    poolType: 'v2' | 'v3',
    destination: string,
    rugEventId?: string,
    eventBlock?: number,
    retry?: { event: RugEventHandle; rerun: () => Promise<unknown> },
): Promise<void> {
    const confirmBlocks = ctx.chain.antiRug.confirmBlocks;
    if (confirmBlocks === 0) {
        // Synchronous dispatch (Test 13); plan 24-19 Task 2: through the position's escape.
        await startAntiRugEscape(ctx, position, evaluation, rugEventId, eventBlock);
        return;
    }

    // Plan 24-24 Task 3 (AUD-ANTIRUG-033): the armed gate holds the checkpoint below its event's block
    // until it ends (finish, installFailed, or a failed trigger-block read below).
    const gateKey = {};
    holdForGate(ctx.chain.name, gateKey, eventBlock);
    let triggerBlock: number;
    try {
        triggerBlock = await ctx.httpProvider.getBlockNumber();
    } catch (err) {
        releaseGateHold(ctx.chain.name, gateKey);
        throw err;
    }
    const confirmBlock = triggerBlock + confirmBlocks;
    const gate: ConfirmGateState = {
        ctx,
        position,
        evaluation,
        rugEventId,
        retryBlocks: ctx.chain.antiRug.retryBlocks,
        failedReads: 0,
        done: false,
        running: false,
        lastBlock: null,
    };
    const finish = (): void => {
        gate.done = true;
        releaseGateHold(ctx.chain.name, gateKey);
        offBlockQuietly(ctx, blockHandler);
    };

    // Plan 28-09 (QUAL-02): the gate's work on a block; the listener given to on('block') and off('block')
    // is blockHandler below.
    const onConfirmBlock = async (currentBlock: number): Promise<void> => {
        if (gate.done || gate.running || currentBlock < confirmBlock) return;
        if (gate.lastBlock !== null && currentBlock <= gate.lastBlock) return;
        gate.lastBlock = currentBlock;
        gate.running = true;
        try {
            // Plan 24-19 Task 1 (AUD-ANTIRUG-003 sub-claim 3): a gate of a position that closed meanwhile
            // dispatches nothing (before, it still fired an exit for the closed position and counted).
            if (!isRegistered(position)) {
                finish();
                log.info(
                    { ...positionLogFields(position.ref), chain: ctx.chain.name, rugEventId, op: 'antirug.confirm-gate.position-gone' },
                    'Confirm-blocks gate of a position no longer registered — nothing dispatched',
                );
                return;
            }

            // Re-evaluate against live state.
            let reTripped: boolean;
            let reSignals: RugSignals | undefined;
            try {
                if (poolType === 'v2') {
                    const reEval = await evaluateV2Signals(ctx, position, destination);
                    reSignals = reEval.signals;
                    reTripped = reEval.signal1Tripped && reEval.signal2Tripped && reEval.signal3Tripped;
                } else {
                    const reEval = await evaluateV3Signals(ctx, position, destination);
                    reSignals = reEval.signals;
                    reTripped = reEval.signal1Tripped && reEval.signal2Tripped && reEval.signal3Tripped;
                }
            } catch (err) {
                reReadFailed(gate, finish, err);
                return;
            }

            finish();
            if (!reTripped) {
                logDetripped(gate, reSignals);
                return;
            }

            // Still unsafe at confirm block → fire the exit (plan 24-19 Task 2: through the position's
            // escape, retried each block while it fails and the position is held).
            await startAntiRugEscape(ctx, position, evaluation, rugEventId, eventBlock);
        } finally {
            gate.running = false;
        }
    };
    // Plan 28-09 (QUAL-02, AC-6): the one listener given to on('block') and off('block') (finish). A
    // rejection of the work is logged with its op and then rethrown, so it reaches the process-level
    // handler exactly as the async listener's rejection did before (ethers ignores a listener's return value).
    const blockHandler = (currentBlock: number): void => {
        onConfirmBlock(currentBlock).catch((err: unknown) => {
            log.error(
                { ...positionLogFields(position.ref), chain: ctx.chain.name, rugEventId, err, op: 'antirug.confirm-gate.handler-failed' },
                'Confirm-blocks gate failed; passed on to the process-level handler',
            );
            throw err;
        });
    };

    const installFailed = (err: unknown): void => {
        if (gate.done) return;
        gate.done = true;
        releaseGateHold(ctx.chain.name, gateKey);
        offBlockQuietly(ctx, blockHandler);
        blockListenerFailed(ctx, position, 'confirm gate', `confirm:${rugEventId ?? positionKey(position.ref)}`, 'antirug.confirm-gate.install-failed', err);
        if (retry) {
            retry.event.release();
            retry.event.markUnknown(retry.rerun);
        }
    };
    try {
        void Promise.resolve(ctx.httpProvider.on('block', blockHandler)).catch(installFailed);
    } catch (err) {
        installFailed(err);
    }

    log.info(
        {
            ...positionLogFields(position.ref),
            chain: ctx.chain.name,
            triggerBlock,
            confirmBlock,
            confirmBlocks,
            rugEventId,
            op: 'antirug.confirm-gate.scheduled',
        },
        'Anti-rug confirm-blocks gate scheduled',
    );
}

/** Remove a block listener; a refusal is contained (the listener is then simply not removed). */
function offBlockQuietly(ctx: ChainContext, handler: (block: number) => unknown): void {
    try {
        void Promise.resolve(ctx.httpProvider.off('block', handler)).catch(() => undefined);
    } catch {
        // contained (D-01)
    }
}

/** Plan 24-24 Task 2 (AUD-ANTIRUG-037): block-listener install failures already alerted, per chain and key. */
export const blockListenerAlerted = new Set<string>();

/** A confirm gate or V3 grace watcher could not install its block listener: logged, alerted once per key. */
export function blockListenerFailed(ctx: ChainContext, position: RegisteredPosition, what: string, key: string, op: string, err: unknown): void {
    const reason = err instanceof Error ? err.message : String(err);
    log.error(
        { ...positionLogFields(position.ref), chain: ctx.chain.name, err: reason, what, op },
        `Anti-rug ${what} could not install its block listener — the rug event is evaluated again on the next block the detector sees`,
    );
    const alertKey = `${ctx.chain.name}|${key}`;
    if (blockListenerAlerted.has(alertKey)) return;
    blockListenerAlerted.add(alertKey);
    alertQuietly(
        ctx,
        `*[ANTI-RUG BLOCK LISTENER FAILED]* ${ctx.chain.name} — token ${position.tokenAddress.toLowerCase()} (${positionLabel(position.ref)}): the anti-rug ${what} could not listen for new blocks (${reason}). Nothing was sent; the event is evaluated again on the next block the detector sees. Check the position.`,
    );
}

// ---------------------------------------------------------------------------
// V2 multi-signal AND chain evaluator
// ---------------------------------------------------------------------------

/** An unsafe verdict for a rug event whose one action an earlier log already took. */
export function logEventAlreadyHandled(ctx: ChainContext, position: RegisteredPosition, event: RugEventHandle, logEvent: Log): void {
    log.info(
        {
            ...positionLogFields(position.ref),
            chain: ctx.chain.name,
            pair: position.pairOrPoolAddress,
            rugEventId: event.id,
            logIndex: logEvent.index,
            op: 'antirug.event.already-handled',
        },
        'Unsafe verdict for a rug event already handled — no second gate or exit',
    );
}
