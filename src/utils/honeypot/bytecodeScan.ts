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
import type { ChainContext } from '../../chainRegistry';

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

/** EIP-1967: bytes32(uint256(keccak256('eip1967.proxy.implementation')) - 1), the implementation slot of an upgradeable proxy. */
export const EIP1967_IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';

/** EIP-1967: bytes32(uint256(keccak256('eip1967.proxy.admin')) - 1), the upgrade admin of a transparent proxy. */
export const EIP1967_ADMIN_SLOT = '0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103';

/** EIP-1967: bytes32(uint256(keccak256('eip1967.proxy.beacon')) - 1), the beacon of a beacon proxy. */
export const EIP1967_BEACON_SLOT = '0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50';

/** UUPS upgrade entry points (no 0x, lowercase): upgradeTo(address), upgradeToAndCall(address,bytes). */
export const UUPS_UPGRADE_SELECTORS: readonly string[] = ['3659cfe6', '4f1ef286'] as const;

/** implementation() on an EIP-1967 beacon. */
const BEACON_IMPLEMENTATION_CALL = '0x5c60da1b';

/** EIP-1167 minimal proxy runtime around its 20-byte implementation: the standard form and the PUSH0 form (ERC-7511). */
const EIP1167_FORMS: ReadonlyArray<{ prefix: string; suffix: string }> = [
    { prefix: '363d3d373d3d3d363d73', suffix: '5af43d82803e903d91602b57fd5bf3' },
    { prefix: '365f5f375f5f365f73', suffix: '5af43d5f5f3e5f3d91602a57fd5bf3' },
];

/** `code` as lowercase hex with no 0x. */
function bareHex(code: string): string {
    const lower = code.toLowerCase();
    return lower.startsWith('0x') ? lower.slice(2) : lower;
}

/**
 * The implementation an EIP-1167 minimal proxy delegates to (lowercase 0x address), or null when
 * `code` is not exactly one of the EIP1167_FORMS.
 */
export function eip1167Implementation(code: string): string | null {
    const hex = bareHex(code);
    for (const { prefix, suffix } of EIP1167_FORMS) {
        if (hex.length === prefix.length + 40 + suffix.length && hex.startsWith(prefix) && hex.endsWith(suffix)) {
            return `0x${hex.slice(prefix.length, prefix.length + 40)}`;
        }
    }
    return null;
}

/** Opcodes after which the next byte is reached only by a jump: STOP, JUMP, RETURN, REVERT, INVALID, SELFDESTRUCT. */
const TERMINATORS = new Set([0x00, 0x56, 0xf3, 0xfd, 0xfe, 0xff]);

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

/** A value on the abstract stack of delegatesOnlyToImplementationSlot: a known word, sload(EIP-1967 implementation slot), or anything else. */
type AbstractWord = { k: 'const'; v: bigint } | { k: 'impl' } | { k: 'unknown' };

const WORD_MOD = 1n << 256n;
const ADDRESS_MASK = (1n << 160n) - 1n;
const IMPLEMENTATION_SLOT_WORD = BigInt(EIP1967_IMPLEMENTATION_SLOT);
/** Abstract steps one proof may take; a code that needs more is not proven (fail closed). */
const PROOF_STEP_BUDGET = 200_000;
const UNKNOWN: AbstractWord = { k: 'unknown' };

/**
 * Stack effect [pops, pushes] of every opcode the proof models with an unknown result (the others are
 * modelled one by one below). An opcode in neither set is not proven: the proof fails closed.
 */
