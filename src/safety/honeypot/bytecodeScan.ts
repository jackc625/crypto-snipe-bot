// src/utils/honeypot/bytecodeScan.ts
//
// HONEY-12: Bytecode selector-presence scan.
//
// Closes the "owner flips tax mid-position" attack vector that the buy->sell
// roundtrip cannot catch (CONTEXT.md D-BYTECODE). Reads `getCode(token)` and
// looks for 19 well-known 4-byte selectors of mutable-tax / blacklist / pause /
// max-wallet / fee-exclusion setters.
//
// Phase 24 plan 24-11 Task 13 (AUD-BUY-014, OD-30, D-14): two blind spots closed.
//   - Upgradeable proxies: an EIP-1967 proxy's own code has no setter (it
//     delegates every call), so the scan also reads the implementation slot
//     (EIP1967_IMPLEMENTATION_SLOT) and, when it is non-zero, scans the
//     implementation's code too; the hits are the union.
//   - False matches: a selector counts only as a PUSH4 operand (0x63 followed by
//     the 4 bytes), found by walking the opcodes so PUSH data is never read as
//     an opcode; four bytes that happen to occur inside a PUSH32 constant, or
//     anywhere else in the code, no longer flag a token. (Solidity and Vyper
//     dispatchers compare the calldata selector against PUSH4 operands.)
// It used to copy the anti-bot probe tokenSafety.ts isBlacklistedTokenForChain
// (deleted by plan 24-11, AUD-BUY-013) and substring-grep the code.
//
// Phase 24 plan 24-25 Task 5 (AUD-BUY-046, 24-REVIEW.md WR-01, operator ruling D-256): every proxy
// kind is resolved, and a proxy its owner can still upgrade is refused.
//   - Resolved implementations: the EIP-1967 implementation slot; else the EIP-1967 beacon slot, whose
//     beacon's implementation() is called; else an EIP-1167 minimal proxy (a clone), whose
//     implementation is the PUSH20 in its own code. The implementation's code is scanned too.
//   - Upgradeable = mutable (D-256): an EIP-1967 proxy with a non-zero admin slot
//     ('proxy-upgrade-admin'), a beacon proxy ('beacon-proxy'), and an EIP-1967 proxy whose
//     implementation has a UUPS upgrade entry point, upgradeTo(address) or
//     upgradeToAndCall(address,bytes) ('proxy-upgradeable-uups', the same owner upgrade with the
//     admin slot left empty).
//   - Fail closed: code that holds a DELEGATECALL (0xf4, as an opcode, outside PUSH data and the
//     trailing CBOR metadata) whose target could not be resolved, the token's own code with no proxy
//     resolved or an implementation's code, gives 'delegatecall-proxy-unscanned'.
//
// Phase 27 plan 27-34 (AUD-BUY-070, card OD-85, operator ruling D-48 under D-256): an EIP-1967 proxy whose
// owner can rewrite the implementation slot through an upgrade function of any other name is upgradeable
// too. When nothing else refused it, the proxy is refused ('proxy-upgradeable-slot-write') if its own code
// is not proven never to SSTORE at the slot (delegatesOnlyToImplementationSlot with refuseSlotWrites) or its
// implementation's code pushes the slot constant (a non-upgradeable implementation has no reason to name
// it). A slot computed at run time is not seen, the same limit as an unlisted setter name.
//
// Phase 27 code review CR-01 (AUD-BUY-071, card OD-86, operator ruling D-50 under D-256): an EIP-7702
// delegated account is refused ('eip7702-delegated-account'), as the token or as the implementation a proxy
// resolved to. Its code is only a 23-byte pointer to the code it runs, and its key holder can change that
// pointer with one transaction after the buy.
//
// FAIL-CLOSED contract (Phase 18 PATTERNS.md line 446 + RESEARCH.md §7
// lines 1026-1030): on a `getCode` or implementation-slot read throw the
// function returns `{ isMutable: true, hits: ['scan-failed'] }`, and a proxy
// whose implementation slot names an address with no code returns
// `{ isMutable: true, hits: ['proxy-implementation-empty'] }` — the deliberate
// D-UNKNOWN-POLICY application, "always fail-CLOSED" at every Phase 18 gate.
//
// Wire-up: 9th element of the parallel safety bank Promise.all at
// `src/bot.ts:229-238`; lands in plan 18-09.
//
// Selector table source-of-truth:
//   .planning/phases/18-honeypot-detection-rebuild/18-RESEARCH.md
//   §"Bytecode Selector Scan (HONEY-12) — Verified Selector Table"

