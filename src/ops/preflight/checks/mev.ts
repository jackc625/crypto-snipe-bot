import { createMevStrategy } from '../../../submission/txManager.ts';
import { type PreflightChain, errorText, type PreflightResult } from '../../../risk/checkResult.ts';

// ---------------------------------------------------------------------------
// MEV health — short-circuit passthrough; otherwise delegate to strategy
// ---------------------------------------------------------------------------

export async function checkMevHealth(chain: PreflightChain): Promise<PreflightResult> {
    if (chain.mevStrategy === 'passthrough') {
        return {
            chain: chain.name,
            check: 'mev-health',
            passed: true,
            reason: 'passthrough',
            details: { strategy: 'passthrough' },
        };
    }
    try {
        const strategy = createMevStrategy(chain);
        const healthy = await strategy.healthCheck();
        return {
            chain: chain.name,
            check: 'mev-health',
            passed: healthy,
            reason: healthy ? undefined : `MEV health check failed for strategy ${chain.mevStrategy}`,
            details: { strategy: chain.mevStrategy },
        };
    } catch (err) {
        return {
            chain: chain.name,
            check: 'mev-health',
            passed: false,
            reason: `MEV health check threw: ${errorText(err)}`,
            details: { strategy: chain.mevStrategy, err: errorText(err) },
        };
    }
}
