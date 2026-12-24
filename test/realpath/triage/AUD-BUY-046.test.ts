// test/realpath/triage/AUD-BUY-046.test.ts
// Phase 24 plan 24-25 Task 5 (D-120): AUD-BUY-046 (24-REVIEW.md WR-01), with operator ruling D-256.
//
// The finding: src/utils/honeypot/bytecodeScan.ts isMutableTokenForChain (the mutable-token gate of the
// V2 and V3 safety banks) reads only the EIP-1967 implementation slot. A token whose code holds none of
// the listed setter selectors passes with isMutable false when:
//   - it is an EIP-1167 minimal proxy (a clone): the implementation address is a PUSH20 in its own code
//     and the slot is empty, so the implementation is never scanned;
//   - it is an EIP-1967 proxy whose current implementation is clean but whose upgrade admin is set: the
//     owner can upgrade it to a sell-blocking implementation after the buy (the "owner flips tax
//     mid-position" attack the gate exists for). D-256: such a proxy is mutable and the buy is refused.
//
// Both claims are RPC-visible facts the fake node serves (eth_getCode, eth_getStorageAt), each through a
// real ETH V2 launch, the real listener and the real safety bank, as AUD-BUY-014's test does:
//   - eip1167-clone-not-scanned: the token's code is the EIP-1167 runtime naming an implementation whose
//     dispatcher has setTax(uint256) (0x2e5bb6ff). Correct: the snipe is refused. Observed: bought.
//   - upgradeable-proxy-clean-implementation: the token is AUD-BUY-014's minimal EIP-1967 proxy, its
//     implementation is the scenario's plain ERC-20 dispatcher, and the EIP-1967 admin slot holds an
//     address. Correct (D-256): refused. Observed: bought.
// Fixed by plan 24-25 Task 5 (D-256): the gate decodes EIP-1167 clones and the beacon slot and scans the
// implementation, refuses an EIP-1967 proxy with an upgrade admin, a beacon proxy or a UUPS
// implementation, and fails closed (delegatecall-proxy-unscanned) on an unresolved DELEGATECALL. Both
// claims are fixedBug calls (correct unchanged).
// Each outcome is read after a bounded window of 20 s of fake time from the launch; a buy that was sent
// is then landed and armed so nothing is left in flight.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { ethers } from 'ethers';
import { labelAddress } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, type Scenario } from '../harness/world.ts';
import { listen, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

/** EIP-1967: bytes32(uint256(keccak256('eip1967.proxy.implementation')) - 1). */
const IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
/** EIP-1967: bytes32(uint256(keccak256('eip1967.proxy.admin')) - 1). */
const ADMIN_SLOT = '0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103';
/** AUD-BUY-014's minimal EIP-1967 proxy: SLOAD the implementation slot and DELEGATECALL it. */
const PROXY_RUNTIME = `0x363d3d373d3d363d7f${IMPLEMENTATION_SLOT.slice(2)}545af43d6000803e6038573d6000fd5b3d6000f3`;
/** EIP-1967: bytes32(uint256(keccak256('eip1967.proxy.beacon')) - 1). */
const BEACON_SLOT = '0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50';
/** UUPS upgradeTo(address) and upgradeToAndCall(address,bytes). */
const UPGRADE_TO = '3659cfe6';
const UPGRADE_TO_AND_CALL = '4f1ef286';
/** The EIP-1167 minimal proxy runtime around a 20-byte implementation address. */
function cloneRuntime(implementation: string): string {
    return `0x363d3d373d3d3d363d73${implementation.slice(2).toLowerCase()}5af43d82803e903d91602b57fd5bf3`;
}
/** The scenario's plain ERC-20 dispatcher prefix and its implemented selectors (test/realpath/harness/world.ts). */
const DISPATCHER_PREFIX = '0x608060405234801561001057600080fd5b50600436106100a95760003560e01c';
const ERC20_SELECTORS = ['06fdde03', '95d89b41', '313ce567', '18160ddd', '70a08231', 'a9059cbb', '095ea7b3', 'dd62ed3e', '23b872dd'];
const SET_TAX = '2e5bb6ff';

function dispatcher(selectors: string[]): string {
    return DISPATCHER_PREFIX + selectors.map((s) => `8063${s}14`).join('');
}

const WINDOW_MS = 20_000;

/** Launch, wait the bounded window, then land and arm any buy that was sent. */
async function launchAndWatch(sc: Scenario): Promise<{ bought: boolean; skippedChecks: Record<string, unknown> | undefined }> {
    await listen(sc);
    const fromLog = recordedLogs().length;
    await sc.fireNewPair();
    await stepFor(WINDOW_MS);
    const bought = sc.node.submitted.length > 0;
    const skipped = recordedLogs()
        .slice(fromLog)
        .find((l) => l.msg === 'Safety checks failed, skipping');
    if (bought) {
        sc.node.mine({ include: [must(sc.node.submitted[0], 'sc.node.submitted[0]').hash] });
        await waitAntiRugArmed(sc);
    }
    return { bought, skippedChecks: skipped?.obj?.checks as Record<string, unknown> | undefined };
}

describe('AUD-BUY-046: the bytecode gate reads only EIP-1967 implementations and passes upgradeable proxies', () => {
    it('eip1167-clone-not-scanned: an EIP-1167 clone whose implementation has a listed setter passes the gate and is bought', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const impl = labelAddress('AUD-BUY-046.clone-implementation');
        const implCode = dispatcher([...ERC20_SELECTORS, SET_TAX]);
        const clone = cloneRuntime(impl);
        sc.node.setCode(sc.token, clone);
        sc.node.setCode(impl, implCode);
        // The setup's facts, under the scan's own table: the clone's code holds no listed selector, the
        // implementation's holds setTax.
        const { MUTABLE_SELECTORS } = await import('../../../src/safety/honeypot/bytecodeScan.ts');
        expect(MUTABLE_SELECTORS.filter((s) => clone.includes(s))).toEqual([]);
        expect(MUTABLE_SELECTORS.filter((s) => implCode.includes(s))).toEqual([SET_TAX]);
        const r = await launchAndWatch(sc);

        // closes-finding: AUD-BUY-046
        fixedBug(ctx, 'AUD-BUY-046', {
            claim: 'eip1167-clone-not-scanned',
            correct: { cloneWithMutableImplementationBought: false },
            actual: { cloneWithMutableImplementationBought: r.bought },
        });
        // The bank refused on the implementation's setter.
        expect(r.skippedChecks).toEqual(expect.objectContaining({ mutable: true, mutableHits: [SET_TAX] }));
    });

    it('upgradeable-proxy-clean-implementation: an EIP-1967 proxy with an upgrade admin and a clean implementation is bought', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const impl = labelAddress('AUD-BUY-046.proxy-implementation');
        const admin = labelAddress('AUD-BUY-046.proxy-admin');
        const implCode = dispatcher(ERC20_SELECTORS);
        sc.node.setCode(sc.token, PROXY_RUNTIME);
        sc.node.setStorage(sc.token, IMPLEMENTATION_SLOT, ethers.zeroPadValue(impl, 32));
        sc.node.setStorage(sc.token, ADMIN_SLOT, ethers.zeroPadValue(admin, 32));
        sc.node.setCode(impl, implCode);
        // The setup's facts: neither the proxy nor its implementation holds a listed selector.
        const { MUTABLE_SELECTORS } = await import('../../../src/safety/honeypot/bytecodeScan.ts');
        expect(MUTABLE_SELECTORS.filter((s) => PROXY_RUNTIME.toLowerCase().includes(s) || implCode.includes(s))).toEqual([]);
        const r = await launchAndWatch(sc);

        // closes-finding: AUD-BUY-046
        fixedBug(ctx, 'AUD-BUY-046', {
            claim: 'upgradeable-proxy-clean-implementation',
            correct: { upgradeableProxyBought: false },
            actual: { upgradeableProxyBought: r.bought },
        });
        // The bank refused on the upgrade admin alone.
        expect(r.skippedChecks).toEqual(expect.objectContaining({ mutable: true, mutableHits: ['proxy-upgrade-admin'] }));
    });

    // Plain cases (no fixedBug claim): the other refusals of the same gate, each through the real V2 launch.
    it('beacon-proxy-refused: a beacon proxy whose beacon resolves to a clean implementation is refused', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const impl = labelAddress('AUD-BUY-046.beacon-implementation');
        const beacon = labelAddress('AUD-BUY-046.beacon');
        sc.node.setCode(sc.token, PROXY_RUNTIME);
        sc.node.setStorage(sc.token, BEACON_SLOT, ethers.zeroPadValue(beacon, 32));
        sc.node.setCode(impl, dispatcher(ERC20_SELECTORS));
        sc.node.setRead(beacon, 'implementation()', ethers.zeroPadValue(impl, 32));
        const r = await launchAndWatch(sc);

        expect(r.bought).toBe(false);
        expect(r.skippedChecks).toEqual(expect.objectContaining({ mutable: true, mutableHits: ['beacon-proxy'] }));
    });

    it.each([
        ['upgradeTo(address)', UPGRADE_TO],
        ['upgradeToAndCall(address,bytes)', UPGRADE_TO_AND_CALL],
    ])('uups-proxy-refused: an EIP-1967 proxy with an empty admin slot whose implementation has %s is refused', async (_name, selector) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const impl = labelAddress(`AUD-BUY-046.uups-implementation-${selector}`);
        sc.node.setCode(sc.token, PROXY_RUNTIME);
        sc.node.setStorage(sc.token, IMPLEMENTATION_SLOT, ethers.zeroPadValue(impl, 32));
        sc.node.setCode(impl, dispatcher([...ERC20_SELECTORS, selector]));
        // Setup fact: the admin slot is empty (nothing else marks the proxy) and no listed setter is present.
        const { MUTABLE_SELECTORS } = await import('../../../src/safety/honeypot/bytecodeScan.ts');
        expect(MUTABLE_SELECTORS.includes(selector)).toBe(false);
        const r = await launchAndWatch(sc);

        expect(r.bought).toBe(false);
        expect(r.skippedChecks).toEqual(expect.objectContaining({ mutable: true, mutableHits: ['proxy-upgradeable-uups'] }));
    });

    it('delegatecall-unresolved-refused: a token with a reachable DELEGATECALL and no resolvable implementation fails closed', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        // The minimal proxy's code, with every proxy slot left empty: its DELEGATECALL target cannot be resolved.
        sc.node.setCode(sc.token, PROXY_RUNTIME);
        const r = await launchAndWatch(sc);

        expect(r.bought).toBe(false);
        expect(r.skippedChecks).toEqual(expect.objectContaining({ mutable: true, mutableHits: ['delegatecall-proxy-unscanned'] }));
    });

    it('clean-token-control: the scenario ERC-20 with no proxy and no setter is not refused by the gate', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const r = await launchAndWatch(sc);

        expect(r.skippedChecks).toBeUndefined();
        expect(r.bought).toBe(true);
    });
});