import { AbiCoder } from 'ethers';
import type { ChainContext } from '../../chain/index.ts';
import { EIP1967_IMPLEMENTATION_SLOT, bareHex, TERMINATORS, delegatesOnlyToImplementationSlot } from './proxyProof.ts';
export { EIP1967_IMPLEMENTATION_SLOT } from './proxyProof.ts';

/**
 * 19 4-byte function selectors (without `0x` prefix, lowercase) for
 * mutable-tax / blacklist / pause / max-wallet / fee-exclusion setters.
 *
 * Order mirrors the table in 18-RESEARCH.md. DO NOT remove entries without
 * updating the test invariant in test/unit/bytecodeScan.test.ts that pins
 * `MUTABLE_SELECTORS.length === 19`.
 */
export const MUTABLE_SELECTORS: readonly string[] = [
    '2e5bb6ff', // setTax(uint256)
    '667f6526', // setTax(uint256,uint256)
    'dc1052e2', // setBuyTax(uint256)
    '8cd09d50', // setSellTax(uint256)
    '6081752b', // setBuyTax(uint8)
    '49abdc14', // setSellTax(uint8)
    '0b78f9c0', // setFees(uint256,uint256)
    '5d0044ca', // setMaxWallet(uint256)
    'ea1644d5', // setMaxWalletSize(uint256)
    'ec28438a', // setMaxTxAmount(uint256)
    '153b0d1e', // setBlacklist(address,bool)
    '4e054a67', // setBlacklist(address)
    'f9f92be4', // blacklist(address)
    'e57f14e1', // excludeFromFees(address)
    'c0246668', // excludeFromFees(address,bool)
    '1031e36e', // pauseTrading()
    '365ec5e5', // pauseTrading(bool)
    '8f70ccf7', // setTrading(bool)
    'c2e5ec04', // setTradingEnabled(bool)
] as const;

/** EIP-1967: bytes32(uint256(keccak256('eip1967.proxy.admin')) - 1), the upgrade admin of a transparent proxy. */
const EIP1967_ADMIN_SLOT = '0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103';

/** EIP-1967: bytes32(uint256(keccak256('eip1967.proxy.beacon')) - 1), the beacon of a beacon proxy. */
const EIP1967_BEACON_SLOT = '0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50';

/** UUPS upgrade entry points (no 0x, lowercase): upgradeTo(address), upgradeToAndCall(address,bytes). */
export const UUPS_UPGRADE_SELECTORS: readonly string[] = ['3659cfe6', '4f1ef286'] as const;

/** implementation() on an EIP-1967 beacon. */
const BEACON_IMPLEMENTATION_CALL = '0x5c60da1b';

/** EIP-1167 minimal proxy runtime around its 20-byte implementation: the standard form and the PUSH0 form (ERC-7511). */
const EIP1167_FORMS: ReadonlyArray<{ prefix: string; suffix: string }> = [
    { prefix: '363d3d373d3d3d363d73', suffix: '5af43d82803e903d91602b57fd5bf3' },
    { prefix: '365f5f375f5f365f73', suffix: '5af43d5f5f3e5f3d91602a57fd5bf3' },
];

/**
 * The implementation an EIP-1167 minimal proxy delegates to (lowercase 0x address), or null when
 * `code` is not exactly one of the EIP1167_FORMS.
 */
function eip1167Implementation(code: string): string | null {
    const hex = bareHex(code);
    for (const { prefix, suffix } of EIP1167_FORMS) {
        if (hex.length === prefix.length + 40 + suffix.length && hex.startsWith(prefix) && hex.endsWith(suffix)) {
            return `0x${hex.slice(prefix.length, prefix.length + 40)}`;
        }
    }
    return null;
}

/**
 * Whether `code` can execute DELEGATECALL (0xf4) or CALLCODE (0xf2), the two opcodes that run another
 * contract's code against the token's own storage (plan 24-31, AUD-BUY-059: CALLCODE counts too). The
 * opcodes are walked as push4Operands does (PUSH data is never an opcode), and an opcode counts only
 * where execution can reach it: after a terminator the bytes are dead until the next JUMPDEST (0x5b),
 * the only valid jump target, as the EVM's own jump-destination analysis walks. So the CBOR metadata
 * Solidity and Vyper append after an INVALID (its hash bytes are data) does not read as a delegation,
 * and no reachable one is missed.
 */
