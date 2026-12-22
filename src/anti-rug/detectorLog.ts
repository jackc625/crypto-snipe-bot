import type { ChainContext } from '../chain/index.ts';
import { logger } from '../infra/logger.ts';
import { sendCtxAlert } from '../infra/notifier.ts';

export const log = logger.child({ module: 'antiRug:detector' });

/**
 * Plan 28-09 (QUAL-02, AC-6, AC-7): remove an anti-rug block listener. ethers 6's `off` is async; on
 * ethers 6.17 it does not reject for 'block' (the polling subscriber's stop only clears its timer), and
 * a rejection would be logged with `op` here. The listener given is the one given to `on`.
 */
export function offBlockListener(provider: ChainContext['httpProvider'], listener: (block: number) => void, chain: string, op: string): void {
    Promise.resolve(provider.off('block', listener)).catch((err: unknown) => {
        log.warn({ chain, err, op }, 'An anti-rug block listener could not be removed');
    });
}

/** Send a Telegram alert without awaiting it (D-33: an alert never delays the reconnect). */
export function alertQuietly(ctx: ChainContext, message: string): void {
    void Promise.resolve()
        .then(() => sendCtxAlert(ctx, message))
        .catch((err: unknown) => {
            log.error(
                { chain: ctx.chain.name, err: err instanceof Error ? err.message : String(err), op: 'antirug.alert.failed' },
                'Anti-rug alert could not be sent',
            );
        });
}