const PLAIN_EFFECTS: ReadonlyMap<number, readonly [number, number]> = new Map<number, readonly [number, number]>([
    [0x05, [2, 1]],
    [0x07, [2, 1]],
    [0x08, [3, 1]],
    [0x09, [3, 1]],
    [0x0b, [2, 1]],
    [0x12, [2, 1]],
    [0x13, [2, 1]],
    [0x1a, [2, 1]],
    [0x1d, [2, 1]],
    [0x20, [2, 1]],
    [0x30, [0, 1]],
    [0x31, [1, 1]],
    [0x32, [0, 1]],
    [0x33, [0, 1]],
    [0x34, [0, 1]],
    [0x35, [1, 1]],
    [0x36, [0, 1]],
    [0x37, [3, 0]],
    [0x38, [0, 1]],
    [0x39, [3, 0]],
    [0x3a, [0, 1]],
    [0x3b, [1, 1]],
    [0x3c, [4, 0]],
    [0x3d, [0, 1]],
    [0x3e, [3, 0]],
    [0x3f, [1, 1]],
    [0x40, [1, 1]],
    [0x41, [0, 1]],
    [0x42, [0, 1]],
    [0x43, [0, 1]],
    [0x44, [0, 1]],
    [0x45, [0, 1]],
    [0x46, [0, 1]],
    [0x47, [0, 1]],
    [0x48, [0, 1]],
    [0x49, [1, 1]],
    [0x4a, [0, 1]],
    [0x50, [1, 0]],
    [0x51, [1, 1]],
    [0x52, [2, 0]],
    [0x53, [2, 0]],
    [0x55, [2, 0]],
    [0x58, [0, 1]],
    [0x59, [0, 1]],
    [0x5a, [0, 1]],
    [0x5b, [0, 0]],
    [0x5c, [1, 1]],
    [0x5d, [2, 0]],
    [0x5e, [3, 0]],
    [0xa0, [2, 0]],
    [0xa1, [3, 0]],
    [0xa2, [4, 0]],
    [0xa3, [5, 0]],
    [0xa4, [6, 0]],
    [0xf0, [3, 1]],
    [0xf1, [7, 1]],
    [0xf5, [4, 1]],
    [0xfa, [6, 1]],
]);

/** Opcodes that end the path: STOP, RETURN, REVERT, INVALID, SELFDESTRUCT. */
const HALTS = new Set([0x00, 0xf3, 0xfd, 0xfe, 0xff]);

/** The valid jump destinations of `hex` (JUMPDEST opcodes outside PUSH data), by byte offset. */
function jumpDestinations(hex: string): Set<number> {
    const out = new Set<number>();
    for (let i = 0; i + 2 <= hex.length;) {
        const op = parseInt(hex.slice(i, i + 2), 16);
        if (Number.isNaN(op)) break;
        if (op === 0x5b) out.add(i / 2);
        i += op >= 0x60 && op <= 0x7f ? 2 + (op - 0x5f) * 2 : 2;
    }
    return out;
}

/** base ** exponent mod 2^256 (EXP), by square and multiply. */
function modPow(base: bigint, exponent: bigint): bigint {
    let result = 1n;
    let b = base % WORD_MOD;
    for (let e = exponent; e > 0n; e >>= 1n) {
        if (e & 1n) result = (result * b) % WORD_MOD;
        b = (b * b) % WORD_MOD;
    }
    return result;
}

/** Fold a two-operand arithmetic or bitwise opcode over known words (top of stack first). */
function foldBinary(op: number, a: bigint, b: bigint): bigint | null {
    switch (op) {
        case 0x01:
            return (a + b) % WORD_MOD;
        case 0x02:
            return (a * b) % WORD_MOD;
        case 0x03:
            return (((a - b) % WORD_MOD) + WORD_MOD) % WORD_MOD;
        case 0x04:
            return b === 0n ? 0n : a / b;
        case 0x06:
            return b === 0n ? 0n : a % b;
        case 0x0a:
            return modPow(a, b);
        case 0x10:
            return a < b ? 1n : 0n;
        case 0x11:
            return a > b ? 1n : 0n;
        case 0x14:
            return a === b ? 1n : 0n;
        case 0x16:
            return a & b;
        case 0x17:
            return a | b;
        case 0x18:
            return a ^ b;
        case 0x1b:
            return a >= 256n ? 0n : (b << a) % WORD_MOD; // SHL: shift (top), value
        case 0x1c:
            return a >= 256n ? 0n : b >> a; // SHR: shift (top), value
        default:
            return null;
    }
}

