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
// Each outcome is read after a bounded window of 20 s of fake time from the launch; a buy that was sent
// is then landed and armed so nothing is left in flight.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { ethers } from 'ethers';
import { labelAddress } from '../harness/chain';
import { recordedLogs } from '../harness/capture';
import { knownBug } from '../harness/knownBug';
import { createScenario, stepFor, type Scenario } from '../harness/world';
import { listen, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position';

/** EIP-1967: bytes32(uint256(keccak256('eip1967.proxy.implementation')) - 1). */
const IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
/** EIP-1967: bytes32(uint256(keccak256('eip1967.proxy.admin')) - 1). */
const ADMIN_SLOT = '0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103';
/** AUD-BUY-014's minimal EIP-1967 proxy: SLOAD the implementation slot and DELEGATECALL it. */
const PROXY_RUNTIME = `0x363d3d373d3d363d7f${IMPLEMENTATION_SLOT.slice(2)}545af43d6000803e6038573d6000fd5b3d6000f3`;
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
        sc.node.mine({ include: [sc.node.submitted[0].hash] });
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
        const { MUTABLE_SELECTORS } = await import('../../../src/utils/honeypot/bytecodeScan');
        expect(MUTABLE_SELECTORS.filter((s) => clone.includes(s))).toEqual([]);
        expect(MUTABLE_SELECTORS.filter((s) => implCode.includes(s))).toEqual([SET_TAX]);
        const r = await launchAndWatch(sc);

        knownBug(ctx, 'AUD-BUY-046', {
            claim: 'eip1167-clone-not-scanned',
            correct: { cloneWithMutableImplementationBought: false },
            observed: { cloneWithMutableImplementationBought: true },
            actual: { cloneWithMutableImplementationBought: r.bought },
            expectedPlain: 'A minimal-proxy (EIP-1167) token whose implementation has a tax setter is refused.',
            actualPlain: 'The gate never reads the clone\'s implementation, and the bot buys it.',
        });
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
        const { MUTABLE_SELECTORS } = await import('../../../src/utils/honeypot/bytecodeScan');
        expect(MUTABLE_SELECTORS.filter((s) => PROXY_RUNTIME.toLowerCase().includes(s) || implCode.includes(s))).toEqual([]);
        const r = await launchAndWatch(sc);

        knownBug(ctx, 'AUD-BUY-046', {
            claim: 'upgradeable-proxy-clean-implementation',
            correct: { upgradeableProxyBought: false },
            observed: { upgradeableProxyBought: true },
            actual: { upgradeableProxyBought: r.bought },
            expectedPlain: 'A proxy token whose owner can still upgrade it (EIP-1967 admin set) is refused (D-256).',
            actualPlain: 'The gate scans only the current, clean implementation, and the bot buys it.',
        });
    });
});
