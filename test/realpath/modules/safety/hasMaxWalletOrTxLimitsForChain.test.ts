// test/realpath/modules/safety/hasMaxWalletOrTxLimitsForChain.test.ts
// Phase 28 plan 28-27 Task 2 (TEST-06, D-07, D-08): the safety bank's wallet and transaction limit check
// (src/safety/tokenSafety.ts hasMaxWalletOrTxLimitsForChain) on the real path. Rewritten from
// test/unit/safetyBank/hasMaxWalletOrTxLimitsForChain.test.ts, which faked ethers' Contract and cast a
// hand-built chain context to ChainContext.
//
// Here the real check runs on the scenario's chain context: totalSupply() and the four limit probes
// (maxWalletAmount, maxWallet, maxTxAmount, maxTransactionAmount) go to the fake node as eth_call requests
// through the real readContract, and the token's answers are the case's (sc.node.setRead). The scenario's
// token has none of the probes (each reverts, as a real token without the method does). The probes are
// role optional (D-06): an empty answer is skipped silently, an answer outside the declared type is a
// failed read that is logged and never alerted, and either way the probe is skipped.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { REVERT_EMPTY, encodeResult } from '../../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepUntil, type Scenario } from '../../harness/world.ts';

const PROBES = ['maxWalletAmount()', 'maxWallet()', 'maxTxAmount()', 'maxTransactionAmount()'] as const;

async function check(sc: Scenario): Promise<boolean> {
    const { hasMaxWalletOrTxLimitsForChain } = await import('../../../../src/safety/tokenSafety.ts');
    return stepUntil(hasMaxWalletOrTxLimitsForChain(sc.ctx, sc.token));
}

describe('hasMaxWalletOrTxLimitsForChain on the real path (src/safety/tokenSafety.ts)', () => {
    it('a token whose totalSupply() reverts is refused (true), with the warn log tagged check maxLimits', { timeout: 60_000 }, async () => {
        const sc = await createScenario<'v2'>({ chain: 'eth', dexType: 'v2' });
        sc.node.setRead(sc.token, 'totalSupply()', REVERT_EMPTY);
        const fromLog = recordedLogs().length;

        expect(await check(sc)).toBe(true);

        expect(
            recordedLogs()
                .slice(fromLog)
                .filter((l) => l.msg === 'Max wallet/tx check failed')
                .map((l) => l.obj),
        ).toEqual([expect.objectContaining({ token: sc.token, check: 'maxLimits' })]);
    });

    it('a token whose maxWalletAmount() answers 100 of a 1,000,000 supply (under 1 percent) is refused (true)', { timeout: 60_000 }, async () => {
        const sc = await createScenario<'v2'>({ chain: 'eth', dexType: 'v2' });
        sc.node.setRead(sc.token, 'totalSupply()', encodeResult(['uint256'], [1_000_000n]));
        sc.node.setRead(sc.token, 'maxWalletAmount()', encodeResult(['uint256'], [100n]));
        const fromLog = recordedLogs().length;

        expect(await check(sc)).toBe(true);

        expect(
            recordedLogs()
                .slice(fromLog)
                .filter((l) => l.msg === 'Anti-bot limit detected')
                .map((l) => l.obj),
        ).toEqual([expect.objectContaining({ token: sc.token, limitName: 'maxWalletAmount', check: 'maxLimits' })]);
    });

    it('probes that answer empty are skipped silently: no limit (false), nothing logged as a bad answer, no alert (D-06)', { timeout: 60_000 }, async () => {
        const sc = await createScenario<'v2'>({ chain: 'eth', dexType: 'v2' });
        for (const probe of PROBES) sc.node.setRead(sc.token, probe, '0x');
        const fromLog = recordedLogs().length;
        const fromAlert = recordedAlerts().length;

        expect(await check(sc)).toBe(false);

        expect(
            recordedLogs()
                .slice(fromLog)
                .filter((l) => l.obj?.op === 'contract-read.bad-result'),
        ).toEqual([]);
        expect(recordedAlerts().slice(fromAlert)).toEqual([]);
    });

    it(
        'a probe whose answer is outside its declared type (31 bytes for a uint256) is a failed read: logged, never alerted, skipped, so no limit (false) (D-06)',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario<'v2'>({ chain: 'eth', dexType: 'v2' });
            sc.node.setRead(sc.token, 'maxWalletAmount()', `0x${'00'.repeat(30)}01`);
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;

            expect(await check(sc)).toBe(false);

            expect(
                recordedLogs()
                    .slice(fromLog)
                    .filter((l) => l.obj?.op === 'contract-read.bad-result')
                    .map((l) => l.obj),
            ).toEqual([expect.objectContaining({ address: sc.token, fn: 'maxWalletAmount', role: 'optional' })]);
            expect(recordedAlerts().slice(fromAlert)).toEqual([]);
        },
    );
});