export function hasDelegatecall(code: string): boolean {
    const hex = bareHex(code);
    let reachable = true;
    let i = 0;
    while (i + 2 <= hex.length) {
        const op = parseInt(hex.slice(i, i + 2), 16);
        if (Number.isNaN(op)) break;
        if (op === 0x5b) reachable = true;
        else if (reachable && (op === 0xf4 || op === 0xf2)) return true;
        else if (TERMINATORS.has(op)) reachable = false;
        i += op >= 0x60 && op <= 0x7f ? 2 + (op - 0x5f) * 2 : 2;
    }
    return false;
}

/**
 * Whether `code` pushes the EIP-1967 implementation slot as a PUSH32 operand (OD-85, AUD-BUY-070), walking
 * the opcodes as push4Operands does. Every PUSH32 counts, reachable or not: naming the slot fails closed.
 */
function namesImplementationSlot(code: string): boolean {
    const hex = bareHex(code);
    const slot = bareHex(EIP1967_IMPLEMENTATION_SLOT);
    for (let i = 0; i + 2 <= hex.length;) {
        const op = parseInt(hex.slice(i, i + 2), 16);
        if (Number.isNaN(op)) break;
        if (op === 0x7f && hex.slice(i + 2, i + 66) === slot) return true;
        i += op >= 0x60 && op <= 0x7f ? 2 + (op - 0x5f) * 2 : 2;
    }
    return false;
}

/**
 * Whether `code` is an EIP-7702 delegation designator (OD-86, AUD-BUY-071): exactly 0xef0100 and the delegate's
 * 20 bytes, the code eth_getCode returns for an ordinary account that runs the delegate's code.
 */
function isDelegatedAccount(code: string): boolean {
    return /^ef0100[0-9a-f]{40}$/.test(bareHex(code));
}

/** The address in the low 20 bytes of a 32-byte storage word (lowercase 0x). */
function slotAddress(word: string): string {
    return `0x${word.slice(-40).toLowerCase()}`;
}

/**
 * Every PUSH4 operand of `code` (lowercase hex, no 0x), walking the opcodes: a
 * PUSH1..PUSH32 (0x60..0x7f) skips its 1..32 data bytes, so bytes inside PUSH data
 * are never read as an opcode. A truncated trailing PUSH4 is ignored.
 */
export function push4Operands(code: string): Set<string> {
    const lower = code.toLowerCase();
    const hex = lower.startsWith('0x') ? lower.slice(2) : lower;
    const out = new Set<string>();
    let i = 0;
    while (i + 2 <= hex.length) {
        const op = parseInt(hex.slice(i, i + 2), 16);
        if (Number.isNaN(op)) break;
        if (op >= 0x60 && op <= 0x7f) {
            const n = op - 0x5f;
            if (op === 0x63) {
                const operand = hex.slice(i + 2, i + 10);
                if (operand.length === 8) out.add(operand);
            }
            i += 2 + n * 2;
        } else {
            i += 2;
        }
    }
    return out;
}

/** The listed setter selectors `code`'s dispatcher has (PUSH4 operands), in MUTABLE_SELECTORS order. */
function setterHits(code: string): string[] {
    const operands = push4Operands(code);
    return MUTABLE_SELECTORS.filter((sel) => operands.has(sel));
}

/**
 * Result of a single bytecode mutability scan.
 *
 * `isMutable: true` means the parallel safety bank should BLOCK the buy.
 * `hits` lists the matched 4-byte selectors (lowercase, no `0x` prefix),
 * then any proxy marker ('proxy-upgrade-admin', 'beacon-proxy',
 * 'proxy-upgradeable-uups', 'delegatecall-proxy-unscanned',
 * 'proxy-upgradeable-slot-write', 'eip7702-delegated-account'), OR the single
 * fail-closed sentinel 'scan-failed' (a read threw) or
 * 'proxy-implementation-empty' (the resolved implementation has no code).
 */
export interface MutableScanResult {
    isMutable: boolean;
    hits: string[];
}

/** How the token's implementation was found (null: no proxy resolved). */
type ProxyKind = 'eip1967' | 'beacon' | 'eip1167';