/**
 * Whether every DELEGATECALL `code` can execute targets the address stored in its own EIP-1967
 * implementation slot, and no CALLCODE can execute (plan 24-31, AUD-BUY-059; 24-REVIEW.md CR-19). This
 * is what makes the slot's address the code the token really runs: the minimal EIP-1967 stub
 * (`363d3d373d3d363d7f<slot>545af43d6000803e6038573d6000fd5b3d6000f3`) and OpenZeppelin's
 * ERC1967Proxy runtime load the slot and delegate to it, and nothing else. A token that keeps a clean
 * decoy in the slot while it delegates to some other address is not proven.
 *
 * The proof runs the code abstractly from offset 0, every path: a stack word is a known value (PUSH and
 * folded arithmetic), the result of SLOAD of the implementation slot (kept through an AND with a mask
 * whose low 160 bits are all set, a SHR by 0, a DIV or MUL by 1), or unknown. JUMP and JUMPI need a
 * known target (else not proven); JUMPI takes both ways; a jump to a non-JUMPDEST, a stack underflow or
 * overflow, and the halting opcodes end the path, as they end execution. A DELEGATECALL whose address
 * operand is not the slot's value, any CALLCODE, an opcode the proof does not model, or more than
 * PROOF_STEP_BUDGET steps: not proven (false). Over-approximating the reachable paths can only fail
 * the proof, never pass one that should fail.
 */
