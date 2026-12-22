import type { ChainContext } from '../chain/index.ts';
import { logger } from '../infra/logger.ts';
import { sendCtxAlert } from '../infra/notifier.ts';

export const log = logger.child({ module: 'antiRug:detector' });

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
