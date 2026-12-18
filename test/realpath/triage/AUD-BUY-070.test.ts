// test/realpath/triage/AUD-BUY-070.test.ts
// Phase 27 plan 27-34 (operator ruling D-48, 27-FINDINGS.md H4): AUD-BUY-070. An EIP-1967 proxy token that can rewrite
// its own implementation slot through an upgrade function whose selector is on neither list passes the buy gate.
//
// The site: src/safety/honeypot/bytecodeScan.ts isMutableTokenForChain refuses an EIP-1967 proxy only when its admin
// slot is set ('proxy-upgrade-admin'), it is a beacon proxy, its implementation has a listed setter or
// upgradeTo / upgradeToAndCall ('proxy-upgradeable-uups'), its implementation has a DELEGATECALL, or its own
// DELEGATECALL is not proven to target the slot (delegatesOnlyToImplementationSlot, which reads SSTORE as a plain
// effect). A proxy whose owner can store a new address in the implementation slot through a function with any other
// name passes, so the token can be bought and later switched to code that blocks selling (D-256: "refuse upgradeable
// proxies").
//
// Two claims, each through a real ETH V2 launch, the real listener and the real safety bank, as AUD-BUY-046 and
// AUD-BUY-059 do. The fake node serves the token's code and storage (eth_getCode, eth_getStorageAt); the admin and
// beacon slots are empty:
//   - proxy-own-unlisted-upgrade-bought: the token's own code delegates every call to sload(EIP-1967 slot), except
//     switchImplementation(address), which stores calldata word 1 in the slot when the caller is the owner (slot 0).
//     Its implementation is the scenario's plain ERC-20 dispatcher. Correct: refused. Today: bought.
//   - implementation-unlisted-upgrade-bought: the token is AUD-BUY-014's minimal EIP-1967 proxy, and its
//     implementation's dispatcher has migrateTo(address), whose body stores calldata word 1 in the EIP-1967 slot (a
//     UUPS implementation with a custom upgrade name). Correct: refused. Today: bought.
// Each outcome is read after a bounded window of 20 s of fake time from the launch; a buy that was sent is then
// landed and armed so nothing is left in flight.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { ethers } from 'ethers';
import { labelAddress } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { knownBug } from '../harness/knownBug.ts';
import { createScenario, stepFor, type Scenario } from '../harness/world.ts';
import { listen, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';

/** EIP-1967: bytes32(uint256(keccak256('eip1967.proxy.implementation')) - 1). */
const IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
const SLOT = IMPLEMENTATION_SLOT.slice(2);
/** AUD-BUY-014's minimal EIP-1967 proxy: SLOAD the implementation slot and DELEGATECALL it. */
const PROXY_RUNTIME = `0x363d3d373d3d363d7f${SLOT}545af43d6000803e6038573d6000fd5b3d6000f3`;
/** The scenario's plain ERC-20 dispatcher prefix and its implemented selectors (test/realpath/harness/world.ts). */
const DISPATCHER_PREFIX = '0x608060405234801561001057600080fd5b50600436106100a95760003560e01c';
const ERC20_SELECTORS = ['06fdde03', '95d89b41', '313ce567', '18160ddd', '70a08231', 'a9059cbb', '095ea7b3', 'dd62ed3e', '23b872dd'];
/** The two unlisted upgrade functions: switchImplementation(address) (the proxy's own) and migrateTo(address) (the implementation's). */
const SWITCH_IMPLEMENTATION = ethers.id('switchImplementation(address)').slice(2, 10);
const MIGRATE_TO = ethers.id('migrateTo(address)').slice(2, 10);

function dispatcher(selectors: string[]): string {
    return DISPATCHER_PREFIX + selectors.map((s) => `8063${s}14`).join('');
}

const push1 = (b: number): string => `60${b.toString(16).padStart(2, '0')}`;

/** A label (emits JUMPDEST) or a PUSH2 of a label's byte offset; anything else is raw opcode hex. */
type Part = string | { label: string } | { pushLabel: string };

/** Two-pass assembler, as the delegatesOnlyToImplementationSlot pins use. */
function asm(...parts: Part[]): string {
    const at = new Map<string, number>();
    let offset = 0;
    for (const p of parts) {
        if (typeof p === 'string') offset += p.length / 2;
        else if ('label' in p) at.set(p.label, offset++);
        else offset += 3;
    }
    return parts
        .map((p) => {
            if (typeof p === 'string') return p;
            if ('label' in p) return '5b';
            const o = at.get(p.pushLabel);
            if (o === undefined) throw new Error(`asm: no label ${p.pushLabel}`);
            return `61${o.toString(16).padStart(4, '0')}`;
        })
        .join('');
}

/**
 * The proxy's own code: the selector (calldata word 0 >> 224) equal to switchImplementation jumps to the upgrade;
 * anything else runs the minimal stub (copy calldata, DELEGATECALL sload(slot), return or revert). The upgrade
 * reverts unless CALLER equals sload(0) (the owner), then SSTOREs calldata word 1 at the EIP-1967 slot and stops.
 */
const OWN_UPGRADE_PROXY =
    '0x' +
    asm(
        push1(0),
        '35', // CALLDATALOAD
        push1(0xe0),
        '1c', // SHR
        `63${SWITCH_IMPLEMENTATION}`,
        '14', // EQ
        { pushLabel: 'upgrade' },
        '57', // JUMPI
        `363d3d373d3d363d7f${SLOT}545af43d6000803e`,
        { pushLabel: 'ok' },
        '57', // JUMPI
        '3d6000fd', // RETURNDATASIZE PUSH1 0 REVERT
        { label: 'ok' },
        '3d6000f3', // RETURNDATASIZE PUSH1 0 RETURN
        { label: 'upgrade' },
        push1(0),
        '54', // SLOAD (the owner)
        '33', // CALLER
        '14', // EQ
        '15', // ISZERO
        { pushLabel: 'deny' },
        '57', // JUMPI
        push1(4),
        '35', // CALLDATALOAD (the new implementation)
        `7f${SLOT}`, // PUSH32 the EIP-1967 slot
        '55', // SSTORE
        '00', // STOP
        { label: 'deny' },
        push1(0),
        '80', // DUP1
        'fd', // REVERT
    );

/** The implementation's migrateTo(address) body: JUMPDEST, SSTORE(EIP-1967 slot, calldata word 1), STOP. */
const MIGRATE_BODY = '5b' + push1(4) + '35' + `7f${SLOT}` + '55' + '00';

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

type ScanModule = typeof import('../../../src/safety/honeypot/bytecodeScan.ts');

/** The setup's facts under the scan's own tables and walker: no listed selector, and only the proxy code delegates. */
function expectUnlisted(scan: ScanModule, proxyCode: string, implCode: string): void {
    const listed = [...scan.MUTABLE_SELECTORS, ...scan.UUPS_UPGRADE_SELECTORS];
    expect(listed.filter((s) => scan.push4Operands(proxyCode).has(s) || scan.push4Operands(implCode).has(s))).toEqual([]);
    expect(listed.includes(SWITCH_IMPLEMENTATION) || listed.includes(MIGRATE_TO)).toBe(false);
    expect(scan.hasDelegatecall(proxyCode)).toBe(true);
    expect(scan.hasDelegatecall(implCode)).toBe(false);
}

describe('AUD-BUY-070: the bytecode gate passes an EIP-1967 proxy that can rewrite its slot through an unlisted function', () => {
    it('proxy-own-unlisted-upgrade-bought: a proxy whose own code stores a new address in the slot is bought', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const impl = labelAddress('AUD-BUY-070.own-upgrade-implementation');
        const implCode = dispatcher(ERC20_SELECTORS);
        sc.node.setCode(sc.token, OWN_UPGRADE_PROXY);
        sc.node.setStorage(sc.token, IMPLEMENTATION_SLOT, ethers.zeroPadValue(impl, 32));
        sc.node.setCode(impl, implCode);
        const scan = await import('../../../src/safety/honeypot/bytecodeScan.ts');
        expectUnlisted(scan, OWN_UPGRADE_PROXY, implCode);
        // The proxy's own delegation is proven to target the slot (so AUD-BUY-059's refusal does not apply).
        const { delegatesOnlyToImplementationSlot } = await import('../../../src/safety/honeypot/proxyProof.ts');
        expect(delegatesOnlyToImplementationSlot(OWN_UPGRADE_PROXY)).toBe(true);
        const r = await launchAndWatch(sc);

        knownBug(ctx, 'AUD-BUY-070', {
            claim: 'proxy-own-unlisted-upgrade-bought',
            correct: { ownUpgradeProxyBought: false },
            observed: { ownUpgradeProxyBought: true },
            actual: { ownUpgradeProxyBought: r.bought },
            expectedPlain:
                'An EIP-1967 proxy whose own code can store a new implementation address in its slot is treated as upgradeable (D-256) and the buy is refused',
            actualPlain: 'The proxy passes the bytecode gate because its upgrade function is on neither selector list, and the token is bought',
        });
    });

    it('implementation-unlisted-upgrade-bought: a proxy whose implementation stores a new address in the slot is bought', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const impl = labelAddress('AUD-BUY-070.migrate-implementation');
        const implCode = dispatcher([...ERC20_SELECTORS, MIGRATE_TO]) + MIGRATE_BODY;
        sc.node.setCode(sc.token, PROXY_RUNTIME);
        sc.node.setStorage(sc.token, IMPLEMENTATION_SLOT, ethers.zeroPadValue(impl, 32));
        sc.node.setCode(impl, implCode);
        const scan = await import('../../../src/safety/honeypot/bytecodeScan.ts');
        expectUnlisted(scan, PROXY_RUNTIME, implCode);
        const r = await launchAndWatch(sc);

        knownBug(ctx, 'AUD-BUY-070', {
            claim: 'implementation-unlisted-upgrade-bought',
            correct: { migrateImplementationBought: false },
            observed: { migrateImplementationBought: true },
            actual: { migrateImplementationBought: r.bought },
            expectedPlain:
                'An EIP-1967 proxy whose implementation can store a new address in the implementation slot is treated as upgradeable (D-256) and the buy is refused',
            actualPlain:
                'The proxy passes the bytecode gate because the implementation upgrade function is not named upgradeTo or upgradeToAndCall, and the token is bought',
        });
    });
});
