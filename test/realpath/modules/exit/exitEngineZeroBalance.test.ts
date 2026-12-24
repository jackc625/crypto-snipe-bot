// test/realpath/modules/exit/exitEngineZeroBalance.test.ts
// Phase 28 plan 28-15 (TEST-06, D-07, D-08): the zero-balance close of executeFullSell (src/exit/fullSell.ts, its
// balance === 0n branch, and src/exit/positionMemory.ts teardownGenuineClose), on the real path. Rewritten from
// test/unit/exitEngineZeroBalance.test.ts, which faked ethers, the database, the exit manager and the tx manager.
//
// The old file's other six cases are covered by real-path tests that check the same result under the same
// condition (D-09; listed in 28-PRUNE-LIST.md): test/realpath/characterization/fullSellLocked.test.ts "pins 509:8"
// (a wallet holding none of the token when the exit starts: true, the buy row sold, exit_state gone, nothing
// signed, no sell row) and test/realpath/scenarios/flashbots-v2.test.ts "flashbots-v2-trailing" (a held position's
// trailing-stop exit: the private sell is mined and its sell row written).
//
// Only the harness mocks are in use (harness/setup.ts). The wallet's token balance is the node's own answer.

import { describe, expect, it } from 'vitest';
import { encodeResult } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntil } from '../../harness/world.ts';
import { heldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { exitQuotes, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';

describe('executeFullSell: a wallet that holds none of the token (FIX-08)', () => {
    it('clears the exit monitor of the token: its timer is gone and no further exit-price poll reaches the node', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const pos = await heldPosition(sc);
        // The position's exit monitor is running (heldPosition leaves it armed) and polls the exit price.
        expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(true);
        const fromPoll = sc.node.callLog.length;
        await stepFor(60_000, 100);
        expect(exitQuotes(sc, fromPoll).length).toBeGreaterThan(0);
        // The wallet (and every other holder) holds none of the token; the pair still holds its reserve.
        sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) =>
            encodeResult(['uint256'], [String(args[0]).toLowerCase() === sc.pair.toLowerCase() ? sc.reserves.token : 0n]),
        );
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;

        const sold = sc.graph.exitEngine.executeFullSell(
            sc.ctx,
            sc.dex,
            sc.token,
            sc.feeTier,
            'stop-loss',
            { kind: 'trade', tradeId: pos.tradeId },
            'zero balance',
        );
        expect(await stepUntil(sold, { maxSteps: 20_000 })).toBe(true);
        expect(opLogged('exit.cleanup.zero-balance', fromLog)).toBe(true);
        expect(sc.graph.exitManager.hasExitMonitorTimer(sc.chain, sc.token)).toBe(false);

        // A minute of fake time: the cleared monitor sends no exit-price quote and nothing is signed.
        const fromCall = sc.node.callLog.length;
        await stepFor(60_000, 100);
        expect(exitQuotes(sc, fromCall)).toEqual([]);
        expect(sc.node.submitted.length).toBe(fromSubmit);
    });
});
