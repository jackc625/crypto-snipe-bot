import { logger } from '../infra/logger.ts';
import type { ChainContext } from '../chain/index.ts';
import { sendCtxAlert } from '../infra/notifier.ts';

export const log = logger.child({ module: 'exitEngine' });

/**
 * Plan 24-17 Task 4 (AUD-EXIT-021, OD-38, D-33): every exit-path alert is sent without being awaited, so
 * no money action (a quote, a signature, a broadcast, a settle) and no poll ever waits on Telegram; a
 * failure is contained (logged, never thrown into the exit). The notifier's request is bounded by
 * RPC_TIMEOUT_MS too.
 */
export function alertNoWait(ctx: ChainContext, message: string): void {
    const failed = (err: unknown): void => {
        log.warn({ err, chain: ctx.chain.name, op: 'exit.alert.failed' }, 'Exit alert failed (not awaited; the exit was not delayed)');
    };
    try {
        void Promise.resolve(sendCtxAlert(ctx, message)).catch(failed);
    } catch (err) {
        failed(err);
    }
}
