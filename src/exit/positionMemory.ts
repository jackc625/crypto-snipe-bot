import { readEnvNumber } from '../config/envNumber.ts';
import type { ChainContext } from '../chain/index.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import { rebindExitMonitor, clearAllTimersForToken } from '../infra/concurrency/exitManager.ts';
import { runInTransaction, updateTradeStatus, deleteExitState, resetExitFailures } from '../infra/db/index.ts';
import type { PrivateSellResult } from '../submission/txManager.ts';
// Phase 19 / Plan 19-05 — terminate the anti-rug position subscription on
// every full-close path per CONTEXT.md D-TERMINATION. Imported under the
// shorter `unsubscribeAntiRug` alias to read cleanly at the call site
// (caller does not care about internal registry mechanics).
// Plan 25-17 (CLEAN-03, R4): both come from the anti-rug registry state leaf, never the detector (the
// detector imports this module through exitTrigger and dryRunOutcomes: import cycle 1). The reorg
// restore's re-registration goes through armAntiRugPosition, the detector's registerAntiRugPosition as
// the detector bound it at load; unbound, it rejects (ANTIRUG_ARM_UNBOUND) into the restore's catch.
import { unregisterAntiRugPosition as unsubscribeAntiRug } from '../anti-rug/registry.ts';
import { positionKey, positionLabel, positionLogFields, tradeRef, type PositionRef } from '../chain/positionRef.ts';
import { log, alertNoWait } from './log.ts';
import type { FullSellReason } from './sellPolicy.ts';
import { readOriginalTokenAmount, liveExitStates, markMonitorClosed, intentPositions } from './liveState.ts';
import { floorStateKey, forgetFloorState } from './sellFloor.ts';

/**
 * Dust threshold for a position, relative to its original token amount
 * (EXIT_DUST_THRESHOLD_BPS, default 1 bps = 0.01% per RESEARCH A6) PLUS a small
 * floor scaled to the token's decimals, so a fee-on-transfer remainder of a few
 * raw units never reads as "still held". balanceOf <= this → genuine close;
 * above → still held.
 *
 * `originalTokenAmount` comes from the exit_state row (the authoritative buy
 * amount). When it is unavailable (0 / no row), the relative term is 0 and only
 * the floor applies — fail-safe toward "still held" for any non-trivial balance
 * (we never tear down a held position on missing metadata).
 *
 * Phase 24 plan 24-09 Task 5 (AUD-EXIT-022, OD-46, D-22): the floor is one
 * ten-thousandth of a whole token, at least 1 raw unit (10^decimals / 10000),
 * where it was a fixed 1000 raw units whatever the decimals (0.001 tokens at 6
 * decimals, a whole token and more below 3). `decimals` null means the token's
 * decimals could not be read: then no balance above 0 is treated as dust (the
 * threshold is 0), so a held position is never torn down on an unknown floor.
 */
function computeDustThreshold(originalTokenAmount: bigint, decimals: number | null): bigint {
    if (decimals === null) return 0n;
    const bps = BigInt(readEnvNumber('EXIT_DUST_THRESHOLD_BPS'));
    const relative = (originalTokenAmount * bps) / 10_000n;
    const scaled = 10n ** BigInt(decimals) / 10_000n;
    const floor = scaled > 1n ? scaled : 1n;
    return relative > floor ? relative : floor;
}

/**
 * AUD-EXIT-022 (OD-46, D-22): each position's token decimals, read once and cached with the
 * position (keyed by chain and trade id; cleared when the position's monitoring is torn down). A
 * failed or invalid read is not cached, so the next dust check reads again.
 */
const positionDecimals = new Map<string, number>();
/** Positions whose decimals read failure has been alerted (once per streak of failures). */
const positionDecimalsAlerted = new Set<string>();

function positionDecimalsKey(chainName: string, ref: PositionRef): string {
    // A trade reference keeps today's key; an intent reference its own (plan 24-10).
    return ref.kind === 'trade' ? `${chainName}:${ref.tradeId}` : `${chainName}:${positionKey(ref)}`;
}

function forgetPositionDecimals(chainName: string, ref: PositionRef): void {
    const key = positionDecimalsKey(chainName, ref);
    positionDecimals.delete(key);
    positionDecimalsAlerted.delete(key);
    probeDecimals.delete(key);
    // Plan 24-16 Task 1 (AUD-EXIT-001): the position's floor state goes with it.
    forgetFloorState(chainName, ref);
}

