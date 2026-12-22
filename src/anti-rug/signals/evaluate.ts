import type { Log } from 'ethers';
import type { ChainContext } from '../../chain/index.ts';
import { PAIR_BURN_TOPIC, PAIR_TRANSFER_TOPIC, POOL_BURN_TOPIC, POOL_COLLECT_TOPIC } from '../events.ts';
import { positionLogFields } from '../../chain/positionRef.ts';
import type { RugEvaluation, RugSignals } from '../types.ts';
import { isRegistered, type RegisteredPosition } from '../registry.ts';
import { log, offBlockListener } from '../detectorLog.ts';
import { V3_BURN_GRACE_BLOCKS, V3_BURN_GRACE_BOUND_BLOCKS, pendingV3Burn, v3PositionKey, type RugEventHandle, rugEventStates } from '../eventState.ts';
import { markInFlight } from '../checkpoints.ts';
import { decodeDestination, evaluateV2Signals, evaluateV3Signals } from './rules.ts';
import { scheduleConfirmBlocksGate, blockListenerFailed, logEventAlreadyHandled } from './confirmGate.ts';

/** The zero address: the `to` of the LP Transfer burn() makes. */
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

/**
 * Plan 24-19 Task 3 (AUD-ANTIRUG-021, OD-47, D-40): where a V2 log's withdrawal goes. One removal
 * emits Transfer(holder -> pair), Transfer(pair -> 0x0) and Burn(sender, amount0, amount1, to);
 * only the Burn names where the withdrawn tokens go. So once the rug event holds the pair's Burn,
 * every log of the event is judged by that Burn's `to`; an LP Transfer into the pair or to 0x0 (a
 * step of a burn) whose Burn has not arrived yet waits for it ('awaiting-burn'); any other LP
 * Transfer (an LP move to a third party) is judged by its own `to`. Before, each Transfer was
 * judged by its own `to` (the pair, 0x0), so a withdrawal to an allowlisted locker still tripped
 * through its two LP Transfers. Without a rug event (a direct evaluation) or with
 * `ownDestination`, the log's own destination is used.
 */
function resolveV2Destination(
    position: RegisteredPosition,
    logEvent: Log,
    event: RugEventHandle | undefined,
    ownDestination: boolean,
): string | null | 'awaiting-burn' {
    const own = decodeDestination(logEvent);
    if (!own || !event || ownDestination) return own;
    const burn = event.logs.find((l) => l.topics[0] === PAIR_BURN_TOPIC && l.address.toLowerCase() === position.pairOrPoolAddress);
    if (burn) return decodeDestination(burn);
    if (logEvent.topics[0] === PAIR_TRANSFER_TOPIC && (own === position.pairOrPoolAddress || own === ZERO_ADDRESS)) return 'awaiting-burn';
    return own;
}

