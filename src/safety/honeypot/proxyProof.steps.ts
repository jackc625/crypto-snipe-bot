/** A value on the abstract stack of delegatesOnlyToImplementationSlot: a known word, sload(EIP-1967 implementation slot), or anything else. */
export type AbstractWord = { k: 'const'; v: bigint } | { k: 'impl' } | { k: 'unknown' };

export const WORD_MOD = 1n << 256n;
export const ADDRESS_MASK = (1n << 160n) - 1n;
export const UNKNOWN: AbstractWord = { k: 'unknown' };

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
export function foldBinary(op: number, a: bigint, b: bigint): bigint | null {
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

export function isImpl(w: AbstractWord): boolean {
    return w.k === 'impl';
}

export function isFoldedBinaryOp(op: number): boolean {
    return (
        (op >= 0x01 && op <= 0x04) ||
        op === 0x06 ||
        op === 0x0a ||
        op === 0x10 ||
        op === 0x11 ||
        op === 0x14 ||
        (op >= 0x16 && op <= 0x18) ||
        op === 0x1b ||
        op === 0x1c
    );
}

export function binaryWord(op: number, a: AbstractWord, b: AbstractWord): AbstractWord {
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
    return out;
}
