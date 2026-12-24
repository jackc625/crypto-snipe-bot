// test/realpath/triage/AUD-BUY-059.test.ts
// Phase 24 plan 24-31 Task 9 (D-120, D-669): AUD-BUY-059 (24-REVIEW.md CR-19), card OD-30 / D-14, with
// operator rulings D-256 and D-569 (a token whose code can be swapped under the bot is refused).
//
// The finding: src/utils/honeypot/bytecodeScan.ts isMutableTokenForChain takes a non-zero EIP-1967
// implementation slot as the token's implementation and scans that address, but never checks that the
// token's own code delegates to it: the token's own DELEGATECALL is looked at only when no implementation
// resolves. A token that stores a clean, immutable "decoy" ERC-20 in the slot (admin slot zero) while its
// own code DELEGATECALLs a logic address kept in another slot, which its owner can change, passes the gate
// as immutable; the owner later points the logic slot at a sell-blocking contract.
//
// Claim (one, the reviewer's case), through a real ETH V2 launch, the real listener and the real safety
// bank, as AUD-BUY-046's test does. The fake node serves the token's code and storage (eth_getCode,
// eth_getStorageAt):
//   - decoy-implementation-slot-bought: the token's code is the scenario's plain ERC-20 dispatcher followed
//     by a reachable DELEGATECALL whose target is sload(1) (a logic slot, not the EIP-1967 one); the EIP-1967
//     implementation slot names a decoy whose code is the plain ERC-20 dispatcher; the admin and beacon
//     slots are empty. Correct: refused. Today: bought.
// Fixed by plan 24-31 Task 9 (D-14, D-256, D-569): hasDelegatecall counts a reachable CALLCODE too, and an
// EIP-1967 token whose own code has a reachable DELEGATECALL or CALLCODE that is not proven to target
// sload(EIP1967_IMPLEMENTATION_SLOT) (delegatesOnlyToImplementationSlot) is marked
// delegatecall-proxy-unscanned when nothing else refused it. The claim is a fixedBug call (correct unchanged).
// The outcome is read after a bounded window of 20 s of fake time from the launch; a buy that was sent is
// then landed and armed so nothing is left in flight.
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
/** The scenario's plain ERC-20 dispatcher prefix and its implemented selectors (test/realpath/harness/world.ts). */
const DISPATCHER_PREFIX = '0x608060405234801561001057600080fd5b50600436106100a95760003560e01c';
const ERC20_SELECTORS = ['06fdde03', '95d89b41', '313ce567', '18160ddd', '70a08231', 'a9059cbb', '095ea7b3', 'dd62ed3e', '23b872dd'];
/**
 * The token's own delegation: JUMPDEST, then DELEGATECALL(gas, sload(1), 0, calldatasize, 0, 0) with its
 * six arguments pushed in order (retSize, retOffset, argsSize, argsOffset, address, gas), then STOP. The
 * logic address lives in storage slot 1, which the owner can rewrite; the EIP-1967 slot is never read.
 */
const OWN_DELEGATION = '5b' + '6000' + '6000' + '36' + '6000' + '600154' + '5a' + 'f4' + '00';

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

describe('AUD-BUY-059: the bytecode gate trusts a decoy EIP-1967 implementation slot', () => {
    it('decoy-implementation-slot-bought: a token whose own code DELEGATECALLs a logic slot, with a clean decoy in the EIP-1967 slot, passes the gate and is bought', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const decoy = labelAddress('AUD-BUY-059.decoy-implementation');
        const logic = labelAddress('AUD-BUY-059.owner-logic');
        const tokenCode = dispatcher(ERC20_SELECTORS) + OWN_DELEGATION;
        const decoyCode = dispatcher(ERC20_SELECTORS);
        sc.node.setCode(sc.token, tokenCode);
        sc.node.setStorage(sc.token, IMPLEMENTATION_SLOT, ethers.zeroPadValue(decoy, 32));
        sc.node.setStorage(sc.token, ethers.zeroPadValue('0x01', 32), ethers.zeroPadValue(logic, 32));
        sc.node.setCode(decoy, decoyCode);
        // The setup's facts, under the scan's own table and walker: no listed setter in the token or the
        // decoy, the token's own code has a reachable DELEGATECALL, the decoy's has none, and the token's
        // code never names the EIP-1967 slot.
        const { MUTABLE_SELECTORS, UUPS_UPGRADE_SELECTORS, hasDelegatecall, push4Operands } = await import('../../../src/safety/honeypot/bytecodeScan.ts');
        const listed = [...MUTABLE_SELECTORS, ...UUPS_UPGRADE_SELECTORS];
        expect(listed.filter((s) => push4Operands(tokenCode).has(s) || push4Operands(decoyCode).has(s))).toEqual([]);
        expect(hasDelegatecall(tokenCode)).toBe(true);
        expect(hasDelegatecall(decoyCode)).toBe(false);
        expect(tokenCode.includes(IMPLEMENTATION_SLOT.slice(2))).toBe(false);
        const r = await launchAndWatch(sc);

        // closes-finding: AUD-BUY-059
        fixedBug(ctx, 'AUD-BUY-059', {
            claim: 'decoy-implementation-slot-bought',
            correct: { decoySlotTokenBought: false },
            actual: { decoySlotTokenBought: r.bought },
        });
        // Counterpart of the old detail pin (the bank passed): the bank refused on the token's own delegation alone.
        expect(r.skippedChecks).toEqual(expect.objectContaining({ mutable: true, mutableHits: ['delegatecall-proxy-unscanned'] }));
    });
});
