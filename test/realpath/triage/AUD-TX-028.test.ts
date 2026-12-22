// test/realpath/triage/AUD-TX-028.test.ts
// Phase 23 plan 23-08 (AUDIT-02): AUD-TX-028, registered by the 23-08 executor under the
// operator's standing instruction of 2026-11-11. One stalled HTTP call of the bot's provider
// stalled every later call of that provider, including the anti-rug evaluation of a rug.
// Fixed by Phase 24 plan 24-06 (D-52): every HTTP provider is built with its chain's ID and a
// static network.
//
// The site (before the fix). src/utils/provider.ts getProvider built new ethers.JsonRpcProvider(url)
// with no network and no staticNetwork, and every chain context's httpProvider came from it. In
// ethers 6.16.0 every call (provider call, getBalance, getTransactionCount and the rest) runs
// #checkNetwork, which awaits getNetwork -> _detectNetwork; without a static network that keeps ONE
// pending eth_chainId request (#pendingDetectNetwork) for every caller and sends it with send(), so
// it goes in the same JSON-RPC batch as the call that started it (batchStallTime 10 ms). A JSON-RPC
// server answers a batch in one response, when every member is done. So while one call's batch was
// unanswered, every later call of the provider got its own answer from the node and still could not
// return: it waited on the shared eth_chainId, up to the request timeout (AUD-TX-008).
// The fix: buildHttpProvider(url, chainId) builds JsonRpcProvider(req, Network.from(chainId),
// { staticNetwork: true }), the chain ID threaded from the chain registry entry through getProvider
// (legacy no-argument callers take it from the legacy network table), so no call waits on a network
// check and no eth_chainId is sent by the provider at all.
//
// Proof on the real path, with the order forced exactly (AC-12: every wait is a hold or a step of
// fake time). A real ETH V2 snipe, bought and armed (exit monitor and anti-rug, the baseline
// recorded). The next exit quote (getAmountsOut on the router) is held on the node. Then the
// deployer pulls 95 percent of the liquidity through the real router (fixtures/AUD-EXIT-014-rug.ts:
// the pair's own Transfer, Sync and Burn logs, reserves and LP supply moved by the pair's math).
// The anti-rug WebSocket subscription delivers the logs and the real detector starts its
// evaluation: its getReserves and totalSupply reads reach the node and are answered at once
// (they are not held).
//
// What is measured: whether the anti-rug evaluation finished (its three-signal verdict scheduling
// the confirm gate, op antirug.confirm-gate.scheduled) while the exit quote was held. Correct: it
// did (calls of one provider do not wait on each other's batch). Before the fix: it did not. After
// the marker: the reads answered while held, no eth_chainId from the bot's provider at any point,
// and the held quote answered once released.
//
// A second, plain case guards what the static network would otherwise break: with it,
// provider.getNetwork() returns the configured chain without asking the RPC, so the preflight and
// boot chain-ID check (src/preflight.ts checkRpcChainId) asks the RPC itself with eth_chainId, and a
// wrong-chain RPC still fails the check by name.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { FunctionFragment } from 'ethers';
import type { HoldHandle } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue } from '../harness/world.ts';
import { GET_AMOUNTS_OUT, buyAndMine, buyRow, listen, opEntries, opLogged, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { pullLiquidity } from './fixtures/AUD-EXIT-014-rug.ts';
import { must } from '../../helpers/must.ts';

const GET_RESERVES = FunctionFragment.from('getReserves()').selector;
const TOTAL_SUPPLY = FunctionFragment.from('totalSupply()').selector;

describe('AUD-TX-028: one stalled HTTP call stalls every later call of the provider', () => {
    it('stalled-call-stalls-antirug-evaluation: while one exit quote is held, the anti-rug evaluation of a liquidity pull gets its reads answered but cannot finish', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node } = sc;
        await listen(sc);
        await buyAndMine(sc);
        await waitAntiRugArmed(sc);
        expect(opLogged('exit.monitor.started')).toBe(true);
        const tradeId = must(buyRow(sc), 'buyRow(sc)').id;
        expect(sc.graph.registry.getRegisteredPositions('eth').map((p) => p.tradeId)).toEqual([tradeId]);

        // The next exit quote is held (only the first such call).
        const held: HoldHandle = node.hold('eth_call', { selector: GET_AMOUNTS_OUT, to: sc.dex.routerAddress, after: () => held.heldCount === 0 });
        await stepUntilTrue(() => held.parkedNow === 1, { what: 'the next exit-poll quote being held', maxSteps: 1_000 });

        // The liquidity pull, and the detector's reads of the pair.
        const pull = await pullLiquidity(sc, { removeBps: 9_500n });
        const fromCall = node.callLog.length;
        const fromLog = recordedLogs().length;
        const pairReads = (): Array<{ seq: number; selector: string | undefined }> =>
            node.callLog
                .slice(fromCall)
                .filter((c) => c.method === 'eth_call' && c.to === sc.pair.toLowerCase() && (c.selector === GET_RESERVES || c.selector === TOTAL_SUPPLY));
        await stepUntilTrue(() => pairReads().some((c) => c.selector === GET_RESERVES) && pairReads().some((c) => c.selector === TOTAL_SUPPLY), {
            what: "the detector's reads of the pair",
            maxSteps: 2_000,
        });
        // Two more seconds of chain time, still short of the next poll tick.
        await stepFor(2_000);
        expect(held.parkedNow).toBe(1);
        const finishedWhileHeld = opLogged('antirug.confirm-gate.scheduled', fromLog);

        // closes-finding: AUD-TX-028
        fixedBug(ctx, 'AUD-TX-028', {
            claim: 'stalled-call-stalls-antirug-evaluation',
            correct: { antiRugEvaluationFinishedWhileQuoteHeld: true },
            actual: { antiRugEvaluationFinishedWhileQuoteHeld: finishedWhileHeld },
        });
        // The node answered the detector's reads while the quote was held: none was parked.
        expect(held.heldCount).toBe(1);
        expect(pairReads().length).toBeGreaterThanOrEqual(2);
        expect(opEntries('antirug.evaluator.v2-error', fromLog)).toEqual([]);
        // The evaluation scheduled the confirm gate for this position while the quote was still held.
        const scheduled = must(
            recordedLogs()
                .slice(fromLog)
                .find((l) => l.obj?.op === 'antirug.confirm-gate.scheduled'),
            "recordedLogs().slice(fromLog).find((l) => l.obj?.op === 'antirug.confirm-gate.scheduled')",
        );
        expect(scheduled.obj?.tradeId).toBe(tradeId);
        // Old -> new: "no eth_chainId reached the node after the held quote (it waited behind it in
        // the batch)" -> no eth_chainId reaches the node at all: the provider never re-checks its
        // network (static network).
        expect(node.callLog.filter((c) => c.method === 'eth_chainId')).toEqual([]);

        // Released: the held quote is answered. Old -> new: "the node answers the batch's eth_chainId
        // after the release, before the evaluation is scheduled" -> still no eth_chainId after the
        // release, and the evaluation was already scheduled before it.
        held.release();
        await stepUntilTrue(() => held.parkedNow === 0, { what: 'the held quote being answered', maxSteps: 2_000 });
        await stepFor(1_000);
        expect(node.callLog.filter((c) => c.method === 'eth_chainId')).toEqual([]);
        expect(node.isMined(pull.hash)).toBe(true);
    });

    it('a wrong-chain RPC still fails the preflight chain-ID check by name, though the provider trusts its configured chain', async () => {
        // A BSC node (chain 56) behind a provider built the way getProvider builds the eth chain's:
        // static network, chain 1. This is an operator's ETH RPC URL that points at another chain.
        const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
        expect(sc.node.chainId).toBe(56);
        const { buildHttpProvider } = await import('../../../src/infra/providers/index.ts');
        const { checkRpcChainId } = await import('../../../src/ops/preflight/index.ts');
        const provider = buildHttpProvider(sc.ctx.chain.httpRpcUrl, 1);
        try {
            // The static network: the provider reports chain 1 without asking the node.
            const before = sc.node.callLog.length;
            expect(Number((await stepUntil(provider.getNetwork())).chainId)).toBe(1);
            expect(sc.node.callLog.slice(before).filter((c) => c.method === 'eth_chainId')).toEqual([]);
            // The check asks the node itself, and the mismatch fails by name.
            const result = await stepUntil(checkRpcChainId({ ...sc.ctx.chain, name: 'eth', chainId: 1, httpProvider: provider, wallet: sc.ctx.wallet }));
            expect(result).toEqual({
                chain: 'eth',
                check: 'rpc-chainid',
                passed: false,
                reason: 'chainId mismatch: expected 1, got 56',
                details: { expected: 1, got: 56 },
            });
            expect(sc.node.callLog.slice(before).filter((c) => c.method === 'eth_chainId')).toHaveLength(1);
        } finally {
            provider.destroy();
        }
    });
});
