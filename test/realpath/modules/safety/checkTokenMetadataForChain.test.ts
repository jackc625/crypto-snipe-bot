// test/realpath/modules/safety/checkTokenMetadataForChain.test.ts
// Phase 28 plan 28-27 Task 1 (TEST-06, D-07, D-08): the safety bank's metadata check
// (src/safety/tokenSafety.ts checkTokenMetadataForChain) on the real path. Rewritten from
// test/unit/safetyBank/checkTokenMetadataForChain.test.ts, which faked ethers' Contract and cast a hand-built
// chain context to ChainContext.
//
// Here the real check runs on the scenario's chain context: symbol(), name(), decimals() and tradingEnabled()
// go to the fake node as eth_call requests through the real readContract, and the token's answers are the
// case's (sc.node.setRead). tradingEnabled is a method some tokens lack (role optional, D-06): a token whose
// call reverts or answers nothing still counts as enabled, and the empty answer is not reported.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { ethers } from 'ethers';
import { REVERT_EMPTY, encodeResult } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepUntil, type Scenario } from '../../harness/world.ts';

async function check(sc: Scenario): Promise<boolean> {
    const { checkTokenMetadataForChain } = await import('../../../../src/safety/tokenSafety.ts');
    return stepUntil(checkTokenMetadataForChain(sc.ctx, sc.token));
}

/** The eth_call selectors the code sent to `to`, in order. */
function readsTo(sc: Scenario, to: string, from = 0): string[] {
    return sc.node.callLog
        .slice(from)
        .filter((c) => c.method === 'eth_call' && c.to === to.toLowerCase())
        .map((c) => c.selector ?? '');
}

const sel = (signature: string): string => ethers.id(signature).slice(0, 10);

describe('checkTokenMetadataForChain on the real path (src/safety/tokenSafety.ts)', () => {
    it('a token whose symbol() reverts is refused (false), with the warn log tagged check metadata', { timeout: 60_000 }, async () => {
        const sc = await createScenario<'v2'>({ chain: 'eth', dexType: 'v2' });
        sc.node.setRead(sc.token, 'symbol()', REVERT_EMPTY);
        const fromCall = sc.node.callLog.length;
        const fromLog = recordedLogs().length;

        expect(await check(sc)).toBe(false);

        expect(readsTo(sc, sc.token, fromCall).sort()).toEqual([sel('symbol()'), sel('name()'), sel('decimals()'), sel('tradingEnabled()')].sort());
        expect(
            recordedLogs()
                .slice(fromLog)
                .filter((l) => l.msg === 'Metadata check failed')
                .map((l) => l.obj),
        ).toEqual([expect.objectContaining({ token: sc.token, check: 'metadata' })]);
    });

    it('a token whose decimals() answers 99 (out of the 6 to 18 range) is refused (false)', { timeout: 60_000 }, async () => {
        const sc = await createScenario<'v2'>({ chain: 'eth', dexType: 'v2' });
        sc.node.setRead(sc.token, 'decimals()', encodeResult(['uint8'], [99]));

        expect(await check(sc)).toBe(false);
    });

    it(
        'a token without tradingEnabled() keeps today meaning: a reverting call and an empty answer both pass (true), and the empty answer is not reported (D-06)',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario<'v2'>({ chain: 'eth', dexType: 'v2' });
            const fromLog = recordedLogs().length;

            sc.node.setRead(sc.token, 'tradingEnabled()', REVERT_EMPTY);
            expect(await check(sc)).toBe(true);

            sc.node.setRead(sc.token, 'tradingEnabled()', '0x');
            expect(await check(sc)).toBe(true);

            expect(
                recordedLogs()
                    .slice(fromLog)
                    .filter((l) => l.obj?.op === 'contract-read.bad-result' || l.msg === 'Metadata check failed'),
            ).toEqual([]);
        },
    );
});