export async function evaluateV2MultiSignal(
    ctx: ChainContext,
    position: RegisteredPosition,
    logEvent: Log,
    event?: RugEventHandle,
    opts: { ownDestination?: boolean } = {},
): Promise<RugEvaluation> {
    // Plan 24-24 Task 2 (AUD-ANTIRUG-029, AUD-ANTIRUG-030): this evaluation again, for the event's retry.
    const rerun = (): Promise<RugEvaluation> => evaluateV2MultiSignal(ctx, position, logEvent, event, opts);
    let claimed = false;
    const destination = resolveV2Destination(position, logEvent, event, opts.ownDestination === true);
    if (!destination) {
        return {
            verdict: 'unknown',
            reason: 'topic-not-recognized',
        };
    }
    if (destination === 'awaiting-burn') {
        event?.awaitBurn(logEvent);
        log.info(
            {
                ...positionLogFields(position.ref),
                chain: ctx.chain.name,
                pair: position.pairOrPoolAddress,
                rugEventId: event?.id,
                logIndex: logEvent.index,
                op: 'antirug.event.awaiting-burn',
            },
            'LP Transfer of a burn: judged by the destination its Burn names, which has not arrived yet',
        );
        return {
            verdict: 'safe',
            reason: 'partial-signal',
            signals: { lpRemovedPct: 0, destination: '', allowlistHit: 'unknown', sellSimSlippagePct: null, v2ReservePctBelow: null },
        };
    }

    try {
        const sig = await evaluateV2Signals(ctx, position, destination);

        // Allowlist short-circuit
        if (sig.allowlistHit) {
            log.info(
                {
                    ...positionLogFields(position.ref),
                    chain: ctx.chain.name,
                    pair: position.pairOrPoolAddress,
                    destination: destination.toLowerCase(),
                    lockerName: sig.lockerName,
                    op: 'antirug.allowlist-hit',
                },
                'V2 Burn destination is allowlisted — suppressed',
            );
            return {
                verdict: 'allowlisted',
                signals: sig.signals,
                lockerName: sig.lockerName ?? '',
            };
        }

        const allTripped = sig.signal1Tripped && sig.signal2Tripped && sig.signal3Tripped;

        if (allTripped) {
            const evaluation: RugEvaluation = {
                verdict: 'unsafe',
                reason: 'three-signal-trigger',
                signals: sig.signals,
            };
            // Plan 24-19 Task 1 (D-40): the event's first unsafe verdict takes its one action.
            if (event && !event.claim()) {
                logEventAlreadyHandled(ctx, position, event, logEvent);
                return evaluation;
            }
            claimed = event !== undefined;
            // Schedule confirm-blocks gate (synchronous dispatch when
            // confirmBlocks=0). Fire-and-forget at this layer; the gate
            // function handles the dispatch.
            await scheduleConfirmBlocksGate(
                ctx,
                position,
                evaluation,
                'v2',
                destination,
                event?.id,
                logEvent.blockNumber,
                event ? { event, rerun } : undefined,
            );
            return evaluation;
        }

        return {
            verdict: 'safe',
            reason: 'partial-signal',
            signals: sig.signals,
        };
    } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        log.error(
            {
                err: errMsg,
                ...positionLogFields(position.ref),
                chain: ctx.chain.name,
                pair: position.pairOrPoolAddress,
                op: 'antirug.evaluator.v2-error',
            },
            'V2 evaluator threw — verdict=unknown; the rug event stays open and is evaluated again on the next block',
        );
        // Plan 24-24 Task 2 (AUD-ANTIRUG-029, CR-11; AUD-ANTIRUG-030, CR-12): a claim this evaluation took
        // (its confirm gate could not start) is given back, and the event is evaluated again on the next
        // block (closeCompleteRugEvents), so an RPC error never closes a rug as handled-safe.
        if (event) {
            if (claimed) event.release();
            event.markUnknown(rerun);
        }
        return { verdict: 'unknown', reason: errMsg };
    }
}

// ---------------------------------------------------------------------------
// V3 multi-signal AND chain evaluator + Burn grace window
// ---------------------------------------------------------------------------

/**
 * The V3 path's full AND-chain evaluation, invoked synchronously on Collect
 * arrival OR on grace-timeout block-watcher fire. Returns the verdict and
 * (if all-three trip) schedules the confirm-blocks gate before triggering
 * the exit.
 */
async function evaluateV3MultiSignal(
    ctx: ChainContext,
    position: RegisteredPosition,
    logEvent: Log,
    triggerSource: 'collect-arrival' | 'grace-timeout',
    event?: RugEventHandle,
): Promise<RugEvaluation> {
    // Plan 24-24 Task 2 (AUD-ANTIRUG-029, AUD-ANTIRUG-030): this evaluation again, for the event's retry.
    const rerun = (): Promise<RugEvaluation> => evaluateV3MultiSignal(ctx, position, logEvent, triggerSource, event);
    let claimed = false;
    const destination = decodeDestination(logEvent);
    if (!destination) {
        return {
            verdict: 'unknown',
            reason: 'topic-not-recognized',
        };
    }

    try {
        // Plan 24-19 Task 7 (D-42): V3 has no lock suppression, so there is no allowlisted verdict here.
        const sig = await evaluateV3Signals(ctx, position, destination);

        const allTripped = sig.signal1Tripped && sig.signal2Tripped && sig.signal3Tripped;

        if (allTripped) {
            const evaluation: RugEvaluation = {
                verdict: 'unsafe',
                reason: 'three-signal-trigger',
                signals: sig.signals,
            };
            // Plan 24-19 Task 1 (D-40): the event's first unsafe verdict takes its one action.
            if (event && !event.claim()) {
                logEventAlreadyHandled(ctx, position, event, logEvent);
                return evaluation;
            }
            claimed = event !== undefined;
            await scheduleConfirmBlocksGate(
                ctx,
                position,
                evaluation,
                'v3',
                destination,
                event?.id,
                logEvent.blockNumber,
                event ? { event, rerun } : undefined,
            );
            return evaluation;
        }

        return {
            verdict: 'safe',
            reason: 'partial-signal',
            signals: sig.signals,
        };
    } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        log.error(
            {
                err: errMsg,
                ...positionLogFields(position.ref),
                chain: ctx.chain.name,
                pool: position.pairOrPoolAddress,
                triggerSource,
                op: 'antirug.evaluator.v3-error',
            },
            'V3 evaluator threw — verdict=unknown; the rug event stays open and is evaluated again on the next block',
        );
        // Plan 24-24 Task 2 (AUD-ANTIRUG-029, AUD-ANTIRUG-030): as on the V2 path.
        if (event) {
            if (claimed) event.release();
            event.markUnknown(rerun);
        }
        return { verdict: 'unknown', reason: errMsg };
    }
}