/**
 * The position's token decimals (cached), or null when decimals() cannot be read or answers a value
 * that is not a whole number from 0 to 255. A failure is logged and alerted (the alert is not
 * awaited: it never delays the exit's decision), and the caller treats no balance as dust.
 */
async function readPositionDecimals(ctx: ChainContext, tokenAddress: string, ref: PositionRef): Promise<number | null> {
    const key = positionDecimalsKey(ctx.chain.name, ref);
    const cached = positionDecimals.get(key);
    if (cached !== undefined) return cached;
    try {
        const raw = await readContract(ctx, { address: tokenAddress, abi: ERC20_ABI, fn: 'decimals', args: [], runner: ctx.wallet, role: 'held' });
        const decimals = Number(raw);
        if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) throw new Error(`decimals() answered ${String(raw)}`);
        positionDecimals.set(key, decimals);
        positionDecimalsAlerted.delete(key);
        return decimals;
    } catch (err) {
        ctx.log.error(
            { err, token: tokenAddress, ...positionLogFields(ref), op: 'exit.dust.decimals-unknown' },
            'Could not read the token decimals for the dust check: no balance is treated as dust (fail safe toward still held)',
        );
        if (!positionDecimalsAlerted.has(key)) {
            positionDecimalsAlerted.add(key);
            alertNoWait(
                ctx,
                `*[EXIT]* \`${tokenAddress}\` (${positionLabel(ref)}): the token's decimals could not be read, so no remaining balance is treated as dust; the position stays monitored until its balance reads 0.`,
            );
        }
        return null;
    }
}

/**
 * Plan 24-17 Task 2 (AUD-EXIT-003, D-30): the token decimals for the price probe, read once per position
 * and then kept with the entry (exit_state.token_decimals). Its own cache, separate from the dust check's
 * (readPositionDecimals, 24-09), so the dust check's read and its fail-safe stay exactly as they were.
 * Null when decimals() cannot be read or is not 0..255; the caller then has no usable price this poll
 * (counted toward the null-quote streak, which alerts) and reads again next poll. Logged, not alerted.
 */
const probeDecimals = new Map<string, number>();

export async function readProbeDecimals(ctx: ChainContext, tokenAddress: string, ref: PositionRef): Promise<number | null> {
    const key = positionDecimalsKey(ctx.chain.name, ref);
    const cached = probeDecimals.get(key);
    if (cached !== undefined) return cached;
    try {
        const raw = await readContract(ctx, { address: tokenAddress, abi: ERC20_ABI, fn: 'decimals', args: [], runner: ctx.wallet, role: 'held' });
        const decimals = Number(raw);
        if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) throw new Error(`decimals() answered ${String(raw)}`);
        probeDecimals.set(key, decimals);
        return decimals;
    } catch (err) {
        ctx.log.warn(
            { err, token: tokenAddress, ...positionLogFields(ref), op: 'exit.price.decimals-unknown' },
            'Could not read the token decimals for the exit price: no usable price this poll',
        );
        return null;
    }
}

/** A baseline must be a positive finite price (D-30): a 0, NaN or Infinity probe price is rejected and re-probed. */
export function usableBaseline(price: number | null): price is number {
    return price !== null && Number.isFinite(price) && price > 0;
}

/** The dust threshold of a position (AUD-EXIT-022): its original amount from exit_state, its decimals. */
export async function dustThresholdFor(
    ctx: ChainContext,
    tokenAddress: string,
    ref: PositionRef,
    originalTokenAmount: bigint = readOriginalTokenAmount(ref),
): Promise<bigint> {
    return computeDustThreshold(originalTokenAmount, await readPositionDecimals(ctx, tokenAddress, ref));
}

// Routine-retry pause registry (D-FAILED-EXIT-KEEP-MONITORING). Keyed
// "chain:token" (lowercased) to line up with the sell-lock / timer-registry /
// nonce-authority conventions. A position lands here once its persisted
// exit_failure_count reaches EXIT_ROUTINE_MAX_FAILURES; while present, ROUTINE
// (trailing-stop / stop-loss / urgency-market-sell) exits are skipped. ANTI-RUG
// exits ALWAYS bypass this set — an emergency exit must be able to fire no matter
// how many routine attempts have failed. A genuine close clears the entry.
export const routinePausedPositions = new Set<string>();

