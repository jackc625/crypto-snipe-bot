// src/anti-rug/registry.ts
// Phase 25 plan 25-17 (CLEAN-03, R4): the anti-rug position registry, a state leaf.
//
// The registry and the per-position state its teardown clears used to live in detector.ts, so the
// exit engine imported the detector to unregister a closed position, and the detector imports the
// exit engine (through exitTrigger and dryRunOutcomes): import cycle 1. This module holds that state
// and its state-only operations; it imports only types, ../utils/positionRef, ../utils/logger and
// ../guards/*, so nothing it imports reaches src/exitEngine.ts. The exit engine imports anti-rug code
// only from here. The functions are the detector's, moved unchanged, and they log through the
// detector's logger bindings (module 'antiRug:detector'), so every log line is byte-identical.
//
// The one exit-engine call that is not a state operation is the reorg restore's re-registration
// (restoreHeldAfterReorg): it must also arm the chain's rug-log listener, and the listener reaches the
// exit engine through the dispatch, so it cannot be a static import from here. The detector binds its
// registerAntiRugPosition with bindAntiRugArm when it loads (the bot imports the detector statically,
// so that happens before any position exists), and armAntiRugPosition calls it. Unbound, the arm
// rejects with code ANTIRUG_ARM_UNBOUND, which the restore's existing catch logs and alerts as
// "anti-rug NOT re-armed", like any failed re-registration; it is never silent.

import type { Log } from 'ethers';
import type { ChainContext, DexConfig } from '../chain/index.ts';
import type { LpBaselineRow, RugEvaluation } from './types.ts';
import { asTradeId, positionKey, positionLogFields, type PositionRef } from '../chain/positionRef.ts';
import { logger } from '../infra/logger.ts';
import { EPOCH } from '../infra/epoch.ts';
import { registerSingleton } from '../infra/singleton.ts';

const log = logger.child({ module: 'antiRug:detector' });

/**
 * Plan 28-09 (QUAL-02, AC-6, AC-7): remove an anti-rug block listener. ethers 6's `off` is async; on
 * ethers 6.17 it does not reject for 'block' (the polling subscriber's stop only clears its timer), and
 * a rejection would be logged with `op` here. The listener given is the one given to `on`. Plan 28-13: it
 * lives here (not in detectorLog.ts, a piece of the detector's split) so the registry may use it (R-FRAGMENT).
 */
export function offBlockListener(provider: ChainContext['httpProvider'], listener: (block: number) => void, chain: string, op: string): void {
    Promise.resolve(provider.off('block', listener)).catch((err: unknown) => {
        log.warn({ chain, err, op }, 'An anti-rug block listener could not be removed');
    });
}

// ---------------------------------------------------------------------------
// Types — the registered position and the per-position state
// ---------------------------------------------------------------------------

/**
 * One registered position. Plan 19-04b's `evaluateRugSignals` receives this
 * shape and uses it to look up the V2 reserves baseline vs current state,
 * the V3 active-liquidity baseline, and the fee tier for the V3 sell-sim.
 */
export interface RegisteredPosition {
    /**
     * Phase 24 plan 24-10 Task 4 (AUD-BUY-002, OD-27, D-12): the position's identity, its trades row
     * or, while that row cannot be written, its buy intent (keyed by positionKey).
     */
    ref: PositionRef;
    /**
     * A read-only mirror of `ref` for readers of the record (log lines, the dashboard, tests): the trade id
     * of a trade reference, null for an intent reference. Never a registry key (positionKey(ref) is).
     */
    tradeId: number | null;
    /** Where the baseline came from: the lp_baseline row, or a chain read held in memory (an intent reference). */
    baselineSource: 'stored' | 'memory';
    chain: string;
    tokenAddress: string;
    /** Lowercased pair (V2) or pool (V3) address. */
    pairOrPoolAddress: string;
    dex: DexConfig;
    /** V3 fee tier (e.g. 3000); null for V2. */
    feeTier: number | null;
    /** Snapshot from Plan 19-01's lp_baseline table at buy success. */
    baseline: LpBaselineRow;
    /** Discriminator derived from `dex.dexType`. */
    poolType: 'v2' | 'v3';
}

