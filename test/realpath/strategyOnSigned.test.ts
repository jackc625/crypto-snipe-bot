// test/realpath/strategyOnSigned.test.ts
// Phase 24 plan 24-10 Task 3 (D-12, OD-18; infrastructure for AUD-DB-004's write path): a plain
// correct-behavior test of the strategies' write-ahead hook BroadcastHandle.onSigned
// (src/utils/mevStrategies/types.ts). Each strategy calls it once per attempt, right after the
// attempt is signed and BEFORE any send of it, with the signed transaction's hash, its nonce and,
// for a Flashbots bundle, its last target block. This test passes the hook to the real strategy
// dispatch, src/utils/txManager.ts sendTxWithRetry on the buy leg, under the graph's own wallet nonce
// lock (plan 24-25 Task 2, AUD-BUY-053: src/bot.ts submitBuyTx needs an intent, whose own hook is the
// one it hands the strategy; this was its deleted intent-less branch), on each route:
//   - eth, Flashbots (flashbots.ts): at the hook, no relay body has arrived yet (not the relay's
//     simulate, not sendBundle) and nothing was submitted; the hash is the one the relay's bundle
//     carried; lastTargetBlock is the bundle's last target block (MEV_BUY_TARGET_BLOCKS 3);
//   - base, the public route (passthrough.ts, its sign-then-broadcast branch for a caller with the
//     hook): at the hook nothing was submitted; the hash is the transaction the node received and
//     mined, and the send returns it;
//   - bsc, bloXroute (bloxroute.ts): at the hook no relay body has arrived; the hash is the one the
//     relay accepted.
// The buy transaction is the one the snipe builds (the router's swapExactETHForTokens with the
// scenario's amount and a 60 s deadline); the chain is driven by mined blocks and fake time only.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Contract, ethers } from 'ethers';
import type { TimelineEntry } from './harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from './harness/world.ts';
import { ROUTER_ABI } from '../../src/infra/abis.ts';
import { must } from '../helpers/must.ts';

interface HookCall {
    hash: string;
    nonce: number;
    lastTargetBlock?: number;
    /** node.submitted.length when the hook ran. */
    submittedAtHook: number;
    /** Relay bodies (any method) recorded when the hook ran. */
    relayBodiesAtHook: number;
}

function relayBodies(entries: TimelineEntry[]): number {
    return entries.filter((e) => e.kind === 'relay').length;
}

/** The snipe's V2 buy transaction builder for this scenario. */
function buyBuilder(sc: Scenario<'v2'>): () => Promise<ethers.TransactionRequest> {
    const router = new Contract(sc.dex.routerAddress, ROUTER_ABI, sc.ctx.wallet);
    const amountIn = ethers.parseEther(sc.ctx.chain.snipeAmount);
    const deadline = Math.floor(Date.now() / 1000) + 60;
    return () =>
        sc.ctx.wallet.populateTransaction({
            to: sc.dex.routerAddress,
            data: router.interface.encodeFunctionData('swapExactETHForTokens', [0n, [sc.ctx.chain.wethAddress, sc.token], sc.ctx.wallet.address, deadline]),
            value: amountIn,
        });
}

/** The buy leg's strategy dispatch under the graph's own wallet nonce lock, with `handle` (the hook). */
async function lockedBuySend(sc: Scenario<'v2'>, builder: () => Promise<ethers.TransactionRequest>, handle: { onSigned: HookRecorderFn }): Promise<string> {
    const { withNonceLock } = await import('../../src/infra/concurrency/nonceAuthority.ts');
    const { sendTxWithRetry } = await import('../../src/submission/txManager.ts');
    return withNonceLock(
        sc.ctx.chain.name,
        sc.wallet.address,
        () => sendTxWithRetry(builder, sc.ctx, undefined, undefined, undefined, undefined, { leg: 'buy', ...handle }),
        { op: 'buy.snipe' },
    );
}

type HookRecorderFn = (a: { hash: string; nonce: number; lastTargetBlock?: number }) => void;

function hookRecorder(sc: Scenario): { calls: HookCall[]; onSigned: (a: { hash: string; nonce: number; lastTargetBlock?: number }) => void } {
    const calls: HookCall[] = [];
    return {
        calls,
        onSigned: (a) => calls.push({ ...a, submittedAtHook: sc.node.submitted.length, relayBodiesAtHook: relayBodies(sc.timeline.entries) }),
    };
}