/**
 * V3 Burn arrival: hold the burn pending Collect or grace-timeout.
 *
 * Per the LAST-WINS planner discretion (CONTEXT.md D-V3-EVENTS + Test 10d),
 * multiple Burns of the same V3 position (v3PositionKey) within the grace window OVERWRITE the
 * pending entry. The latest Burn's block governs the timeout watcher, up to the bound from the FIRST
 * pending Burn (V3_BURN_GRACE_BOUND_BLOCKS; plan 24-19 Task 8, AUD-ANTIRUG-020).
 */
async function handleV3BurnArrival(ctx: ChainContext, position: RegisteredPosition, burnEvent: Log, event?: RugEventHandle): Promise<void> {
    const poolKey = burnEvent.address.toLowerCase();
    const burnKey = v3PositionKey(burnEvent);
    const burnBlockNumber = burnEvent.blockNumber;
    // Plan 24-19 Task 8 (AUD-ANTIRUG-020): a later Burn of the same position extends the window only
    // up to the bound from the first Burn still pending; the verdict is then evaluated.
    const firstBurnBlockNumber = Math.min(pendingV3Burn.get(burnKey)?.firstBurnBlockNumber ?? burnBlockNumber, burnBlockNumber);
    const timeoutBlockNumber = Math.min(burnBlockNumber + V3_BURN_GRACE_BLOCKS, firstBurnBlockNumber + V3_BURN_GRACE_BOUND_BLOCKS);

    // WR-06: LAST-WINS — if a prior pending Burn exists for this pool,
    // remove ITS block-watcher BEFORE overwriting the entry. Without this,
    // the prior burn's blockHandler would tick forever (its
    // burnBlockNumber !== currentPendingEntry.burnBlockNumber after the
    // replace, but its self-cleanup logic only removes itself when it
    // matches OR when the pending entry is gone — neither of which fires
    // in the LAST-WINS replacement case).
    const priorPending = pendingV3Burn.get(burnKey);
    if (priorPending) {
        offBlockListener(ctx.httpProvider, priorPending.blockHandler, ctx.chain.name, 'antirug.v3-grace.off-failed');
    }

    // Schedule block-watcher for grace timeout. Plan 28-09 (QUAL-02): this is the work; the listener given
    // to on('block') and off('block') is blockHandler below.
    const runTimeout = async (currentBlock: number): Promise<void> => {
        if (currentBlock < timeoutBlockNumber) return;

        // Check pending entry still here AND matches THIS burn (LAST-WINS
        // semantics — if a later burn replaced this entry, only THE latest
        // burn's handler should fire).
        const pending = pendingV3Burn.get(burnKey);
        if (!pending || pending.burnBlockNumber !== burnBlockNumber) {
            // Collect consumed the entry, OR a later Burn replaced it. Either
            // way, this handler has nothing to do.
            offBlockListener(ctx.httpProvider, blockHandler, ctx.chain.name, 'antirug.v3-grace.off-failed');
            return;
        }

        // Grace timeout fired — re-evaluate against current pool state.
        offBlockListener(ctx.httpProvider, blockHandler, ctx.chain.name, 'antirug.v3-grace.off-failed');
        pendingV3Burn.delete(burnKey);
        // Plan 24-19 Task 1 (AUD-ANTIRUG-003 sub-claim 3): nothing for a position that closed meanwhile.
        if (!isRegistered(position)) return;
        // Plan 24-31 Task 13 (AUD-ANTIRUG-039, CR-25): the pending Burn no longer holds the event open or
        // the checkpoint below it, so the evaluation does both until it ends (as dispatchEvent does).
        const state = event ? rugEventStates.get(event) : undefined;
        if (state) state.evaluating += 1;
        markInFlight(ctx.chain.name, burnBlockNumber, true);
        try {
            await evaluateV3MultiSignal(ctx, position, burnEvent, 'grace-timeout', event);
        } finally {
            if (state) state.evaluating -= 1;
            markInFlight(ctx.chain.name, burnBlockNumber, false);
        }
    };
    // Plan 28-09 (QUAL-02, AC-6): the one listener given to on('block') and off('block'). A rejection of
    // the work is logged with its op and then rethrown, so it reaches the process-level handler exactly
    // as the async listener's rejection did before (ethers ignores a listener's return value).
    const blockHandler = (currentBlock: number): void => {
        runTimeout(currentBlock).catch((err: unknown) => {
            log.error(
                { ...positionLogFields(position.ref), chain: ctx.chain.name, pool: poolKey, err, op: 'antirug.v3-grace.handler-failed' },
                'V3 grace watcher failed; passed on to the process-level handler',
            );
            throw err;
        });
    };

    // LAST-WINS: latest burn replaces any prior pending entry. Store the
    // blockHandler so handleV3CollectArrival (and future replacements)
    // can remove it explicitly. WR-06.
    pendingV3Burn.set(burnKey, {
        poolAddress: poolKey,
        position,
        burnEvent,
        burnBlockNumber,
        firstBurnBlockNumber,
        timeoutBlockNumber,
        blockHandler,
        runTimeout,
        event,
    });

    log.info(
        {
            ...positionLogFields(position.ref),
            chain: ctx.chain.name,
            pool: poolKey,
            burnBlock: burnBlockNumber,
            firstBurnBlock: firstBurnBlockNumber,
            timeoutBlock: timeoutBlockNumber,
            boundBlock: firstBurnBlockNumber + V3_BURN_GRACE_BOUND_BLOCKS,
            op: 'antirug.v3-burn-grace-window',
        },
        'V3 Burn held pending Collect or grace timeout',
    );

    // Plan 24-24 Task 2 (AUD-ANTIRUG-037, IN-18): the install is contained (D-01), as the rug-event and
    // escape tickers' are. A failed install alerts once and the rug-event closer runs the grace timeout
    // on the blocks it sees (watcherFailed); nothing is dispatched at once.
    const watcherFailed = (err: unknown): void => {
        const pending = pendingV3Burn.get(burnKey);
        if (!pending || pending.blockHandler !== blockHandler) return;
        pending.watcherFailed = true;
        blockListenerFailed(ctx, position, 'V3 grace window', `v3-grace:${burnKey}`, 'antirug.v3-grace.install-failed', err);
    };
    try {
        void Promise.resolve(ctx.httpProvider.on('block', blockHandler)).catch(watcherFailed);
    } catch (err) {
        watcherFailed(err);
    }
}

