// src/anti-rug/detector.ts
// Phase 19 / Plan 19-04a — Anti-rug detector FOUNDATION skeleton.
//
// This file ships the position-registry plumbing, the WS subscription
// skeleton with topic-filter union, the dispatch router, and the chunked
// getLogs primitive. Plans 19-04b (multi-signal evaluator) and 19-04c
// (WS lifecycle: heartbeat + reconnect + backfill + HTTP polling fallback)
// extend this skeleton in later waves.
//
// PUBLIC SURFACE (consumed by Plans 19-04b / 19-04c / 19-05):
//   - registerAntiRugPosition(ctx, dex, tokenAddress, pairOrPoolAddress, ref, feeTier, memoryBaseline?)
//   - unregisterAntiRugPosition(chain, ref)
//   - rebindAntiRugPosition(chain, from, to)   (plan 24-10: an intent-identity position gets its trade id)
//   - startChainAntiRugListener(ctx)       — SKELETON; full lifecycle in 19-04c
//   - getLogsForBackfill(ctx, fromBlock, toBlock, addresses, topics)
//   - getRegisteredPositions(chain)        — flat list (resume/backfill helper)
//
// TEST HOOK (private surface, exported with underscore prefix):
//   - _setEvaluateRugSignalsForTesting(fn) — Plan 19-04b ships the real
//     evaluateRugSignals; this plan's unit tests inject a spy via this hook
//     because dispatchEvent calls evaluateRugSignals BEFORE 19-04b lands.
//   - _resetRegistryForTesting()           — clears positionRegistry +
//     chainState between unit tests so per-chain state doesn't bleed.
//
// DESIGN DECISIONS (see 19-04a-SUMMARY.md for the full rationale):
//
//   1. positionRegistry shape: Map<chain, Map<addr, RegisteredPosition[]>>
//      - Outer key: chain.name (e.g. 'eth'). Per-chain isolation.
//      - Inner key: lowercased pair/pool address.
//      - Value: ARRAY of registered positions on that address. Handles the
//        rare case of multiple positions on the same pair (Test 20).
//
//   2. chainState shape: Map<chain.name, ChainAntiRugState> — populated with
//      a minimal skeleton on first registerAntiRugPosition; Plan 19-04c
//      populates the heartbeat / reconnect / backfill fields.
//
//   3. evaluateRugSignals shim: declared as a module-scoped `let` variable
//      defaulted to a warn-only stub. Plan 19-04b lands the real evaluator
//      (and the test hook `_setEvaluateRugSignalsForTesting` injects a spy
//      for this plan's dispatch-routing unit tests). This is the cleanest
//      mechanism that lets THIS plan ship a passing test suite without
//      Plan 19-04b's evaluator existing yet.
//
//   4. Topic filter union: a SINGLE WS subscription per chain whose `topics`
//      field is the union of ALL four topics (V2 Pair.Burn + Pair.Transfer
//      + V3 Pool.Burn + Pool.Collect). The dispatch router decides which
//      position(s) the event belongs to via the inner-map address lookup.
//      Pitfall #10 LOCKS single-listener-per-chain.
//
//   5. Address filter: union of all registered pair/pool addresses for the
//      chain (lowercased; ethers v6 accepts mixed/lowercase indifferently
//      but lowercasing avoids relying on implementation detail).
//
//   6. getLogsForBackfill chunk iteration: `chunkStart += cap` with
//      `chunkEnd = min(chunkStart + cap - 1, toBlock)`. Cap from
//      `ctx.chain.antiRug.backfillCapBlocks` per 19-RESEARCH.md CRITICAL #1
//      (Alchemy free tier = 10 blocks per call). Errors propagate (no
//      try/catch swallow) — Plan 19-04c handles the [GAP DETECTED] FAIL
//      CLOSED branch.
//
//   7. WS subscription idempotency: re-calling startChainAntiRugListener
//      removes the previous filter listener and re-installs a fresh one
//      with the current address+topic union. This is the planner-recommended
//      "drop+recreate" mechanism. ethers v6 WebSocketProvider lacks a clean
//      "replace filter" API, and re-using `.off()` keeps the implementation
//      explicit (versus calling `.on()` multiple times and accumulating
//      stale handlers, which would dispatch each event 2+ times after a
//      reconnect or address-list change).
//
// References:
//   - .planning/phases/19-anti-rug-runtime-monitoring/19-04a-PLAN.md
//   - .planning/phases/19-anti-rug-runtime-monitoring/19-PATTERNS.md
//       §"src/anti-rug/detector.ts" (lines 76-198)
//   - .planning/phases/19-anti-rug-runtime-monitoring/19-RESEARCH.md
//       §5 CRITICAL #1 (Alchemy 10-block cap) + §6 (single-listener-per-chain)
//   - src/bot.ts:656-752 (startDexListener — canonical single-listener-per-chain analog)

import { Contract, WebSocketProvider } from 'ethers';
import type { Log } from 'ethers';
import type { ChainContext, DexConfig } from '../chainRegistry';
import { PAIR_BURN_TOPIC, PAIR_TRANSFER_TOPIC, POOL_BURN_TOPIC, POOL_COLLECT_TOPIC, rugEventIdOf } from './events';
import { loadLpBaseline, type LpBaselineReading } from './lpBaseline';
import { asTradeId, positionKey, positionLabel, positionLogFields, type PositionRef } from '../utils/positionRef';
import { isAddressAllowlisted } from './allowlist';
import type { LpBaselineRow, RugEvaluation, RugSignals } from './types';
import { PAIR_ABI, V3_POOL_ABI, V3_QUOTER_V2_ABI, ERC20_ABI } from '../utils/abis';
import { logger } from '../utils/logger';
import { dispatchAntiRugExit, type AntiRugDispatchOutcome } from './exitTrigger';
// Plan 19-04c — WS lifecycle dependencies (heartbeat + reconnect + backfill
// + HTTP polling fallback + tiered D-VIS-WS-HEALTH alerts).
import { sendCtxAlert } from '../utils/notifier';
import { broadcast } from '../api/ws/broadcaster';
import type { ChainWsOwner, WsLifecycleEvent, WsSubscriber } from '../utils/provider';
import { setAntiRugHealthSource, type AntiRugHealthState } from './health';
import { upsertChainState, getChainState, setAntirugDryRunStarted } from '../utils/db';
import { chunkRanges, getLogsChunked } from '../utils/logRange';
import { withinRpcTimeout } from '../utils/boundedRequest';
import { EPOCH } from '../guards/epoch';
import { registerSingleton } from '../guards/singleton';

const log = logger.child({ module: 'antiRug:detector' });

// ---------------------------------------------------------------------------
// Plan 19-04c — WS lifecycle constants
// ---------------------------------------------------------------------------

// The heartbeat (30 s ping/pong/terminate, pinging only an OPEN socket: AUD-ANTIRUG-026, D-62) and
// the reconnect backoff (1 s doubling to 60 s) moved to the chain's WebSocket owner in Phase 24 plan
// 24-07 (src/utils/provider.ts ChainWsOwner, D-38); anti-rug hears their outcomes as lifecycle events.

/**
 * Threshold for the "[WS DISCONNECTED >60s]" alert tier per D-VIS-WS-HEALTH
 * (Warning 9 from plan-checker iteration 1). Fires AT MOST ONCE per
 * disconnect window: one timer per window, started on the owner's 'disconnected' event.
 */
const DISCONNECT_ALERT_THRESHOLD_MS = 60_000;

/**
 * Threshold for the "[WS RECONNECT FAILED]" alert tier per D-VIS-WS-HEALTH.
 * Fires AT MOST ONCE per disconnect window (when `consecutiveFailures`
 * crosses this count exactly once).
 */
const RECONNECT_FAILURE_ALERT_THRESHOLD = 3;

/**
 * HTTP polling fallback interval — matches src/bot.ts:758-810 startHttpPollingListener
 * precedent (2 seconds). Slow vs WS but functional when no WS endpoint is
 * configured for the chain.
 */
const HTTP_POLL_INTERVAL_MS = 2_000;

/**
 * Plan 24-24 Task 5 (AUD-ANTIRUG-035, WR-22): this many failed HTTP polls in a row (6 s at the 2 s
 * interval) make an HTTP-only chain 'unprotected', with one [ANTI-RUG UNPROTECTED] alert per streak.
 */
const HTTP_POLL_UNPROTECTED_FAILURES = 3;

// ---------------------------------------------------------------------------
// Types — registry + per-chain state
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
 * Per-chain WS subscription state.
 *
 * This plan initialises with a minimal {wsProvider:null, heartbeatInterval:
 * null, reconnectAttempts:0, lastSeenBlock:0, healthState:'disconnected',
 * lastPongTs:0} record on first registerAntiRugPosition. Plan 19-04c
 * populates the rest as part of the heartbeat + reconnect + backfill cycle.
 */
interface ChainAntiRugState {
    reconnectAttempts: number;
    lastSeenBlock: number;
    healthState: 'connected' | 'reconnecting' | 'disconnected';
    lastPongTs: number;
    /**
     * The dispatcher currently wired to the WS subscription. Tracked so we
     * can call `wsProvider.off(filter, dispatcher)` to drop the prior
     * subscription before installing a fresh one on address/topic-set change.
     * `null` when no subscription is active.
     */
    activeDispatcher: ((logEvent: Log) => void) | null;
    /**
     * The filter object the activeDispatcher is wired to. Used for the
     * `wsProvider.off(...)` call when re-subscribing.
     */
    activeFilter: { address: string[]; topics: string[][] } | null;
    /** The provider the active dispatcher is subscribed on (ctx.wsProvider at that moment). */
    subscribedOn: WebSocketProvider | null;
    /**
     * Plan 24-24 Task 3 (AUD-ANTIRUG-031, WR-18): the rug-log subscription the node acknowledged on
     * `subscribedOn` (its eth_subscribe id), or, for a provider without the socket internals (a unit-test
     * stub), an ethers on() listener (id null). null when the node refused, timed out or nothing was
     * subscribed. Only an acknowledged subscription counts as covering the positions.
     */
    rugSub: RugLogSubscription | null;
    /** The "[ANTI-RUG UNPROTECTED]" alert of the current uncovered streak was sent. */
    alertedUnprotected: boolean;
    /** A re-subscribe after an uncovered heartbeat is queued or running. */
    resubscribing: boolean;
    /** The chain WebSocket owner anti-rug is registered with (once per owner). */
    wsOwner: ChainWsOwner | null;
    /** The ">60 s disconnected" alert timer of the current disconnect window. */
    disconnectTimer: NodeJS.Timeout | null;
    /** The "[WS RECONNECT FAILED]" alert fired in the current disconnect window. */
    alertedForReconnectFailures: boolean;
    /** Plan 24-24 Task 4 (AUD-TX-033): anti-rug ran its 'disconnected' handling for the current disconnect window. */
    inDisconnectWindow: boolean;
    /** The WebSocket lifecycle has been armed (startChainAntiRugListener finished on a WebSocket). */
    wsArmed: boolean;
    /** The chain runs the HTTP polling fallback (no WebSocket URL). */
    httpPolling: boolean;
    /** The HTTP fallback has completed at least one poll (D-44: only then is it "connected"). */
    httpPollCompleted: boolean;
    /**
     * Plan 24-24 Task 5 (AUD-ANTIRUG-035, WR-22): the chain's one HTTP poller (null when none runs; a
     * later arm finds it and starts no other), its consecutive failed polls (HTTP_POLL_UNPROTECTED_FAILURES
     * in a row make the chain 'unprotected'), whether that streak's alert was sent, and a restart resume's
     * rewind (the boot checkpoint) the running poller applies at its next tick.
     */
    httpPollTimer: NodeJS.Timeout | null;
    httpPollFailures: number;
    httpPollAlerted: boolean;
    httpPollRewindTo: number | null;
}

