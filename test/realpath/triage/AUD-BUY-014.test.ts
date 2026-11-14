// test/realpath/triage/AUD-BUY-014.test.ts
// Phase 24 plan 24-03 Task 4 (R3, AC-16; card OD-30 / D-14): AUD-BUY-014, the mutable-token
// bytecode scan cannot see an upgradeable proxy's implementation, and matches selectors as raw
// substrings anywhere in the bytecode.
//
// The site (re-read at HEAD): src/utils/honeypot/bytecodeScan.ts isMutableTokenForChain reads
// getCode(token) only, lowercases it and flags the token when codeLower.includes(<selector>) for
// any of its 19 setter selectors. It is the 7th gate of the V2 safety bank (src/bot.ts
// handleNewPairForChain, the Promise.all around isMutableTokenForChain) and of the V3 bank; a
// mutable result skips the snipe ("Safety checks failed, skipping").
//
// Both claims are RPC-visible facts the fake node serves byte for byte (24-03 reachability rule):
// the token's code (eth_getCode) and the EIP-1967 implementation slot (eth_getStorageAt, the
// self-tested setStorage capability added before this triage). No fork is needed.
//
// Proof on the real path, one claim per test, each through a real ETH V2 launch, the real
// listener and the real safety bank:
//   - proxy-implementation-not-scanned: the token's own code is an EIP-1967 proxy (the minimal
//     delegate below: it loads the implementation from the EIP-1967 slot and DELEGATECALLs it,
//     with no function selector of its own); the slot holds the implementation's address, and the
//     implementation's dispatcher has setTax(uint256) (0x2e5bb6ff), a listed mutable setter.
//     Correct: the gate reads the implementation and the snipe is refused. Today: the scan sees
//     only the proxy's code and the bot buys.
//   - selector-substring-false-match: the token is the scenario's plain ERC-20 dispatcher plus one
//     PUSH32 constant (a 32-byte value, as a hashed role or typehash constant is stored) whose
//     bytes happen to contain 0xf9f92be4 (blacklist(address)); no dispatcher entry has it.
//     Correct: not flagged, the snipe goes ahead. Today: flagged, the snipe is skipped.
// Each outcome is read after a bounded window of 20 s of fake time from the launch (a passing bank
// submits its buy within milliseconds); a buy that was sent is then landed and armed so nothing is
// left in flight.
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
/**
 * A minimal EIP-1967 proxy runtime: CALLDATACOPY the call, SLOAD the implementation slot,
 * DELEGATECALL it with all gas, copy the return data, REVERT or RETURN it (jump target 0x38).
 */
const PROXY_RUNTIME = `0x363d3d373d3d363d7f${IMPLEMENTATION_SLOT.slice(2)}545af43d6000803e6038573d6000fd5b3d6000f3`;
/** The scenario's plain ERC-20 dispatcher prefix and its implemented selectors (test/realpath/harness/world.ts). */
const DISPATCHER_PREFIX = '0x608060405234801561001057600080fd5b50600436106100a95760003560e01c';
const ERC20_SELECTORS = ['06fdde03', '95d89b41', '313ce567', '18160ddd', '70a08231', 'a9059cbb', '095ea7b3', 'dd62ed3e', '23b872dd'];
const SET_TAX = '2e5bb6ff';
const BLACKLIST = 'f9f92be4';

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

describe('AUD-BUY-014: the mutable-token bytecode scan', () => {
    it('proxy-implementation-not-scanned: an EIP-1967 proxy token whose implementation has a listed setter passes the gate and is bought', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const impl = labelAddress('AUD-BUY-014.implementation');
        const implCode = dispatcher([...ERC20_SELECTORS, SET_TAX]);
        sc.node.setCode(sc.token, PROXY_RUNTIME);
        sc.node.setStorage(sc.token, IMPLEMENTATION_SLOT, ethers.zeroPadValue(impl, 32));
        sc.node.setCode(impl, implCode);
        // The setup's facts, under the scan's own table: the proxy's code holds no listed selector,
        // the implementation's holds setTax.
        const { MUTABLE_SELECTORS } = await import('../../../src/utils/honeypot/bytecodeScan');
        expect(MUTABLE_SELECTORS.filter((s) => PROXY_RUNTIME.toLowerCase().includes(s))).toEqual([]);
        expect(MUTABLE_SELECTORS.filter((s) => implCode.includes(s))).toEqual([SET_TAX]);
        const r = await launchAndWatch(sc);

        knownBug(ctx, 'AUD-BUY-014', {
            claim: 'proxy-implementation-not-scanned',
            correct: { proxyWithMutableImplementationBought: false },
            observed: { proxyWithMutableImplementationBought: true },
            actual: { proxyWithMutableImplementationBought: r.bought },
            expectedPlain: 'A token that is an upgradeable proxy is judged by its implementation: an implementation with a tax, blacklist or pause setter is refused like any other mutable token.',
            actualPlain: 'The token was an EIP-1967 proxy whose implementation has setTax; the scan read only the proxy code, found no setter and the bot bought the token.',
        });
        // Bug detail, after the marker: the bank passed and nothing read the implementation slot.
        expect(r.skippedChecks).toBeUndefined();
        expect(sc.node.callLog.filter((c) => c.method === 'eth_getStorageAt')).toEqual([]);
    });

    it('selector-substring-false-match: a plain token whose only copy of a listed selector is inside a PUSH32 constant is flagged mutable and skipped', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        // A 32-byte constant pushed by PUSH32 (0x7f), discarded by POP (0x50): data, not a dispatcher entry.
        const constant = `00112233${BLACKLIST}445566778899aabbccddeeff00112233445566778899aabb`;
        expect(constant).toHaveLength(64);
        const code = dispatcher(ERC20_SELECTORS) + `7f${constant}50`;
        sc.node.setCode(sc.token, code);
        const { MUTABLE_SELECTORS } = await import('../../../src/utils/honeypot/bytecodeScan');
        // The setup's facts: no dispatcher entry (PUSH4 <selector> EQ) has a listed selector.
        expect(MUTABLE_SELECTORS.filter((s) => code.includes(`63${s}14`))).toEqual([]);
        expect(MUTABLE_SELECTORS.filter((s) => code.includes(s))).toEqual([BLACKLIST]);
        const r = await launchAndWatch(sc);

        knownBug(ctx, 'AUD-BUY-014', {
            claim: 'selector-substring-false-match',
            correct: { cleanTokenBought: true },
            observed: { cleanTokenBought: false },
            actual: { cleanTokenBought: r.bought },
            expectedPlain: 'A token is flagged mutable only for a setter its dispatcher really has; four bytes that happen to appear inside a constant or metadata do not make it mutable.',
            actualPlain: 'The token had no setter; four bytes of a PUSH32 constant equal blacklist(address)\'s selector, the substring scan flagged it mutable and the snipe was skipped.',
        });
        // Bug detail, after the marker: the bank's own report.
        expect(r.skippedChecks).toEqual(expect.objectContaining({ mutable: true, mutableHits: [BLACKLIST] }));
    });
});
