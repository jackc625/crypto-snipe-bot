// test/unit/infra/contractRead.test.ts
// Plan 28-08 Task 1 (OD-20, AC-9, D-03): CheckedInterface compares a contract's raw answer with what the
// declared type allows. Each case feeds raw answer bytes straight to decodeFunctionResult / parseError:
// no runner, no stand-in object.

import { describe, expect, it } from 'vitest';
import { AbiCoder, Interface, isError, toBeHex } from 'ethers';
import { CheckedInterface, ContractResultError } from '../../../src/infra/contractRead.ts';
import { ERC20_ABI, FACTORY_ABI, PAIR_ABI, V3_POOL_ABI, V3_QUOTER_V2_ABI, V3_SWAP_ROUTER_ABI } from '../../../src/infra/abis.ts';
import { HONEYPOT_CHECKER_ABI } from '../../../src/safety/honeypot/abi.ts';

/** One 32-byte ABI word (two's complement for a negative value), without 0x. */
function word(v: bigint): string {
    return toBeHex(BigInt.asUintN(256, v), 32).slice(2);
}

/** A raw answer made of whole words. */
function answer(...values: bigint[]): string {
    return '0x' + values.map(word).join('');
}

const MAX_UINT256 = (1n << 256n) - 1n;

/** What decodeFunctionResult throws, or null when it returns. */
function thrown(fn: () => unknown): unknown {
    try {
        fn();
        return null;
    } catch (e) {
        return e;
    }
}

/** The value a single-output function decodes to. */
function single(iface: Interface, fn: string, data: string): unknown {
    return iface.decodeFunctionResult(fn, data).toArray()[0];
}

/** The fragment of a function the ABI holds once (multicall is looked up by its full signature). */
function fragmentOf(iface: Interface, key: string) {
    const f = iface.getFunction(key);
    if (f === null) throw new Error(`no function ${key}`);
    return f;
}

/** A valid but non-standard encoding of one dynamic value: its offset 64 instead of 32, an empty word between. */
function shiftedOffset(type: string, value: unknown): string {
    const canonical = AbiCoder.defaultAbiCoder().encode([type], [value]).slice(2);
    return '0x' + word(64n) + word(0n) + canonical.slice(64);
}

const erc20 = new CheckedInterface(ERC20_ABI);
const plainErc20 = new Interface(ERC20_ABI);

describe('CheckedInterface: values the declared type allows', () => {
    it('uint8 0 and 255 are returned unchanged', () => {
        expect(single(erc20, 'decimals', answer(0n))).toBe(0n);
        expect(single(erc20, 'decimals', answer(255n))).toBe(255n);
    });

    it('uint256 max is returned unchanged', () => {
        expect(single(erc20, 'balanceOf', answer(MAX_UINT256))).toBe(MAX_UINT256);
    });

    it('a sign-extended int24 -100 passes', () => {
        const pool = new CheckedInterface(V3_POOL_ABI);
        const r = pool.decodeFunctionResult('slot0', answer(1n << 96n, -100n, 0n, 1n, 1n, 0n, 1n));
        expect(r.toArray()[1]).toBe(-100n);
    });

    it('one extra trailing word is accepted as today', () => {
        expect(single(erc20, 'decimals', answer(18n, 7n))).toBe(18n);
    });
});

describe('CheckedInterface: an answer outside the declared type is ContractResultError', () => {
    it('uint8 answer 274 (plain ethers returns 18)', () => {
        expect(single(plainErc20, 'decimals', answer(274n))).toBe(18n);
        const e = thrown(() => erc20.decodeFunctionResult('decimals', answer(274n)));
        expect(e).toBeInstanceOf(ContractResultError);
        expect(isError(e, 'BAD_DATA')).toBe(true);
        expect((e as ContractResultError).fn).toBe('decimals');
    });

    it('getReserves with an all-ones first word', () => {
        const pair = new CheckedInterface(PAIR_ABI);
        expect(thrown(() => pair.decodeFunctionResult('getReserves', answer(MAX_UINT256, 10n, 1n)))).toBeInstanceOf(ContractResultError);
    });

    it('quoteExactInputSingle with sqrtPriceX96After over uint160', () => {
        const quoter = new CheckedInterface(V3_QUOTER_V2_ABI);
        const e = thrown(() => quoter.decodeFunctionResult('quoteExactInputSingle', answer(1000n, 1n << 160n, 1n, 90_000n)));
        expect(e).toBeInstanceOf(ContractResultError);
        expect((e as ContractResultError).fn).toBe('quoteExactInputSingle');
    });

    it('int24 tick written as 0xffff9c (not sign-extended)', () => {
        const pool = new CheckedInterface(V3_POOL_ABI);
        expect(thrown(() => pool.decodeFunctionResult('slot0', answer(1n << 96n, 0xffff9cn, 0n, 1n, 1n, 0n, 1n)))).toBeInstanceOf(ContractResultError);
    });

    it('bool 2', () => {
        expect(thrown(() => erc20.decodeFunctionResult('tradingEnabled', answer(2n)))).toBeInstanceOf(ContractResultError);
    });

    it('address with high bytes set', () => {
        const factory = new CheckedInterface(FACTORY_ABI);
        expect(thrown(() => factory.decodeFunctionResult('getPair', answer((1n << 200n) + 0x1234n)))).toBeInstanceOf(ContractResultError);
    });
});

describe('CheckedInterface: answers ethers already refuses stay ethers BAD_DATA', () => {
    for (const [label, data] of [
        ['empty 0x', '0x'],
        ['31 bytes', '0x' + word(18n).slice(2)],
        ['one trailing byte', answer(18n) + 'ff'],
    ] as const) {
        it(label, () => {
            const e = thrown(() => erc20.decodeFunctionResult('decimals', data));
            expect(isError(e, 'BAD_DATA')).toBe(true);
            expect(e).not.toBeInstanceOf(ContractResultError);
        });
    }
});

describe('CheckedInterface: text and bytes outputs are not range-checked', () => {
    it('string output (name) with a non-standard offset decodes as plain ethers does', () => {
        expect(single(erc20, 'name', shiftedOffset('string', 'Token'))).toBe('Token');
    });

    it('bytes[] output (multicall) with a non-standard offset decodes as plain ethers does', () => {
        const router = new CheckedInterface(V3_SWAP_ROUTER_ABI);
        const multicall = fragmentOf(router, 'multicall(uint256,bytes[])');
        expect(router.decodeFunctionResult(multicall, shiftedOffset('bytes[]', ['0x1234'])).toArray(true)).toEqual([['0x1234']]);
    });
});

describe('CheckedInterface.parseError: the honeypot checker result', () => {
    const checker = new CheckedInterface(HONEYPOT_CHECKER_ABI);
    const selector = new Interface(HONEYPOT_CHECKER_ABI).getError('RoundtripResult')?.selector ?? '';

    it('RoundtripResult status 7 is returned', () => {
        expect(checker.parseError(selector + answer(100n, 200n, 7n).slice(2))?.args.toArray()).toEqual([100n, 200n, 7n]);
    });

    it('RoundtripResult status 263 (uint8 over range) throws ContractResultError', () => {
        const e = thrown(() => checker.parseError(selector + answer(100n, 200n, 263n).slice(2)));
        expect(e).toBeInstanceOf(ContractResultError);
        expect((e as ContractResultError).fn).toBe('RoundtripResult');
    });
});