describe('BroadcastHandle.onSigned: every strategy reports the signed hash before any send (plan 24-10, D-12)', () => {
    it('Flashbots (eth): the hook runs before the relay sees the bundle, with the bundle hash, its nonce and its last target block', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node } = sc;
        expect(process.env.MEV_BUY_TARGET_BLOCKS).toBe('3');
        const rec = hookRecorder(sc);
        const startHead = node.head;
        const done = lockedBuySend(sc, buyBuilder(sc), { onSigned: rec.onSigned });
        await stepUntilTrue(() => node.submitted.length === 1, { what: 'the bundle submitted', maxSteps: 20_000 });
        const bundle = must(node.submitted[0], 'node.submitted[0]');
        await stepFor(12_000);
        node.mine({ include: [bundle.hash] });
        const hash = await stepUntil(done, { maxSteps: 20_000 });

        expect(rec.calls).toHaveLength(1);
        const [call] = rec.calls;
        expect(must(call, 'call').relayBodiesAtHook).toBe(0);
        expect(must(call, 'call').submittedAtHook).toBe(0);
        expect(must(call, 'call').hash).toBe(bundle.hash);
        expect(must(call, 'call').nonce).toBe(bundle.tx.nonce);
        expect(bundle.route).toBe('bundle');
        expect(bundle.targetBlocks).toEqual([startHead + 1, startHead + 2, startHead + 3]);
        expect(must(call, 'call').lastTargetBlock).toBe(startHead + 3);
        expect(hash).toBe(bundle.hash);
        // The relay's simulate and sendBundle both came after the hook.
        const relayMethods = sc.timeline.entries.filter((e): e is Extract<TimelineEntry, { kind: 'relay' }> => e.kind === 'relay').map((e) => e.method);
        expect(relayMethods.slice(0, 2)).toEqual(['eth_callBundle', 'eth_sendBundle']);
    });

    it('public route (base): the hook runs before the transaction reaches the node, with the hash the node mined and submitBuyTx returned', async () => {
        const sc = await createScenario({ chain: 'base', dexType: 'v2' });
        const { node } = sc;
        node.autoMine({ confirmations: 3 });
        const rec = hookRecorder(sc);
        const done = lockedBuySend(sc, buyBuilder(sc), { onSigned: rec.onSigned });
        const hash = await stepUntil(done, { maxSteps: 20_000 });

        expect(rec.calls).toHaveLength(1);
        const [call] = rec.calls;
        expect(must(call, 'call').submittedAtHook).toBe(0);
        expect(node.submitted).toHaveLength(1);
        const sent = must(node.submitted[0], 'node.submitted[0]');
        expect(sent.route).toBe('public');
        expect(must(call, 'call').hash).toBe(sent.hash);
        expect(must(call, 'call').nonce).toBe(sent.tx.nonce);
        expect(must(call, 'call').lastTargetBlock).toBeUndefined();
        expect(node.isMined(sent.hash)).toBe(true);
        expect(hash).toBe(sent.hash);
    });

    it('bloXroute (bsc): the hook runs before the relay sees the transaction, with the hash the relay accepted', async () => {
        const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
        const { node } = sc;
        const rec = hookRecorder(sc);
        const done = lockedBuySend(sc, buyBuilder(sc), { onSigned: rec.onSigned });
        await stepUntilTrue(() => node.submitted.length === 1, { what: 'the relay accepting the transaction', maxSteps: 20_000 });
        const sent = must(node.submitted[0], 'node.submitted[0]');
        await stepFor(750);
        node.mine({ include: [sent.hash] });
        const hash = await stepUntil(done, { maxSteps: 20_000 });

        expect(rec.calls).toHaveLength(1);
        const [call] = rec.calls;
        expect(must(call, 'call').relayBodiesAtHook).toBe(0);
        expect(must(call, 'call').submittedAtHook).toBe(0);
        expect(sent.route).toBe('bloxroute');
        expect(must(call, 'call').hash).toBe(sent.hash);
        expect(must(call, 'call').nonce).toBe(sent.tx.nonce);
        expect(must(call, 'call').lastTargetBlock).toBeUndefined();
        expect(hash).toBe(sent.hash);
    });
});
