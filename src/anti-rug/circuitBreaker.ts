// src/anti-rug/circuitBreaker.ts
// Phase 19 / Plan 19-05 — ANTIRUG-09 circuit breaker.
//
// Per-chain rolling-window trigger counter + tripped state + manual operator
// reset. When N triggers fire within the configured window (default 3 in 1h),
// the chain's anti-rug exit dispatch is auto-disabled until the operator
// resets the breaker through the dashboard (Plan 19-06). The trip survives a
// restart (plan 24-19 Task 9); there is no CLI reset.
//
// PUBLIC SURFACE:
//   - incrementCircuitBreaker(ctx, evt) — record a trigger; trips on threshold.
//   - isCircuitBreakerTripped(chainName) — gate read for src/anti-rug/exitTrigger.
//   - resetCircuitBreaker(ctx) — operator-initiated clear (the dashboard reset route only).
//   - getRecentTriggers(chainName) — read accessor (Plan 19-06's CB-reset modal).
//   - getCircuitBreakerTrip(chainName) — the standing trip (when, its trigger events) for the dashboard.
//   - restoreCircuitBreakers(contexts) — the boot step: restore persisted trips, one alert per tripped chain.
//
// PERSISTENCE (plan 24-19 Task 9, AUD-ANTIRUG-010, D-43): a trip and its trigger events are written to
// the antirug_breaker table (schema version 16) when the breaker trips, and read back by this module
// on its first use after a start, so a restart never clears a trip. Only the operator's dashboard
// reset (POST /api/anti-rug/circuit-breaker/:chain/reset) clears it, recorded with its time. At boot
// each chain that starts tripped sends one alert. There is no CLI reset.
//
// SIDE EFFECTS (per CONTEXT.md D-VIS-CB-TRIPPED):
//   - When the breaker trips, ONE structured pino fatal log + ONE broadcast
//     of `cb_tripped` to the dashboard hub + ONE Telegram alert prefixed
//     with `*[ANTI-RUG HALTED]*`. Subsequent triggers within the same trip
//     window are silently recorded but do NOT re-fire the side effects.
//   - When the breaker is reset, ONE structured pino info log + ONE broadcast
//     of `cb_reset`. No Telegram (the operator initiated the reset).
//
// DESIGN DECISIONS (per Warning 11 from plan-checker iteration 1):
//
//   1. The rolling-window timestamp history (`triggerHistory`) tracks ALL
//      triggers within the window for the threshold-check math. Entries older
//      than `windowHours * 3600 * 1000` ms are dropped at the start of every
//      `incrementCircuitBreaker` call before the threshold check runs.
//
//   2. The trigger-event ring buffer (`recentTriggerEvents`) holds at most
//      `ctx.chain.antiRug.circuitBreakerTriggers` entries per chain (default
//      3). Older entries are evicted on insert beyond the cap. This buffer
//      is consumed by Plan 19-06's CB-reset modal which renders N
//      acknowledge sections where N = `triggers.length`. The buffer size
//      MATCHES the trip threshold — the modal always shows exactly the
//      events that triggered the most recent state, never older ones.
//
//   3. Per-chain isolation: separate `triggerHistory` + `trippedChains` +
//      `recentTriggerEvents` keyed by `chain.name`. Tripping ETH does NOT
//      affect BSC and vice versa.
//
//   4. Single-firing trip-side-effects: the `trippedChains` Set check before
//      emitting the `cb_tripped` broadcast / Telegram / fatal log ensures
//      operators see ONE alert per trip-event, not one per subsequent
//      trigger inside the tripped window.
//
//   5. Errors in `sendCtxAlert` are swallowed (best-effort dashboard +
//      Telegram surface). The pino log line is the canonical audit-trail
//      record — if Telegram is down, the operator still sees the trip in
//      the structured logs.
//
// References:
//   - .planning/REQUIREMENTS.md ANTIRUG-09
//   - .planning/phases/19-anti-rug-runtime-monitoring/19-CONTEXT.md
//       D-VIS-CB-TRIPPED, D-LIVE-PER-CHAIN
//   - .planning/phases/19-anti-rug-runtime-monitoring/19-PATTERNS.md
//       §"src/anti-rug/circuitBreaker.ts" (lines 412-465)
//   - src/utils/exitManager.ts:14-25 — per-chain Map-state analog

import type { ChainContext } from '../chainRegistry.ts';
import type { TriggerEvent } from './types.ts';
import { logger } from '../infra/logger.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { broadcast } from '../infra/broadcast.ts';
import { recordBreakerReset, recordBreakerTrip, selectTrippedBreakers, updateBreakerTripEvents } from '../infra/db/index.ts';