// ---------------------------------------------------------------------------
// Module-level state
// ---------------------------------------------------------------------------

registerSingleton('antiRugDetector', __filename, EPOCH);
const positionRegistry = new Map<string, Map<string, RegisteredPosition[]>>();

const chainState = new Map<string, ChainAntiRugState>();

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
const V3_BURN_GRACE_BLOCKS = 5;

/**
 * Plan 24-19 Task 8 (AUD-ANTIRUG-020, D-42): the bound, in blocks from the FIRST pending Burn of a
 * V3 position, past which later Burns of that position no longer extend the grace window. Three
 * grace windows (15 blocks, about 3 minutes on Ethereum): a staged withdrawal (several Burns, each
 * with its Collect) has room to complete, while repeated Burns can postpone the verdict by at most
 * two grace windows beyond a single Burn's. Before, every Burn restarted the 5-block window, so a
 * Burn every few blocks kept a rug from ever being evaluated until the Burns stopped.
 */
const V3_BURN_GRACE_BOUND_BLOCKS = V3_BURN_GRACE_BLOCKS * 3;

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
    blockHandler: (currentBlock: number) => void | Promise<void>;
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
const pendingV3Burn = new Map<string, PendingV3Burn>();

/**
 * Plan 24-19 Task 8 (AUD-ANTIRUG-019, D-42): the V3 position a Pool.Burn or Pool.Collect names.
 * Both events index owner, tickLower and tickUpper as topics[1..3], so the key is the pool plus
 * those three topics, lower-cased as they appear in the log. Before, pending Burns were keyed by
 * pool alone, so any Collect on the pool (another owner's fee collection on another range)
 * consumed a rug's pending Burn and the Burn was never evaluated.
 */
function v3PositionKey(logEvent: Log): string {
    const t = logEvent.topics;
    return [logEvent.address, t[1] ?? '', t[2] ?? '', t[3] ?? ''].map((part) => part.toLowerCase()).join('|');
}