export function delegatesOnlyToImplementationSlot(code: string): boolean {
    const hex = bareHex(code);
    const size = hex.length / 2;
    const dests = jumpDestinations(hex);
    const seen = new Set<string>();
    const work: Array<{ pc: number; stack: AbstractWord[] }> = [{ pc: 0, stack: [] }];
    const key = (pc: number, stack: AbstractWord[]): string =>
        `${pc}:${stack.map((w) => (w.k === 'const' ? w.v.toString(16) : w.k === 'impl' ? 'i' : 'u')).join(',')}`;
    let steps = 0;
    const isImpl = (w: AbstractWord): boolean => w.k === 'impl';
    while (work.length > 0) {
        const state = work.pop()!;
        let { pc } = state;
        const stack = state.stack;
        for (;;) {
            if (++steps > PROOF_STEP_BUDGET) return false;
            if (pc >= size) break; // running off the end is STOP
            const op = parseInt(hex.slice(pc * 2, pc * 2 + 2), 16);
            if (Number.isNaN(op)) return false;
            if (op === 0x5b) {
                // A join point: each (offset, stack) is explored once.
                const k = key(pc, stack);
                if (seen.has(k)) break;
                seen.add(k);
                pc += 1;
                continue;
            }
            if (HALTS.has(op)) break;
            if (op >= 0x5f && op <= 0x7f) {
                const n = op === 0x5f ? 0 : op - 0x5f;
                const data = hex.slice(pc * 2 + 2, pc * 2 + 2 + n * 2).padEnd(n * 2, '0');
                if (stack.length >= 1024) break;
                stack.push({ k: 'const', v: n === 0 ? 0n : BigInt(`0x${data}`) });
                pc += 1 + n;
                continue;
            }
            if (op >= 0x80 && op <= 0x8f) {
                const d = op - 0x7f;
                if (stack.length < d || stack.length >= 1024) break;
                stack.push(stack[stack.length - d]);
                pc += 1;
                continue;
            }
            if (op >= 0x90 && op <= 0x9f) {
                const d = op - 0x8f;
                if (stack.length < d + 1) break;
                const top = stack.length - 1;
                [stack[top], stack[top - d]] = [stack[top - d], stack[top]];
                pc += 1;
                continue;
            }
            if (op === 0xf2) return false; // CALLCODE: foreign code on the token's storage, never the proxy's own delegation
            if (op === 0xf4) {
                if (stack.length < 6) break;
                const args = stack.splice(stack.length - 6, 6).reverse(); // gas, address, argsOffset, argsSize, retOffset, retSize
                if (!isImpl(args[1])) return false;
                stack.push(UNKNOWN);
                pc += 1;
                continue;
            }
            if (op === 0x56 || op === 0x57) {
                const need = op === 0x56 ? 1 : 2;
                if (stack.length < need) break;
                const target = stack.pop()!;
                if (op === 0x57) stack.pop();
                if (target.k !== 'const') return false; // a computed jump the proof cannot follow
                const to = target.v;
                if (op === 0x57) {
                    // The fall-through way continues here; the taken way is queued.
                    if (to < BigInt(size) && dests.has(Number(to))) work.push({ pc: Number(to), stack: [...stack] });
                    pc += 1;
                    continue;
                }
                if (!(to < BigInt(size) && dests.has(Number(to)))) break; // an invalid jump ends execution
                pc = Number(to);
                continue;
            }
            if (op === 0x54) {
                if (stack.length < 1) break;
                const slot = stack.pop()!;
                stack.push(slot.k === 'const' && slot.v === IMPLEMENTATION_SLOT_WORD ? { k: 'impl' } : UNKNOWN);
                pc += 1;
                continue;
            }
            if (op === 0x15 || op === 0x19) {
                if (stack.length < 1) break;
                const a = stack.pop()!;
                if (a.k === 'const') stack.push({ k: 'const', v: op === 0x15 ? (a.v === 0n ? 1n : 0n) : (WORD_MOD - 1n) ^ a.v });
                else stack.push(UNKNOWN);
                pc += 1;
                continue;
            }
            if (
                (op >= 0x01 && op <= 0x04) ||
                op === 0x06 ||
                op === 0x0a ||
                op === 0x10 ||
                op === 0x11 ||
                op === 0x14 ||
                (op >= 0x16 && op <= 0x18) ||
                op === 0x1b ||
                op === 0x1c
            ) {
                if (stack.length < 2) break;
                const a = stack.pop()!;
                const b = stack.pop()!;
                let out: AbstractWord = UNKNOWN;
                if (a.k === 'const' && b.k === 'const') {
                    const v = foldBinary(op, a.v, b.v);
                    if (v !== null) out = { k: 'const', v };
                } else if (op === 0x16) {
                    // AND with a mask that keeps the low 160 bits keeps the address.
                    const [w, m] = isImpl(a) ? [a, b] : [b, a];
                    if (isImpl(w) && m.k === 'const' && (m.v & ADDRESS_MASK) === ADDRESS_MASK) out = w;
                } else if (op === 0x1c && a.k === 'const' && a.v === 0n && isImpl(b)) {
                    out = b; // SHR by 0
                } else if (op === 0x04 && isImpl(a) && b.k === 'const' && b.v === 1n) {
                    out = a; // DIV by 1
                } else if (op === 0x02 && ((isImpl(a) && b.k === 'const' && b.v === 1n) || (isImpl(b) && a.k === 'const' && a.v === 1n))) {
                    out = isImpl(a) ? a : b; // MUL by 1
                }
                stack.push(out);
                pc += 1;
                continue;
            }
            const effect = PLAIN_EFFECTS.get(op);
            if (effect === undefined) return false; // an opcode the proof does not model
            const [pops, pushes] = effect;
            if (stack.length < pops) break;
            stack.length -= pops;
            if (stack.length + pushes > 1024) break;
            for (let p = 0; p < pushes; p++) stack.push(UNKNOWN);
            pc += 1;
        }
    }
    return true;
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
 * 'proxy-upgradeable-uups', 'delegatecall-proxy-unscanned'), OR the single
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
 *     (delegatesOnlyToImplementationSlot; plan 24-31, AUD-BUY-059), when nothing else refused it.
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
            for (const sel of setterHits(implCode)) hits.add(sel);
            if (kind === 'eip1967') {
                const operands = push4Operands(implCode);
                if (UUPS_UPGRADE_SELECTORS.some((sel) => operands.has(sel))) markers.push('proxy-upgradeable-uups');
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
