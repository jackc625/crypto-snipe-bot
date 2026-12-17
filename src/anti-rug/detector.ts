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
//   - startChainAntiRugListener(ctx)       — SKELETON; full lifecycle in 19-04c
//   - getLogsForBackfill(ctx, fromBlock, toBlock, addresses, topics)
//
// Plan 25-17 (CLEAN-03): the position registry and its state-only operations, unregisterAntiRugPosition,
// rebindAntiRugPosition and getRegisteredPositions, live in ./registry (a state leaf the exit engine
// imports instead of this module). This module binds registerAntiRugPosition there at load
// (bindAntiRugArm, the last statement), for the exit engine's reorg-restore re-arm.
//
// TEST HOOK (private surface, exported with underscore prefix):
//   - _setEvaluateRugSignalsForTesting(fn) — Plan 19-04b ships the real
//     evaluateRugSignals; this plan's unit tests inject a spy via this hook
//     because dispatchEvent calls evaluateRugSignals BEFORE 19-04b lands.
//   - _resetRegistryForTesting()           — clears positionRegistry (through the registry's
//     _resetRegistryStateForTesting) + chainState between unit tests so per-chain state doesn't bleed.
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

import type { ChainContext, DexConfig } from '../chain/index.ts';
import { loadLpBaseline, type LpBaselineReading } from './lpBaseline.ts';
import { asTradeId, positionLabel, positionLogFields, type PositionRef } from '../chain/positionRef.ts';
import { broadcast } from '../infra/broadcast.ts';
import type { ChainWsOwner, WsLifecycleEvent, WsSubscriber } from '../infra/providers/index.ts';
import { setAntiRugHealthSource } from './health.ts';
import { setAntirugDryRunStarted } from '../infra/db/index.ts';
import { EPOCH } from '../infra/epoch.ts';
import { registerSingleton } from '../infra/singleton.ts';
// Plan 25-17 (CLEAN-03, R4): the position registry and the per-position state its teardown clears
// live in the registry state leaf, which the exit engine imports instead of this module (cycle 1).
import { bindAntiRugArm, positionRegistry, _resetRegistryStateForTesting, type RegisteredPosition } from './registry.ts';
import { log, alertQuietly } from './detectorLog.ts';
import {
    DISCONNECT_ALERT_THRESHOLD_MS,
    RECONNECT_FAILURE_ALERT_THRESHOLD,
    type ChainAntiRugState,
    chainState,
    ensureChainState,
    antiRugHealth,
    broadcastAntiRugHealth,
    socketHandle,
} from './chainState.ts';
import { pendingV3Burn, pendingGates } from './eventState.ts';
import { checkpoints, checkpointFor, persistedCheckpoint, noteBootCheckpoint } from './checkpoints.ts';
import { v3NoLockSuppressionLogged } from './signals/rules.ts';
import { blockListenerAlerted } from './signals/confirmGate.ts';
import { rugEventTickers } from './rugEvents.ts';
import { refreshRugLogSubscription, dropRugSubscription } from './subscription.ts';
import { startHttpPollingAntiRug } from './httpPoll.ts';
import { advanceCheckpointFromLive, backfillSinceLastSeen } from './backfill.ts';

export { antiRugHealth } from './chainState.ts';
export { _clearPendingV3BurnForTesting, _getPendingV3BurnForTesting } from './eventState.ts';
export type { RugEventHandle } from './eventState.ts';
export { _getPendingEscapeForTesting } from './escape.ts';
export { V3_SIGNAL3_MIN_VALUE_PCT, v3Signal3ReferenceAmount } from './signals/rules.ts';
export { evaluateRugSignals } from './signals/evaluate.ts';
export { _setEvaluateRugSignalsForTesting } from './dispatch.ts';
export { stopAntiRugHttpPollers } from './httpPoll.ts';
export { getLogsForBackfill } from './backfill.ts';

// ---------------------------------------------------------------------------
// Module-level state
// ---------------------------------------------------------------------------

registerSingleton('antiRugDetector', import.meta.filename, EPOCH);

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
    chainState.clear();
    pendingV3Burn.clear();
    v3NoLockSuppressionLogged.clear();
    for (const t of rugEventTickers.values()) t.provider.off('block', t.handler);
    rugEventTickers.clear();
    // Plan 25-17 (CLEAN-03): the registry, the rug events and the pending escapes (with their block
    // listeners) live in ./registry; this stays the full anti-rug reset.
    _resetRegistryStateForTesting();
    pendingGates.clear();
    checkpoints.clear();
    blockListenerAlerted.clear();
}

// ---------------------------------------------------------------------------
// Public API: registerAntiRugPosition (unregister, rebind and the registry reads are in ./registry)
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

// Plan 25-17 (CLEAN-03, R4): the exit engine's reorg restore re-registers a still-held position through
// the registry's armAntiRugPosition (it cannot import this module without re-forming cycle 1). Bound
// here, at the end of this module's load: the bot imports this module statically, so the arm is bound
// before any position exists, and a refused duplicate copy (registerSingleton above) never reaches it.
bindAntiRugArm(registerAntiRugPosition);
