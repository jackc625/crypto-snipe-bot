// test/realpath/harnessStorage.test.ts
// Phase 24 plan 24-03 (R3; review L84@0b6e6a0 and the reachability rule of the 24-03 context):
// HARNESS-SELFTEST cases for the additive FakeNode.setStorage + eth_getStorageAt capability
// (test/realpath/harness/chain.ts). A storage slot is an RPC-visible fact: AUD-BUY-014's proxy claim
// needs the node to answer the EIP-1967 implementation slot byte for byte, so a fix that reads the
// slot can be seen at all (before this, the node answered eth_getStorageAt as an unknown method).
//
// What a real node does, and these cases hold the fake to: eth_getStorageAt(address, slot, block)
// answers one 32-byte word for any address and slot, the zero word when nothing was stored; the
// slot is a quantity of any padding. Storage here is not versioned: every block tag reads the
// value set last (stated in setStorage's comment). A fault or hold can narrow eth_getStorageAt by
// its address, as eth_getCode can. A node that never sets storage answers every other method as
// before (the fixed transcript of test/realpath/harnessReorg.test.ts case 5 still matches).
//
// Driven through a real ethers JsonRpcProvider on the harness seam under the fixed clock; the
// setup.ts afterEach stray and fault checks apply.

import { describe, expect, it, vi } from 'vitest';
import { JsonRpcProvider, Network, ethers } from 'ethers';
import { FakeNode, harnessState, installSeams, labelAddress } from './harness/chain.ts';
import { stepUntil, useFixedClock } from './harness/world.ts';
import { must } from '../helpers/must.ts';

const RPC = 'http://127.0.0.1:18545/harness-storage';
/** EIP-1967: bytes32(uint256(keccak256('eip1967.proxy.implementation')) - 1). */
const IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
const PROXY = labelAddress('harness-storage.proxy');
const IMPL = labelAddress('harness-storage.implementation');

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

describe('HARNESS-SELFTEST FakeNode.setStorage and eth_getStorageAt (plan 24-03)', () => {
    it('HARNESS-SELFTEST storage: a stored word is answered left-padded to 32 bytes for its address and slot, whatever the slot padding', async () => {
        const { node, provider } = bareNode();
        node.setStorage(PROXY, IMPLEMENTATION_SLOT, ethers.zeroPadValue(IMPL, 32));
        const word = await stepUntil(provider.getStorage(PROXY, IMPLEMENTATION_SLOT));
        expect(word).toBe(ethers.zeroPadValue(IMPL, 32).toLowerCase());
        // The implementation address, as a proxy reader takes it: the low 20 bytes.
        expect(ethers.getAddress(ethers.dataSlice(word, 12))).toBe(IMPL);
        // The same slot by number and as a short hex quantity.
        node.setStorage(PROXY, 5, '0x2a');
        expect(await stepUntil(provider.getStorage(PROXY, 5n))).toBe(ethers.zeroPadValue('0x2a', 32));
        expect(await stepUntil(provider.getStorage(PROXY, '0x0005'))).toBe(ethers.zeroPadValue('0x2a', 32));
        // The call reached the node as eth_getStorageAt, with its address and slot.
        const calls = node.callLog.filter((c) => c.method === 'eth_getStorageAt');
        expect(calls).toHaveLength(3);
        expect(String((must(calls[0], 'calls[0]').params as unknown[])[0]).toLowerCase()).toBe(PROXY.toLowerCase());
    });

    it('HARNESS-SELFTEST storage: a slot never set, and another address, answer the zero word as a real node does', async () => {
        const { node, provider } = bareNode();
        node.setStorage(PROXY, IMPLEMENTATION_SLOT, ethers.zeroPadValue(IMPL, 32));
        expect(await stepUntil(provider.getStorage(IMPL, IMPLEMENTATION_SLOT))).toBe(ethers.ZeroHash);
        expect(await stepUntil(provider.getStorage(PROXY, 1))).toBe(ethers.ZeroHash);
        expect(node.strays).toEqual([]);
        // A bad value is a harness mistake, refused at once by name.
        expect(() => {
            node.setStorage(PROXY, 1, '0x' + '00'.repeat(33));
        }).toThrow(/at most 32 bytes/);
        expect(() => {
            node.setStorage(PROXY, -1, '0x01');
        }).toThrow(/slot must be/);
    });

    it('HARNESS-SELFTEST storage: failNext and hold narrow eth_getStorageAt by its address', async () => {
        const { node, provider } = bareNode();
        node.setStorage(PROXY, IMPLEMENTATION_SLOT, ethers.zeroPadValue(IMPL, 32));
        const fault = node.failNext('eth_getStorageAt', { to: PROXY });
        // Another address is not taken by the fault.
        expect(await stepUntil(provider.getStorage(IMPL, IMPLEMENTATION_SLOT))).toBe(ethers.ZeroHash);
        expect(fault.fired).toBe(0);
        await expect(stepUntil(provider.getStorage(PROXY, IMPLEMENTATION_SLOT))).rejects.toThrow(/injected fault on eth_getStorageAt/);
        expect(fault.fired).toBe(1);
        const hold = node.hold('eth_getStorageAt', { to: PROXY });
        const pending = provider.getStorage(PROXY, IMPLEMENTATION_SLOT);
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
        expect(await stepUntil(pending)).toBe(ethers.zeroPadValue(IMPL, 32).toLowerCase());
        expect(hold.heldCount).toBe(1);
    });
});
