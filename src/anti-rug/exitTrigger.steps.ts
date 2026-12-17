import type { ChainContext, DexConfig } from '../chain/index.ts';
import type { RugEvaluation } from './types.ts';
import type { positionLogFields, PositionRef } from '../chain/positionRef.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { broadcast } from '../infra/broadcast.ts';
import { logger } from '../infra/logger.ts';
import { recordDryRunDetection } from './dryRunOutcomes.ts';

export const log = logger.child({ module: 'antiRug:exitTrigger' });

/**
 * Compute the human-readable reasonDetail string passed downstream into
 * executeFullSell and surfaced via the [ANTI-RUG EXIT] Telegram alert plus
 * the trades-row reasonDetail column.
 *
 * Slippage source preference:
 *   1. V3 sell-sim slippage (`sellSimSlippagePct`) when present (V3 path).
 *   2. V2 reserves percent below threshold (`v2ReservePctBelow`) as the V2
 *      fallback.
 *   3. Literal 'n/a' when neither is set (defensive — never expected on the
 *      'unsafe' verdict branch because the multi-signal AND chain requires
 *      one of the two).
 */
export function formatReasonDetail(evaluation: RugEvaluation): string {
    // Only the 'allowlisted' / 'unsafe' / 'safe' variants carry `signals`;
    // the 'unknown' variant does not. Guard via `'signals' in evaluation`.
    if (!('signals' in evaluation)) {
        return `Anti-rug verdict='${evaluation.verdict}'`;
    }
    const { signals } = evaluation;
    const slippage = signals.sellSimSlippagePct ?? signals.v2ReservePctBelow ?? 'n/a';
    return `LP removed ${signals.lpRemovedPct}% by ${signals.destination}; ${slippage}% sell-sim/reserves slippage`;
}

export interface AntiRugDispatchCall {
    ctx: ChainContext;
    dex: DexConfig;
    tokenAddress: string;
    feeTier: number | null;
    position: PositionRef;
    evaluation: RugEvaluation;
    opts: { pool?: string; eventBlock?: number; rugEventId?: string };
    ids: ReturnType<typeof positionLogFields>;
    chain: string;
}

export async function dispatchDryRun(call: AntiRugDispatchCall): Promise<'dry-run'> {
    const { ctx, dex, tokenAddress, feeTier, position, evaluation, opts, ids, chain } = call;
    log.info(
        {
            chain,
            ...ids,
            token: tokenAddress,
            feeTier,
            verdict: evaluation.verdict,
            signals: 'signals' in evaluation ? evaluation.signals : undefined,
            op: 'antirug.dry-run.would-have-sold',
        },
        '[DRY-RUN] Anti-rug exit would have fired — liveExecute disabled',
    );

    // [DRY-RUN] Telegram alert per D-DRY-TELEMETRY phrasing.
    const reasonDetail = formatReasonDetail(evaluation);
    // Plan 24-17 Task 4 (AUD-EXIT-021, D-33): not awaited (contained by its catch).
    void sendCtxAlert(ctx, `*[DRY-RUN] Anti-rug would-have-sold:* \`${tokenAddress}\`\nChain: ${ctx.chain.displayName}\nSignals: ${reasonDetail}`).catch(
        (err: unknown) => {
            log.warn({ err, chain, op: 'antirug.dry-run.alert-failed' }, 'Dry-run alert failed');
        },
    );

    // Dashboard push per UI-SPEC §"Realtime Push Contract".
    // CR-06: send `undefined` (omit field) for the unknown-verdict
    // path instead of literal `null`. Frontend type allows both, but
    // omitting is cleaner — `useWebSocket` normalises either to
    // undefined before storing on Position.
    broadcast('antirug_state_update', {
        ...ids,
        chain,
        state: 'would-have-sold',
        lastEventTs: Date.now(),
        lastSignals: 'signals' in evaluation ? evaluation.signals : undefined,
    });

    // Plan 24-19 Task 10 (AUD-DASH-003, OD-67, D-45): the detection is recorded on the server (one row per
    // rug event, with its signals, verdict and the probe price now), so the dashboard's dry-run review survives
    // restarts and closed tabs, and the outcome job later measures what happened. Never throws.
    await recordDryRunDetection(ctx, {
        dex,
        tokenAddress,
        feeTier,
        position,
        pool: opts.pool ?? null,
        block: opts.eventBlock ?? null,
        rugEventId: opts.rugEventId ?? null,
        evaluation,
    });

    return 'dry-run';
}