export function pauseKey(chainName: string, tokenAddress: string): string {
    return `${chainName}:${tokenAddress.toLowerCase()}`;
}

/** True if ROUTINE retries are paused for this position (anti-rug ignores it). */
export function isRoutinePaused(chainName: string, tokenAddress: string): boolean {
    return routinePausedPositions.has(pauseKey(chainName, tokenAddress));
}

/**
 * Test-only (plan 24-27, AUD-EXIT-043): which of a position's in-memory records this process still holds
 * (its monitor state, closed or not; its cached decimals; its non-closing alert streak). Reads only.
 */
export function _positionMemoryForTesting(chainName: string, ref: PositionRef): { monitorState: boolean; decimals: boolean; alertStreak: boolean } {
    return {
        monitorState: liveExitStates.has(positionKey(ref)),
        decimals: positionDecimals.has(positionDecimalsKey(chainName, ref)),
        alertStreak: nonClosingAlerted.has(floorStateKey(chainName, ref)),
    };
}

/** Test-only: clear the routine-pause registry between tests. */
export function _resetRoutinePauseForTesting(): void {
    routinePausedPositions.clear();
    nonClosingAlerted.clear();
}

/**
 * Plan 24-17 Task 5 (AUD-EXIT-007, OD-40, D-35; plan check round 4 diff check): the alert streak of each
 * position (keyed chain:position): the non-closing reasons already alerted since its last usable outcome.
 * handleNonClosingExit alerts a reason only when it is not in the set yet (each distinct reason alerts
 * once, on the first poll of its streak); the streak clears when a sell of the position lands, when the
 * position closes, or when the process restarts (it is in memory, like the routine pause).
 */
export const nonClosingAlerted = new Map<string, Set<string>>();

/**
 * Plan 24-27 Task 4 (AUD-EXIT-036, WR-11): a sale of the position landed, so its run of failed exits ends: the
 * failure count goes back to 0 (exit_state's counter, or an intent-identity position's in-memory one), and a
 * routine pause the run engaged is lifted (the pause is for consecutive failures; a landed sale shows sells
 * work). Logged when a pause is lifted.
 */
export function landedSaleEndsFailures(ctx: ChainContext, tokenAddress: string, ref: PositionRef): void {
    if (ref.kind === 'intent') {
        const pos = intentPositions.get(ref.intentId);
        if (pos) pos.failureCount = 0;
    } else {
        resetExitFailures.run(ref.tradeId);
    }
    if (routinePausedPositions.delete(pauseKey(ctx.chain.name, tokenAddress))) {
        ctx.log.info(
            { token: tokenAddress, ...positionLogFields(ref), op: 'exit.routine.unpaused' },
            'A sale of the position landed: its failure count is reset and routine exit retries are resumed',
        );
    }
}

/**
 * Plan 24-27 slice 6 (AUD-EXIT-047): a full exit's private sell escalation ended at one of the shared helper's missed
 * ends (src/utils/txManager.ts PrivateSellResult.missed: the tip ceiling or the affordability bound reached, or the
 * attempt budget run out). Logged every time (op exit.private.missed); alerted once per failure streak (the position's
 * nonClosingAlerted set, key '<routine|anti-rug>:private-miss'), so a private sell that misses on poll after poll
 * does not repeat it; the streak ends when a sale of the position lands or the position closes. The text says what
 * the exit does next (its no-double-sell check and its public fallback sell), never to resubmit by hand.
 */