/**
 * V3 Collect arrival: consume the pending Burn of the SAME V3 position (if any within grace window;
 * plan 24-19 Task 8, AUD-ANTIRUG-019) and synchronously evaluate the AND chain against current pool
 * state. A pending Burn of another position on the pool stays pending.
 */
async function handleV3CollectArrival(ctx: ChainContext, position: RegisteredPosition, collectEvent: Log, event?: RugEventHandle): Promise<RugEvaluation> {
    const poolKey = collectEvent.address.toLowerCase();
    const collectKey = v3PositionKey(collectEvent);
    const pending = pendingV3Burn.get(collectKey);
    if (pending) {
        // WR-06: explicitly remove the pending Burn's block-watcher so it
        // does not tick forever after the Collect supersedes it. The
        // handler's own self-cleanup logic would NOT fire in this case
        // because the next tick finds pendingV3Burn.get(poolKey) === undefined
        // for ETH-style block timing, but on slower block chains it can
        // still tick once or twice before realising. Explicit off is the
        // safer pattern.
        offBlockListener(ctx.httpProvider, pending.blockHandler, ctx.chain.name, 'antirug.v3-grace.off-failed');
        pendingV3Burn.delete(collectKey);
        log.info(
            {
                ...positionLogFields(position.ref),
                chain: ctx.chain.name,
                pool: poolKey,
                burnBlock: pending.burnBlockNumber,
                collectBlock: collectEvent.blockNumber,
                op: 'antirug.v3-burn-collect-paired',
            },
            'V3 Burn paired with Collect within grace window',
        );
    } else {
        const waiting = [...pendingV3Burn.values()].filter((p) => p.poolAddress === poolKey).map((p) => p.burnBlockNumber);
        if (waiting.length > 0) {
            log.info(
                {
                    ...positionLogFields(position.ref),
                    chain: ctx.chain.name,
                    pool: poolKey,
                    collectBlock: collectEvent.blockNumber,
                    pendingBurnBlocks: waiting,
                    op: 'antirug.v3-collect-unpaired',
                },
                'V3 Collect of another position: the pending Burn on this pool stays pending',
            );
        }
    }
    return evaluateV3MultiSignal(ctx, position, collectEvent, 'collect-arrival', event);
}

