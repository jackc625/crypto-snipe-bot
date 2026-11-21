// test/realpath/triage/AUD-DB-033.test.ts
// Phase 24 plan 24-23 Task 4 (card OD-53, D-120): AUD-DB-033 (24-REVIEW.md WR-34, S2).
//
// The finding: five numeric MEV keys bypass the one strict parser (src/utils/envNumber.ts):
// MEV_CONFIRM_WINDOW_MS and MEV_CONFIRM_POLL_MS (parsePositiveInt), MEV_SELL_MAX_PRIORITY_FEE_GWEI and
// MEV_BUY_MAX_PRIORITY_FEE_GWEI (parsePositiveNumber) in src/utils/mevStrategies/reconciliation.ts
// buildReconcileConfig, and MEV_BUY_TARGET_BLOCKS (parsePositiveIntClamped) in
// src/utils/mevStrategies/flashbots.ts. A malformed value is read as its numeric prefix or silently
// replaced by the default, and collectEnvProblems (the R10 preflight's settings stage) never sees them.
//
// How: the reviewer's three values on the real functions, no scenario:
//   - collectEnvProblems on test/.env.test's environment plus MEV_CONFIRM_WINDOW_MS=45s,
//     MEV_SELL_MAX_PRIORITY_FEE_GWEI=2.5.0 and MEV_BUY_TARGET_BLOCKS=abc: the keys it reports;
//   - buildReconcileConfig with MEV_CONFIRM_WINDOW_MS=45s (buy leg), and with
//     MEV_SELL_MAX_PRIORITY_FEE_GWEI=2.5.0 (sell leg): what it read, or the key its refusal names;
//   - bundleTargetBlocks with MEV_BUY_TARGET_BLOCKS=abc in the environment: what it read, or the key
//     its refusal names.
//   Correct:  the three keys are reported, and every read refuses naming its key.
//   Observed: nothing is reported; the window is read as 45 ms, the sell ceiling as 2.5 gwei, and
//             the target block count falls back to 3.
//
// Nothing here touches the network, data/ or any file. Only the harness mocks are in use
// (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { collectEnvProblems } from '../../../src/utils/envNumber';
import { buildReconcileConfig } from '../../../src/utils/mevStrategies/reconciliation';
import { bundleTargetBlocks } from '../../../src/utils/mevStrategies/flashbots';
import type { StrategyChainConfig } from '../../../src/utils/mevStrategies/types';
import { knownBug } from '../harness/knownBug';

const G = 1_000_000_000n;
// The ETH chain's shipped tip schedule (src/chainRegistry.ts defaults), as the registry builds it.
const ETH_CHAIN = { name: 'eth', gas: { type: 'eip1559', maxGasLimit: 300_000n, maxGasPriceWei: 100n * G, antiRugMaxGasPriceWei: 300n * G, priorityFeeStepWei: G, priorityFeeFloorWei: G } } as unknown as StrategyChainConfig;

/** What a read gave: its value, or `refused <key>` when it threw an error carrying a key. */
function readOrRefusal<T>(read: () => T): T | string {
    try {
        return read();
    } catch (err) {
        const key = (err as { key?: unknown }).key;
        return typeof key === 'string' ? `refused ${key}` : `threw ${err instanceof Error ? err.message : String(err)}`;
    }
}

describe('AUD-DB-033: five numeric MEV keys bypass the strict parser', () => {
    it('malformed MEV values are reported by the settings check and refused by every read', (ctx) => {
        expect(collectEnvProblems(process.env).errors, 'test/.env.test itself has no settings problem').toEqual([]);
        const bad = { MEV_CONFIRM_WINDOW_MS: '45s', MEV_SELL_MAX_PRIORITY_FEE_GWEI: '2.5.0', MEV_BUY_TARGET_BLOCKS: 'abc' };
        const reported = collectEnvProblems({ ...process.env, ...bad }).errors.map((e) => e.key).sort();

        const confirmWindow = readOrRefusal(() => buildReconcileConfig({ ...process.env, MEV_CONFIRM_WINDOW_MS: bad.MEV_CONFIRM_WINDOW_MS }, 300_000n, 3, 'buy', ETH_CHAIN).confirmWindowMs);
        const sellCeiling = readOrRefusal(() => String(buildReconcileConfig({ ...process.env, MEV_SELL_MAX_PRIORITY_FEE_GWEI: bad.MEV_SELL_MAX_PRIORITY_FEE_GWEI }, 300_000n, 3, 'sell', ETH_CHAIN).maxPriorityFeeCeilingWei));

        const before = process.env.MEV_BUY_TARGET_BLOCKS;
        process.env.MEV_BUY_TARGET_BLOCKS = bad.MEV_BUY_TARGET_BLOCKS;
        let targetBlocks: number | string;
        try {
            targetBlocks = readOrRefusal(() => bundleTargetBlocks());
        } finally {
            if (before === undefined) delete process.env.MEV_BUY_TARGET_BLOCKS;
            else process.env.MEV_BUY_TARGET_BLOCKS = before;
        }

        knownBug(ctx, 'AUD-DB-033', {
            claim: 'mev-keys-bypass-parser',
            correct: {
                reported: ['MEV_BUY_TARGET_BLOCKS', 'MEV_CONFIRM_WINDOW_MS', 'MEV_SELL_MAX_PRIORITY_FEE_GWEI'],
                confirmWindow: 'refused MEV_CONFIRM_WINDOW_MS',
                sellCeiling: 'refused MEV_SELL_MAX_PRIORITY_FEE_GWEI',
                targetBlocks: 'refused MEV_BUY_TARGET_BLOCKS',
            },
            observed: { reported: [], confirmWindow: 45, sellCeiling: String(2_500_000_000n), targetBlocks: 3 },
            actual: { reported, confirmWindow, sellCeiling, targetBlocks },
            expectedPlain: 'The settings check reports MEV_CONFIRM_WINDOW_MS=45s, MEV_SELL_MAX_PRIORITY_FEE_GWEI=2.5.0 and MEV_BUY_TARGET_BLOCKS=abc, and each read refuses naming its key.',
            actualPlain: 'Nothing is reported; the confirm window is read as 45 ms, the sell tip ceiling as 2.5 gwei, and the target block count silently falls back to 3.',
        });
    });
});
