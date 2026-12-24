// test/realpath/harnessBlockTag.test.ts
// Phase 24 plan 24-31 Task 4 (AUD-EXIT-052 claim (b)): HARNESS-SELFTEST cases for the additive `blockTag: 'numbered'`
// narrowing of FakeNode.failNext and hold (test/realpath/harness/chain.ts OperationMatch). A non-archive public RPC
// refuses state reads at an old block number ("missing trie node", "header not found") while it still answers the
// same read at 'latest' and 'pending'; the narrowing lets a fault model exactly that, so a test can refuse the bot's
// historical eth_getTransactionCount reads without touching the 'latest' and 'pending' nonce reads every send needs.
//
// What these cases hold the fake to: a fault armed with blockTag 'numbered' takes a read at a block number (a hex
// quantity) and never one at a named tag or with no tag; it combines with `to`; a blockTag on a method that takes no
// block tag, or another value, is refused at arming time by name.
//
// Driven through a real ethers JsonRpcProvider on the harness seam under the fixed clock; the setup.ts afterEach
// stray and fault checks apply.

import { describe, expect, it, vi } from 'vitest';
import { JsonRpcProvider, Network } from 'ethers';
import { FakeNode, harnessState, installSeams, labelAddress } from './harness/chain.ts';
import { stepUntil, useFixedClock } from './harness/world.ts';
import { must } from '../helpers/must.ts';

const RPC = 'http://127.0.0.1:18545/harness-blocktag';
const WALLET = labelAddress('harness-blocktag.wallet');
const OTHER = labelAddress('harness-blocktag.other');

function bareNode(): { node: FakeNode; provider: JsonRpcProvider } {
    const st = harnessState();
    const installedClock = !vi.isFakeTimers();
    useFixedClock();
    installSeams();
    const node = new FakeNode({ chainId: 1 });
    node.serve({ rpc: [RPC] });
    st.node = node;
    st.nodes.push(node);
    // cacheTimeout -1: ethers otherwise answers a repeated identical call from its 250 ms cache.
    const provider = new JsonRpcProvider(RPC, 1, { staticNetwork: Network.from(1), cacheTimeout: -1 });
    st.disposers.push(async () => {
        node.releaseAll();
        for (let i = 0; i < 50; i++) await Promise.resolve();
        provider.destroy();
        if (st.node === node) st.node = null;
        if (installedClock && vi.isFakeTimers()) vi.useRealTimers();
    });
    return { node, provider };
}

describe('HARNESS-SELFTEST failNext and hold blockTag narrowing (plan 24-31)', () => {
    it('HARNESS-SELFTEST blockTag: a numbered-block fault takes eth_getTransactionCount at a block number and spares latest, pending and no tag', async () => {
        const { node, provider } = bareNode();
        for (let i = 0; i < 5; i++) node.mine({ include: [] });
        const fault = node.failNext('eth_getTransactionCount', { to: WALLET, blockTag: 'numbered', times: 2 });
        // Named tags pass.
        expect(await stepUntil(provider.getTransactionCount(WALLET, 'latest'))).toBe(0);
        expect(await stepUntil(provider.getTransactionCount(WALLET, 'pending'))).toBe(0);
        expect(fault.fired).toBe(0);
        // Another address at a block number is not taken (the `to` narrowing still applies).
        expect(await stepUntil(provider.getTransactionCount(OTHER, 2))).toBe(0);
        expect(fault.fired).toBe(0);
        // A read at a block number is refused, as a non-archive node refuses historical state.
        await expect(stepUntil(provider.getTransactionCount(WALLET, 2))).rejects.toThrow(/injected fault on eth_getTransactionCount/);
        expect(fault.fired).toBe(1);
        // The call reached the node with its numbered tag.
        const last = must(
            node.callLog.filter((c) => c.method === 'eth_getTransactionCount').at(-1),
            "node.callLog.filter((c) => c.method === 'eth_getTransactionCount')....",
        );
        expect(last.blockTag).toBe('0x2');
        await expect(stepUntil(provider.getTransactionCount(WALLET, 1))).rejects.toThrow(/injected fault on eth_getTransactionCount/);
        expect(fault.fired).toBe(2);
        // A spent fault takes nothing.
        expect(await stepUntil(provider.getTransactionCount(WALLET, 1))).toBe(0);
        expect(fault.describe()).toContain('at a numbered block');
    });

    it('HARNESS-SELFTEST blockTag: a hold narrows the same way, and a bad narrowing is refused at arming time by name', async () => {
        const { node, provider } = bareNode();
        for (let i = 0; i < 3; i++) node.mine({ include: [] });
        const hold = node.hold('eth_getBalance', { blockTag: 'numbered' });
        expect(await stepUntil(provider.getBalance(WALLET, 'latest'))).toBe(0n);
        expect(hold.heldCount).toBe(0);
        const pending = provider.getBalance(WALLET, 1);
        await stepUntil(
            new Promise<void>((resolve) => {
                const tick = (): void => {
                    if (hold.parkedNow === 1) resolve();
                    else setTimeout(tick, 10);
                };
                tick();
            }),
        );
        hold.release();
        expect(await stepUntil(pending)).toBe(0n);
        expect(hold.heldCount).toBe(1);
        expect(() => node.failNext('eth_blockNumber', { blockTag: 'numbered' })).toThrow(/blockTag applies only to/);
        expect(() => node.failNext('eth_getTransactionCount', { blockTag: 'latest' as unknown as 'numbered' })).toThrow(/blockTag must be 'numbered'/);
        expect(node.strays).toEqual([]);
    });
});
