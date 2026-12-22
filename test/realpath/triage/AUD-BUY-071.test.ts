// test/realpath/triage/AUD-BUY-071.test.ts
// Phase 27 code review CR-01 (operator ruling D-50, card OD-86): AUD-BUY-071. The buy gate passes an EIP-7702 delegated
// account as an immutable token.
//
// The site: src/safety/honeypot/bytecodeScan.ts isMutableTokenForChain scans the bytes eth_getCode returns. For an
// ordinary account that set an EIP-7702 delegation those are 23 bytes, 0xef0100 and the delegate's address: no setter
// selector, no reachable DELEGATECALL, empty proxy slots. The delegate, whose code the account runs on its own storage,
// is never read, and the key holder can point the account at other code with one transaction after the buy (D-256:
// "refuse upgradeable proxies").
//
// Two claims, each through a real ETH V2 launch, the real listener and the real safety bank, as AUD-BUY-070 does. The
// fake node serves the code (eth_getCode):
//   - delegated-account-token-refused: the token's own code is the designator, and its delegate's dispatcher has the
//     listed setter setSellTax(uint256), which the gate refuses when the token carries that code itself.
//   - delegated-account-implementation-refused: the token is an EIP-1167 clone whose implementation is such an account.
// Correct: both refused with the one hit 'eip7702-delegated-account'. Before the behavior(27-findings) fix both are
// bought, so both cases fail on it. The exact form and the order of the hits are in test/unit/bytecodeScan.test.ts.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { labelAddress } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, type Scenario } from '../harness/world.ts';
import { listen, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

/** The scenario's plain ERC-20 dispatcher prefix and its implemented selectors (test/realpath/harness/world.ts). */
const DISPATCHER_PREFIX = '0x608060405234801561001057600080fd5b50600436106100a95760003560e01c';
const ERC20_SELECTORS = ['06fdde03', '95d89b41', '313ce567', '18160ddd', '70a08231', 'a9059cbb', '095ea7b3', 'dd62ed3e', '23b872dd'];
const SET_SELL_TAX = '8cd09d50';
const DELEGATE_CODE = DISPATCHER_PREFIX + [...ERC20_SELECTORS, SET_SELL_TAX].map((s) => `8063${s}14`).join('');
const HIT = 'eip7702-delegated-account';
const WINDOW_MS = 20_000;

/** EIP-7702: the code of an account delegated to `delegate`. */
const designator = (delegate: string): string => `0xef0100${delegate.slice(2).toLowerCase()}`;
/** The EIP-1167 minimal clone of `implementation`. */
const clone = (implementation: string): string => `0x363d3d373d3d3d363d73${implementation.slice(2).toLowerCase()}5af43d82803e903d91602b57fd5bf3`;

/** Launch, wait the bounded window, then land and arm any buy that was sent so nothing is left in flight. */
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

describe('AUD-BUY-071: the bytecode gate refuses an EIP-7702 delegated account (OD-86)', () => {
    it('delegated-account-token-refused: a token that is a delegated account is refused', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const delegate = labelAddress('AUD-BUY-071.delegate');
        sc.node.setCode(sc.token, designator(delegate));
        sc.node.setCode(delegate, DELEGATE_CODE);
        const r = await launchAndWatch(sc);

        expect({ delegatedTokenBought: r.bought }).toEqual({ delegatedTokenBought: false });
        expect(r.skippedChecks).toEqual(expect.objectContaining({ mutable: true, mutableHits: [HIT] }));
    });

    it('delegated-account-implementation-refused: a clone whose implementation is a delegated account is refused', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const delegate = labelAddress('AUD-BUY-071.delegate');
        const implementation = labelAddress('AUD-BUY-071.implementation');
        sc.node.setCode(sc.token, clone(implementation));
        sc.node.setCode(implementation, designator(delegate));
        sc.node.setCode(delegate, DELEGATE_CODE);
        const r = await launchAndWatch(sc);

        expect({ cloneOfDelegatedAccountBought: r.bought }).toEqual({ cloneOfDelegatedAccountBought: false });
        expect(r.skippedChecks).toEqual(expect.objectContaining({ mutable: true, mutableHits: [HIT] }));
    });
});
