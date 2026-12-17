import { logger } from '../../infra/logger.ts';

// Inlined from src/chainRegistry.ts to avoid the runtime module load. Same
// shape; same behavior. Generic over the chain element type so the helper
// works for any Map whose values carry the `enabled` flag.
export function getEnabledChains<T extends { enabled: boolean }>(registry: Map<string, T>): T[] {
    return [...registry.values()].filter((c) => c.enabled);
}

export const log = logger.child({ module: 'preflight' });
export const REMEDIATION_DOC = 'docs/operations/going-live.md';