export function privateMissAlert(
    ctx: ChainContext,
    tokenAddress: string,
    ref: PositionRef,
    exitReason: FullSellReason,
    missed: NonNullable<PrivateSellResult['missed']>,
): void {
    const streakKey = floorStateKey(ctx.chain.name, ref);
    const alertKey = `${exitReason === 'anti-rug' ? 'anti-rug' : 'routine'}:private-miss`;
    let streak = nonClosingAlerted.get(streakKey);
    if (!streak) {
        streak = new Set<string>();
        nonClosingAlerted.set(streakKey, streak);
    }
    const alertNow = !streak.has(alertKey);
    streak.add(alertKey);
    ctx.log.warn(
        {
            token: tokenAddress,
            reason: exitReason,
            ...positionLogFields(ref),
            cause: missed.cause,
            attempts: missed.attempts,
            alerted: alertNow,
            op: 'exit.private.missed',
        },
        'The private sell was not included: going on to the no-double-sell check and the public fallback',
    );
    if (!alertNow) return;
    const header = exitReason === 'anti-rug' ? '*[ANTI-RUG EXIT]' : `*${exitReason}`;
    const n = missed.attempts;
    const why =
        missed.cause === 'budget'
            ? `its attempt budget ran out after ${n} attempt(s), below the priority-fee ceiling`
            : missed.cause === 'ceiling'
              ? `its bid reached the priority-fee ceiling (MEV_SELL_MAX_PRIORITY_FEE_GWEI) after ${n} attempt(s)`
              : `its bid stopped at what the wallet can afford after ${n} attempt(s)`;
    alertNoWait(
        ctx,
        `${header} private sell not included:* \`${tokenAddress}\` (${positionLabel(ref)}): ${why}. The exit goes on to its no-double-sell check and its public fallback sell; nothing needs to be sent by hand. ` +
            `This alert is not repeated while this position's private sells keep missing. If they miss at calm gas, raise MEV_SELL_MAX_PRIORITY_FEE_GWEI or MEV_SELL_FALLBACK_ATTEMPTS, or inspect relay inclusion.`,
    );
}

/** A sell of the position landed, or the position closed: its non-closing alert streak ends. */
export function forgetNonClosingStreak(chainName: string, ref: PositionRef): void {
    nonClosingAlerted.delete(floorStateKey(chainName, ref));
}

/**
 * GENUINE-close teardown (balanceOf <= dust). Identical to the historical
 * success-path teardown (the CORRECT-close reference): mark sold, clear timers,
 * delete exit_state, unsubscribe anti-rug, and lift any routine pause. Used by
 * BOTH the success path and the catch once balanceOf confirms the position is
 * closed (D-BALANCE-IS-TRUTH).
 */
export function teardownGenuineClose(ctx: ChainContext, tokenAddress: string, ref: PositionRef): void {
    // Plan 24-17 Task 11 (AUD-EXIT-023, OD-42, D-36): the position's monitor is marked closed first, so a poll
    // in flight, a queued exit or a detached partial sell of it does nothing from here on.
    markMonitorClosed(ref);
    if (ref.kind === 'intent') {
        teardownIntentClose(ctx, tokenAddress, ref);
        return;
    }
    const tradeId = ref.tradeId;
    // AUD-EXIT-023: the close's two writes (the buy row sold, exit_state deleted) in ONE transaction.
    runInTransaction(() => {
        updateTradeStatus.run('sold', tokenAddress.toLowerCase(), ctx.chain.name);
        deleteExitState.run(tradeId);
    });
    clearAllTimersForToken(ctx.chain.name, tokenAddress);
    // Phase 19 / Plan 19-05 — terminate anti-rug subscription ONLY on a genuine
    // full-close (D-TERMINATION applied correctly: the position has CLOSED).
    unsubscribeAntiRug(ctx.chain.name, ref);
    routinePausedPositions.delete(pauseKey(ctx.chain.name, tokenAddress));
    forgetPositionDecimals(ctx.chain.name, ref);
    forgetNonClosingStreak(ctx.chain.name, ref);
    liveExitStates.delete(positionKey(ref));
}

/**
 * Plan 24-27 Task 3 (AUD-EXIT-040 WR-15, AUD-EXIT-043 IN-10): the close of a trade position whose landed sell
 * of ours left the wallet at or below dust, while that sell is not yet final at the confirmation depth
 * (AUD-EXIT-020, OD-42, D-36): everything teardownGenuineClose does except deleting exit_state, which the
 * sell's finality re-check does at the depth (a reorg restores the position from it).
 */
