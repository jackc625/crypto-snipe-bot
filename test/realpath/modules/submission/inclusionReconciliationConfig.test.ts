// test/realpath/modules/submission/inclusionReconciliationConfig.test.ts
// Phase 28 plan 28-20 (TEST-06, D-08; AUD-TESTU-011): the sell tip ceiling a private sell actually signs at. The
// config cases of test/unit/mevStrategies/inclusionReconciliationConfig.test.ts prove that buildReconcileConfig
// (src/submission/mev/reconciliation.ts) reads MEV_SELL_MAX_PRIORITY_FEE_GWEI when it is called with the sell leg;
// they cannot show that a sell is priced with that leg. This case runs the real private sell escalation
// (src/submission/txManager.ts escalatePrivateSell) through the real Flashbots strategy to the FakeNode's relay, and
// reads the tip of the signed transaction the relay received.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { parseEther } from 'ethers';
import { createScenario } from '../../harness/world.ts';
import { drive, graphModules, underLock } from './sendRun.ts';

const GWEI = 1_000_000_000n;
const DEAD = '0x000000000000000000000000000000000000dEaD';

describe('the sell tip ceiling on the wire (AUD-TESTU-011)', () => {
    it(
        'a private sell at a 50 gwei market tip signs its bundle at MEV_SELL_MAX_PRIORITY_FEE_GWEI (7 gwei), not at MEV_BUY_MAX_PRIORITY_FEE_GWEI (30 gwei)',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({
                chain: 'eth',
                dexType: 'v2',
                overrides: { MEV_BUY_MAX_PRIORITY_FEE_GWEI: '30', MEV_SELL_MAX_PRIORITY_FEE_GWEI: '7' },
            });
            sc.node.setBalance(sc.wallet.address, parseEther('10'));
            sc.node.setFees({ maxPriorityFeePerGas: 50n * GWEI });
            const { tx } = await graphModules();
            const sell = await underLock(sc, () => tx.escalatePrivateSell(async () => ({ to: DEAD, value: 0n, data: '0x', gasLimit: 200_000n }), sc.ctx, 1));
            await drive(sc, () => sell.done(), 'the sell ending (not landed)');

            const signed = sc.node.submitted.filter((s) => s.route === 'bundle').map((s) => s.tx.maxPriorityFeePerGas);
            expect(signed).toEqual([7n * GWEI]);
            expect(sell.value()).toMatchObject({ landed: false, missed: { cause: 'ceiling', attempts: 1 } });
        },
    );
});