const log = logger.child({ module: 'antiRug:cb' });

// ---------------------------------------------------------------------------
// Module-level state — per-chain
// ---------------------------------------------------------------------------

/** Trigger timestamps within the rolling window; used for threshold count. */
const triggerHistory = new Map<string, number[]>();

/** Chains currently in the tripped state. */
const trippedChains = new Set<string>();

/**
 * Ring buffer of recent TriggerEvent payloads per chain. Bounded by
 * `ctx.chain.antiRug.circuitBreakerTriggers` (default 3). Consumed by
 * Plan 19-06's CB-reset modal — see Warning 11 from plan-checker iter 1.
 */
const recentTriggerEvents = new Map<string, TriggerEvent[]>();

/**
 * Phase 24 plan 24-19 Task 1 (AUD-ANTIRUG-003, OD-47, D-40): the rug events already counted in the
 * window, per chain (rug event id -> when it was counted). One rug event counts once however many
 * dispatches or retries it causes; before, every triggerAntiRugExit call counted, so the three
 * matched logs of one removal tripped the default threshold of 3 on their own.
 */
const countedRugEvents = new Map<string, Map<string, number>>();

/** Plan 24-19 Task 9 (AUD-ANTIRUG-010): when each tripped chain tripped (ms since the epoch). */
const trippedAtMs = new Map<string, number>();

/** Whether this module instance has read the persisted trips (antirug_breaker) since it loaded. */
let hydrated = false;

/** Chains whose still-tripped boot alert this module instance already sent. */
const bootAlerted = new Set<string>();

/**
 * Plan 24-19 Task 9 (AUD-ANTIRUG-010, D-43): read the persisted standing trips once per module
 * instance (a process start), before the first gate read or trigger, and merge them into memory.
 * Returns false when the read failed: the trips held in memory still apply, and the next call
 * tries again.
 */
function hydrate(): boolean {
    if (hydrated) return true;
    let rows: ReturnType<typeof selectTrippedBreakers>;
    try {
        rows = selectTrippedBreakers();
    } catch (err) {
        log.error(
            { err, op: 'antirug.cb.restore-failed' },
            'Anti-rug circuit breaker: the persisted trips could not be read; only trips made since this start apply',
        );
        return false;
    }
    hydrated = true;
    for (const row of rows) {
        trippedChains.add(row.chain);
        trippedAtMs.set(row.chain, Number(row.tripped_at));
        let events: TriggerEvent[] = [];
        try {
            const parsed: unknown = JSON.parse(row.events_json);
            if (Array.isArray(parsed)) events = parsed as TriggerEvent[];
            else throw new Error('events_json is not a JSON array');
        } catch (err) {
            log.warn(
                { err, chain: row.chain, op: 'antirug.cb.restore-events-unreadable' },
                'Anti-rug circuit breaker: the stored trigger events of a standing trip could not be read; the trip stands without them',
            );
        }
        if (!recentTriggerEvents.has(row.chain)) recentTriggerEvents.set(row.chain, events);
    }
    return true;
}