/**
 * The matched logs of one transaction, for one position: one rug event (events.ts rugEventIdOf).
 *
 * Each log is evaluated ON ARRIVAL together with every earlier log of its event (no wait for the
 * block's other logs or the next block header: at confirmBlocks 0 the exit is dispatched from the
 * log whose evidence makes the verdict unsafe, as the per-log dispatch did). The first unsafe
 * verdict claims the event ('unsafe'): it starts the event's one confirm gate (or exit), and a
 * later log of the event is logged and ignored. A safe, allowlisted or unknown verdict leaves the
 * event open, so a later log of the same transaction re-evaluates with all the evidence; the event
 * is closed as handled-safe only once its block's logs are complete (the next block the detector
 * sees, or the end of an HTTP poll, which returns whole blocks). Before, every matched log started
 * its own confirm gate and exit and each counted toward the breaker, so one real removal (three
 * matched logs, UFV-06) tripped the default threshold of 3 by itself.
 */
export interface RugEventState {
    id: string;
    txHash: string;
    blockNumber: number;
    logs: Log[];
    /**
     * 'closed-unevaluated' (plan 24-24 Task 2, AUD-ANTIRUG-029): an evaluation that kept failing for
     * retryBlocks blocks; alerted once (retryRugEvent), later logs of it are ignored.
     */
    status: 'open' | 'unsafe' | 'closed-safe' | 'closed-unevaluated';
    /**
     * Plan 24-19 Task 3 (AUD-ANTIRUG-021): an LP Transfer into the pair or to 0x0 (a step of a
     * burn) that waited for its Burn. Judged by its own `to` when the block closes without one.
     */
    awaitingBurn: Log | null;
    /**
     * Plan 24-24 Task 2 (AUD-ANTIRUG-029, CR-11; AUD-ANTIRUG-030, CR-12): an evaluation of the event
     * that ended without a verdict (its reads threw, or its claimed confirm gate could not start) and
     * is run again, once per new block, while the event stays open (so the checkpoint stays below it),
     * for at most retryBlocks blocks. null when no evaluation is owed.
     */
    retry: RugEventRetry | null;
    /**
     * Plan 24-31 Task 13 (AUD-ANTIRUG-039, CR-25, D-40): evaluations of the event running now (a log's
     * evaluation in dispatchEvent, the V3 grace-timeout evaluation). The event is not closed while one
     * runs, so an evaluation that ends without a verdict after the next block still owes its retry.
     */
    evaluating: number;
}

interface RugEventRetry {
    /** The evaluation to run again (the last one that ended without a verdict). */
    rerun: () => Promise<unknown>;
    /** A run is owed (the last run ended without a verdict, or none ran yet). */
    due: boolean;
    /** New blocks seen while the retry is pending (the bound counts these). */
    blocksSeen: number;
    lastBlock: number | null;
    inFlight: boolean;
}

/**
 * The anti-rug escape of one position: started by a confirmed unsafe verdict, kept until the escape
 * sells or the position genuinely closes (unregister). One attempt is in flight at a time per
 * position; a failed attempt (refused, timed out at its watchdog, thrown, or behind a stuck nonce it
 * could not take over, D-57) is retried on each new block, one attempt at a time on the anti-rug
 * path (executeFullSell 'anti-rug', priority lane), for at most `retryBlocks` blocks, then
 * `antirug.retry.exhausted` alerts and the position stays failed-held and monitored. Plan 24-27
 * (AUD-ANTIRUG-038, operator ruling D-453, refining D-40): a block counts toward `retryBlocks` only
 * while no attempt of the escape is running, so the window measures the time between attempts. Since
 * AUD-EXIT-032 one attempt may run to its exit's ladder bound (657 s on ETH), longer than the window
 * (25 x 12 s); before, its blocks counted too, so a long attempt that failed was never retried. Every
 * attempt carries the rug event id that started it, so the breaker counts the event
 * once however many attempts fail; a later rug event (another removal transaction) takes the escape
 * over with its own id and restarts the window. Before, the detector discarded the dispatch result
 * and kept no pending state, so a failed escape was never tried again (only a new LP log could
 * re-trigger it).
 */
