import type { Log } from 'ethers';
import type { RegisteredPosition, RugEventState } from './registry.ts';

// ---------------------------------------------------------------------------
// Plan 19-04b — V3 Burn-without-Collect grace window state
// ---------------------------------------------------------------------------

/**
 * Default V3 Burn-without-Collect grace window in blocks (planner discretion,
 * see SUMMARY §"V3_BURN_GRACE_BLOCKS default"). On a V3 Pool.Burn event, the
 * pending entry holds the burn pending EITHER (i) a Pool.Collect arrival
 * within the grace window OR (ii) the grace-timeout block-watcher firing.
 *
 * In v6.17 this is a hardcoded module-level constant. v6.18 may promote to
 * `ctx.chain.antiRug.v3BurnGraceBlocks` if operational data shows a need to
 * tune per chain.
 */
export const V3_BURN_GRACE_BLOCKS = 5;

/**
 * Plan 24-19 Task 8 (AUD-ANTIRUG-020, D-42): the bound, in blocks from the FIRST pending Burn of a
 * V3 position, past which later Burns of that position no longer extend the grace window. Three
 * grace windows (15 blocks, about 3 minutes on Ethereum): a staged withdrawal (several Burns, each
 * with its Collect) has room to complete, while repeated Burns can postpone the verdict by at most
 * two grace windows beyond a single Burn's. Before, every Burn restarted the 5-block window, so a
 * Burn every few blocks kept a rug from ever being evaluated until the Burns stopped.
 */
export const V3_BURN_GRACE_BOUND_BLOCKS = V3_BURN_GRACE_BLOCKS * 3;

interface PendingV3Burn {
    poolAddress: string;
    position: RegisteredPosition;
    burnEvent: Log;
    burnBlockNumber: number;
    /** Plan 24-19 Task 8 (AUD-ANTIRUG-020): the block of the first Burn of this position still pending. */
    firstBurnBlockNumber: number;
    // min(burnBlockNumber + V3_BURN_GRACE_BLOCKS, firstBurnBlockNumber + V3_BURN_GRACE_BOUND_BLOCKS)
    timeoutBlockNumber: number;
    // WR-06: track the block-watcher handler so it can be explicitly
    // removed when the pending entry is consumed by handleV3CollectArrival
    // (the Collect path superseded the grace-timeout) OR replaced by a
    // LAST-WINS Burn within the grace window. Without this reference, the
    // handler's own self-cleanup logic was scoped to the wrong closure
    // (the new evaluator's chain didn't have access to the prior burn's
    // blockHandler), causing it to tick forever once its `pending` entry
    // no longer matched its burnBlockNumber.
    // Plan 28-09 (QUAL-02, AC-6): the listener given to on('block') and off('block'). It starts
    // `runTimeout` and returns nothing.
    blockHandler: (currentBlock: number) => void;
    /** Plan 28-09: the grace timeout's work, which the rug-event closer runs itself when watcherFailed. */
    runTimeout: (currentBlock: number) => Promise<void>;
    /** Plan 24-19 Task 1 (D-40): the Burn's rug event, claimed by a grace-timeout unsafe verdict. */
    event?: RugEventHandle;
    /**
     * Plan 24-24 Task 2 (AUD-ANTIRUG-037): the grace watcher's block listener could not be installed;
     * the rug-event closer runs its timeout on the blocks it sees instead.
     */
    watcherFailed?: boolean;
}

/**
 * Pending V3 Burn entries keyed by the V3 position the Burn names (v3PositionKey: pool, owner,
 * tickLower, tickUpper; plan 24-19 Task 8, AUD-ANTIRUG-019). The value is the MOST RECENT Burn of
 * that position held pending re-evaluation (LAST-WINS — see SUMMARY §"Multiple Burns within grace
 * window").
 *
 * pendingV3Burn lifecycle:
 *   - Set in handleV3BurnArrival when a Pool.Burn arrives.
 *   - Cleared in handleV3CollectArrival when a Pool.Collect of the SAME position (same pool, owner
 *     and tick range) arrives within the grace window (the Collect's evaluation supersedes the
 *     held Burn). A Collect of another position leaves it pending.
 *   - Cleared in the grace-timeout block-watcher's `evaluateV3MultiSignal`
 *     call when the grace window elapses without a Collect.
 *   - Cleared by `_clearPendingV3BurnForTesting` / `_resetRegistryForTesting`
 *     in unit tests.
 */
export const pendingV3Burn = new Map<string, PendingV3Burn>();

/**
 * Plan 24-19 Task 8 (AUD-ANTIRUG-019, D-42): the V3 position a Pool.Burn or Pool.Collect names.
 * Both events index owner, tickLower and tickUpper as topics[1..3], so the key is the pool plus
 * those three topics, lower-cased as they appear in the log. Before, pending Burns were keyed by
 * pool alone, so any Collect on the pool (another owner's fee collection on another range)
 * consumed a rug's pending Burn and the Burn was never evaluated.
 */
export function v3PositionKey(logEvent: Log): string {
    const t = logEvent.topics;
    return [logEvent.address, t[1] ?? '', t[2] ?? '', t[3] ?? ''].map((part) => part.toLowerCase()).join('|');
}

