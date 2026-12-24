// test/realpath/modules/safety/isLiquidityLockedForChain.test.ts
// Phase 28 plan 28-27 Task 2 (TEST-06, D-07, D-08): the safety bank's V2 liquidity-lock gate
// (src/safety/tokenSafety.ts isLiquidityLockedForChain) on the real path. Rewritten from
// test/unit/safetyBank/isLiquidityLockedForChain.test.ts, which faked ethers' Contract and cast a hand-built
// chain context (with a hand-set locker allowlist) to ChainContext.
//
// Here the real gate runs on the scenario's ETH chain context: the real Unicrypt and GoPlus providers ask
// their APIs through axios (outside HTTP, allowed), where the scenario's own routes answer with the case's
// lock data (the route handlers are replaced for the case); the gate's LP totalSupply() and balanceOf()
// reads go to the fake node as eth_call requests on the pair, answered with the case's supply and holders
// (sc.node.setRead). The Unicrypt locker is the chain's registry UNCX UniLockerV2 (sc.lpLockCustodian), as
// the real chain context carries it.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { REVERT_EMPTY, encodeResult, harnessState, type HttpReply } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepUntil, type Scenario } from '../../harness/world.ts';
import { must } from '../../../helpers/must.ts';

const UNICRYPT = 'https://api.unicrypt.network/api/v2/locker/pair/';
const GOPLUS = 'https://api.gopluslabs.io/api/v1/token_security/';
const DEAD = '0x000000000000000000000000000000000000dead';
const SUPPLY = 1_000_000n;
const nowS = (): number => Math.floor(Date.now() / 1000);

/** GoPlus with nothing to say about the token (no LP holders listed). */
const GOPLUS_EMPTY: HttpReply = { data: { code: 1, message: 'OK', result: {} } };

async function scenario(): Promise<Scenario<'v2'>> {
    const sc = await createScenario<'v2'>({ chain: 'eth', dexType: 'v2' });
    sc.node.setRead(sc.pair, 'totalSupply()', encodeResult(['uint256'], [SUPPLY]));
    return sc;
}

/** The scenario's Unicrypt and GoPlus routes answer with these replies for the rest of the case. */
function answer(unicrypt: () => HttpReply, goplus: () => HttpReply): void {
    must(
        harnessState().httpRoutes.find((r) => r.prefix === UNICRYPT),
        'the scenario Unicrypt route',
    ).handler = unicrypt;
    must(
        harnessState().httpRoutes.find((r) => r.prefix.startsWith(GOPLUS)),
        'the scenario GoPlus route',
    ).handler = goplus;
}

/** The pair's LP balanceOf: the case's holders (any case), 0 for everyone else. */
function holders(sc: Scenario, balances: Record<string, bigint>): void {
    const byHolder = Object.fromEntries(Object.entries(balances).map(([k, v]) => [k.toLowerCase(), v]));
    sc.node.setRead(sc.pair, 'balanceOf(address)', ({ args }) => encodeResult(['uint256'], [byHolder[String(args[0]).toLowerCase()] ?? 0n]));
}

async function locked(sc: Scenario): Promise<boolean> {
    const { isLiquidityLockedForChain } = await import('../../../../src/safety/tokenSafety.ts');
    return stepUntil(isLiquidityLockedForChain(sc.ctx, sc.token, sc.pair));
}

describe('isLiquidityLockedForChain on the real path (src/safety/tokenSafety.ts)', () => {
    it('Unicrypt and GoPlus both fail (HTTP 503) and the LP totalSupply() read reverts: refused (false)', { timeout: 60_000 }, async () => {
        const sc = await scenario();
        answer(
            () => ({ status: 503, data: { message: 'Service Unavailable' } }),
            () => ({ status: 503, data: { message: 'Service Unavailable' } }),
        );
        sc.node.setRead(sc.pair, 'totalSupply()', REVERT_EMPTY);

        expect(await locked(sc)).toBe(false);
    });

    it('an empty Unicrypt answer (no locks array), no GoPlus data and nothing burned: refused (false)', { timeout: 60_000 }, async () => {
        const sc = await scenario();
        answer(
            () => ({ data: {} }),
            () => GOPLUS_EMPTY,
        );
        holders(sc, {});

        expect(await locked(sc)).toBe(false);
    });

    it('a Unicrypt failure (HTTP 504) logs its warn line tagged check unicrypt', { timeout: 60_000 }, async () => {
        const sc = await scenario();
        answer(
            () => ({ status: 504, data: { message: 'Gateway Timeout' } }),
            () => GOPLUS_EMPTY,
        );
        holders(sc, {});
        const fromLog = recordedLogs().length;

        await locked(sc);

        expect(
            recordedLogs()
                .slice(fromLog)
                .filter((l) => l.msg === 'Unicrypt API failed; no Unicrypt lock is counted')
                .map((l) => l.obj),
        ).toEqual([expect.objectContaining({ pair: sc.pair, check: 'unicrypt' })]);
    });

    it(
        'a Unicrypt lock of 90 percent held by the registry Unicrypt locker passes (true), and the same report with that locker holding only half the LP is refused (custody cap)',
        { timeout: 60_000 },
        async () => {
            const sc = await scenario();
            answer(
                () => ({ data: { locks: [{ id: 1, amount: '900000', unlock_date: nowS() + 86_400 }] } }),
                () => GOPLUS_EMPTY,
            );
            holders(sc, { [sc.lpLockCustodian]: 900_000n });
            expect(await locked(sc)).toBe(true);

            holders(sc, { [sc.lpLockCustodian]: 500_000n });
            expect(await locked(sc)).toBe(false);
        },
    );

    it(
        'a Unicrypt lock whose unlock date has passed is refused (false), and an LP supply 80 percent burned with no lock at all passes (true)',
        { timeout: 60_000 },
        async () => {
            const sc = await scenario();
            answer(
                () => ({ data: { locks: [{ id: 1, amount: '900000', unlock_date: nowS() - 1 }] } }),
                () => GOPLUS_EMPTY,
            );
            holders(sc, { [sc.lpLockCustodian]: 900_000n });
            expect(await locked(sc)).toBe(false);

            answer(
                () => ({ data: {} }),
                () => GOPLUS_EMPTY,
            );
            holders(sc, { [DEAD]: 800_000n });
            expect(await locked(sc)).toBe(true);
        },
    );
});
