// test/realpath/modules/safety/v3HoneypotIntegration.test.ts
// Phase 28 plan 28-26 Task 2 (TEST-06, D-07, D-08): the V3 handler's honeypot gate
// (src/execution/snipeV3.steps.ts honeypotGateV3, reached through the bot's handleNewV3PoolForChain) on the
// real path. Rewritten from test/integration/v3HoneypotIntegration.test.ts, which faked ethers' Contract, the
// honeypot dispatch, the bytecode scan, the safety bank, the tx manager, the risk manager, the exit engine and
// the database, and cast a hand-built chain context to the handler's parameter type.
//
// Each case mines the V3 launch on the fake chain (create-and-mint, the same-block Mint) and calls the bot's V3
// handler with its PoolCreated values, as the V3 listener does. The HoneypotChecker answers through the fake
// node with its own revert results (the Ignition artifact's errors), decoded by the real checker module.
//   - unsafe (old Test 3): a 1% pool (fee tier 10000) whose checker reports the sell failing: every checkV3
//     round trip carries the pool's fee tier, and the skip is logged and alerted with nothing signed.
//   - unknown (the plan's fail-closed check): the chain context's checker address null (a plainly wrong value
//     proving the guard refuses it, D-10): skipped with its alert, no checker call, nothing signed or recorded.
// Covered (D-09, 28-PRUNE-LIST.md): old Test 4 (safe, fee tier passed, buy sent) by test/realpath/harness.test.ts
// › route bundle; old Test 5 (mutable token) by test/realpath/newTokenAlertAfterSafety.test.ts › v3.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { Interface, getAddress } from 'ethers';
import { revertWith } from '../../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepUntil, type Scenario } from '../../harness/world.ts';
import { must } from '../../../helpers/must.ts';

/** The HoneypotChecker's V3 call and errors, written here independently of src/safety/honeypot/abi.ts. */
const CHECKER = new Interface([
    'function checkV3(address router, address quoter, address token, uint256 amountIn, uint24 fee)',
    'error SellFailed(string reason)',
]);

interface Launch {
    t0: string;
    t1: string;
    fee: number;
    block: number;
}

/** Mine the V3 launch and return its PoolCreated token0, token1, fee and block. */
async function launch(sc: Scenario<'v3'>): Promise<Launch> {
    const l = await sc.fireNewPool();
    const [t0, t1] = [must(l.poolCreated.topics[1], 'token0 topic'), must(l.poolCreated.topics[2], 'token1 topic')].map((t) => getAddress('0x' + t.slice(26)));
    return { t0: must(t0, 't0'), t1: must(t1, 't1'), fee: Number(BigInt(must(l.poolCreated.topics[3], 'fee topic'))), block: l.block };
}

function blockedLogs(from: number): Array<Record<string, unknown> | undefined> {
    return recordedLogs()
        .slice(from)
        .filter((l) => l.msg === 'Honeypot gate blocked V3 snipe')
        .map((l) => l.obj);
}

function alerts(from: number): string[] {
    return recordedAlerts()
        .slice(from)
        .map((a) => a.message);
}

describe('V3 honeypot gate on the real path (handleNewV3PoolForChain)', () => {
    it(
        'an unsafe verdict on a 1% pool: every checkV3 round trip carries fee tier 10000, and the snipe is skipped with its alert, nothing signed',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario<'v3'>({ chain: 'eth', dexType: 'v3', feeTier: 10_000 });
            sc.node.setRead(sc.checker, 'checkV3(address,address,address,uint256,uint24)', () =>
                revertWith(CHECKER.encodeErrorResult('SellFailed', ['V3 sell returned zero WETH'])),
            );
            const l = await launch(sc);
            expect(l.fee).toBe(10_000);
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;

            expect(await stepUntil(sc.graph.bot.handleNewV3PoolForChain(sc.ctx, sc.dex, l.t0, l.t1, l.fee, sc.pair, l.block), { maxSteps: 2_000 })).toBe(
                'evaluated',
            );

            const selector = must(CHECKER.getFunction('checkV3'), 'checkV3').selector;
            const checks = sc.node.callLog
                .filter((c) => c.method === 'eth_call' && c.to === sc.checker.toLowerCase() && c.selector === selector)
                .map((c) => CHECKER.decodeFunctionData('checkV3', must(c.data, 'the eth_call data')).toObject());
            expect(checks.length).toBeGreaterThan(0);
            expect(checks.every((c) => Number(c.fee) === 10_000 && getAddress(String(c.token)) === getAddress(sc.token))).toBe(true);
            expect(blockedLogs(fromLog)).toEqual([expect.objectContaining({ token: sc.token, verdict: 'unsafe', feeTier: 10_000, dexType: 'v3' })]);
            const skip = alerts(fromAlert);
            expect(skip).toHaveLength(1);
            expect(skip[0]).toContain(`*SKIP* \`${sc.token}\` -- unsafe (sell-failed:`);
            expect(sc.node.submitted).toEqual([]);
        },
    );

    it(
        'an unknown verdict (the chain context has no checker address) fails closed: skipped with its alert, no checker call, nothing signed or recorded',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario<'v3'>({ chain: 'eth', dexType: 'v3' });
            const l = await launch(sc);
            const ctx = { ...sc.ctx, chain: { ...sc.ctx.chain, honeypotChecker: { ...sc.ctx.chain.honeypotChecker, deployedAddress: null } } };
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const fromCall = sc.node.callLog.length;

            expect(await stepUntil(sc.graph.bot.handleNewV3PoolForChain(ctx, sc.dex, l.t0, l.t1, l.fee, sc.pair, l.block), { maxSteps: 2_000 })).toBe(
                'evaluated',
            );

            expect(blockedLogs(fromLog)).toEqual([
                expect.objectContaining({ token: sc.token, verdict: 'unknown', reason: 'no-deployed-address', method: 'on-chain-contract', dexType: 'v3' }),
            ]);
            expect(alerts(fromAlert)).toEqual([
                `*SKIP* \`${sc.token}\` -- unknown (no-deployed-address)\n[Etherscan](${sc.ctx.chain.explorerUrl}/token/${sc.token})`,
            ]);
            expect(sc.node.callLog.slice(fromCall).filter((c) => c.to === sc.checker.toLowerCase())).toEqual([]);
            expect(sc.node.submitted).toEqual([]);
            expect(sc.graph.db.prepare("SELECT id FROM trades WHERE action = 'buy'").all()).toEqual([]);
        },
    );
});
