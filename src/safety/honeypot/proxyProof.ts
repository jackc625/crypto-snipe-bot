/** EIP-1967: bytes32(uint256(keccak256('eip1967.proxy.implementation')) - 1), the implementation slot of an upgradeable proxy. */
export const EIP1967_IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';

/** `code` as lowercase hex with no 0x. */
export function bareHex(code: string): string {
    const lower = code.toLowerCase();
    return lower.startsWith('0x') ? lower.slice(2) : lower;
}

/** Opcodes after which the next byte is reached only by a jump: STOP, JUMP, RETURN, REVERT, INVALID, SELFDESTRUCT. */
export const TERMINATORS = new Set([0x00, 0x56, 0xf3, 0xfd, 0xfe, 0xff]);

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