/** Write a standing trip's trigger events; a failure is logged (the trip still holds in memory). */
function persistTrip(chain: string, at: number, events: TriggerEvent[], firstWrite: boolean): boolean {
    try {
        if (firstWrite) recordBreakerTrip(chain, at, JSON.stringify(events));
        else updateBreakerTripEvents(chain, JSON.stringify(events));
        return true;
    } catch (err) {
        log.error(
            { err, chain, op: 'antirug.cb.persist-failed' },
            'Anti-rug circuit breaker: the trip could not be saved; it holds until a restart, which would clear it',
        );
        return false;
    }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Record a trigger event toward the per-chain rolling-window counter. Trips
 * the breaker and emits side effects (pino fatal + broadcast + Telegram)
 * when the threshold is reached and the chain is not already tripped.
 *
 * Called from src/anti-rug/exitTrigger.ts on BOTH success and failure paths
 * (a failed exit still consumed a trigger slot — see Test 12 in PLAN.md).
 *
 * @param ctx ChainContext (carries antiRug threshold + window config).
 * @param evt The TriggerEvent payload (added to the ring buffer for the
 *            CB-reset modal in Plan 19-06).
 */
export function incrementCircuitBreaker(ctx: ChainContext, evt: TriggerEvent): void {
    hydrate();
    const chain = ctx.chain.name;
    const now = Date.now();
    const windowMs = ctx.chain.antiRug.circuitBreakerWindowHours * 3600 * 1000;
    const threshold = ctx.chain.antiRug.circuitBreakerTriggers;

    // 0. Once per rug event (AUD-ANTIRUG-003, D-40): an event already counted in the window is not
    //    counted again.
    if (evt.rugEventId !== undefined) {
        const counted = countedRugEvents.get(chain) ?? new Map<string, number>();
        for (const [id, at] of counted) if (now - at >= windowMs) counted.delete(id);
        countedRugEvents.set(chain, counted);
        if (counted.has(evt.rugEventId)) {
            log.info(
                { chain, rugEventId: evt.rugEventId, outcome: evt.outcome, op: 'antirug.cb.event-already-counted' },
                'Anti-rug trigger of a rug event already counted toward the breaker; not counted again',
            );
            return;
        }
        counted.set(evt.rugEventId, now);
    }

    // 1. Update the rolling-window timestamp history — drop entries older
    //    than `windowMs`, then append the current timestamp.
    const history = triggerHistory.get(chain) ?? [];
    const recent = history.filter((t) => now - t < windowMs);
    recent.push(now);
    triggerHistory.set(chain, recent);

    // 2. Update the trigger-event ring buffer — append + evict oldest beyond
    //    the threshold-sized cap (Warning 11 invariant).
    const events = recentTriggerEvents.get(chain) ?? [];
    events.push(evt);
    while (events.length > threshold) {
        events.shift();
    }
    recentTriggerEvents.set(chain, events);

    // A trigger recorded while the trip stands updates its stored evidence (plan 24-19 Task 9).
    if (trippedChains.has(chain)) {
        persistTrip(chain, trippedAtMs.get(chain) ?? now, events, false);
    }

    // 3. Threshold check — trip ONCE per trip window.
    if (recent.length >= threshold && !trippedChains.has(chain)) {
        trippedChains.add(chain);
        trippedAtMs.set(chain, now);
        // Plan 24-19 Task 9 (AUD-ANTIRUG-010, D-43): the trip survives a restart.
        const saved = persistTrip(chain, now, events, true);

        log.fatal(
            {
                chain,
                triggers: recent.length,
                windowHours: ctx.chain.antiRug.circuitBreakerWindowHours,
                op: 'antirug.cb-tripped',
            },
            'Anti-rug circuit breaker tripped',
        );

        // CR-01: align producer payload with frontend `CbTrippedPayload`
        // type (dashboard/src/types/api.ts). Frontend declares
        // `triggers: TriggerEvent[]` (the array, consumed by
        // CircuitBreakerResetModal) and `triggerCount: number` (the
        // count, consumed by the banner headline). Previously the
        // backend sent `triggers: <number>` + `triggerEvents: [...]`,
        // which silently broke the manual CB-reset workflow.
        broadcast('cb_tripped', {
            chain,
            triggers: events.slice(),
            windowHours: ctx.chain.antiRug.circuitBreakerWindowHours,
            triggerCount: recent.length,
            trippedAt: now,
        });

        // Best-effort Telegram alert per D-VIS-CB-TRIPPED. Swallow errors so
        // the trip side effects can't cascade into our caller.
        sendCtxAlert(
            ctx,
            `*[ANTI-RUG HALTED]* ${ctx.chain.displayName} — ${recent.length} triggers in last ${ctx.chain.antiRug.circuitBreakerWindowHours}h` +
                (saved ? '' : ' (the trip could not be saved: a restart would clear it; reset it on the dashboard only after review)'),
        ).catch((err: unknown) => {
            log.warn({ err, chain, op: 'antirug.cb-tripped.alert-failed' }, 'CB tripped alert failed');
        });
    }
}

/**
 * Returns true if the per-chain breaker is currently tripped. Gate read
 * called from src/anti-rug/exitTrigger.ts before bridging to executeFullSell.
 *
 * @param chainName Lowercased chain name (e.g. 'eth').
 */
export function isCircuitBreakerTripped(chainName: string): boolean {
    hydrate();
    return trippedChains.has(chainName);
}

/**
 * Plan 24-19 Task 9 (AUD-ANTIRUG-010): the standing trip of `chainName` (when it tripped, ms since
 * the epoch, and the trigger events it rests on), or undefined when the chain is not tripped.
 */
export function getCircuitBreakerTrip(chainName: string): { trippedAt: number | null; triggers: TriggerEvent[] } | undefined {
    hydrate();
    if (!trippedChains.has(chainName)) return undefined;
    return { trippedAt: trippedAtMs.get(chainName) ?? null, triggers: (recentTriggerEvents.get(chainName) ?? []).slice() };
}

/**
 * Plan 24-19 Task 9 (AUD-ANTIRUG-010, D-43): the boot step. Restores the persisted trips and, for
 * each chain of `contexts` that starts tripped, logs it, tells the dashboard (cb_tripped with its
 * stored evidence) and sends one alert. A chain is alerted once per process.
 */
export async function restoreCircuitBreakers(contexts: ChainContext[]): Promise<void> {
    if (!hydrate()) {
        for (const ctx of contexts) {
            await Promise.resolve()
                .then(() =>
                    sendCtxAlert(
                        ctx,
                        `*[ANTI-RUG HALTED?]* the anti-rug circuit breaker state for ${ctx.chain.name} could not be read at boot; a trip made before this restart may not apply. Check the database.`,
                    ),
                )
                .catch((err: unknown) => {
                    log.warn({ err, chain: ctx.chain.name, op: 'antirug.cb.restore-alert-failed' }, 'CB restore alert failed');
                });
        }
        return;
    }
    for (const ctx of contexts) {
        const chain = ctx.chain.name;
        if (!trippedChains.has(chain) || bootAlerted.has(chain)) continue;
        bootAlerted.add(chain);
        const at = trippedAtMs.get(chain);
        const since = at === undefined || !Number.isFinite(at) ? 'an unknown time' : new Date(at).toISOString();
        const triggers = (recentTriggerEvents.get(chain) ?? []).slice();
        log.warn(
            { chain, trippedAt: at ?? null, triggers: triggers.length, op: 'antirug.cb.restored' },
            'Anti-rug circuit breaker is still tripped after the restart',
        );
        broadcast('cb_tripped', {
            chain,
            triggers,
            windowHours: ctx.chain.antiRug.circuitBreakerWindowHours,
            triggerCount: triggers.length,
            trippedAt: at ?? null,
        });
        await Promise.resolve()
            .then(() =>
                sendCtxAlert(
                    ctx,
                    `*[ANTI-RUG HALTED]* anti-rug circuit breaker for ${chain} is still tripped since ${since}; reset it on the dashboard after review`,
                ),
            )
            .catch((err: unknown) => {
                log.warn({ err, chain, op: 'antirug.cb.restore-alert-failed' }, 'CB restore alert failed');
            });
    }
}

/**
 * Operator-initiated reset. Clears the per-chain history + tripped state +
 * ring buffer, then broadcasts `cb_reset` + emits a structured pino info
 * log. Plan 19-06's dashboard wires this via the CB-reset modal's confirm
 * flow.
 *
 * @param ctx ChainContext for the chain being reset.
 */
export function resetCircuitBreaker(ctx: ChainContext): void {
    hydrate();
    const chain = ctx.chain.name;
    const resetAt = Date.now();

    // Plan 24-19 Task 9 (AUD-ANTIRUG-010, D-43): the reset is recorded with its time first. A write
    // that fails throws to the caller (the dashboard route answers 500) and the trip stands.
    const persistedTripReset = recordBreakerReset(chain, resetAt);

    triggerHistory.delete(chain);
    trippedChains.delete(chain);
    recentTriggerEvents.delete(chain);
    countedRugEvents.delete(chain);
    trippedAtMs.delete(chain);
    bootAlerted.delete(chain);

    log.info(
        {
            chain,
            op: 'antirug.cb-reset',
            resetByOperatorTs: resetAt,
            persistedTripReset,
        },
        'Anti-rug circuit breaker reset',
    );

    broadcast('cb_reset', {
        chain,
        resetByOperatorTs: resetAt,
    });
}

/**
 * Read accessor for the per-chain ring buffer. Consumed by Plan 19-06's
 * CB-reset modal which renders N acknowledge sections where N =
 * `triggers.length` from this buffer (per Warning 11 from plan-checker
 * iteration 1).
 *
 * @param chainName Lowercased chain name (e.g. 'eth').
 * @returns The current ring-buffer contents (empty array if no triggers
 *          recorded). Safe to mutate the returned array — it's a copy.
 */
export function getRecentTriggers(chainName: string): TriggerEvent[] {
    hydrate();
    const events = recentTriggerEvents.get(chainName);
    return events ? events.slice() : [];
}

// ---------------------------------------------------------------------------
// Test hook (production callers MUST NOT import this)
// ---------------------------------------------------------------------------

/**
 * Clears ALL per-chain state. Used by vitest `afterEach` so per-chain state
 * does not bleed between tests. Underscore prefix signals test-only.
 * The persisted trips are not read again by this module instance (a test that
 * needs the boot read loads a fresh module).
 */
export function _resetForTesting(): void {
    triggerHistory.clear();
    trippedChains.clear();
    recentTriggerEvents.clear();
    countedRugEvents.clear();
    trippedAtMs.clear();
    bootAlerted.clear();
    hydrated = true;
}
