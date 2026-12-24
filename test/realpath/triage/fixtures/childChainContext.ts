// test/realpath/triage/fixtures/childChainContext.ts
// Plan 28-38 (D-10): the chain context a railed child passes to the bot function it runs, built as boot builds
// it (the real buildChainRegistry and createChainContext) instead of a hand-built object cast to ChainContext.
// HTTP side only: the WebSocket URL is left out so no WebSocket owner starts in the child (none of its callers
// reads the WebSocket provider). Import it only after the child's own checks and logger setup, as the src modules
// it loads read the environment.

import type { ChainContext } from '../../../../src/chain/index.ts';
import { must } from '../../../helpers/must.ts';

/** The real context of `chain` from the child's environment (test/.env.test plus the parent's overrides). */
export async function childChainContext(chain: 'eth' | 'bsc'): Promise<ChainContext> {
    const reg = await import('../../../../src/chain/index.ts');
    const config = must(reg.buildChainRegistry().get(chain), `the ${chain} chain config`);
    return reg.createChainContext({ ...config, wsRpcUrl: null });
}