export interface PendingEscape {
    position: RegisteredPosition;
    evaluation: RugEvaluation;
    rugEventId: string | undefined;
    /** Plan 24-19 Task 10 (AUD-DASH-003): the rug event's block, for the dry-run evidence row. */
    eventBlock: number | undefined;
    attempts: number;
    blocksSeen: number;
    lastBlock: number | null;
    inFlight: boolean;
}

// ---------------------------------------------------------------------------
// Module-level state
// ---------------------------------------------------------------------------

registerSingleton('antiRugRegistry', import.meta.filename, EPOCH);

/**
 * positionRegistry shape: Map<chain, Map<addr, RegisteredPosition[]>>
 *   - Outer key: chain.name (e.g. 'eth'). Per-chain isolation.
 *   - Inner key: lowercased pair/pool address.
 *   - Value: ARRAY of registered positions on that address. Handles the
 *     rare case of multiple positions on the same pair (Test 20).
 */
export const positionRegistry = new Map<string, Map<string, RegisteredPosition[]>>();

/** Per chain: position -> (event id -> event). Keyed by the record, so a rebind keeps its events. */
export const rugEvents = new Map<string, Map<RegisteredPosition, Map<string, RugEventState>>>();

/** Per chain: the escapes still pending, keyed by the registered record. */
export const pendingEscapes = new Map<string, Map<RegisteredPosition, PendingEscape>>();

/** Per chain: the block listener that retries pending escapes, installed while any is pending. */
export const escapeTickers = new Map<string, { provider: ChainContext['httpProvider']; handler: (block: number) => void }>();

// ---------------------------------------------------------------------------
// State-only operations
// ---------------------------------------------------------------------------

/** Forget a position's events (its registration ended). */
function forgetRugEvents(chain: string, position: RegisteredPosition): void {
    rugEvents.get(chain)?.delete(position);
}

/** The position is still registered (held and monitored). */
export function isRegistered(position: RegisteredPosition): boolean {
    return positionRegistry.get(position.chain)?.get(position.pairOrPoolAddress)?.includes(position) ?? false;
}

export function stopEscapeTickerIfIdle(chainName: string): void {
    const perChain = pendingEscapes.get(chainName);
    if (perChain && perChain.size > 0) return;
    pendingEscapes.delete(chainName);
    const ticker = escapeTickers.get(chainName);
    if (!ticker) return;
    offBlockListener(ticker.provider, ticker.handler, chainName, 'antirug.escape.ticker-off-failed');
    escapeTickers.delete(chainName);
}

/**
 * Unregister a position from the anti-rug detector.
 *
 * Removes the entry by tradeId from whichever inner-map bucket holds it
 * across the chain's registry. If the bucket becomes empty, the address
 * key is deleted entirely so the filter address-list shrinks on the next
 * `startChainAntiRugListener` call.
 *
 * If the chain has zero positions remaining, the WS subscription is LEFT
 * RUNNING with an empty address list (saves reconnect cost on the next
 * buy; planner discretion per <interfaces>).
 *
 * Called from Plan 19-05's full-close cleanup hook at exitEngine.ts:504.
 */
export function unregisterAntiRugPosition(chain: string, ref: PositionRef): void {
    const perChain = positionRegistry.get(chain);
    if (!perChain) return;
    const key = positionKey(ref);

    for (const [addr, bucket] of perChain.entries()) {
        const idx = bucket.findIndex((p) => positionKey(p.ref) === key);
        // Plan 28-12 (QUAL-07): the position is read once; none in this bucket (index -1) goes on as before.
        const gone = bucket[idx];
        if (gone !== undefined) {
            bucket.splice(idx, 1);
            forgetRugEvents(chain, gone);
            // Plan 24-19 Task 2: a genuine close ends the position's pending escape.
            pendingEscapes.get(chain)?.delete(gone);
            stopEscapeTickerIfIdle(chain);
            if (bucket.length === 0) {
                perChain.delete(addr);
            }
            log.info(
                {
                    ...positionLogFields(ref),
                    chain,
                    pair: addr,
                    op: 'antirug.unregister',
                },
                'Anti-rug position unregistered',
            );
            return;
        }
    }

    // Non-existent tradeId is a no-op (matches the plan's <behavior>).
}