/**
 * Chain-aware bytecode selector scan (HONEY-12).
 *
 * Reads `getCode(tokenAddress)`, resolves the implementation of a proxy token (the EIP-1967
 * implementation slot, else the EIP-1967 beacon slot and the beacon's implementation(), else an
 * EIP-1167 clone's own PUSH20; plan 24-25, AUD-BUY-046), and matches each of the 19
 * `MUTABLE_SELECTORS` against the PUSH4 operands of the token's code and of its implementation's
 * code (plan 24-11, AUD-BUY-014). `isMutable` is true iff a selector matched or a proxy marker was
 * set:
 *   - 'proxy-upgrade-admin': an EIP-1967 proxy whose admin slot is non-zero (D-256);
 *   - 'beacon-proxy': a beacon proxy, whose beacon owner can change the implementation (D-256);
 *   - 'proxy-upgradeable-uups': an EIP-1967 proxy whose implementation has upgradeTo(address) or
 *     upgradeToAndCall(address,bytes);
 *   - 'delegatecall-proxy-unscanned': a reachable DELEGATECALL or CALLCODE whose target was not
 *     resolved (the token's code when no proxy kind resolved, or the implementation's code), or an
 *     EIP-1967 token whose own code is not proven to delegate only to its slot's address
 *     (delegatesOnlyToImplementationSlot; plan 24-31, AUD-BUY-059), when nothing else refused it;
 *   - 'proxy-upgradeable-slot-write': an EIP-1967 proxy whose own code is not proven never to SSTORE at the
 *     implementation slot, or whose implementation pushes the slot constant (OD-85, AUD-BUY-070), when
 *     nothing else refused it;
 *   - 'eip7702-delegated-account': the token, or the implementation a proxy resolved to, is an EIP-7702
 *     delegated account (OD-86, AUD-BUY-071), when nothing else refused it.
 *
 * Fail-closed contract:
 *   - If `getCode`, a slot read or the beacon call throws, or the beacon's answer is not an
 *     address, returns `{ isMutable: true, hits: ['scan-failed'] }`.
 *   - If the resolved implementation has no code, returns
 *     `{ isMutable: true, hits: ['proxy-implementation-empty'] }`.
 *   - If `getCode` returns `'0x'` (EOA / not-deployed), returns
 *     `{ isMutable: false, hits: [] }` (no contract code -> cannot have
 *     a mutable setter; the buy is independently blocked upstream by
 *     `isKnownBadTokenForChain`).
 *
 * Case-safety: bytecode is lowercased before matching, so mixed-case RPC
 * responses (`'0X632E5BB6FF...'`) still match the lowercase selector table.
 */
