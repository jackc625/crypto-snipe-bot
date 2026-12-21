// src/anti-rug/dryRunOutcomes.ts
// Phase 24 / Plan 24-19 Task 10 (AUD-DASH-003, OD-67, D-45): the dry-run evidence the operator reviews before
// switching a chain's anti-rug to live selling, kept on the server and completed with what happened afterwards.
//
// Before, a dry-run detection was logged, alerted and broadcast (src/anti-rug/exitTrigger.ts) and nothing more:
// the dashboard panel showed only the events one browser tab happened to receive, and nothing measured what the
// position did after the detection, so "zero false positives in 7 days" could not be read from anything.
//
// recordDryRunDetection: the dry-run path calls it once per detection. It writes one antirug_dryrun_events row
// (schema version 17): chain, token, pool, the rug event's block, the time, each fired signal's name and measured
// value, the verdict, the trades row, and the exit monitor's probe price at that moment (null when the probe
// fails), with the probe it was measured with. A rug re-detected after a restart (the same rug event id) is not
// recorded twice. It never throws: a failure is logged, and the dry-run path goes on.
//
// recordDryRunOutcomes: the outcome job. For every detection with no outcome that is an hour old or older, it
// reads the position (held, or sold with its sell time) and one fresh probe quote, measured the same way as at
// detection, and writes { position, price_1h_wei, change_pct, measured_at, late_ms } once, late_ms being how long
// after the hour the measurement was made (a bot that was stopped measures late, and says so). When the price at
// detection is unknown, the later price is still stored and change_pct is null with change_reason
// 'no-price-at-detection' (never 0, never a change against a default). A failed quote leaves the row for the next
// run; once the detection is more than 24 hours old it writes { position, status: 'price-unavailable', reason }.
// src/bot.ts runs it once at boot, after the resume, and then every DRY_RUN_OUTCOME_INTERVAL_MS.

import type { ChainContext, DexConfig } from '../chain/index.ts';
import type { RugEvaluation } from './types.ts';
import { liveExitState, probePricePerToken } from '../exit/exitEngine.ts';
import { asTradeId, positionLogFields, type PositionRef } from '../chain/positionRef.ts';
import {
    getExitState,
    insertDryRunEvent,
    selectPendingDryRunEvents,
    writeDryRunOutcome,
    getDryRunPositionFacts,
    type DryRunEventRow,
} from '../infra/db/index.ts';
import { logger } from '../infra/logger.ts';
import { readEnvNumber } from '../config/envNumber.ts';
import { withTimeout } from '../infra/withTimeout.ts';

const log = logger.child({ module: 'antiRug:dryRunOutcomes' });

/** An outcome is measured this long after its detection. */
export const DRY_RUN_OUTCOME_DELAY_MS = 60 * 60 * 1000;
/** After this long with no price, the outcome is written as price-unavailable. */
export const DRY_RUN_OUTCOME_GIVE_UP_MS = 24 * 60 * 60 * 1000;
/** How often src/bot.ts runs the outcome job. */
export const DRY_RUN_OUTCOME_INTERVAL_MS = 5 * 60 * 1000;

/** One fired signal as recorded: its name and the value the detector measured. */
export interface FiredSignal {
    name: string;
    value: number | string;
}

/** Where the position stood when the outcome was measured. */
export type DryRunPosition = 'held' | 'sold' | 'unknown';

/** outcome_json as written. */
export type DryRunOutcome =
    | {
          position: DryRunPosition;
          sold_at?: number | null;
          price_1h_wei: string;
          change_pct: number | null;
          change_reason?: 'no-price-at-detection' | 'zero-price-at-detection';
          measured_at: number;
          late_ms: number;
      }
    | {
          position: DryRunPosition;
          sold_at?: number | null;
          status: 'price-unavailable';
          reason: string;
          measured_at: number;
          late_ms: number;
      };

/**
 * The fired signals of a verdict, by name with the measured value: signal 1 (LP removed, percent), signal 2 (the
 * destination the removal went to; on V3 there is no lock check, D-42), signal 3 (V2: reserves below the
 * baseline, percent; V3: the held amount's sell value lost, percent). A verdict without signals has none.
 */
