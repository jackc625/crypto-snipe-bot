import type { Log } from 'ethers';
import type { ChainContext } from '../chain/index.ts';
import { positionLogFields } from '../chain/positionRef.ts';
import type { RugEvaluation } from './types.ts';
import { positionRegistry, type RegisteredPosition } from './registry.ts';
import { log } from './detectorLog.ts';
import { type RugEventHandle, rugEventHandle, sameLog } from './eventState.ts';
import { markInFlight } from './checkpoints.ts';
import { evaluateRugSignals } from './signals/evaluate.ts';
import { rugEventFor } from './rugEvents.ts';

// ---------------------------------------------------------------------------
// evaluateRugSignals shim — Plan 19-04b real implementation
// ---------------------------------------------------------------------------

/**
 * Module-scoped reference to the active evaluator. Defaulted to the real
 * implementation (`evaluateRugSignalsImpl`) shipped by this plan; the
 * `_setEvaluateRugSignalsForTesting` hook lets Plan 19-04a's existing tests
 * inject a spy without breaking the dispatch-routing behavior of the WS
 * subscription.
 *
 * Plan 19-04a's tests are preserved because the shim STILL gets called from
 * dispatchEvent (line ~556) via the let-bound reference; the only change
 * vs Plan 19-04a is that the DEFAULT value points to the real evaluator,
 * not the warn-only stub.
 */
let evaluateRugSignalsShim: (ctx: ChainContext, position: RegisteredPosition, logEvent: Log, event?: RugEventHandle) => Promise<unknown>;

// ---------------------------------------------------------------------------
// Test hooks (underscore-prefixed exports)
// ---------------------------------------------------------------------------

/**
 * Inject a custom evaluateRugSignals function for testing.
 *
 * Plan 19-04a's unit tests (`test/unit/anti-rug/detectorRegistry.test.ts`)
 * pass a `vi.fn()` here to assert dispatch-routing behavior. Plan 19-04b
 * may also use this hook for its own tests or replace the module-level
 * shim outright.
 */
export function _setEvaluateRugSignalsForTesting(
    fn: (ctx: ChainContext, position: RegisteredPosition, logEvent: Log, event?: RugEventHandle) => Promise<unknown>,
): void {
    evaluateRugSignalsShim = fn;
}

// ---------------------------------------------------------------------------
// Internal: dispatchEvent — log → position(s) → evaluateRugSignals
// ---------------------------------------------------------------------------

/**
 * Route a log event to all positions registered on its address.
 *
 * - Extract `address = logEvent.address.toLowerCase()`.
 * - Look up `positions = positionRegistry[ctx.chain.name][address] ?? []`.
 * - For each position, call `evaluateRugSignals(ctx, position, logEvent)`.
 *   Plan 19-04b lands the actual evaluator; this plan's test mocks it via
 *   `_setEvaluateRugSignalsForTesting`.
 * - Unknown addresses (not in the inner map) silently drop — the WS
 *   subscription's address filter SHOULD prevent these, but a defence-
 *   in-depth lookup costs nothing and protects against filter mis-config.
 *
 * The function is NOT exported — internal dispatch only. Plan 19-04b can
 * extend it inline (since both plans share this file) when wiring the
 * evaluator's return-value handling (verdict='unsafe' → confirm-after-N
 * delay queue, verdict='allowlisted' → suppressed-event log line, etc.).
 */
