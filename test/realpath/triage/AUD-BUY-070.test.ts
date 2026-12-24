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
// Proven on today's code by two knownBug calls (bf349a6c). Card OD-85 (D-48, fix-now): each claim is now a plain
// assertion of the correct behavior, the buy refused with the hit 'proxy-upgradeable-slot-write' (D-256: fail closed
// when the proxy or its implementation can write the implementation slot by a path not proven safe), so these two
// cases fail until the behavior(27-findings) fix lands. A third, plain case is the false-refusal control: a proxy
// whose own code stores only at a known slot other than the implementation slot (its owner word) is still bought.
// Each outcome is read after a bounded window of 20 s of fake time from the launch; a buy that was sent is then
// landed and armed so nothing is left in flight.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { ethers } from 'ethers';
import { labelAddress } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, type Scenario } from '../harness/world.ts';
import { listen, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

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
/** The control's own function, setOwner(address), which writes only the owner word (slot 0). */
const SET_OWNER = ethers.id('setOwner(address)').slice(2, 10);
/** The hit the gate gives an EIP-1967 proxy that can write its implementation slot (OD-85). */
const SLOT_WRITE_HIT = 'proxy-upgradeable-slot-write';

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
 * A proxy's own code: the selector (calldata word 0 >> 224) equal to `selector` jumps to the write; anything else
 * runs the minimal stub (copy calldata, DELEGATECALL sload(slot), return or revert). The write reverts unless CALLER
 * equals sload(0) (the owner), then SSTOREs calldata word 1 at the key `pushKey` pushes and stops.
 */
function ownWriteProxy(selector: string, pushKey: string): string {
    return (
        '0x' +
        asm(
            push1(0),
            '35', // CALLDATALOAD
            push1(0xe0),
            '1c', // SHR
            `63${selector}`,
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
            '35', // CALLDATALOAD (the new value)
            pushKey,
            '55', // SSTORE
            '00', // STOP
            { label: 'deny' },
            push1(0),
            '80', // DUP1
            'fd', // REVERT
        )
    );
}

/** switchImplementation(address) stores the new implementation at the EIP-1967 slot (PUSH32 the slot). */
const OWN_UPGRADE_PROXY = ownWriteProxy(SWITCH_IMPLEMENTATION, `7f${SLOT}`);
/** The control: setOwner(address) stores only at slot 0, a known word other than the implementation slot. */
const OWNER_WRITE_PROXY = ownWriteProxy(SET_OWNER, push1(0));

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
        sc.node.mine({ include: [must(sc.node.submitted[0], 'sc.node.submitted[0]').hash] });
        await waitAntiRugArmed(sc);
    }
    return { bought, skippedChecks: skipped?.obj?.checks as Record<string, unknown> | undefined };
}

type ScanModule = typeof import('../../../src/safety/honeypot/bytecodeScan.ts');

/** The setup's facts under the scan's own tables and walker: no listed selector, and only the proxy code delegates. */
function expectUnlisted(scan: ScanModule, proxyCode: string, implCode: string): void {
    const listed = [...scan.MUTABLE_SELECTORS, ...scan.UUPS_UPGRADE_SELECTORS];
    expect(listed.filter((s) => scan.push4Operands(proxyCode).has(s) || scan.push4Operands(implCode).has(s))).toEqual([]);
    expect(listed.includes(SWITCH_IMPLEMENTATION) || listed.includes(MIGRATE_TO) || listed.includes(SET_OWNER)).toBe(false);
    expect(scan.hasDelegatecall(proxyCode)).toBe(true);
    expect(scan.hasDelegatecall(implCode)).toBe(false);
}

describe('AUD-BUY-070: the bytecode gate refuses an EIP-1967 proxy that can rewrite its slot through an unlisted function (OD-85)', () => {
    it('proxy-own-unlisted-upgrade-bought: a proxy whose own code stores a new address in the slot is refused', async () => {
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

        // Correct behavior (D-256): treated as upgradeable, the buy refused on the slot write alone.
        expect({ ownUpgradeProxyBought: r.bought }).toEqual({ ownUpgradeProxyBought: false });
        expect(r.skippedChecks).toEqual(expect.objectContaining({ mutable: true, mutableHits: [SLOT_WRITE_HIT] }));
    });

    it('implementation-unlisted-upgrade-bought: a proxy whose implementation stores a new address in the slot is refused', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const impl = labelAddress('AUD-BUY-070.migrate-implementation');
        const implCode = dispatcher([...ERC20_SELECTORS, MIGRATE_TO]) + MIGRATE_BODY;
        sc.node.setCode(sc.token, PROXY_RUNTIME);
        sc.node.setStorage(sc.token, IMPLEMENTATION_SLOT, ethers.zeroPadValue(impl, 32));
        sc.node.setCode(impl, implCode);
        const scan = await import('../../../src/safety/honeypot/bytecodeScan.ts');
        expectUnlisted(scan, PROXY_RUNTIME, implCode);
        const r = await launchAndWatch(sc);

        // Correct behavior (D-256): treated as upgradeable, the buy refused on the slot write alone.
        expect({ migrateImplementationBought: r.bought }).toEqual({ migrateImplementationBought: false });
        expect(r.skippedChecks).toEqual(expect.objectContaining({ mutable: true, mutableHits: [SLOT_WRITE_HIT] }));
    });

    // Plain control (passes before and after the fix): a write the proof can place off the slot is not a refusal.
    it('owner-write-proxy-bought: a proxy whose own code stores only at a known slot other than the implementation slot is bought', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const impl = labelAddress('AUD-BUY-070.owner-write-implementation');
        const implCode = dispatcher(ERC20_SELECTORS);
        sc.node.setCode(sc.token, OWNER_WRITE_PROXY);
        sc.node.setStorage(sc.token, IMPLEMENTATION_SLOT, ethers.zeroPadValue(impl, 32));
        sc.node.setCode(impl, implCode);
        const scan = await import('../../../src/safety/honeypot/bytecodeScan.ts');
        expectUnlisted(scan, OWNER_WRITE_PROXY, implCode);
        const r = await launchAndWatch(sc);

        expect(r.skippedChecks).toBeUndefined();
        expect(r.bought).toBe(true);
    });
});