export async function isMutableTokenForChain(ctx: ChainContext, tokenAddress: string): Promise<MutableScanResult> {
    try {
        const code = await ctx.httpProvider.getCode(tokenAddress);
        if (!code || code === '0x') {
            return { isMutable: false, hits: [] };
        }
        const hits = new Set(setterHits(code));
        const markers: string[] = [];
        let implementation: string | null = null;
        let kind: ProxyKind | null = null;
        let implementationNamesSlot = false;
        let delegatedAccount = isDelegatedAccount(code) ? tokenAddress : null;
        // EIP-1967: a non-zero implementation slot makes this a proxy; its implementation's
        // dispatcher is what the token really runs (plan 24-11, AUD-BUY-014).
        const slot = await ctx.httpProvider.getStorage(tokenAddress, EIP1967_IMPLEMENTATION_SLOT);
        if (BigInt(slot) !== 0n) {
            kind = 'eip1967';
            implementation = slotAddress(slot);
            // D-256: an upgrade admin can swap the implementation after the buy.
            const admin = await ctx.httpProvider.getStorage(tokenAddress, EIP1967_ADMIN_SLOT);
            if (BigInt(admin) !== 0n) markers.push('proxy-upgrade-admin');
        } else {
            const beaconSlot = await ctx.httpProvider.getStorage(tokenAddress, EIP1967_BEACON_SLOT);
            if (BigInt(beaconSlot) !== 0n) {
                kind = 'beacon';
                // D-256: the beacon's owner can swap the implementation of every proxy behind it.
                markers.push('beacon-proxy');
                const answer = await ctx.httpProvider.call({ to: slotAddress(beaconSlot), data: BEACON_IMPLEMENTATION_CALL });
                const [beaconImplementation] = AbiCoder.defaultAbiCoder().decode(['address'], answer);
                implementation = String(beaconImplementation).toLowerCase();
            } else {
                implementation = eip1167Implementation(code);
                if (implementation !== null) kind = 'eip1167';
            }
        }
        if (implementation === null) {
            if (hasDelegatecall(code)) markers.push('delegatecall-proxy-unscanned');
        } else {
            const implCode = await ctx.httpProvider.getCode(implementation);
            if (!implCode || implCode === '0x') {
                ctx.log.warn({ token: tokenAddress, implementation, proxy: kind, check: 'bytecodeScan' }, 'Proxy implementation has no code');
                return { isMutable: true, hits: ['proxy-implementation-empty'] };
            }
            if (isDelegatedAccount(implCode)) delegatedAccount ??= implementation;
            for (const sel of setterHits(implCode)) hits.add(sel);
            if (kind === 'eip1967') {
                const operands = push4Operands(implCode);
                if (UUPS_UPGRADE_SELECTORS.some((sel) => operands.has(sel))) markers.push('proxy-upgradeable-uups');
                implementationNamesSlot = namesImplementationSlot(implCode);
            }
            if (hasDelegatecall(implCode)) markers.push('delegatecall-proxy-unscanned');
            ctx.log.info({ token: tokenAddress, implementation, proxy: kind, check: 'bytecodeScan' }, 'Proxy: implementation scanned too');
        }
        // Plan 24-31, AUD-BUY-059 (24-REVIEW.md CR-19): any contract can write any word into the EIP-1967
        // slot, so the slot's address is the code the token runs only when the token's own delegation
        // targets that slot. A token whose own code can DELEGATECALL or CALLCODE elsewhere (an address the
        // owner can change) while a clean decoy sits in the slot fails closed. Added only when nothing
        // else refused the token, so every refusal that already had a reason keeps its exact hits.
        if (kind === 'eip1967' && hits.size === 0 && markers.length === 0 && hasDelegatecall(code) && !delegatesOnlyToImplementationSlot(code)) {
            markers.push('delegatecall-proxy-unscanned');
            ctx.log.warn(
                { token: tokenAddress, implementation, proxy: kind, check: 'bytecodeScan' },
                'EIP-1967 slot set, but the token code delegates to an address other than the slot',
            );
        }
        // OD-85, AUD-BUY-070 (D-256): the owner can rewrite the slot through a function of any name when the
        // token's own code may SSTORE at it or its implementation names it. Added only when nothing else
        // refused the token, so every earlier refusal keeps its exact hits.
        if (
            kind === 'eip1967' &&
            hits.size === 0 &&
            markers.length === 0 &&
            (implementationNamesSlot || (hasDelegatecall(code) && !delegatesOnlyToImplementationSlot(code, { refuseSlotWrites: true })))
        ) {
            markers.push('proxy-upgradeable-slot-write');
            ctx.log.warn({ token: tokenAddress, implementation, proxy: kind, check: 'bytecodeScan' }, 'EIP-1967 proxy can rewrite its implementation slot');
        }
        // OD-86, AUD-BUY-071 (D-256): the key holder of a delegated account can point it at other code at any time.
        // Added only when nothing else refused the token, so every earlier refusal keeps its exact hits.
        if (delegatedAccount !== null && hits.size === 0 && markers.length === 0) {
            markers.push('eip7702-delegated-account');
            ctx.log.warn(
                { token: tokenAddress, implementation, proxy: kind, account: delegatedAccount, check: 'bytecodeScan' },
                'EIP-7702 delegated account: its key holder can change the code the token runs',
            );
        }
        const ordered = MUTABLE_SELECTORS.filter((sel) => hits.has(sel));
        if (markers.length > 0) {
            ctx.log.warn(
                { token: tokenAddress, implementation, proxy: kind, markers, check: 'bytecodeScan' },
                'Upgradeable or unscanned proxy: treated as mutable',
            );
        }
        const all = [...ordered, ...markers];
        return { isMutable: all.length > 0, hits: all };
    } catch (e) {
        ctx.log.warn({ err: e, token: tokenAddress, check: 'bytecodeScan' }, 'Bytecode scan failed');
        // Fail-closed: treat unreachable RPC as "potentially mutable".
        return { isMutable: true, hits: ['scan-failed'] };
    }
}