export async function dispatchEvent(ctx: ChainContext, logEvent: Log, source: 'live' | 'backfill' = 'live'): Promise<void> {
    const chainName = ctx.chain.name;
    const lcAddress = logEvent.address.toLowerCase();
    const perChain = positionRegistry.get(chainName);
    if (!perChain) return;
    const positions = perChain.get(lcAddress);
    if (!positions || positions.length === 0) {
        // Not one of ours — silent drop per Test A5.
        return;
    }

    // WR-02: snapshot the positions bucket at dispatch start. The
    // evaluator awaits internally (RPC + DB), which yields to the event
    // loop. If unregisterAntiRugPosition fires during the await (e.g. a
    // trailing-stop timer on a sibling position closes it via
    // executeFullSell → unsubscribeAntiRug → bucket.splice mid-iteration),
    // iterating the live bucket would skip the still-registered sibling.
    // Snapshot pattern matches the V3 grace-window block-handler pattern.
    //
    // Phase 21.2 / Plan 21.2-07 (D-NONCE-AUTHORITY-ALL + Finding D): the
    // anti-rug-triggered sell flows detector → scheduleConfirmBlocksGate →
    // triggerAntiRugExit (exitTrigger.ts) → executeFullSell. The actual signing
    // submits (token approval + the escalated/public-fallback sell, and the
    // serial-worker drain) are ALL wrapped in
    // withNonceLock(ctx.chain.name, ctx.wallet.address, ...) inside executeFullSell — so the
    // anti-rug sell is nonce-serialized with every other signing site of its chain.
    // The detector itself signs nothing; it must NEVER unregister a still-held
    // position on a FAILED exit — executeFullSell's balance-truth catch
    // (21.2-07) keeps anti-rug registered + re-arms the poll timer while
    // balanceOf > dust, and only this unregisterAntiRugPosition runs on a
    // GENUINE close (balanceOf <= dust). PRESERVE the snapshot-before-await
    // idiom below for that exact race.
    const positionsSnapshot = positions.slice();
    for (const position of positionsSnapshot) {
        // Plan 24-19 Task 1 (AUD-ANTIRUG-003, D-40): the log joins its rug event's evidence, read
        // synchronously here (before any await), and is evaluated at once with every earlier log of
        // the event; a log of an event already handled is logged and ignored.
        const ev = rugEventFor(ctx, position, logEvent);
        if (ev.status !== 'open') {
            log.info(
                {
                    ...positionLogFields(position.ref),
                    chain: chainName,
                    pair: lcAddress,
                    rugEventId: ev.id,
                    status: ev.status,
                    logIndex: logEvent.index,
                    op: 'antirug.event.log-ignored',
                },
                'Anti-rug log of a rug event already handled — ignored',
            );
            continue;
        }
        if (!ev.logs.some((l) => sameLog(l, logEvent))) ev.logs.push(logEvent);
        const handle = rugEventHandle(ev);
        // Plan 24-19 Task 4 (D-41): the processed checkpoint stays below a block still being evaluated.
        // Plan 24-31 Task 13 (AUD-ANTIRUG-039, CR-25): and the event stays open while it is evaluated.
        ev.evaluating += 1;
        markInFlight(chainName, logEvent.blockNumber, true);
        try {
            // Plan 19-04b lands the actual evaluator; the let-shim above
            // routes through it. Failure is logged but does not break the
            // dispatch loop for sibling positions on the same pair.
            const evaluation = (await evaluateRugSignalsShim(ctx, position, logEvent, handle)) as RugEvaluation | undefined;
            if (source === 'backfill' && evaluation?.verdict === 'unsafe') {
                log.warn(
                    {
                        ...positionLogFields(position.ref),
                        chain: chainName,
                        pair: lcAddress,
                        rugEventId: ev.id,
                        evaluation,
                        blockNumber: logEvent.blockNumber,
                        op: 'antirug.backfill.unsafe',
                    },
                    'Backfilled unsafe verdict for a held position — acted on through its rug event (exit if still unsafe at the confirm gate)',
                );
            }
        } catch (err) {
            log.error(
                {
                    err,
                    ...positionLogFields(position.ref),
                    chain: chainName,
                    pair: lcAddress,
                    op: 'antirug.dispatch.evaluator-error',
                },
                'Anti-rug evaluator threw — continuing with next position',
            );
        } finally {
            ev.evaluating -= 1;
            markInFlight(chainName, logEvent.blockNumber, false);
        }
    }
}

// Wire the let-shim to the real implementation. Plan 19-04a's tests inject
// a spy via `_setEvaluateRugSignalsForTesting`; that hook overwrites this
// reference. The default (this module-load-time assignment) is the real
// evaluator, imported from ./signals/evaluate.ts.
evaluateRugSignalsShim = evaluateRugSignals;
