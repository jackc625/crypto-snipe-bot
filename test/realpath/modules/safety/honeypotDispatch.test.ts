// test/realpath/modules/safety/honeypotDispatch.test.ts
// Phase 28 plan 28-26 Task 2 (TEST-06, D-07, D-08): the pre-buy honeypot dispatch
// (src/safety/honeypot/index.ts simulateHoneypotRoundtrip) on the real path. Rewritten from
// test/unit/honeypotDispatch.test.ts, which replaced the checker module (simulateViaContractV2/V3) and the
// simulator with spies and cast hand-built chain contexts and DEX configs with `as any`.
//
// Here the real dispatch runs on the scenario's chain context and DEX: the real checker module sends its
// checkV2 / checkV3 round trips as eth_call requests to the scenario's HoneypotChecker (the deployed
// address the chain registry read), the fake node answers with the checker's own revert results (the
// Ignition artifact's errors, as the harness serves them), and the real CheckedInterface decode turns them
// into the verdict. The no-deployed-address case passes the chain context with the checker address null
// (a plainly wrong value proving the guard refuses it, D-10).
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { Interface, getAddress } from 'ethers';
import { recordedAlerts } from '../../harness/capture.ts';
import { revertWith } from '../../harness/chain.ts';
import { createScenario, stepUntil, type Scenario } from '../../harness/world.ts';
import { opEntries } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';

/** The HoneypotChecker's calls and errors, written here independently of src/safety/honeypot/abi.ts. */
const CHECKER = new Interface([
    'function checkV2(address router, address token, uint256 amountIn)',
    'function checkV3(address router, address quoter, address token, uint256 amountIn, uint24 fee)',
    'error RoundtripResult(uint256 buyTaxBps, uint256 sellTaxBps, uint8 status)',
]);

async function dispatch(): Promise<typeof import('../../../../src/safety/honeypot/index.ts')> {
    return import('../../../../src/safety/honeypot/index.ts');
}

/** The decoded calls of `fn` the code sent to the scenario's checker. */
function checkerCalls(sc: Scenario, fn: 'checkV2' | 'checkV3'): Array<Record<string, unknown>> {
    const selector = must(CHECKER.getFunction(fn), fn).selector;
    return sc.node.callLog
        .filter((c) => c.method === 'eth_call' && c.to === sc.checker.toLowerCase() && c.selector === selector)
        .map((c) => CHECKER.decodeFunctionData(fn, must(c.data, 'the eth_call data')).toObject());
}

describe('honeypot dispatch on the real path (src/safety/honeypot/index.ts simulateHoneypotRoundtrip)', () => {
    it('a V2 DEX: the round trips go to the deployed checker as checkV2 calls, and its answer is decoded into the verdict', { timeout: 60_000 }, async () => {
        const sc = await createScenario<'v2'>({ chain: 'eth', dexType: 'v2' });
        sc.node.setRead(sc.checker, 'checkV2(address,address,uint256)', () => revertWith(CHECKER.encodeErrorResult('RoundtripResult', [100n, 200n, 7])));
        const { simulateHoneypotRoundtrip } = await dispatch();

        const result = await stepUntil(simulateHoneypotRoundtrip(sc.ctx, sc.dex, sc.token));

        expect(result).toMatchObject({ verdict: 'safe', evidence: { method: 'on-chain-contract', dexType: 'v2', buyTaxBps: 100, sellTaxBps: 200 } });
        const calls = checkerCalls(sc, 'checkV2');
        expect(calls.length).toBeGreaterThan(0);
        expect(
            calls.every((c) => getAddress(String(c.router)) === getAddress(sc.dex.routerAddress) && getAddress(String(c.token)) === getAddress(sc.token)),
        ).toBe(true);
        expect(checkerCalls(sc, 'checkV3')).toEqual([]);
    });

    it(
        'a cut-short answer of the checker is unsafe, and is logged and alerted once like any refused contract answer (28-REVIEW IN-01)',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario<'v2'>({ chain: 'eth', dexType: 'v2' });
            const short = CHECKER.encodeErrorResult('RoundtripResult', [100n, 200n, 7]).slice(0, -64);
            sc.node.setRead(sc.checker, 'checkV2(address,address,uint256)', () => revertWith(short));
            const { simulateHoneypotRoundtrip } = await dispatch();

            const result = await stepUntil(simulateHoneypotRoundtrip(sc.ctx, sc.dex, sc.token));

            expect(result.verdict).toBe('unsafe');
            expect(opEntries('contract-read.bad-result')).toContainEqual(
                expect.objectContaining({ address: sc.checker, fn: 'RoundtripResult', role: 'shared' }),
            );
            expect(recordedAlerts().filter((a) => a.message.includes('*Contract answer refused*') && a.message.includes('RoundtripResult'))).toHaveLength(1);
        },
    );

    it(
        'a V3 DEX: the round trips go to the deployed checker as checkV3 calls carrying the fee tier passed (10000), and its answer is decoded into the verdict',
        { timeout: 60_000 },
        async () => {
            // The scenario's checker answers a clean V3 round trip only for its own pool's fee tier (QuoteFailed otherwise).
            const sc = await createScenario<'v3'>({ chain: 'eth', dexType: 'v3', feeTier: 10_000 });
            const { simulateHoneypotRoundtrip } = await dispatch();

            const result = await stepUntil(simulateHoneypotRoundtrip(sc.ctx, sc.dex, sc.token, 10_000));

            expect(result).toMatchObject({ verdict: 'safe', evidence: { method: 'on-chain-contract', dexType: 'v3', buyTaxBps: 0, sellTaxBps: 0 } });
            const calls = checkerCalls(sc, 'checkV3');
            expect(calls.length).toBeGreaterThan(0);
            expect(
                calls.every(
                    (c) =>
                        Number(c.fee) === 10_000 &&
                        getAddress(String(c.token)) === getAddress(sc.token) &&
                        getAddress(String(c.router)) === getAddress(sc.dex.swapRouterAddress) &&
                        getAddress(String(c.quoter)) === getAddress(sc.dex.quoterAddress),
                ),
            ).toBe(true);
            expect(checkerCalls(sc, 'checkV2')).toEqual([]);
        },
    );

    it('a chain whose checker has no deployed address: verdict unknown (no-deployed-address), and no eth_call is sent', { timeout: 60_000 }, async () => {
        const sc = await createScenario<'v2'>({ chain: 'eth', dexType: 'v2' });
        const ctx = { ...sc.ctx, chain: { ...sc.ctx.chain, honeypotChecker: { ...sc.ctx.chain.honeypotChecker, deployedAddress: null } } };
        const { simulateHoneypotRoundtrip } = await dispatch();
        const fromCall = sc.node.callLog.length;

        const result = await stepUntil(simulateHoneypotRoundtrip(ctx, sc.dex, sc.token));

        expect(result).toEqual({ verdict: 'unknown', reason: 'no-deployed-address', evidence: { method: 'on-chain-contract', dexType: 'v2' } });
        expect(sc.node.callLog.slice(fromCall).filter((c) => c.method === 'eth_call')).toEqual([]);
    });
});
