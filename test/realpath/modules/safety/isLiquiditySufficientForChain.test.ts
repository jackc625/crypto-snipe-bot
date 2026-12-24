// test/realpath/modules/safety/isLiquiditySufficientForChain.test.ts
// Phase 28 plan 28-27 Task 2 (TEST-06, D-07, D-08): the safety bank's liquidity check
// (src/safety/tokenSafety.ts isLiquiditySufficientForChain) on the real path. Rewritten from
// test/unit/safetyBank/isLiquiditySufficientForChain.test.ts, which faked ethers' Contract and cast a
// hand-built chain context to ChainContext.
//
// Here the real check runs on the scenario's chain context and V2 pair: token0() and getReserves() go to the
// fake node as eth_call requests through the real readContract, and the pair's answers are the scenario's,
// with the case's revert in place of one of them (sc.node.setRead).
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { REVERT_EMPTY } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepUntil, type Scenario } from '../../harness/world.ts';

async function check(sc: Scenario): Promise<boolean> {
    const { isLiquiditySufficientForChain } = await import('../../../../src/safety/tokenSafety.ts');
    return stepUntil(isLiquiditySufficientForChain(sc.ctx, sc.pair));
}

describe('isLiquiditySufficientForChain on the real path (src/safety/tokenSafety.ts)', () => {
    it('a pair whose getReserves() reverts is refused (false), with the warn log tagged check liquidity', { timeout: 60_000 }, async () => {
        const sc = await createScenario<'v2'>({ chain: 'eth', dexType: 'v2' });
        sc.node.setRead(sc.pair, 'getReserves()', REVERT_EMPTY);
        const fromLog = recordedLogs().length;

        expect(await check(sc)).toBe(false);

        expect(
            recordedLogs()
                .slice(fromLog)
                .filter((l) => l.msg === 'Error checking liquidity')
                .map((l) => l.obj),
        ).toEqual([expect.objectContaining({ pair: sc.pair, check: 'liquidity' })]);
    });

    it('a pair whose token0() reverts (a malformed pair) is refused (false)', { timeout: 60_000 }, async () => {
        const sc = await createScenario<'v2'>({ chain: 'eth', dexType: 'v2' });
        sc.node.setRead(sc.pair, 'token0()', REVERT_EMPTY);

        expect(await check(sc)).toBe(false);
    });
});
