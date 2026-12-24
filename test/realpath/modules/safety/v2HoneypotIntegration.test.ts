// test/realpath/modules/safety/v2HoneypotIntegration.test.ts
// Phase 28 plan 28-26 Task 2 (TEST-06, D-07, D-08): the V2 handler's honeypot gate
// (src/execution/snipeV2.steps.ts, reached through the bot's handleNewPairForChain) on the real path.
// Rewritten from test/integration/v2HoneypotIntegration.test.ts, which faked ethers' Contract, the honeypot
// dispatch, the bytecode scan, the safety bank, the tx manager, the risk manager, the exit engine and the
// database, and cast a hand-built chain context to the handler's parameter type.
//
// The old file's three cases are covered by real-path tests (D-09, 28-PRUNE-LIST.md): its unsafe verdict by
// test/realpath/characterization/snipeNewPair.test.ts › pins 122:70 (false arm), its safe verdict by that
// file's bought path, and its mutable-token block by test/realpath/newTokenAlertAfterSafety.test.ts › v2. The
// case here is the plan's unknown verdict: the V2 handler on a launch mined on the fake chain, with the
// chain context's checker address null (a plainly wrong value proving the guard refuses it, D-10), fails
// closed: the real dispatch answers unknown (no-deployed-address), the gate logs and alerts the skip, and
// nothing is asked of the checker, signed or recorded.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { getAddress } from 'ethers';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepUntil } from '../../harness/world.ts';
import { must } from '../../../helpers/must.ts';

describe('V2 honeypot gate on the real path (handleNewPairForChain)', () => {
    it(
        'an unknown verdict (the chain context has no checker address) fails closed: skipped with its alert, no checker call, nothing signed or recorded',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario<'v2'>({ chain: 'eth', dexType: 'v2' });
            const launched = await sc.fireNewPair();
            const [t0, t1] = [must(launched.log.topics[1], 'token0 topic'), must(launched.log.topics[2], 'token1 topic')].map((t) =>
                getAddress('0x' + t.slice(26)),
            );
            const ctx = { ...sc.ctx, chain: { ...sc.ctx.chain, honeypotChecker: { ...sc.ctx.chain.honeypotChecker, deployedAddress: null } } };
            const fromLog = recordedLogs().length;
            const fromAlert = recordedAlerts().length;
            const fromCall = sc.node.callLog.length;

            expect(await stepUntil(sc.graph.bot.handleNewPairForChain(ctx, sc.dex, must(t0, 't0'), must(t1, 't1'), sc.pair), { maxSteps: 2_000 })).toBe(
                'evaluated',
            );

            const blocked = recordedLogs()
                .slice(fromLog)
                .filter((l) => l.msg === 'Honeypot gate blocked V2 snipe');
            expect(blocked.map((l) => l.obj)).toEqual([
                expect.objectContaining({ token: sc.token, verdict: 'unknown', reason: 'no-deployed-address', method: 'on-chain-contract', dexType: 'v2' }),
            ]);
            expect(
                recordedAlerts()
                    .slice(fromAlert)
                    .map((a) => a.message),
            ).toEqual([`*SKIP* \`${sc.token}\` -- unknown (no-deployed-address)\n[Etherscan](${sc.ctx.chain.explorerUrl}/token/${sc.token})`]);
            expect(sc.node.callLog.slice(fromCall).filter((c) => c.to === sc.checker.toLowerCase())).toEqual([]);
            expect(sc.node.submitted).toEqual([]);
            expect(sc.graph.db.prepare("SELECT id FROM trades WHERE action = 'buy'").all()).toEqual([]);
        },
    );
});