export function firedSignals(evaluation: RugEvaluation): FiredSignal[] {
    if (!('signals' in evaluation)) return [];
    const s = evaluation.signals;
    const v3 = s.sellSimSlippagePct !== null;
    const out: FiredSignal[] = [{ name: 'lp-removed-pct', value: s.lpRemovedPct }];
    if (s.destination)
        out.push({
            name: v3 ? 'destination-v3-no-lock-check' : s.allowlistHit === 'unsafe' ? 'destination-not-allowlisted' : `destination-${s.allowlistHit}`,
            value: s.destination.toLowerCase(),
        });
    if (s.v2ReservePctBelow !== null) out.push({ name: 'v2-reserve-pct-below', value: s.v2ReservePctBelow });
    if (s.sellSimSlippagePct !== null) out.push({ name: 'v3-sell-value-loss-pct', value: s.sellSimSlippagePct });
    return out;
}

/** The exit monitor's probe price (WETH wei per whole token), bounded by RPC_TIMEOUT_MS; null when it fails. */
async function probePrice(
    ctx: ChainContext,
    dex: DexConfig,
    token: string,
    feeTier: number | null,
    probeAmountRaw: bigint,
    decimals: number,
): Promise<number | null> {
    try {
        const p = await withTimeout(
            () => probePricePerToken(ctx, dex, token, feeTier, probeAmountRaw, decimals),
            readEnvNumber('RPC_TIMEOUT_MS'),
            'antirug.dry-run.quote',
        );
        return p !== null && Number.isFinite(p) ? p : null;
    } catch (err) {
        log.warn(
            { err: err instanceof Error ? err.message : String(err), chain: ctx.chain.name, token, op: 'antirug.dry-run.quote-failed' },
            'Dry-run probe quote failed or timed out',
        );
        return null;
    }
}

/** The probe the exit monitor measures this position with: its live state, else its stored exit_state row. */
function probeBasisOf(position: PositionRef): { probeAmountRaw: bigint; decimals: number } | null {
    const live = liveExitState(position);
    if (live?.probeAmountRaw !== undefined && live.tokenDecimals !== undefined) return { probeAmountRaw: live.probeAmountRaw, decimals: live.tokenDecimals };
    const tradeId = asTradeId(position);
    if (tradeId === null) return null;
    const row = getExitState.get(tradeId) as { probe_amount_raw?: string | null; token_decimals?: number | null } | undefined;
    if (!row || row.probe_amount_raw === null || row.probe_amount_raw === undefined || row.token_decimals === null || row.token_decimals === undefined)
        return null;
    return { probeAmountRaw: BigInt(row.probe_amount_raw), decimals: row.token_decimals };
}

/** What the dry-run path knows about one detection. */
export interface DryRunDetection {
    dex: DexConfig;
    tokenAddress: string;
    feeTier: number | null;
    position: PositionRef;
    pool: string | null;
    block: number | null;
    rugEventId: string | null;
    evaluation: RugEvaluation;
}

/** Record one dry-run detection (see the header). Never throws. */
export async function recordDryRunDetection(ctx: ChainContext, d: DryRunDetection): Promise<void> {
    const chain = ctx.chain.name;
    try {
        const detectedAt = Date.now();
        const basis = probeBasisOf(d.position);
        const price = basis ? await probePrice(ctx, d.dex, d.tokenAddress, d.feeTier, basis.probeAmountRaw, basis.decimals) : null;
        const r = insertDryRunEvent({
            chain,
            token: d.tokenAddress.toLowerCase(),
            pool: d.pool ? d.pool.toLowerCase() : null,
            block: d.block,
            detectedAt,
            signalsJson: JSON.stringify(firedSignals(d.evaluation)),
            verdict: d.evaluation.verdict,
            tradeId: asTradeId(d.position),
            priceAtDetection: price === null ? null : String(price),
            rugEventId: d.rugEventId,
            dexName: d.dex.name,
            feeTier: d.feeTier,
            probeAmountRaw: basis ? basis.probeAmountRaw.toString() : null,
            tokenDecimals: basis ? basis.decimals : null,
        });
        log.info(
            {
                chain,
                ...positionLogFields(d.position),
                token: d.tokenAddress,
                rugEventId: d.rugEventId,
                id: r.id,
                inserted: r.inserted,
                priceAtDetection: price,
                op: r.inserted ? 'antirug.dry-run.recorded' : 'antirug.dry-run.already-recorded',
            },
            r.inserted ? 'Dry-run detection recorded' : 'Dry-run detection of this rug event was already recorded',
        );
    } catch (err) {
        log.error(
            {
                err: err instanceof Error ? err.message : String(err),
                chain,
                ...positionLogFields(d.position),
                token: d.tokenAddress,
                op: 'antirug.dry-run.record-failed',
            },
            'Dry-run detection could not be recorded',
        );
    }
}