export function beginPendingClose(ctx: ChainContext, tokenAddress: string, ref: PositionRef): void {
    markMonitorClosed(ref);
    updateTradeStatus.run('sold', tokenAddress.toLowerCase(), ctx.chain.name);
    clearAllTimersForToken(ctx.chain.name, tokenAddress);
    unsubscribeAntiRug(ctx.chain.name, ref);
    routinePausedPositions.delete(pauseKey(ctx.chain.name, tokenAddress));
    forgetPositionDecimals(ctx.chain.name, ref);
    forgetNonClosingStreak(ctx.chain.name, ref);
    liveExitStates.delete(positionKey(ref));
}

/**
 * Move an intent-identity position's exit monitor to its trade id (src/bot.ts, in the same
 * synchronous step that wrote its trades row and seeded its exit_state from this state): the running
 * poll keeps its state object, which from now on persists under the trade id. Returns false when no
 * monitor state is held for `from`.
 */
export function rebindExitPosition(chainName: string, from: PositionRef, tradeId: number): boolean {
    const key = positionKey(from);
    const state = liveExitStates.get(key);
    const to = tradeRef(tradeId);
    if (from.kind === 'intent') intentPositions.delete(from.intentId);
    if (!state) return false;
    state.ref = to;
    state.tradeId = tradeId;
    liveExitStates.delete(key);
    liveExitStates.set(positionKey(to), state);
    // Plan 24-10 Task 8 (AUD-EXIT-018): the poll interval is kept under the position's new key.
    rebindExitMonitor(chainName, key, positionKey(to));
    const decimals = positionDecimals.get(positionDecimalsKey(chainName, from));
    forgetPositionDecimals(chainName, from);
    if (decimals !== undefined) positionDecimals.set(positionDecimalsKey(chainName, to), decimals);
    log.info({ ...positionLogFields(to), from: key, op: 'exit.monitor.rebound' }, 'Exit monitor rebound to its trade row');
    return true;
}

/**
 * The genuine close of an intent-identity position (D-12, plan check round 2): stop its monitoring
 * as any genuine close does, then hand its sells to the hook, which in the same synchronous step
 * cancels the trades-insert retry and resolves the intent landed with reason closed-before-row, so it
 * stops counting as an open buy and no later retry or boot reconciliation can write a pending row.
 */
function teardownIntentClose(ctx: ChainContext, tokenAddress: string, ref: Extract<PositionRef, { kind: 'intent' }>): void {
    clearAllTimersForToken(ctx.chain.name, tokenAddress);
    unsubscribeAntiRug(ctx.chain.name, ref);
    routinePausedPositions.delete(pauseKey(ctx.chain.name, tokenAddress));
    forgetPositionDecimals(ctx.chain.name, ref);
    forgetNonClosingStreak(ctx.chain.name, ref);
    liveExitStates.delete(positionKey(ref));
    const pos = intentPositions.get(ref.intentId);
    intentPositions.delete(ref.intentId);
    ctx.log.warn(
        { token: tokenAddress, ...positionLogFields(ref), sells: pos?.sells.length ?? 0, op: 'exit.close.intent-identity' },
        'Position closed while monitored under its buy intent (no trades row yet): its closed records are written once the trades table accepts them',
    );
    if (!pos) {
        ctx.log.error(
            { token: tokenAddress, ...positionLogFields(ref), op: 'exit.close.intent-unregistered' },
            'Intent-identity position closed with no close hook registered',
        );
        alertNoWait(ctx, `*[EXIT]* \`${tokenAddress}\` (${positionLabel(ref)}) closed, but its buy intent has no close handler; check its records by hand.`);
        return;
    }
    pos.onClosed(pos.sells);
}

/**
 * AUD-TX-012 (OD-54, D-04): stop monitoring a buy that was reorged out of the chain and can no
 * longer land (src/bot.ts buy finality repair): the token's timers are cleared, its exit_state is
 * deleted and its anti-rug registration removed. The trades row is set 'failed' by the caller (D-23:
 * the buy never landed on the canonical chain).
 */
export function stopMonitoringReorgedBuy(ctx: ChainContext, tokenAddress: string, tradeId: number): void {
    markMonitorClosed(tradeRef(tradeId));
    clearAllTimersForToken(ctx.chain.name, tokenAddress);
    deleteExitState.run(tradeId);
    unsubscribeAntiRug(ctx.chain.name, tradeRef(tradeId));
    forgetPositionDecimals(ctx.chain.name, tradeRef(tradeId));
    liveExitStates.delete(positionKey(tradeRef(tradeId)));
}
