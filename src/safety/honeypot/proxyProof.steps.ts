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