// ---------------------------------------------------------------------------
// Phase 24 plan 24-19 Task 1 (AUD-ANTIRUG-003, OD-47, D-40): one rug event, one action
// ---------------------------------------------------------------------------

/** What an evaluation is told about the rug event of the log it evaluates. */
export interface RugEventHandle {
    readonly id: string;
    /** The event's logs seen so far, the evaluated one included, in arrival order. */
    readonly logs: readonly Log[];
    /** Take the event's one unsafe action; false when an earlier log of the event already took it. */
    claim(): boolean;
    /**
     * Plan 24-24 Task 2 (AUD-ANTIRUG-030): give back a claim this evaluation took when its action (the
     * confirm gate) could not start, so the event is open again and its retry can re-evaluate it.
     */
    release(): void;
    /**
     * Plan 24-24 Task 2 (AUD-ANTIRUG-029): this evaluation ended without a verdict; `rerun` is run again
     * on the next block (within retryBlocks) while the event stays open.
     */
    markUnknown(rerun: () => Promise<unknown>): void;
    /** Plan 24-19 Task 3: this LP Transfer waits for the Burn that names the withdrawal's destination. */
    awaitBurn(transfer: Log): void;
}

/** The event state behind each handle given to an evaluation (the V3 grace timeout finds its event here). */
export const rugEventStates = new WeakMap<RugEventHandle, RugEventState>();

export function rugEventHandle(ev: RugEventState): RugEventHandle {
    const handle: RugEventHandle = {
        id: ev.id,
        logs: ev.logs,
        claim: () => {
            if (ev.status === 'unsafe') return false;
            ev.status = 'unsafe';
            return true;
        },
        release: () => {
            if (ev.status === 'unsafe') ev.status = 'open';
        },
        markUnknown: (rerun: () => Promise<unknown>) => {
            // A verdict another log of the event reached meanwhile (claimed, or closed unevaluated) needs
            // no retry. Plan 24-31 Task 13 (AUD-ANTIRUG-039, CR-25): an event closed as handled-safe while
            // this evaluation ran is reopened, so an evaluation without a verdict is never lost.
            if (ev.status === 'closed-safe') ev.status = 'open';
            if (ev.status !== 'open') return;
            if (ev.retry) {
                ev.retry.rerun = rerun;
                ev.retry.due = true;
            } else {
                ev.retry = { rerun, due: true, blocksSeen: 0, lastBlock: null, inFlight: false };
            }
        },
        awaitBurn: (transfer: Log) => {
            ev.awaitingBurn = transfer;
        },
    };
    rugEventStates.set(handle, ev);
    return handle;
}

/** The same log (a duplicate delivery): same transaction, same position in the block. */
export function sameLog(a: Log, b: Log): boolean {
    return a.transactionHash === b.transactionHash && a.index === b.index && a.blockHash === b.blockHash;
}

// ---------------------------------------------------------------------------
// Phase 24 plan 24-19 Task 2 (AUD-ANTIRUG-004, OD-45, D-40, D-03, D-57): a failed escape is retried
// ---------------------------------------------------------------------------

/**
 * Plan 24-24 Task 3 (AUD-ANTIRUG-033, WR-20): per chain, the rug-event block of every confirm gate
 * that is armed (from its scheduling until it dispatches, de-trips, gives up or cannot install), keyed
 * by the gate. fullyEvaluatedThrough holds the processed checkpoint below these blocks and below every
 * pending escape's event block, so a stop while a gate waits or an escape keeps failing leaves the rug's
 * block above the stored checkpoint, and the restart's backfill reads it again (nothing is persisted).
 */
export const pendingGates = new Map<string, Map<object, number>>();

export function holdForGate(chainName: string, gate: object, eventBlock: number | undefined): void {
    if (eventBlock === undefined) return;
    let perChain = pendingGates.get(chainName);
    if (!perChain) {
        perChain = new Map();
        pendingGates.set(chainName, perChain);
    }
    perChain.set(gate, eventBlock);
}

export function releaseGateHold(chainName: string, gate: object): void {
    const perChain = pendingGates.get(chainName);
    if (!perChain) return;
    perChain.delete(gate);
    if (perChain.size === 0) pendingGates.delete(chainName);
}

/**
 * Plan 19-04b test hook: clear ONLY the pendingV3Burn map. Used by
 * detectorEvaluator.test.ts to reset grace-window state between tests
 * without disturbing the position registry.
 */
export function _clearPendingV3BurnForTesting(): void {
    pendingV3Burn.clear();
}

/**
 * Plan 19-04b test hook: inspect a pendingV3Burn entry by pool address
 * (lowercased). Returns the newest pending entry on the pool (entries are keyed per V3 position
 * since plan 24-19 Task 8), or undefined. Used by Test 10d (LAST-WINS verification) to confirm the
 * latest Burn replaces the prior.
 */
export function _getPendingV3BurnForTesting(poolAddress: string): PendingV3Burn | undefined {
    const pool = poolAddress.toLowerCase();
    let found: PendingV3Burn | undefined;
    for (const p of pendingV3Burn.values()) if (p.poolAddress === pool && (!found || p.burnBlockNumber >= found.burnBlockNumber)) found = p;
    return found;
}