// ---------------------------------------------------------------------------
// Phase 24 plan 24-19 Task 1 (AUD-ANTIRUG-003, OD-47, D-40): one rug event, one action
// ---------------------------------------------------------------------------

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
interface RugEventState {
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

/** Per chain: position -> (event id -> event). Keyed by the record, so a rebind keeps its events. */
const rugEvents = new Map<string, Map<RegisteredPosition, Map<string, RugEventState>>>();

/** The event state behind each handle given to an evaluation (the V3 grace timeout finds its event here). */
const rugEventStates = new WeakMap<RugEventHandle, RugEventState>();

/** Per chain: the block listener that closes complete events, installed while any event is kept. */
const rugEventTickers = new Map<string, { provider: ChainContext['httpProvider']; handler: (block: number) => void }>();

function rugEventHandle(ev: RugEventState): RugEventHandle {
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

/** The log's event for the position, created on its first log. */
function rugEventFor(ctx: ChainContext, position: RegisteredPosition, logEvent: Log): RugEventState {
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
            txHash: (logEvent.transactionHash ?? '').toLowerCase(),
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

/** The same log (a duplicate delivery): same transaction, same position in the block. */
function sameLog(a: Log, b: Log): boolean {
    return a.transactionHash === b.transactionHash && a.index === b.index && a.blockHash === b.blockHash;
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
function closeCompleteRugEvents(ctx: ChainContext, block: number, opts: { replay?: boolean } = {}): void {
    const replay = opts.replay === true;
    const chainName = ctx.chain.name;
    // Plan 24-24 Task 2 (AUD-ANTIRUG-037): a V3 grace watcher whose block listener could not be
    // installed times out on the blocks this closer sees.
    for (const p of [...pendingV3Burn.values()]) {
        if (p.watcherFailed && p.position.chain === chainName && block >= p.timeoutBlockNumber) {
            void Promise.resolve()
                .then(() => p.blockHandler(block))
                .catch((err: unknown) => logTickerFailed(ctx, err));
        }
    }
    const perChain = rugEvents.get(chainName);
    if (!perChain) return;
    const retention = Math.max(ctx.chain.antiRug.maxBackfillBlocks, 1);
    const waitingV3 = new Set<string>();
    for (const p of pendingV3Burn.values()) waitingV3.add((p.burnEvent.transactionHash ?? '').toLowerCase());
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
                    retryRugEvent(ctx, position, id, ev, block, replay);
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
            ticker.provider.off('block', ticker.handler);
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
function retryRugEvent(ctx: ChainContext, position: RegisteredPosition, id: string, ev: RugEventState, block: number, replay = false): void {
    const chainName = ctx.chain.name;
    const r = ev.retry!;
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
    const handler = (block: number): void => closeCompleteRugEvents(ctx, block);
    // The ticker only closes complete events; a provider that cannot deliver blocks must never stop
    // the log from being evaluated (its events then stay open, so later logs are still evaluated).
    try {
        void Promise.resolve(ctx.httpProvider.on('block', handler)).catch((err: unknown) => logTickerFailed(ctx, err));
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

/** Forget a position's events (its registration ended). */
function forgetRugEvents(chain: string, position: RegisteredPosition): void {
    rugEvents.get(chain)?.delete(position);
}

/** The position is still registered (held and monitored). */
function isRegistered(position: RegisteredPosition): boolean {
    return positionRegistry.get(position.chain)?.get(position.pairOrPoolAddress)?.includes(position) ?? false;
}

// ---------------------------------------------------------------------------
// Phase 24 plan 24-19 Task 2 (AUD-ANTIRUG-004, OD-45, D-40, D-03, D-57): a failed escape is retried
// ---------------------------------------------------------------------------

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
interface PendingEscape {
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

/** Per chain: the escapes still pending, keyed by the registered record. */
const pendingEscapes = new Map<string, Map<RegisteredPosition, PendingEscape>>();
/**
 * Plan 24-24 Task 3 (AUD-ANTIRUG-033, WR-20): per chain, the rug-event block of every confirm gate
 * that is armed (from its scheduling until it dispatches, de-trips, gives up or cannot install), keyed
 * by the gate. fullyEvaluatedThrough holds the processed checkpoint below these blocks and below every
 * pending escape's event block, so a stop while a gate waits or an escape keeps failing leaves the rug's
 * block above the stored checkpoint, and the restart's backfill reads it again (nothing is persisted).
 */
const pendingGates = new Map<string, Map<object, number>>();

function holdForGate(chainName: string, gate: object, eventBlock: number | undefined): void {
    if (eventBlock === undefined) return;
    let perChain = pendingGates.get(chainName);
    if (!perChain) {
        perChain = new Map();
        pendingGates.set(chainName, perChain);
    }
    perChain.set(gate, eventBlock);
}

function releaseGateHold(chainName: string, gate: object): void {
    const perChain = pendingGates.get(chainName);
    if (!perChain) return;
    perChain.delete(gate);
    if (perChain.size === 0) pendingGates.delete(chainName);
}
/** Per chain: the block listener that retries pending escapes, installed while any is pending. */
const escapeTickers = new Map<string, { provider: ChainContext['httpProvider']; handler: (block: number) => void }>();

/** A confirmed unsafe verdict starts (or joins) the position's escape. */
async function startAntiRugEscape(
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
        if (stillPending) perChain!.delete(position);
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
    const handler = (block: number): void => onEscapeBlock(ctx, block);
    try {
        void Promise.resolve(ctx.httpProvider.on('block', handler)).catch((err: unknown) => logEscapeTickerFailed(ctx, err));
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

function stopEscapeTickerIfIdle(chainName: string): void {
    const perChain = pendingEscapes.get(chainName);
    if (perChain && perChain.size > 0) return;
    pendingEscapes.delete(chainName);
    const ticker = escapeTickers.get(chainName);
    if (!ticker) return;
    ticker.provider.off('block', ticker.handler);
    escapeTickers.delete(chainName);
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

/**
 * Reset the registry + chainState maps to empty. Test-only — production
 * lifecycle never resets these (positions are registered/unregistered
 * incrementally per buy/sell).
 *
 * Also clears the pendingV3Burn map (Plan 19-04b grace-window state) so
 * V3 Burn entries do not bleed between tests.
 */
export function _resetRegistryForTesting(): void {
    // Plan 19-04c — clear any active heartbeat setIntervals BEFORE wiping
    // chainState; otherwise the still-firing setInterval closures (which
    // captured the old `state` reference) would keep ticking after the
    // test's afterEach and bleed state into subsequent tests
    // (e.g. terminate() → close → handleWsClose constructs a fresh
    // WebSocketProvider against the now-unmocked ethers binding, leading
    // to ENOTFOUND DNS errors against the test URL).
    for (const state of chainState.values()) {
        if (state.disconnectTimer) {
            clearTimeout(state.disconnectTimer);
            state.disconnectTimer = null;
        }
        // Plan 24-24 Task 5 (AUD-ANTIRUG-035): the HTTP poller's interval, stored since then.
        if (state.httpPollTimer) {
            clearInterval(state.httpPollTimer);
            state.httpPollTimer = null;
        }
    }
    positionRegistry.clear();
    chainState.clear();
    pendingV3Burn.clear();
    v3NoLockSuppressionLogged.clear();
    for (const t of rugEventTickers.values()) t.provider.off('block', t.handler);
    rugEventTickers.clear();
    rugEvents.clear();
    for (const t of escapeTickers.values()) t.provider.off('block', t.handler);
    escapeTickers.clear();
    pendingEscapes.clear();
    pendingGates.clear();
    checkpoints.clear();
    blockListenerAlerted.clear();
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

// ---------------------------------------------------------------------------
// Public API: registerAntiRugPosition / unregisterAntiRugPosition / getRegisteredPositions
// ---------------------------------------------------------------------------

/**
 * Register an open position with the anti-rug detector.
 *
 * Behavior:
 *   1. Load the lp_baseline row for the trade via Plan 19-03's
 *      `loadLpBaseline(tradeId)`. If null, log.error with structured
 *      fields and RETURN WITHOUT REGISTERING — buy-success should have
 *      called snapshotLpBaseline first; a missing baseline is a bug
 *      visible via the operator's log review path. The dashboard will
 *      surface the position as "Unmonitored" per UI-SPEC.
 *
 *   2. Build the RegisteredPosition with `poolType = dex.dexType` (the
 *      ChainConfig discriminator from Phases 17/18).
 *
 *   3. Insert into positionRegistry[chain.name][pair.toLowerCase()] — the
 *      inner Map is created lazily on the first registration for each chain.
 *      The address bucket is an ARRAY so multiple positions on the same
 *      pair (Test 20 case) are all dispatched.
 *
 *   4. Initialise chainState[chain.name] if absent.
 *
 *   5. Kick off (or refresh) the WS subscription via
 *      `startChainAntiRugListener(ctx)`. The function is idempotent: drops
 *      the prior subscription if any and reinstalls with the current
 *      address+topic union.
 *
 * Called from Plan 19-05's V2 + V3 buy-success branches in src/bot.ts,
 * parallel to startExitMonitor.
 */
export async function registerAntiRugPosition(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    pairOrPoolAddress: string,
    ref: PositionRef,
    feeTier: number | null,
    memoryBaseline?: LpBaselineReading,
    opts: { deferArm?: boolean } = {},
): Promise<void> {
    // Phase 24 plan 24-10 Task 4 (AUD-BUY-002, OD-27, D-12): a trade reference loads its stored
    // baseline exactly as before. An intent reference (a landed buy whose trades row cannot be written
    // yet; lp_baseline.trade_id references trades(id)) is evaluated against the baseline its caller read
    // from the chain and holds in memory, so it is judged against the same reserves or liquidity a
    // stored row would hold.
    const tradeId = asTradeId(ref);
    // (The in-memory baseline carries tradeId 0: it has no row; nothing reads the field.)
    const baseline = tradeId !== null ? loadLpBaseline(tradeId) : memoryBaseline ? { ...memoryBaseline, tradeId: 0 } : null;
    if (!baseline) {
        log.error(
            {
                ...positionLogFields(ref),
                chain: ctx.chain.name,
                pair: pairOrPoolAddress,
                op: 'antirug.register.no-baseline',
            },
            'Anti-rug register skipped — lp_baseline row missing (snapshot may have failed)',
        );
        // Phase 24 plan 24-07 (AUD-ANTIRUG-008, OD-52, D-44): a skipped registration alerts,
        // naming the token and the chain (was: a log line only, so the operator never knew).
        alertQuietly(
            ctx,
            `*[ANTI-RUG NOT ARMED]* ${ctx.chain.name} — token ${tokenAddress.toLowerCase()} (${positionLabel(ref)}) has NO anti-rug protection: its LP baseline is missing. The exit monitor still runs; check the position.`,
        );
        return;
    }

    const chainName = ctx.chain.name;
    const lcAddress = pairOrPoolAddress.toLowerCase();
    const position: RegisteredPosition = {
        ref,
        tradeId,
        baselineSource: tradeId !== null ? 'stored' : 'memory',
        chain: chainName,
        tokenAddress,
        pairOrPoolAddress: lcAddress,
        dex,
        feeTier,
        baseline,
        poolType: dex.dexType,
    };

    let perChain = positionRegistry.get(chainName);
    if (!perChain) {
        perChain = new Map<string, RegisteredPosition[]>();
        positionRegistry.set(chainName, perChain);
    }
    const bucket = perChain.get(lcAddress);
    if (bucket) {
        bucket.push(position);
    } else {
        perChain.set(lcAddress, [position]);
    }

    ensureChainState(chainName);

    log.info(
        {
            ...positionLogFields(ref),
            chain: chainName,
            pair: lcAddress,
            poolType: position.poolType,
            op: 'antirug.register',
        },
        'Anti-rug position registered',
    );

    // Phase 24 plan 24-24 Task 1 (AUD-ANTIRUG-028, CR-10): the restart resume registers every open
    // position first (deferArm) and arms the chain once afterwards (startChainAntiRugListener with
    // resume), so one backfill reads the whole downtime with every resumed address. Before, each
    // registration ran its own backfill with the addresses registered so far, and the first one moved
    // the checkpoint past the downtime, so every later position's downtime was never read.
    if (opts.deferArm) {
        noteBootCheckpoint(chainName, persistedCheckpoint(chainName));
        return;
    }

    // Kick off or refresh the WS subscription so the new address is in
    // the filter union. Plan 19-04c lands the heartbeat / reconnect /
    // backfill lifecycle; this plan ships the subscription wire-up only.
    await startChainAntiRugListener(ctx);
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
        if (idx !== -1) {
            const [gone] = bucket.splice(idx, 1);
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
 *   - This module's startChainAntiRugListener to build the address-union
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

// ---------------------------------------------------------------------------
// Public API: startChainAntiRugListener — WS subscription SKELETON
// ---------------------------------------------------------------------------

/**
 * Start (or refresh) the single per-chain anti-rug WS subscription.
 *
 * This plan ships the SKELETON. Plan 19-04c lands the full body:
 *   - Heartbeat (`ws@^8.20.0` ping/pong every 30s; `terminate()` on no-pong)
 *   - Reconnect (exponential backoff with on('close') handler)
 *   - backfillSinceLastSeen (chunked `getLogs` via `getLogsForBackfill`)
 *   - HTTP polling fallback (when `ctx.wsProvider == null`)
 *   - chain_ws_health_change broadcast to the dashboard
 *   - chain_state.last_seen_block bookkeeping
 *
 * Skeleton behavior in THIS plan:
 *   1. If `ctx.wsProvider == null`, log warn — HTTP polling fallback lands
 *      in Plan 19-04c.
 *   2. Compute the address-union (all registered pair/pool addresses for
 *      the chain, lowercased).
 *   3. Compute the topic-union (all four V2 + V3 topics — single filter
 *      covers every registered position regardless of poolType).
 *   4. If a prior dispatcher is wired, call `wsProvider.off(filter, fn)`
 *      to drop it before subscribing with the new filter — keeps each
 *      chain's WS subscription count == 1 per Pitfall #10.
 *   5. Wire the new dispatcher via `wsProvider.on(filter, dispatcher)`.
 *   6. Update chainState bookkeeping (wsProvider handle, healthState,
 *      activeDispatcher, activeFilter).
 *
 * Idempotent: re-calling with the same chain refreshes the filter
 * union. Returns immediately if there are no registered positions for
 * the chain (Plan 19-04c will keep the WS subscription RUNNING even
 * with an empty address list per the planner's discretionary call —
 * this skeleton sets up the subscription only when at least one address
 * is registered to keep the test surface minimal).
 */
export async function startChainAntiRugListener(ctx: ChainContext, opts: { resume?: boolean } = {}): Promise<void> {
    const chainName = ctx.chain.name;
    // Phase 24 plan 24-24 Task 1 (AUD-ANTIRUG-028, CR-10): the restart resume's arm. The next backfill
    // (or the HTTP poller's first range) starts at the checkpoint this process found at its start, not
    // the one an earlier registration of this start (a reconciled buy intent) may already have moved to
    // the head, so every resumed position's downtime is read.
    if (opts.resume) {
        const cp = checkpointFor(chainName);
        cp.resumeFrom = cp.bootCheckpoint !== undefined ? cp.bootCheckpoint : persistedCheckpoint(chainName);
    }
    // CR-05: initialise chainState even when no positions are registered
    // for this chain. Previously the function early-returned when
    // chainState.get(chainName) was undefined, which happened on bot
    // restart with zero open positions on a chain. The result: heartbeat
    // + reconnect + backfill scaffolding was dormant, and the backfill
    // window between restart and first-buy was silently lost (the next
    // buy's register seeds chain_state.last_seen_block with the CURRENT
    // block, not the restart-window). Now the WS lifecycle arms
    // regardless of position count.
    const state = ensureChainState(chainName);

    // Phase 20 / D-ANTIRUG-LIVE-GATE-CODE — record first-time dry-run start
    // timestamp per chain. The UPSERT uses COALESCE so subsequent calls do
    // NOT overwrite the original timestamp (operator restart does not reset
    // the 7-day floor). Plan 20-02 preflight checkAntiRugLiveGate reads
    // this timestamp to enforce <CHAIN>_ANTIRUG_LIVE_EXECUTE=true gate.
    const nowSec = Math.floor(Date.now() / 1000);
    setAntirugDryRunStarted.run(chainName, nowSec, nowSec);

    if (!ctx.wsProvider) {
        // Plan 19-04c — HTTP polling fallback. No WS endpoint configured for
        // this chain; spin up a setInterval poll loop that scans for the
        // registered pair/pool addresses' topic union every HTTP_POLL_INTERVAL_MS.
        // Pattern mirrors src/bot.ts:758-810 startHttpPollingListener verbatim.
        log.warn(
            {
                chain: chainName,
                op: 'antirug.listener.no-ws-falling-back-to-http',
            },
            'Anti-rug WS provider missing — falling back to HTTP polling',
        );
        await startHttpPollingAntiRug(ctx);
        return;
    }

    // Phase 24 plan 24-07 (AUD-ANTIRUG-001, AUD-ANTIRUG-008, OD-11, D-38): the chain's WebSocket
    // owner alone reconnects. Anti-rug registers with it once (kind 'antirug'); after each reconnect
    // the owner re-attaches it on the new provider (a fresh rug-log subscription for the current
    // positions) and tells it the lifecycle (disconnected, attempt-failed, reconnected, heartbeat),
    // from which it sends the health broadcasts and the two alert tiers. This refresh (a new or
    // closed position changes the address union) runs in the owner's queue: during a reconnect it
    // subscribes nothing, because the owner subscribes the current positions on the new connection.
    // A hand-built context with no owner (unit-test stubs) subscribes on its provider directly.
    const owner = ctx.wsOwner ?? null;
    setAntiRugHealthSource(chainName, () => antiRugHealth(ctx));
    if (owner) {
        await ensureAntiRugWsSubscriber(ctx, owner, state);
        const subscribed = await owner.serialize(async () => {
            const provider = owner.current;
            if (owner.reconnecting || !provider) {
                log.info(
                    { chain: chainName, op: 'antirug.listener.deferred' },
                    'Anti-rug subscription deferred: the WebSocket is reconnecting; the owner subscribes the current positions on the new connection',
                );
                // Plan 24-24 Task 4 (AUD-TX-033, CR-13): a disconnect that began before anti-rug registered
                // (a boot whose first socket never opened) never reached it; arming now runs that handling
                // (the gap opens, the 60 s alert timer starts).
                if (owner.reconnecting && !state.inDisconnectWindow)
                    onAntiRugLifecycle(ctx, state, { type: 'disconnected', chain: chainName, attempts: 0, disconnectedMs: 0 });
                return false;
            }
            await refreshRugLogSubscription(ctx, provider, state);
            return true;
        });
        if (!subscribed) return;
    } else {
        await refreshRugLogSubscription(ctx, ctx.wsProvider, state);
    }

    // Plan 19-04c — populate health bookkeeping on (re-)subscription so the
    // dashboard's per-chain WS-status indicator (D-VIS-WS-HEALTH) reflects the
    // live state. lastPongTs seeded with the current wall-clock so the >60s
    // alert tier has a meaningful "we WERE alive at moment X" anchor.
    // Phase 24 plan 24-07 (AUD-ANTIRUG-008, D-44): the broadcast now carries the truthful anti-rug
    // state (antiRugHealth): 'connected' only with a live rug-log subscription for the positions,
    // 'armed-no-positions' with none (was: 'connected' whatever the subscription).
    state.healthState = 'connected';
    state.wsArmed = true;
    state.lastPongTs = Date.now();
    state.reconnectAttempts = 0;

    await broadcastAntiRugHealth(ctx, state);

    // backfillSinceLastSeen replays [chain_state.last_seen_block + 1, head] (the processed
    // checkpoint) through the same rug events as a live log; plan 24-19 Task 4 (D-41): an unsafe
    // verdict for a still-held position exits once, through its escape (exit-if-held).
    //
    // Defensive: production WebSocketProvider always exposes `.websocket`, but unit tests (Plans
    // 19-04a/b) use synthetic `wsProvider` stubs without `.websocket` — they exercise registry /
    // dispatch / evaluator semantics only, NOT the WS lifecycle, so the backfill is skipped there.
    const rawWs = socketHandle(ctx.wsProvider);
    if (rawWs && typeof rawWs.on === 'function') {
        await backfillSinceLastSeen(ctx);
    }
}

// ---------------------------------------------------------------------------
// Plan 19-04c / Phase 24 plan 24-07 — WS lifecycle internals
// ---------------------------------------------------------------------------

/** The chain's anti-rug state record, created empty on first use. */
function ensureChainState(chainName: string): ChainAntiRugState {
    let state = chainState.get(chainName);
    if (!state) {
        state = {
            reconnectAttempts: 0,
            lastSeenBlock: 0,
            healthState: 'disconnected',
            lastPongTs: 0,
            activeDispatcher: null,
            activeFilter: null,
            subscribedOn: null,
            rugSub: null,
            alertedUnprotected: false,
            resubscribing: false,
            wsOwner: null,
            disconnectTimer: null,
            alertedForReconnectFailures: false,
            inDisconnectWindow: false,
            wsArmed: false,
            httpPolling: false,
            httpPollCompleted: false,
            httpPollTimer: null,
            httpPollFailures: 0,
            httpPollAlerted: false,
            httpPollRewindTo: null,
        };
        chainState.set(chainName, state);
    }
    return state;
}

/**
 * The chain's anti-rug protection state (D-44, AUD-ANTIRUG-008; src/anti-rug/health.ts names the
 * states). 'connected' only when the chain WebSocket owner is up and its current provider holds the
 * rug-log listener whose filter covers every registered position, or when the HTTP fallback has
 * completed a poll.
 */
export async function antiRugHealth(ctx: ChainContext): Promise<AntiRugHealthState> {
    const chainName = ctx.chain.name;
    const state = chainState.get(chainName);
    if (!state) return 'starting';
    const provider = ctx.wsProvider;
    if (!provider) {
        if (!state.httpPolling) return 'starting';
        // Plan 24-24 Task 5 (AUD-ANTIRUG-035, WR-22): a fallback whose last polls all failed protects nothing.
        if (state.httpPollFailures >= HTTP_POLL_UNPROTECTED_FAILURES) return 'unprotected';
        return state.httpPollCompleted ? (getRegisteredPositions(chainName).length === 0 ? 'armed-no-positions' : 'connected') : 'starting';
    }
    if (state.healthState === 'reconnecting') return 'reconnecting';
    if (state.healthState === 'disconnected') return state.wsArmed ? 'disconnected' : 'starting';
    if (!state.wsArmed) return 'starting';
    const owner = ctx.wsOwner ?? null;
    if (owner && (owner.reconnecting || !owner.isUp())) return owner.reconnecting ? 'reconnecting' : 'starting';
    const addresses = getRegisteredPositions(chainName).map((p) => p.pairOrPoolAddress);
    if (addresses.length === 0) return 'armed-no-positions';
    if (!state.activeDispatcher || !state.activeFilter || state.subscribedOn !== provider) return 'unprotected';
    const covered = new Set(state.activeFilter.address.map((a) => a.toLowerCase()));
    if (!addresses.every((a) => covered.has(a.toLowerCase()))) return 'unprotected';
    // Plan 24-24 Task 3 (AUD-ANTIRUG-031, WR-18; IN-19): the node acknowledged the subscription on this
    // provider (a refused or unanswered eth_subscribe leaves none), or, on a stub provider, its on()
    // listener is still there (any off() removes it).
    if (!(await rugSubscriptionLive(provider, state))) return 'unprotected';
    return 'connected';
}

/** Broadcast the chain's truthful anti-rug state (chain_ws_health_change). */
async function broadcastAntiRugHealth(ctx: ChainContext, state: ChainAntiRugState): Promise<void> {
    let health: AntiRugHealthState;
    try {
        health = await antiRugHealth(ctx);
    } catch {
        health = 'unprotected';
    }
    broadcast('chain_ws_health_change', {
        chain: ctx.chain.name,
        state: health,
        lastPongTs: state.lastPongTs,
        ...(ctx.wsProvider ? {} : { mode: 'http-polling' }),
    });
}

/** The ws socket ethers holds for `provider`, if it exposes one (a destroyed provider throws on `.websocket`). */
function socketHandle(provider: WebSocketProvider): { on?: unknown } | undefined {
    try {
        return (provider as unknown as { websocket?: { on?: unknown } }).websocket;
    } catch {
        return undefined;
    }
}

/**
 * Install (or refresh) the chain's rug-log subscription on `provider`: one filter for the union
 * of every registered pair/pool address and the four rug topics.
 *
 * Skeleton semantics kept from plan 19-04a: with no registered position nothing is subscribed (an
 * empty address list means different things to different RPC providers); the next
 * registerAntiRugPosition subscribes. A prior dispatcher is dropped before the new one is
 * installed, so the chain holds one subscription (Pitfall #10).
 *
 * Phase 24 plan 24-07 (AUD-ANTIRUG-025, D-52, D-38): the refresh runs in the chain WebSocket owner's
 * queue (startChainAntiRugListener's owner.serialize, or the owner's own re-attach), and
 *   - a filter that is already live on the same provider (the same addresses and topics, its
 *     listener still on the provider) is NOT re-armed: the boot resume registers each position
 *     (step 3) and then arms the chain (step 4) with the same filter;
 *   - otherwise the previous dispatcher's off() is AWAITED before the new on().
 * Before, off() and on() of the same filter ran un-awaited: inside ethers, on() found the old
 * subscriber (same tag) before off() had deleted it, attached to it and sent nothing, then off()
 * stopped it, so every boot that resumed an open position dropped its rug-log subscription.
 */
async function refreshRugLogSubscription(ctx: ChainContext, provider: WebSocketProvider, state: ChainAntiRugState): Promise<void> {
    const chainName = ctx.chain.name;
    const addresses = getRegisteredPositions(chainName).map((p) => p.pairOrPoolAddress);
    if (addresses.length === 0) {
        log.info(
            {
                chain: chainName,
                op: 'antirug.listener.armed-no-positions',
            },
            'Anti-rug WS lifecycle armed with zero registered positions — heartbeat + backfill active, address-filter deferred until first register',
        );
        return;
    }
    // Topic filter union — single subscription covers all four topics
    // (V2 Pair.Burn + Pair.Transfer + V3 Pool.Burn + Pool.Collect).
    // ethers v6 treats `topics: [[topic0_a, topic0_b, ...]]` as the
    // standard OR-at-position-0 filter shape.
    const topicUnion = [PAIR_BURN_TOPIC, PAIR_TRANSFER_TOPIC, POOL_BURN_TOPIC, POOL_COLLECT_TOPIC];
    const filter = {
        address: addresses,
        topics: [topicUnion],
    };

    // The same filter already live on this provider: nothing to change (AUD-ANTIRUG-025).
    if (
        state.activeDispatcher &&
        state.activeFilter &&
        state.subscribedOn === provider &&
        sameRugFilter(state.activeFilter, filter) &&
        (await rugSubscriptionLive(provider, state))
    ) {
        log.info(
            { chain: chainName, addresses: addresses.length, op: 'antirug.listener.unchanged' },
            'Anti-rug WS subscription already covers these positions; not re-armed',
        );
        return;
    }

    // Drop the prior dispatcher before installing the fresh one. ethers v6
    // does not support filter-replace natively; calling .on(...) twice on
    // the same provider would install BOTH handlers and dispatch each
    // event twice. Drop+recreate is the explicit pattern. The off() is
    // awaited before the on() (AUD-ANTIRUG-025).
    if (state.subscribedOn === provider) await dropRugSubscription(chainName, provider, state);
    else if (state.rugSub) {
        // A subscription on a replaced provider: it died with that provider; its messages stop here.
        state.rugSub.handle.active = false;
        state.rugSub = null;
        state.activeDispatcher = null;
        state.activeFilter = null;
        state.subscribedOn = null;
    }

    const dispatcher = (logEvent: Log): void => {
        // dispatchEvent is intentionally fire-and-forget at this layer.
        // The evaluator is async; we await internally via the shim, but
        // any rejection is logged inside dispatchEvent so unhandled
        // rejections do not surface to the WS subscription wrapper.
        void dispatchEvent(ctx, logEvent);
    };

    // Plan 24-24 Task 3 (AUD-ANTIRUG-031, WR-18): the subscription is sent as eth_subscribe and counts only
    // once the node acknowledged it with an id (as the owner's newHeads, subscribeHeads). Before, ethers'
    // on() resolved before the node answered, and a refused eth_subscribe rejected inside ethers with no
    // handler, so anti-rug believed it was subscribed: no alert, health 'connected', and every heartbeat
    // moved the checkpoint over blocks nothing read.
    const sub = await subscribeRugLogs(chainName, provider, filter, dispatcher);
    if (!sub) return;
    state.activeDispatcher = dispatcher;
    state.activeFilter = filter;
    state.subscribedOn = provider;
    state.rugSub = sub;
    // Plan 24-24 Task 3 (AUD-ANTIRUG-032, WR-19): the new subscription owes one coverage-proving backfill.
    const owner = ctx.wsOwner ?? null;
    if (owner && sub.id !== null) {
        const cp = checkpointFor(chainName);
        cp.proofSeq += 1;
        cp.proof = { seq: cp.proofSeq, mustReach: owner.lastLiveGeneration === owner.generation ? owner.lastLiveBlock : null };
    }

    log.info(
        {
            chain: chainName,
            addresses: addresses.length,
            topics: topicUnion.length,
            op: 'antirug.listener.subscribed',
        },
        'Anti-rug WS subscription installed',
    );
}

/** The same rug-log filter: the same address set and the same topic union. */
function sameRugFilter(a: { address: string[]; topics: string[][] }, b: { address: string[]; topics: string[][] }): boolean {
    const norm = (f: { address: string[]; topics: string[][] }): string =>
        JSON.stringify({ address: [...f.address].map((x) => x.toLowerCase()).sort(), topics: f.topics });
    return norm(a) === norm(b);
}

/** The socket internals of an ethers WebSocketProvider the rug-log subscription uses (absent on a unit-test stub). */
interface RugSocketProvider {
    send(method: string, params: unknown[]): Promise<unknown>;
    _register(id: unknown, subscriber: { _handleMessage(message: unknown): void }): void;
    _wrapLog(value: unknown, network: unknown): Log;
    readonly _network: unknown;
    readonly destroyed: boolean;
}

/** Plan 24-24 Task 3 (AUD-ANTIRUG-031): one rug-log subscription; `active` false stops its messages. */
interface RugLogSubscription {
    /** The id the node acknowledged; null for a stub provider's on() listener. */
    id: unknown;
    handle: { active: boolean };
}

function rugSocket(provider: WebSocketProvider): RugSocketProvider | null {
    const sp = provider as unknown as Partial<RugSocketProvider>;
    return typeof sp.send === 'function' && typeof sp._register === 'function' && typeof sp._wrapLog === 'function' ? (sp as RugSocketProvider) : null;
}

/**
 * Subscribe the rug logs of `filter` on `provider` and wait for the node's acknowledgement (bounded by
 * RPC_TIMEOUT_MS: an unanswered request must not hold the owner's queue). null when the node refused or
 * did not answer (logged; the heartbeat then alerts, reads the uncovered blocks over HTTP and retries).
 * A stub provider without the socket internals subscribes through ethers' on().
 */
async function subscribeRugLogs(
    chainName: string,
    provider: WebSocketProvider,
    filter: { address: string[]; topics: string[][] },
    dispatcher: (logEvent: Log) => void,
): Promise<RugLogSubscription | null> {
    const sp = rugSocket(provider);
    if (!sp) {
        await provider.on(filter, dispatcher);
        return { id: null, handle: { active: true } };
    }
    let timedOut = false;
    const request = sp.send('eth_subscribe', ['logs', filter]);
    // A late answer after the timeout: an id the node did hand out is unsubscribed again.
    request.then(
        (lateId) => {
            if (timedOut && !sp.destroyed) void sp.send('eth_unsubscribe', [lateId]).catch(() => undefined);
        },
        () => undefined,
    );
    let id: unknown;
    try {
        id = await withinRpcTimeout(request, 'the rug-log eth_subscribe');
    } catch (err) {
        timedOut = true;
        if (sp.destroyed) return null;
        log.error(
            {
                chain: chainName,
                addresses: filter.address.length,
                err: err instanceof Error ? err.message : String(err),
                op: 'antirug.listener.subscribe-failed',
            },
            'Anti-rug rug-log subscription was not acknowledged by the node — the positions are not covered live',
        );
        return null;
    }
    if (sp.destroyed) return null;
    const handle = { active: true };
    sp._register(id, {
        _handleMessage: (message: unknown) => {
            if (!handle.active) return;
            let logEvent: Log;
            try {
                logEvent = sp._wrapLog(message, sp._network);
            } catch (err) {
                log.error(
                    { chain: chainName, err: err instanceof Error ? err.message : String(err), op: 'antirug.listener.bad-log' },
                    'Anti-rug rug-log message could not be read',
                );
                return;
            }
            dispatcher(logEvent);
        },
    });
    return { id, handle };
}

/** Drop the chain's rug-log subscription on `provider` (its messages stop at once; the unsubscribe is not awaited). */
async function dropRugSubscription(chainName: string, provider: WebSocketProvider, state: ChainAntiRugState): Promise<void> {
    const sub = state.rugSub;
    const filter = state.activeFilter;
    const dispatcher = state.activeDispatcher;
    state.activeDispatcher = null;
    state.activeFilter = null;
    state.subscribedOn = null;
    state.rugSub = null;
    if (!sub) return;
    sub.handle.active = false;
    const sp = rugSocket(provider);
    if (sp && sub.id !== null) {
        if (!sp.destroyed)
            void Promise.resolve()
                .then(() => sp.send('eth_unsubscribe', [sub.id]))
                .catch(() => undefined);
        return;
    }
    // A stub provider's on() listener is removed (AUD-ANTIRUG-025: awaited before a new on()).
    if (filter && dispatcher) {
        try {
            await provider.off(filter, dispatcher);
        } catch (err) {
            log.warn(
                { chain: chainName, err: err instanceof Error ? err.message : String(err), op: 'antirug.listener.off-failed' },
                'Removing the anti-rug listener failed (ignored)',
            );
        }
    }
}

/** The chain's rug-log subscription on `provider` is live: acknowledged by the node, or a stub's on() listener still present. */
async function rugSubscriptionLive(provider: WebSocketProvider, state: ChainAntiRugState): Promise<boolean> {
    const sub = state.rugSub;
    if (!sub || state.subscribedOn !== provider || !state.activeFilter) return false;
    if (sub.id !== null) return !(rugSocket(provider)?.destroyed ?? false);
    const counter = (provider as unknown as { listenerCount?: (event: unknown) => Promise<number> }).listenerCount;
    if (typeof counter !== 'function') return true;
    return (await counter.call(provider, state.activeFilter)) > 0;
}

/**
 * Register anti-rug with the chain's WebSocket owner once per owner (kind 'antirug'). Its attach
 * on a reconnect subscribes the current positions on the new provider (the previous subscription
 * died with the replaced provider); its detach removes the subscription it installed.
 */
async function ensureAntiRugWsSubscriber(ctx: ChainContext, owner: ChainWsOwner, state: ChainAntiRugState): Promise<void> {
    if (state.wsOwner === owner) return;
    state.wsOwner = owner;
    const subscriber: WsSubscriber = {
        name: 'antirug',
        kind: 'antirug',
        attach: async (provider, { reconnect }) => {
            if (reconnect) {
                // The previous subscription died with the replaced provider.
                if (state.rugSub) state.rugSub.handle.active = false;
                state.activeDispatcher = null;
                state.activeFilter = null;
                state.subscribedOn = null;
                state.rugSub = null;
                await refreshRugLogSubscription(ctx, provider, state);
            }
            return () => {
                if (state.subscribedOn !== provider) return;
                void dropRugSubscription(ctx.chain.name, provider, state);
            };
        },
        onLifecycle: (event) => onAntiRugLifecycle(ctx, state, event),
    };
    await owner.register(subscriber);
}

/** Send a Telegram alert without awaiting it (D-33: an alert never delays the reconnect). */
function alertQuietly(ctx: ChainContext, message: string): void {
    void Promise.resolve()
        .then(() => sendCtxAlert(ctx, message))
        .catch((err: unknown) => {
            log.error(
                { chain: ctx.chain.name, err: err instanceof Error ? err.message : String(err), op: 'antirug.alert.failed' },
                'Anti-rug alert could not be sent',
            );
        });
}

/**
 * The operator-visible duties of the deleted handleWsClose loop, driven by the owner's real attempt
 * outcomes (D-VIS-WS-HEALTH tiers, same texts, ops and thresholds):
 *   disconnected   'reconnecting' broadcast and the antirug.ws.disconnected log; once per disconnect
 *                  window, after DISCONNECT_ALERT_THRESHOLD_MS (60 s) still down, the
 *                  "[WS DISCONNECTED >60s]" alert, its log and the 'disconnected' broadcast.
 *   attempt-failed the antirug.ws.reconnect-failed log; once per window, at
 *                  RECONNECT_FAILURE_ALERT_THRESHOLD (3) consecutive failed attempts, the
 *                  "[WS RECONNECT FAILED]" alert and its log.
 *   reconnected    the antirug.ws.reconnected log, the 'connected' broadcast, then
 *                  backfillSinceLastSeen (the owner has already re-subscribed the positions).
 *   heartbeat      the 'connected' re-broadcast on every healthy 30 s tick, so a dashboard that
 *                  connected later still gets the chain's state.
 * Alerts are never awaited (D-33).
 */
function onAntiRugLifecycle(ctx: ChainContext, state: ChainAntiRugState, event: WsLifecycleEvent): void {
    const chainName = ctx.chain.name;
    switch (event.type) {
        case 'disconnected': {
            // Plan 24-19 Task 4 (D-41): a gap opens; the checkpoint holds until a backfill reads it.
            checkpointFor(chainName).gap = true;
            state.inDisconnectWindow = true;
            state.healthState = 'reconnecting';
            state.reconnectAttempts = 0;
            state.alertedForReconnectFailures = false;
            broadcast('chain_ws_health_change', {
                chain: chainName,
                state: 'reconnecting',
            });
            log.warn(
                {
                    chain: chainName,
                    op: 'antirug.ws.disconnected',
                },
                'Anti-rug WS disconnected — the chain WebSocket owner is reconnecting',
            );
            if (state.disconnectTimer) clearTimeout(state.disconnectTimer);
            const disconnectStartTs = Date.now();
            state.disconnectTimer = setTimeout(() => {
                state.disconnectTimer = null;
                if (state.healthState === 'connected') return;
                const durationSec = Math.floor((Date.now() - disconnectStartTs) / 1000);
                log.error(
                    {
                        chain: chainName,
                        durationSec,
                        op: 'antirug.ws.disconnected-over-60s',
                    },
                    'WS disconnected >60s',
                );
                alertQuietly(
                    ctx,
                    `*[WS DISCONNECTED >60s]* ${chainName} — anti-rug monitor offline for ${durationSec} seconds; positions on this chain are UNMONITORED`,
                );
                state.healthState = 'disconnected';
                broadcast('chain_ws_health_change', {
                    chain: chainName,
                    state: 'disconnected',
                    disconnectedDurationSec: durationSec,
                });
            }, DISCONNECT_ALERT_THRESHOLD_MS);
            return;
        }
        case 'attempt-failed': {
            state.reconnectAttempts = event.attempts;
            log.warn(
                {
                    chain: chainName,
                    attempts: event.attempts,
                    disconnectedMs: event.disconnectedMs,
                    op: 'antirug.ws.reconnect-failed',
                },
                'Anti-rug WS reconnect failed — retrying',
            );
            // Fires AT MOST ONCE per disconnect window so a long outage with
            // many failures does not spam Telegram.
            if (event.attempts >= RECONNECT_FAILURE_ALERT_THRESHOLD && !state.alertedForReconnectFailures) {
                state.alertedForReconnectFailures = true;
                log.error(
                    {
                        chain: chainName,
                        attempts: event.attempts,
                        op: 'antirug.ws.reconnect-failed-3x',
                    },
                    'Anti-rug WS reconnect failed 3 consecutive times',
                );
                alertQuietly(ctx, `*[WS RECONNECT FAILED]* ${chainName} — 3 consecutive reconnect attempts failed; manual intervention may be required`);
            }
            return;
        }
        case 'reconnected': {
            state.inDisconnectWindow = false;
            if (state.disconnectTimer) {
                clearTimeout(state.disconnectTimer);
                state.disconnectTimer = null;
            }
            state.reconnectAttempts = 0;
            log.info(
                {
                    chain: chainName,
                    attempts: event.attempts,
                    op: 'antirug.ws.reconnected',
                },
                'Anti-rug WS reconnected — re-subscribed + backfilling',
            );
            state.healthState = 'connected';
            state.lastPongTs = Date.now();
            // D-44: the truthful state ('connected' only with the positions' subscription live).
            void broadcastAntiRugHealth(ctx, state);
            void backfillSinceLastSeen(ctx).catch((err: unknown) => {
                log.error(
                    { chain: chainName, err: err instanceof Error ? err.message : String(err), op: 'antirug.backfill.failed' },
                    'Anti-rug backfill after the reconnect failed',
                );
            });
            return;
        }
        case 'heartbeat': {
            if (event.lastPongAt !== undefined) state.lastPongTs = event.lastPongAt;
            // Re-broadcast the state on every healthy tick so dashboards that connected AFTER the
            // initial startChainAntiRugListener broadcast still receive a chain_ws_health_change
            // within the heartbeat interval. The API server has no state-snapshot replay on new
            // client connect, so without this the indicator would stay empty until the next
            // register / reconnect event. D-44 (AUD-ANTIRUG-008): the state is checked, not assumed:
            // 'connected' only while the positions' rug-log subscription is live (was: 'connected'
            // on every healthy tick, with or without a subscription).
            void broadcastAntiRugHealth(ctx, state);
            // Plan 24-19 Task 4 (D-41): the live stream advances the processed checkpoint (or retries
            // a failed backfill).
            advanceCheckpointFromLive(ctx, state);
            return;
        }
    }
}

// ---------------------------------------------------------------------------
// Phase 24 plan 24-19 Task 4 (AUD-ANTIRUG-005, OD-48, D-41): the processed checkpoint
// ---------------------------------------------------------------------------

/**
 * Two block markers, never one. The chain WebSocket owner's last live block (`lastLiveBlock`, the
 * OBSERVED head of the socket's newHeads stream, in memory, 24-07) only bounds a range.
 * `chain_state.last_seen_block` is the PROCESSED checkpoint: block B is written only when (a) every
 * matched log of every block up to B has been fully evaluated (no live evaluation of a block at or
 * below B still running, no rug event of such a block still open, no V3 Burn of one still waiting
 * for its Collect, and, plan 24-24 Task 3, no confirm gate or escape of such a block still pending)
 * and (b) no backfill range starting at or below B is pending or has failed.
 *
 * On the WebSocket path the live stream advances it on each healthy heartbeat (every 30 s) to the
 * last live block - 1 (one block of margin: a block's logs are complete once the next head came over
 * the same socket), held below anything still being evaluated. A disconnect opens a gap: from then
 * until a backfill has read the whole gap, live blocks are evaluated as they come but held above the
 * checkpoint. The backfill reads [checkpoint + 1, head] in chunks of backfillCapBlocks and advances
 * the checkpoint chunk by chunk as each chunk is fully evaluated; a backfill that fails leaves the
 * checkpoint at its last fully evaluated chunk, alerts once, and is retried on the next heartbeat,
 * the next reconnect and the next registration. One backfill runs per chain at a time.
 *
 * Before, only the backfill wrote the block (live dispatches never moved it, so every registration
 * replayed windows already handled live and a long healthy session pushed any reconnect over
 * maxBackfillBlocks), and a failed backfill was never retried.
 */
interface CheckpointState {
    /**
     * A gap is open: a disconnect, or a backfill that has not yet read the whole gap. Plan 24-24 Task 3
     * (AUD-ANTIRUG-034, WR-21): open from the state's creation, so the first completed backfill is what
     * opens the live advance (before, it started closed and a heartbeat that came before the first
     * backfill wrote the last live block - 1 over the stored checkpoint, skipping the whole downtime).
     */
    gap: boolean;
    /** The last backfill failed (retried on the next heartbeat, reconnect or registration). */
    failed: boolean;
    /** The "[ANTI-RUG BACKFILL FAILED]" alert of the current failure streak was sent. */
    alertedFailure: boolean;
    /** The backfill running now (one per chain), with a request for one more run after it. */
    running: Promise<void> | null;
    again: boolean;
    /** Live evaluations in flight, per block number. */
    inFlight: Map<number, number>;
    /**
     * Plan 24-24 Task 1 (AUD-ANTIRUG-028, CR-10): the stored checkpoint this process found before its
     * first write (null: the chain had no row); undefined until read.
     */
    bootCheckpoint: number | null | undefined;
    /**
     * The restart resume's start point (the boot checkpoint, set by startChainAntiRugListener with
     * resume): the next backfill reads from the lower of it and the stored checkpoint, and clears it
     * once that read completed. null when no resume read is owed.
     */
    resumeFrom: number | null;
    /**
     * Plan 24-24 Task 3 (AUD-ANTIRUG-032, WR-19): a new acknowledged rug-log subscription owes one backfill
     * that proves the blocks before it went live were read, before the live stream may advance again. The
     * backfill must start after the acknowledgement, read from COVERAGE_OVERLAP_BLOCKS below the checkpoint,
     * and reach `mustReach`: the newest block the subscription's own connection had delivered (null until
     * that connection delivers one: after a reconnect, the last live block is the old connection's).
     */
    proof: { seq: number; mustReach: number | null } | null;
    proofSeq: number;
}

/** Plan 24-24 Task 3 (AUD-ANTIRUG-032, WR-19): the blocks a coverage-proving backfill re-reads below the checkpoint. */
const COVERAGE_OVERLAP_BLOCKS = 3;

const checkpoints = new Map<string, CheckpointState>();

function checkpointFor(chainName: string): CheckpointState {
    let cp = checkpoints.get(chainName);
    if (!cp) {
        cp = {
            gap: true,
            failed: false,
            alertedFailure: false,
            running: null,
            again: false,
            inFlight: new Map(),
            bootCheckpoint: undefined,
            resumeFrom: null,
            proof: null,
            proofSeq: 0,
        };
        checkpoints.set(chainName, cp);
    }
    return cp;
}

/** The persisted processed checkpoint, or null before the chain has a chain_state row. */
function persistedCheckpoint(chainName: string): number | null {
    const row = getChainState.get(chainName) as { last_seen_block: number } | undefined;
    return row ? row.last_seen_block : null;
}

/** Record the stored checkpoint read before this process's first write of it (once per chain). */
function noteBootCheckpoint(chainName: string, stored: number | null): void {
    const cp = checkpointFor(chainName);
    if (cp.bootCheckpoint === undefined) cp.bootCheckpoint = stored;
}

function writeCheckpoint(chainName: string, block: number): void {
    upsertChainState.run(chainName, block, Math.floor(Date.now() / 1000));
}

/** The highest block whose matched logs are all fully evaluated, at most `bound`. */
function fullyEvaluatedThrough(chainName: string, bound: number): number {
    let through = bound;
    const cp = checkpointFor(chainName);
    for (const block of cp.inFlight.keys()) through = Math.min(through, block - 1);
    for (const perPosition of rugEvents.get(chainName)?.values() ?? []) {
        for (const ev of perPosition.values()) if (ev.status === 'open') through = Math.min(through, ev.blockNumber - 1);
    }
    for (const p of pendingV3Burn.values()) if (p.position.chain === chainName) through = Math.min(through, p.firstBurnBlockNumber - 1);
    // Plan 24-24 Task 3 (AUD-ANTIRUG-033, WR-20): a claimed event's armed confirm gate and its pending
    // escape hold it too (both live only in memory; see pendingGates).
    for (const block of pendingGates.get(chainName)?.values() ?? []) through = Math.min(through, block - 1);
    for (const p of pendingEscapes.get(chainName)?.values() ?? []) if (p.eventBlock !== undefined) through = Math.min(through, p.eventBlock - 1);
    return through;
}

/** A live evaluation of a log of `block` starts (true) or ends (false). */
function markInFlight(chainName: string, block: number, starting: boolean): void {
    const inFlight = checkpointFor(chainName).inFlight;
    const n = (inFlight.get(block) ?? 0) + (starting ? 1 : -1);
    if (n > 0) inFlight.set(block, n);
    else inFlight.delete(block);
}

/**
 * The live stream's advance (WebSocket path, each healthy heartbeat): the checkpoint moves to the
 * last live block - 1, held below anything not fully evaluated; nothing moves while a gap is open,
 * and a failed backfill is retried instead.
 */
function advanceCheckpointFromLive(ctx: ChainContext, state: ChainAntiRugState): void {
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
async function backfillSinceLastSeen(ctx: ChainContext): Promise<void> {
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
async function startHttpPollingAntiRug(ctx: ChainContext): Promise<void> {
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
    if (!state.httpPolling) return;

    // Phase 24 plan 24-07 (AUD-ANTIRUG-008, D-44): the fallback is "connected" only once a poll has
    // completed (was: 'connected' broadcast here, before any poll ran).
    state.lastSeenBlock = lastBlock;
    setAntiRugHealthSource(chainName, () => antiRugHealth(ctx));

    let tickRunning = false;
    const timer: NodeJS.Timeout = setInterval(async () => {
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
    }, HTTP_POLL_INTERVAL_MS);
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
        if (state.httpPollTimer) clearInterval(state.httpPollTimer);
        state.httpPollTimer = null;
        state.httpPolling = false;
        state.httpPollCompleted = false;
        state.httpPollFailures = 0;
        state.httpPollAlerted = false;
        state.httpPollRewindTo = null;
        log.info({ chain: chainName, op: 'antirug.http-polling.stopped' }, 'Anti-rug HTTP poller stopped');
    }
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
async function dispatchEvent(ctx: ChainContext, logEvent: Log, source: 'live' | 'backfill' = 'live'): Promise<void> {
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

// ===========================================================================
// Plan 19-04b — Multi-signal AND chain evaluator + V3 Burn grace window
//                + confirm-after-N-blocks gate
// ===========================================================================
//
// THREE-SIGNAL CONTRACT:
//   - Signal 1 (LP-removed): for V2, percent drop in `pair.totalSupply()`
//     vs `baseline.v2_lp_total_supply`. For V3, percent drop in
//     `pool.liquidity()` vs `baseline.v3_active_liquidity`. Trips if
//     drop > `ctx.chain.antiRug.lpRemovalPct` (default 50%).
//   - Signal 2 (allowlist, V2 only): destination address (V2 Burn `to` / V2
//     Transfer `to`) NOT in the chain's V2 allowlist. Trips when allowlist miss.
//     **Allowlist HIT short-circuits the AND chain → verdict='allowlisted'.**
//     V3 has no lock suppression (plan 24-19 Task 7, D-42): signal 2 is not
//     evaluated on V3 and counts as tripped.
//   - Signal 3 (sell-feasibility): for V2, current reserves below 50% of
//     baseline (i.e. `currentReserves / baselineReserves < 0.5`). For V3
//     (plan 24-19 Task 7, D-42), the QuoterV2 WETH out for the whole held
//     amount is below 50% of the held amount's value at the pool's current
//     price (a reference amount's quote, scaled; both in WETH). QuoterV2
//     revert = signal-3 trips per fail-closed discipline (sell-impossible IS
//     the rug condition).
//
// VERDICT DISCRIMINATED UNION:
//   - 'allowlisted' — destination in allowlist (short-circuit; signals carried).
//   - 'unsafe'      — all THREE signals tripped (verdict + reason + signals).
//   - 'safe'        — partial-signal (zero/one/two signals tripped).
//   - 'unknown'     — RPC error during evaluation (fail-closed; reason carried).
//
// CONFIRM-AFTER-N-BLOCKS GATE:
//   - After the AND chain reaches 'unsafe', the dispatch to triggerAntiRugExit
//     is HELD for `ctx.chain.antiRug.confirmBlocks` blocks. A block watcher
//     re-evaluates at the gate-elapsed block. If the verdict de-trips, the
//     dispatch is aborted (log 'antirug.signal-detripped'). If it stays
//     'unsafe', triggerAntiRugExit is invoked.
//   - confirmBlocks=0 fires synchronously (immediate dispatch — Test 13).
//
// V3 BURN-WITHOUT-COLLECT GRACE WINDOW (Blocker 2 resolution (a)):
//   - On Pool.Burn arrival: set pendingV3Burn entry; register block watcher
//     at burnBlock + V3_BURN_GRACE_BLOCKS for grace-timeout re-evaluation.
//   - On Pool.Collect arrival for the same pool within grace: consume the
//     pendingV3Burn entry; evaluate the AND chain synchronously on Collect.
//   - At grace-timeout block: re-evaluate the AND chain against current
//     pool state. If the held Burn pre-conditions still apply, the verdict
//     is deterministic per the live signal state.
//
// VACUOUS-PASS GUARD:
//   - Any thrown error during signal evaluation → verdict='unknown', with
//     `reason` carrying the error message. Never returns 'safe' on missing
//     data — that would be a vacuous pass through the type-system contract.

// ---------------------------------------------------------------------------
// V2 evaluation
// ---------------------------------------------------------------------------

/**
 * Decode the destination address (`to` / `owner` / `recipient`) from a log
 * event based on its topic[0]. Returns null if the topic does not match a
 * supported event signature (caller treats as topic-not-recognized).
 */
function decodeDestination(logEvent: Log): string | null {
    const topic0 = logEvent.topics[0];
    if (topic0 === PAIR_BURN_TOPIC) {
        // V2 Pair.Burn(address indexed sender, uint256 amount0, uint256 amount1, address indexed to)
        // `to` is the SECOND indexed param → topics[2].
        if (logEvent.topics.length < 3) return null;
        return '0x' + logEvent.topics[2].slice(26).toLowerCase();
    }
    if (topic0 === PAIR_TRANSFER_TOPIC) {
        // V2 Pair Transfer(address indexed from, address indexed to, uint256 value)
        // `to` is the SECOND indexed param → topics[2].
        if (logEvent.topics.length < 3) return null;
        return '0x' + logEvent.topics[2].slice(26).toLowerCase();
    }
    if (topic0 === POOL_BURN_TOPIC) {
        // V3 Pool.Burn(address indexed owner, int24 indexed tickLower, ...)
        // `owner` is the FIRST indexed param → topics[1].
        if (logEvent.topics.length < 2) return null;
        return '0x' + logEvent.topics[1].slice(26).toLowerCase();
    }
    if (topic0 === POOL_COLLECT_TOPIC) {
        // V3 Pool.Collect(address indexed owner, address recipient, ...)
        // Per D-V3-ALLOWLIST, we use `owner` (topics[1]) on Collect — the
        // recipient field is data-only and the V3 Locker ecosystem uses owner
        // identity as the allowlist anchor.
        if (logEvent.topics.length < 2) return null;
        return '0x' + logEvent.topics[1].slice(26).toLowerCase();
    }
    return null;
}

/**
 * Compute V2 signal evidence by reading current pair state and comparing to
 * baseline. Returns the signal-evidence shape plus boolean flags for which
 * signals tripped. Throws on RPC error so the caller can catch → verdict='unknown'.
 */
async function evaluateV2Signals(
    ctx: ChainContext,
    position: RegisteredPosition,
    destination: string,
): Promise<{
    signal1Tripped: boolean;
    signal2Tripped: boolean;
    signal3Tripped: boolean;
    allowlistHit: boolean;
    lockerName: string | undefined;
    signals: RugSignals;
}> {
    if (!position.baseline.v2LpTotalSupply || !position.baseline.v2Token0Reserve) {
        throw new Error('V2 baseline fields missing — cannot evaluate signals');
    }

    const pair = new Contract(position.pairOrPoolAddress, PAIR_ABI, ctx.httpProvider);
    const [reserves, totalSupply] = await Promise.all([pair.getReserves(), pair.totalSupply()]);

    const baselineSupply = BigInt(position.baseline.v2LpTotalSupply);
    const baselineReserve0 = BigInt(position.baseline.v2Token0Reserve);
    // WR-04: also read reserve1. Uniswap V2 orders token0/token1
    // lexicographically by address, so the new token may be either
    // index. Reading only reserve0 means a rug-puller draining WETH
    // from a pair where WETH happens to be token1 (the more common
    // case for new tokens with address > WETH) goes undetected by
    // signal-3. Compute both percentages and trip if EITHER side
    // dropped below 50% of baseline. The lp_baseline schema already
    // persists v2_token1_reserve (db.ts) — we just weren't reading it.
    const baselineReserve1 = BigInt(position.baseline.v2Token1Reserve ?? '0');
    const currentSupply = BigInt(totalSupply.toString());
    const currentReserve0 = BigInt(reserves[0].toString());
    const currentReserve1 = BigInt(reserves[1].toString());

    // Signal 1: LP-removed percentage = (1 - currentSupply/baselineSupply) * 100
    // Use integer math via basis points to avoid floating-point drift.
    const lpRemovedBps = baselineSupply === 0n ? 0n : 10000n - (currentSupply * 10000n) / baselineSupply;
    const lpRemovedPct = Number(lpRemovedBps) / 100;
    const signal1Tripped = lpRemovedPct > ctx.chain.antiRug.lpRemovalPct;

    // Signal 2: destination NOT in allowlist
    const hit = isAddressAllowlisted(ctx.chain.antiRug.allowlistV2, destination);
    const allowlistHit = hit.hit;
    const signal2Tripped = !allowlistHit;

    // Signal 3: V2 reserves below sell-threshold (50% of baseline reserves).
    // WR-04: evaluate BOTH reserves and trip if EITHER drops below 50%.
    // baselineReserve1 may be 0n if the baseline row predates the WR-04
    // schema change — guard with a vacuous-pass (1.0 ratio) for that case
    // so legacy positions still rely on reserve0 only.
    const reserve0PctBps = baselineReserve0 === 0n ? 10000n : (currentReserve0 * 10000n) / baselineReserve0;
    const reserve1PctBps = baselineReserve1 === 0n ? 10000n : (currentReserve1 * 10000n) / baselineReserve1;
    const reserve0Pct = Number(reserve0PctBps) / 100;
    const reserve1Pct = Number(reserve1PctBps) / 100;
    // v2ReservePctBelow reports the WORSE (further-dropped) side so
    // downstream telemetry surfaces the larger drain.
    const v2ReservePctBelow = Math.max(100 - reserve0Pct, 100 - reserve1Pct);
    const signal3Tripped = reserve0Pct < 50 || reserve1Pct < 50;

    const signals: RugSignals = {
        lpRemovedPct,
        destination: destination.toLowerCase(),
        allowlistHit: allowlistHit ? 'safe' : 'unsafe',
        sellSimSlippagePct: null,
        v2ReservePctBelow,
    };

    return {
        signal1Tripped,
        signal2Tripped,
        signal3Tripped,
        allowlistHit,
        lockerName: hit.lockerName,
        signals,
    };
}

// ---------------------------------------------------------------------------
// V3 evaluation
// ---------------------------------------------------------------------------

/**
 * Plan 24-19 Task 7 (AUD-ANTIRUG-006, D-42): V3 signal 3 trips when selling the whole held amount
 * would return less than this percentage of the held amount's value at the pool's current price.
 */
export const V3_SIGNAL3_MIN_VALUE_PCT = 50;

/**
 * Plan 24-19 Task 7: the reference amount whose quote prices the held amount at the pool's current
 * price, one-thousandth of the held raw balance (the size of the exit engine's price probe), at
 * least 1 raw unit and never more than the held amount.
 */
export function v3Signal3ReferenceAmount(heldRaw: bigint): bigint {
    const r = heldRaw / 1000n;
    if (r > 0n) return r;
    return heldRaw > 0n ? 1n : 0n;
}

/** Pools (`<chain>:<pool>`) whose `antirug.v3.no-lock-suppression` line was already logged. */
const v3NoLockSuppressionLogged = new Set<string>();

/** Plan 24-19 Task 7 (D-42): V3 signal 2 is not evaluated; say so once per pool. */
function noteV3NoLockSuppression(ctx: ChainContext, position: RegisteredPosition): void {
    const key = `${ctx.chain.name}:${position.pairOrPoolAddress.toLowerCase()}`;
    if (v3NoLockSuppressionLogged.has(key)) return;
    v3NoLockSuppressionLogged.add(key);
    log.info(
        { ...positionLogFields(position.ref), chain: ctx.chain.name, pool: position.pairOrPoolAddress, op: 'antirug.v3.no-lock-suppression' },
        'V3 has no lock suppression: signal 2 (the locker allowlist) is not evaluated on V3 pools and counts as tripped',
    );
}

/**
 * Compute V3 signal evidence by reading current pool state + simulating sell
 * via QuoterV2.quoteExactInputSingle.staticCall. Returns signal-evidence and
 * trip flags. Throws on non-revert RPC error so the caller catches → 'unknown'.
 *
 * QuoterV2 revert (e.g. "execution reverted: insufficient liquidity") is
 * treated as signal-3 TRIP per fail-closed discipline (sell-impossible IS
 * the rug condition — see CONTEXT.md D-V3-SIGNAL3).
 */
async function evaluateV3Signals(
    ctx: ChainContext,
    position: RegisteredPosition,
    destination: string,
): Promise<{
    signal1Tripped: boolean;
    signal2Tripped: boolean;
    signal3Tripped: boolean;
    allowlistHit: boolean;
    lockerName: string | undefined;
    signals: RugSignals;
}> {
    if (!position.baseline.v3ActiveLiquidity) {
        throw new Error('V3 baseline v3ActiveLiquidity missing — cannot evaluate signals');
    }

    const pool = new Contract(position.pairOrPoolAddress, V3_POOL_ABI, ctx.httpProvider);
    const liquidity = await pool.liquidity();

    const baselineLiquidity = BigInt(position.baseline.v3ActiveLiquidity);
    const currentLiquidity = BigInt(liquidity.toString());

    // Signal 1: liquidity-drop percentage
    const drainedBps = baselineLiquidity === 0n ? 0n : 10000n - (currentLiquidity * 10000n) / baselineLiquidity;
    const lpRemovedPct = Number(drainedBps) / 100;
    const signal1Tripped = lpRemovedPct > ctx.chain.antiRug.lpRemovalPct;

    // Signal 2 (plan 24-19 Task 7, AUD-ANTIRUG-006, D-42): not evaluated on V3. V3 has no lock
    // suppression: a position managed through the NonfungiblePositionManager (how the V3 lockers
    // hold positions) emits Burn and Collect with owner = the position manager, never the locker,
    // and locking is an NFT transfer that emits no pool log, so the owner field cannot tell a locked
    // position from an unlocked one. Signal 2 counts as tripped on every V3 event (logged once per
    // pool as `antirug.v3.no-lock-suppression`); the V3 allowlist is still code-checked at startup.
    noteV3NoLockSuppression(ctx, position);
    const allowlistHit = false;
    const signal2Tripped = true;

    // Signal 3 (plan 24-19 Task 7, AUD-ANTIRUG-006, D-42): a real sell-impact quote in one unit.
    // QuoterV2 quotes the WETH out for selling the whole held amount now, and the WETH out for a
    // small reference amount (one-thousandth of the held amount, at least 1 raw unit) scaled up to
    // the held amount, which is the held amount's value at the pool's current price. Both are WETH
    // and both pay the same fee tier, so the ratio is the sale's price impact alone. Signal 3 trips
    // when the held amount can no longer be sold for half its current value. A price move with the
    // pool still deep does not trip it; a liquidity pull at an unchanged price does.
    let sellSimSlippagePct: number = 0;
    let signal3Tripped: boolean;
    try {
        const v3Dex = position.dex;
        if (v3Dex.dexType !== 'v3') {
            throw new Error('V3 evaluation requires V3 DexConfig');
        }
        const quoterAddress = v3Dex.quoterAddress;
        const quoter = new Contract(quoterAddress, V3_QUOTER_V2_ABI, ctx.httpProvider);
        // WR-03: the amount sold is the bot's actual token balance (what executeFullSell would swap).
        const tokenContract = new Contract(position.tokenAddress, ERC20_ABI, ctx.httpProvider);
        const heldAmount = BigInt((await tokenContract.balanceOf(ctx.wallet.address)).toString());
        if (heldAmount === 0n) {
            // Nothing held: no sale to lose value on.
            sellSimSlippagePct = 0;
            signal3Tripped = false;
        } else {
            const fee = position.feeTier ?? position.baseline.v3FeeTier ?? 3000;
            const quote = async (amountIn: bigint): Promise<bigint> => {
                const result = await quoter.quoteExactInputSingle.staticCall({
                    tokenIn: position.tokenAddress,
                    tokenOut: ctx.chain.wethAddress,
                    amountIn,
                    fee,
                    sqrtPriceLimitX96: 0n,
                });
                return BigInt(result[0].toString());
            };
            const referenceAmount = v3Signal3ReferenceAmount(heldAmount);
            const referenceOut = await quote(referenceAmount);
            const heldOut = referenceAmount === heldAmount ? referenceOut : await quote(heldAmount);
            if (referenceOut === 0n) {
                // The pool gives nothing for even a small sale: it cannot price the token, so the
                // held amount cannot be sold for any part of its value (fail-closed, D-V3-SIGNAL3).
                sellSimSlippagePct = 100;
                signal3Tripped = true;
            } else {
                // heldOut / (referenceOut x heldAmount / referenceAmount), in basis points.
                const valueRatioBps = (heldOut * referenceAmount * 10000n) / (referenceOut * heldAmount);
                const valueRatioPct = Number(valueRatioBps) / 100;
                sellSimSlippagePct = 100 - valueRatioPct;
                signal3Tripped = valueRatioPct < V3_SIGNAL3_MIN_VALUE_PCT;
            }
        }
    } catch (err) {
        // QuoterV2 revert (typically "execution reverted: insufficient liquidity")
        // is treated as signal-3 TRIP per fail-closed (D-V3-SIGNAL3).
        const errMsg = err instanceof Error ? err.message : String(err);
        const isRevert = errMsg.toLowerCase().includes('reverted') || errMsg.toLowerCase().includes('insufficient');
        if (!isRevert) {
            // Non-revert error — re-throw so caller produces verdict='unknown'.
            throw err;
        }
        log.warn(
            {
                ...positionLogFields(position.ref),
                chain: ctx.chain.name,
                pool: position.pairOrPoolAddress,
                err: errMsg,
                op: 'antirug.v3-signal3.quoter-revert',
            },
            'V3 QuoterV2 reverted — treating as signal-3 trip (fail-closed)',
        );
        signal3Tripped = true;
        sellSimSlippagePct = 100;
    }

    const signals: RugSignals = {
        lpRemovedPct,
        destination: destination.toLowerCase(),
        allowlistHit: allowlistHit ? 'safe' : 'unsafe',
        sellSimSlippagePct,
        v2ReservePctBelow: null,
    };

    return {
        signal1Tripped,
        signal2Tripped,
        signal3Tripped,
        allowlistHit,
        lockerName: undefined,
        signals,
    };
}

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
async function scheduleConfirmBlocksGate(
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
    const retryBlocks = ctx.chain.antiRug.retryBlocks;
    let failedReads = 0;
    let done = false;
    let running = false;
    let lastBlock: number | null = null;
    const finish = (): void => {
        done = true;
        releaseGateHold(ctx.chain.name, gateKey);
        offBlockQuietly(ctx, blockHandler);
    };

    const blockHandler = async (currentBlock: number): Promise<void> => {
        if (done || running || currentBlock < confirmBlock) return;
        if (lastBlock !== null && currentBlock <= lastBlock) return;
        lastBlock = currentBlock;
        running = true;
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
                failedReads += 1;
                if (failedReads > retryBlocks) {
                    finish();
                    log.error(
                        {
                            err: err instanceof Error ? err.message : String(err),
                            ...positionLogFields(position.ref),
                            chain: ctx.chain.name,
                            token: position.tokenAddress,
                            rugEventId,
                            failedReads,
                            retryBlocks,
                            op: 'antirug.confirm-gate.confirm-failed',
                        },
                        'Confirm-blocks re-read kept failing — the gate ends without a decision',
                    );
                    alertQuietly(
                        ctx,
                        `*[ANTI-RUG CONFIRM FAILED]* ${ctx.chain.name} — token ${position.tokenAddress.toLowerCase()} (${positionLabel(position.ref)}): an unsafe liquidity event could not be confirmed, the confirm re-read failed ${failedReads} time(s) (RPC errors), so no anti-rug exit was sent. The position is still held and the exit monitor still runs; check it now.`,
                    );
                    return;
                }
                log.error(
                    {
                        err: err instanceof Error ? err.message : String(err),
                        ...positionLogFields(position.ref),
                        chain: ctx.chain.name,
                        rugEventId,
                        failedReads,
                        retryBlocks,
                        op: 'antirug.confirm-gate.reeval-error',
                    },
                    'Confirm-blocks re-evaluation threw — the gate stays armed and re-reads on the next block',
                );
                return;
            }

            finish();
            if (!reTripped) {
                log.info(
                    {
                        ...positionLogFields(position.ref),
                        chain: ctx.chain.name,
                        originalSignals: 'signals' in evaluation ? evaluation.signals : undefined,
                        currentSignals: reSignals,
                        op: 'antirug.signal-detripped',
                    },
                    'Signal de-tripped during confirm-blocks delay — aborting dispatch',
                );
                return;
            }

            // Still unsafe at confirm block → fire the exit (plan 24-19 Task 2: through the position's
            // escape, retried each block while it fails and the position is held).
            await startAntiRugEscape(ctx, position, evaluation, rugEventId, eventBlock);
        } finally {
            running = false;
        }
    };

    const installFailed = (err: unknown): void => {
        if (done) return;
        done = true;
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
const blockListenerAlerted = new Set<string>();

/** A confirm gate or V3 grace watcher could not install its block listener: logged, alerted once per key. */
function blockListenerFailed(ctx: ChainContext, position: RegisteredPosition, what: string, key: string, op: string, err: unknown): void {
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
function logEventAlreadyHandled(ctx: ChainContext, position: RegisteredPosition, event: RugEventHandle, logEvent: Log): void {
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

async function evaluateV2MultiSignal(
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
        ctx.httpProvider.off('block', priorPending.blockHandler);
    }

    // Schedule block-watcher for grace timeout.
    const blockHandler = async (currentBlock: number) => {
        if (currentBlock < timeoutBlockNumber) return;

        // Check pending entry still here AND matches THIS burn (LAST-WINS
        // semantics — if a later burn replaced this entry, only THE latest
        // burn's handler should fire).
        const pending = pendingV3Burn.get(burnKey);
        if (!pending || pending.burnBlockNumber !== burnBlockNumber) {
            // Collect consumed the entry, OR a later Burn replaced it. Either
            // way, this handler has nothing to do.
            ctx.httpProvider.off('block', blockHandler);
            return;
        }

        // Grace timeout fired — re-evaluate against current pool state.
        ctx.httpProvider.off('block', blockHandler);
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
        ctx.httpProvider.off('block', pending.blockHandler);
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

// Wire the let-shim to the real implementation. Plan 19-04a's tests inject
// a spy via `_setEvaluateRugSignalsForTesting`; that hook overwrites this
// reference. The default (this module-load-time assignment) is the real
// evaluator above.
evaluateRugSignalsShim = evaluateRugSignals;