// ---------------------------------------------------------------------------
// Plan 19-04b — top-level evaluateRugSignals export
// ---------------------------------------------------------------------------

/**
 * Multi-signal AND chain evaluator + V3 Burn grace window + confirm-after-N
 * blocks gate dispatch coordinator.
 *
 * Topic-based dispatch:
 *   - PAIR_BURN_TOPIC / PAIR_TRANSFER_TOPIC → V2 path → synchronous AND chain.
 *   - POOL_BURN_TOPIC                       → V3 Burn → hold pending Collect
 *                                             or grace-timeout; returns
 *                                             verdict='safe' / 'partial-signal'
 *                                             immediately (the held burn
 *                                             dispatches via the block watcher).
 *   - POOL_COLLECT_TOPIC                    → V3 Collect → consume pending
 *                                             Burn (if any) + synchronous AND
 *                                             chain on Collect.
 *   - other                                  → verdict='unknown', reason='topic-not-recognized'.
 *
 * On the V2 path:
 *   - Allowlist hit → verdict='allowlisted'.
 *   - All three signals trip → verdict='unsafe' + dispatch to confirm-blocks gate.
 *   - Otherwise → verdict='safe' / 'partial-signal'.
 *
 * On the V3 path (Collect arrival):
 *   - Same as V2 path (signal-3 is QuoterV2 sell-sim instead of V2 reserves),
 *     except that there is no allowlisted verdict: V3 has no lock suppression
 *     (plan 24-19 Task 7, D-42).
 *
 * On the V3 path (Burn arrival):
 *   - Sets pendingV3Burn entry + schedules grace-timeout block watcher.
 *   - Returns verdict='safe' / 'partial-signal' to the caller — the actual
 *     verdict is computed asynchronously when EITHER Collect arrives OR the
 *     grace window expires.
 *
 * On RPC error during signal evaluation:
 *   - verdict='unknown', reason carries the error message. Vacuous-pass
 *     unrepresentable per the discriminated-union type contract.
 */
export async function evaluateRugSignals(ctx: ChainContext, position: RegisteredPosition, logEvent: Log, event?: RugEventHandle): Promise<RugEvaluation> {
    const topic0 = logEvent.topics[0];

    if (topic0 === PAIR_BURN_TOPIC || topic0 === PAIR_TRANSFER_TOPIC) {
        return evaluateV2MultiSignal(ctx, position, logEvent, event);
    }

    if (topic0 === POOL_BURN_TOPIC) {
        await handleV3BurnArrival(ctx, position, logEvent, event);
        // Held pending Collect / grace-timeout. The actual verdict fires
        // asynchronously through the block watcher; we return a placeholder
        // 'safe' / 'partial-signal' here.
        const placeholderSignals: RugSignals = {
            lpRemovedPct: 0,
            destination: decodeDestination(logEvent) ?? '',
            allowlistHit: 'unknown',
            sellSimSlippagePct: null,
            v2ReservePctBelow: null,
        };
        return {
            verdict: 'safe',
            reason: 'partial-signal',
            signals: placeholderSignals,
        };
    }

    if (topic0 === POOL_COLLECT_TOPIC) {
        return handleV3CollectArrival(ctx, position, logEvent, event);
    }

    log.warn(
        {
            ...positionLogFields(position.ref),
            chain: ctx.chain.name,
            address: logEvent.address,
            topic: topic0,
            op: 'antirug.evaluator.unknown-topic',
        },
        'Unknown topic in anti-rug evaluator — verdict=unknown',
    );
    return { verdict: 'unknown', reason: 'topic-not-recognized' };
}
