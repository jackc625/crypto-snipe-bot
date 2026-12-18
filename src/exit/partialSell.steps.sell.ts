import type { ChainContext } from '../chain/index.ts';
import type { SellLockHeld } from '../infra/concurrency/exitManager.ts';
import { hasUnresolvedExitAttempt } from '../infra/db/index.ts';
import { positionLogFields } from '../chain/positionRef.ts';
import { monitorClosed } from './liveState.ts';
import type { PartialSellRun } from './partialSell.steps.ts';

export function partialSellAllowed(ctx: ChainContext, run: PartialSellRun, sellLock: SellLockHeld): boolean {
    const { tokenAddress, state, ref } = run;
    // Plan 24-17 Task 11 (AUD-EXIT-023, OD-42, D-36): a partial sell dispatched by a monitor whose position was
    // closed before it got the sell lock does nothing (no balance read, no sale, no write).
    if (monitorClosed(state)) {
        ctx.log.info(
            { token: tokenAddress, ...positionLogFields(ref), op: 'exit.partial.closed-skip' },
            'Partial sell dropped: its position was closed after it was dispatched',
        );
        return false;
    }
    // Plan 24-17 Task 10 (AUD-EXIT-017, OD-42, D-36): while an exit attempt of this position is unresolved (its
    // sale may have landed and is not recorded yet), no partial sell is sent: a tier is never sold twice.
    if (hasUnresolvedExitAttempt(ref)) {
        ctx.log.info(
            { token: tokenAddress, ...positionLogFields(ref), op: 'exit.partial.attempt-unresolved' },
            'An exit attempt of this position is still unresolved: no partial sell this cycle',
        );
        return false;
    }
    return true;
}