/** Where the position stands now: held, or sold with its last sell's time (ms). */
function positionNow(row: DryRunEventRow): { position: DryRunPosition; sold_at?: number | null } {
    if (row.trade_id === null) return { position: 'unknown' };
    const facts = getDryRunPositionFacts(row.trade_id);
    if (!facts) return { position: 'unknown' };
    if (facts.status === 'pending') return { position: 'held' };
    return { position: 'sold', sold_at: facts.lastSellSec === null ? null : facts.lastSellSec * 1000 };
}

let running = false;

/**
 * The outcome job (see the header): every detection with no outcome that is DRY_RUN_OUTCOME_DELAY_MS old or older
 * at `now`. A run while the previous one is still running does nothing. Returns how many outcomes it wrote.
 */
export async function recordDryRunOutcomes(contexts: ChainContext[], now: number = Date.now()): Promise<number> {
    if (running) {
        log.debug({ op: 'antirug.dry-run.outcomes.skipped-in-flight' }, 'Dry-run outcome run skipped: the previous run is still running');
        return 0;
    }
    running = true;
    let written = 0;
    try {
        for (const row of selectPendingDryRunEvents(now - DRY_RUN_OUTCOME_DELAY_MS)) {
            try {
                if (await recordOutcome(row, contexts, now)) written += 1;
            } catch (err) {
                log.warn(
                    { err: err instanceof Error ? err.message : String(err), id: row.id, chain: row.chain, op: 'antirug.dry-run.outcome-failed' },
                    'Dry-run outcome could not be measured; retried at the next run',
                );
            }
        }
    } finally {
        running = false;
    }
    return written;
}

async function recordOutcome(row: DryRunEventRow, contexts: ChainContext[], now: number): Promise<boolean> {
    const overdue = now - row.detected_at > DRY_RUN_OUTCOME_GIVE_UP_MS;
    const ctx = contexts.find((c) => c.chain.name === row.chain);
    const dex = ctx?.chain.dexes.find((x) => x.name === row.dex_name);
    const unavailable = (reason: string): boolean => {
        const measuredAt = Date.now();
        const outcome: DryRunOutcome = {
            ...positionNow(row),
            status: 'price-unavailable',
            reason,
            measured_at: measuredAt,
            late_ms: measuredAt - (row.detected_at + DRY_RUN_OUTCOME_DELAY_MS),
        };
        return write(row, outcome, measuredAt);
    };
    if (row.probe_amount_raw === null || row.token_decimals === null) return unavailable('no probe basis was recorded at detection');
    if (!ctx || !dex) {
        // The chain (or its DEX) is not running in this process: try again at a later start, within the 24 hours.
        return overdue ? unavailable(`chain ${row.chain} or DEX ${String(row.dex_name)} was not running for 24 hours after the detection`) : false;
    }
    const price = await probePrice(ctx, dex, row.token, row.fee_tier, BigInt(row.probe_amount_raw), row.token_decimals);
    if (price === null) {
        if (overdue) return unavailable('the probe quote failed for 24 hours after the detection');
        log.warn(
            { id: row.id, chain: row.chain, token: row.token, op: 'antirug.dry-run.outcome.quote-failed' },
            'Dry-run outcome quote failed; retried at the next run',
        );
        return false;
    }
    const measuredAt = Date.now();
    const atDetection = row.price_at_detection === null ? null : Number(row.price_at_detection);
    let change: { change_pct: number | null; change_reason?: 'no-price-at-detection' | 'zero-price-at-detection' };
    if (atDetection === null) change = { change_pct: null, change_reason: 'no-price-at-detection' };
    else if (!Number.isFinite(atDetection) || atDetection <= 0) change = { change_pct: null, change_reason: 'zero-price-at-detection' };
    else change = { change_pct: ((price - atDetection) / atDetection) * 100 };
    const outcome: DryRunOutcome = {
        ...positionNow(row),
        price_1h_wei: String(price),
        ...change,
        measured_at: measuredAt,
        late_ms: measuredAt - (row.detected_at + DRY_RUN_OUTCOME_DELAY_MS),
    };
    return write(row, outcome, measuredAt);
}

function write(row: DryRunEventRow, outcome: DryRunOutcome, at: number): boolean {
    const done = writeDryRunOutcome(row.id, JSON.stringify(outcome), at);
    log.info({ id: row.id, chain: row.chain, token: row.token, outcome, written: done, op: 'antirug.dry-run.outcome' }, 'Dry-run outcome recorded');
    return done;
}