/**
 * Phase 24 plan 24-10 Task 4 (AUD-BUY-002, OD-27, D-12): move a registered position to another
 * identity in place (an intent-identity position whose trades row was just written gets its trade
 * id): the registration, its subscription and its in-memory baseline stay; only the key and the
 * baseline's source change (the caller has stored the same reading for the new trade id). Returns
 * false when no position is registered under `from`. Synchronous, so the caller's rebind of the exit
 * monitor and this happen in one step.
 */
export function rebindAntiRugPosition(chain: string, from: PositionRef, to: PositionRef): boolean {
    const perChain = positionRegistry.get(chain);
    if (!perChain) return false;
    const key = positionKey(from);
    for (const bucket of perChain.values()) {
        const p = bucket.find((x) => positionKey(x.ref) === key);
        if (!p) continue;
        p.ref = to;
        const tradeId = asTradeId(to);
        p.tradeId = tradeId;
        if (tradeId !== null) {
            p.baselineSource = 'stored';
            p.baseline = { ...p.baseline, tradeId };
        }
        log.info(
            { ...positionLogFields(to), from: positionKey(from), chain, pair: p.pairOrPoolAddress, op: 'antirug.rebind' },
            'Anti-rug position rebound to its trade row',
        );
        return true;
    }
    return false;
}

/**
 * Return a flat list of all positions registered on a chain.
 *
 * Consumed by:
 *   - The detector's startChainAntiRugListener to build the address-union
 *     filter on every (re-)subscription.
 *   - Plan 19-04c's resumeAntiRugMonitoring path (`getLogs` backfill needs
 *     to know which addresses to query).
 *   - Plan 19-06's dashboard for the "open positions monitored" tile.
 */
export function getRegisteredPositions(chain: string): RegisteredPosition[] {
    const perChain = positionRegistry.get(chain);
    if (!perChain) return [];
    const out: RegisteredPosition[] = [];
    for (const bucket of perChain.values()) {
        for (const p of bucket) {
            out.push(p);
        }
    }
    return out;
}

/**
 * Test-only: clear exactly this module's state (the registry, the rug events, the pending escapes and
 * their block listeners). The detector's `_resetRegistryForTesting` calls it as part of the full
 * anti-rug reset. The arm binding is not state: the detector sets it once at load.
 */
export function _resetRegistryStateForTesting(): void {
    positionRegistry.clear();
    rugEvents.clear();
    for (const [chain, t] of escapeTickers) offBlockListener(t.provider, t.handler, chain, 'antirug.escape.ticker-off-failed');
    escapeTickers.clear();
    pendingEscapes.clear();
}

// ---------------------------------------------------------------------------
// The late-bound arm (the reorg restore's re-registration)
// ---------------------------------------------------------------------------

/** The detector's registerAntiRugPosition, as the reorg restore calls it. */
type AntiRugArmFn = (
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    pairOrPoolAddress: string,
    ref: PositionRef,
    feeTier: number | null,
) => Promise<void>;

let boundArm: AntiRugArmFn | undefined;

/** The detector binds its registerAntiRugPosition here once, when it loads. */
export function bindAntiRugArm(fn: AntiRugArmFn): void {
    boundArm = fn;
}

/**
 * Register (and arm) a position through the detector's bound registerAntiRugPosition. The bound
 * function's own promise is returned, so a caller awaits exactly what it awaited before. With nothing
 * bound the promise rejects with an Error whose code is ANTIRUG_ARM_UNBOUND (never a silent no-op).
 */
export function armAntiRugPosition(...args: Parameters<AntiRugArmFn>): Promise<void> {
    const arm = boundArm;
    if (!arm) {
        return Promise.reject(
            Object.assign(new Error('ANTIRUG_ARM_UNBOUND: the anti-rug detector has not bound its registerAntiRugPosition; the position is NOT re-armed'), {
                code: 'ANTIRUG_ARM_UNBOUND',
            }),
        );
    }
    return arm(...args);
}
