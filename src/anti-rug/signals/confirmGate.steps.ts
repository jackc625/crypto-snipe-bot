import type { ChainContext } from '../../chain/index.ts';
import { positionLabel, positionLogFields } from '../../chain/positionRef.ts';
import type { RugEvaluation, RugSignals } from '../types.ts';
import type { RegisteredPosition } from '../registry.ts';
import { log, alertQuietly } from '../detectorLog.ts';

export interface ConfirmGateState {
    readonly ctx: ChainContext;
    readonly position: RegisteredPosition;
    readonly evaluation: RugEvaluation;
    readonly rugEventId: string | undefined;
    readonly retryBlocks: number;
    failedReads: number;
    done: boolean;
    running: boolean;
    lastBlock: number | null;
}

export function reReadFailed(gate: ConfirmGateState, finish: () => void, err: unknown): void {
    const { ctx, position, rugEventId, retryBlocks } = gate;
    gate.failedReads += 1;
    const { failedReads } = gate;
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
}

export function logDetripped(gate: ConfirmGateState, reSignals: RugSignals | undefined): void {
    const { ctx, position, evaluation } = gate;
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
}
