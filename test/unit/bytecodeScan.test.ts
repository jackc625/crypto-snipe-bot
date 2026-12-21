// test/unit/bytecodeScan.test.ts
//
// HONEY-12 unit tests for `isMutableTokenForChain` (src/utils/honeypot/bytecodeScan.ts).
//
// Pattern mirrors test/unit/tokenSafety.test.ts: mock the provider via a
// minimal fake `ChainContext` shape and assert both the return-value shape
// AND that `getCode` was called with the expected `tokenAddress` argument
// (Phase 17 D-04 observable-effect rigor — never just assert return values).
//
// Plan 24-11 Task 13 (AUD-BUY-014, OD-30, D-14): a selector counts only as a PUSH4 operand
// (0x63 + 4 bytes, found by walking the opcodes), and an EIP-1967 proxy's implementation is scanned
// too, so the fixtures place selectors as dispatcher entries (PUSH4 <sel> EQ, "63<sel>14") and the
// ctx stub answers httpProvider.getStorage (the zero word unless a case sets a proxy). Cases 7-12
// cover the two AUD-BUY-014 rules and their fail-closed paths.
//
// Test cases:
//   1. Bytecode contains `setTax(uint256)` selector (`2e5bb6ff`)  -> isMutable=true, hits=['2e5bb6ff']
//   2. Bytecode contains no selector                              -> isMutable=false, hits=[]
//   3. getCode returns '0x' (EOA / not-deployed)                  -> isMutable=false, hits=[]
//   4. getCode throws (RPC timeout)                               -> isMutable=true, hits=['scan-failed'] (fail-closed)
//   5. Bytecode contains MIXED-CASE selector ('0X2E5BB6FF')       -> isMutable=true (case-insensitive)
//   6. Bytecode contains TWO selectors (`2e5bb6ff` + `153b0d1e`)  -> hits length 2 with both signatures present
//   7. A listed selector only inside PUSH32 data (and as bare opcodes)  -> not flagged
//   8. push4Operands skips PUSH1..PUSH32 data and ignores a truncated trailing PUSH4
//   9. EIP-1967 proxy: the implementation's setter is found (implementation code read)
//  10. Implementation slot read throws                                  -> scan-failed (fail-closed)
//  11. Implementation slot names an address with no code               -> proxy-implementation-empty
//  12. Zero implementation slot: no implementation read
//  13. EIP-7702 delegation designator (AUD-BUY-071, OD-86): exactly 0xef0100 + 20 bytes, with its own log line
//  14. A designator behind an earlier refusal keeps that refusal's exact hits

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { isMutableTokenForChain, MUTABLE_SELECTORS, EIP1967_IMPLEMENTATION_SLOT, push4Operands } from '../../src/safety/honeypot/bytecodeScan.ts';

// Minimal `ChainContext`-shaped stub. We only exercise `httpProvider.getCode`
// and `log.warn`; the rest of the surface is irrelevant to HONEY-12.
const ZERO_WORD = '0x' + '0'.repeat(64);
function makeCtx(getCodeImpl: (addr: string) => Promise<string>, getStorageImpl: (addr: string, slot: string) => Promise<string> = async () => ZERO_WORD) {
    const warn = vi.fn();
    return {
        ctx: {
            httpProvider: {
                getCode: vi.fn(getCodeImpl),
                getStorage: vi.fn(getStorageImpl),
            },
            log: {
                warn,
                info: vi.fn(),
                debug: vi.fn(),
                error: vi.fn(),
            },
        },
        warn,
    };
}

const TOKEN = '0x1234567890abcdef1234567890abcdef12345678';

describe('isMutableTokenForChain (HONEY-12)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('Test 1: bytecode containing setTax(uint256) selector returns isMutable=true with the selector in hits', async () => {
        // setTax(uint256) selector: 2e5bb6ff (without 0x prefix). Embed into arbitrary bytecode prefix.
        const code = '0x6080604052' + '632e5bb6ff14' + '00';
        const { ctx } = makeCtx(async () => code);

        const result = await isMutableTokenForChain(ctx as any, TOKEN);

        expect(result.isMutable).toBe(true);
        expect(result.hits).toContain('2e5bb6ff');
        // Observable-effect (Phase 17 D-04): assert the RPC was actually called.
        expect(ctx.httpProvider.getCode).toHaveBeenCalledWith(TOKEN);
        expect(ctx.httpProvider.getCode).toHaveBeenCalledTimes(1);
    });

    it('Test 2: bytecode with no matching selector returns isMutable=false and empty hits', async () => {
        const code = '0x6080604052aabbccdd11223344556677889900';
        const { ctx } = makeCtx(async () => code);

        const result = await isMutableTokenForChain(ctx as any, TOKEN);

        expect(result.isMutable).toBe(false);
        expect(result.hits).toEqual([]);
        expect(ctx.httpProvider.getCode).toHaveBeenCalledWith(TOKEN);
    });

    it('Test 3: getCode returning "0x" (empty / EOA / non-deployed) returns isMutable=false', async () => {
        const { ctx } = makeCtx(async () => '0x');

        const result = await isMutableTokenForChain(ctx as any, TOKEN);

        expect(result.isMutable).toBe(false);
        expect(result.hits).toEqual([]);
        expect(ctx.httpProvider.getCode).toHaveBeenCalledWith(TOKEN);
    });

    it('Test 4: getCode throws -> fail-closed: isMutable=true and hits=["scan-failed"]', async () => {
        const { ctx, warn } = makeCtx(async () => {
            throw new Error('RPC timeout');
        });

        const result = await isMutableTokenForChain(ctx as any, TOKEN);

        expect(result.isMutable).toBe(true);
        expect(result.hits).toEqual(['scan-failed']);
        // Observable effect: getCode was attempted AND warning was logged.
        expect(ctx.httpProvider.getCode).toHaveBeenCalledWith(TOKEN);
        expect(warn).toHaveBeenCalled();
        const warnCall = warn.mock.calls[0]?.[0] as Record<string, unknown> | undefined;
        expect(warnCall?.check).toBe('bytecodeScan');
        expect(warnCall?.token).toBe(TOKEN);
    });

    it('Test 5: mixed-case selector "0X...632E5BB6FF" in bytecode matches via .toLowerCase()', async () => {
        const code = '0X6080604052' + '632E5BB6FF14' + '00';
        const { ctx } = makeCtx(async () => code);

        const result = await isMutableTokenForChain(ctx as any, TOKEN);

        expect(result.isMutable).toBe(true);
        expect(result.hits).toContain('2e5bb6ff');
        expect(ctx.httpProvider.getCode).toHaveBeenCalledWith(TOKEN);
    });

    it('Test 6: bytecode containing TWO selectors yields hits of length 2 (both present)', async () => {
        // 2e5bb6ff = setTax(uint256); 153b0d1e = setBlacklist(address,bool)
        const code = '0x6080604052' + '632e5bb6ff14' + '63ffffffff14' + '63153b0d1e14' + '00';
        const { ctx } = makeCtx(async () => code);

        const result = await isMutableTokenForChain(ctx as any, TOKEN);

        expect(result.isMutable).toBe(true);
        expect(result.hits).toHaveLength(2);
        expect(result.hits).toEqual(expect.arrayContaining(['2e5bb6ff', '153b0d1e']));
        expect(ctx.httpProvider.getCode).toHaveBeenCalledWith(TOKEN);
    });

    it('Test 7: a listed selector only inside PUSH32 data, or as bare opcodes, is not a dispatcher entry and is not flagged', async () => {
        // PUSH32 <32 bytes holding f9f92be4 and 632e5bb6ff14> POP, then the bytes 2e5bb6ff as opcodes.
        const constant = '00112233' + 'f9f92be4' + '632e5bb6ff14' + '445566778899aabbccddeeff001122334455';
        expect(constant).toHaveLength(64);
        const code = '0x6080604052' + '7f' + constant + '50' + '2e5bb6ff' + '00';
        const { ctx } = makeCtx(async () => code);
        const result = await isMutableTokenForChain(ctx as any, TOKEN);
        expect(result).toEqual({ isMutable: false, hits: [] });
    });

    it('Test 8: push4Operands walks the opcodes: PUSH data is skipped, a truncated trailing PUSH4 is ignored', () => {
        // PUSH2 0x6311 (data that looks like PUSH4), PUSH4 aabbccdd, PUSH1 63, PUSH4 truncated.
        expect([...push4Operands('0x616311' + '63aabbccdd' + '6063' + '63aabb')]).toEqual(['aabbccdd']);
        expect([...push4Operands('0x')]).toEqual([]);
    });

    it('Test 9: an EIP-1967 proxy is judged by its implementation: the setter in the implementation is found', async () => {
        const IMPL = '0x00000000000000000000000000000000000000aa';
        const proxyCode = '0x363d3d373d3d363d7f' + EIP1967_IMPLEMENTATION_SLOT.slice(2) + '545af43d6000803e6038573d6000fd5b3d6000f3';
        const implCode = '0x6080604052' + '6306fdde0314' + '632e5bb6ff14' + '00';
        // Only the implementation slot is set (no EIP-1967 admin: plan 24-25, AUD-BUY-046, reads it too).
        const { ctx } = makeCtx(
            async (addr) => (addr.toLowerCase() === IMPL ? implCode : proxyCode),
            async (_addr, slot) => (slot === EIP1967_IMPLEMENTATION_SLOT ? '0x' + '0'.repeat(24) + IMPL.slice(2) : ZERO_WORD),
        );
        const result = await isMutableTokenForChain(ctx as any, TOKEN);
        expect(result).toEqual({ isMutable: true, hits: ['2e5bb6ff'] });
        expect(ctx.httpProvider.getStorage).toHaveBeenCalledWith(TOKEN, EIP1967_IMPLEMENTATION_SLOT);
        expect(ctx.httpProvider.getCode).toHaveBeenCalledWith(IMPL);
    });

    it('Test 10: the implementation slot read throws -> fail-closed: isMutable=true and hits=["scan-failed"]', async () => {
        const { ctx, warn } = makeCtx(
            async () => '0x6080604052' + '6306fdde0314',
            async () => {
                throw new Error('RPC timeout');
            },
        );
        const result = await isMutableTokenForChain(ctx as any, TOKEN);
        expect(result).toEqual({ isMutable: true, hits: ['scan-failed'] });
        expect(warn).toHaveBeenCalled();
    });

    it('Test 11: the implementation slot names an address with no code -> fail-closed: hits=["proxy-implementation-empty"]', async () => {
        const IMPL = '0x00000000000000000000000000000000000000bb';
        const { ctx } = makeCtx(
            async (addr) => (addr.toLowerCase() === IMPL ? '0x' : '0x6080604052'),
            async () => '0x' + '0'.repeat(24) + IMPL.slice(2),
        );
        const result = await isMutableTokenForChain(ctx as any, TOKEN);
        expect(result).toEqual({ isMutable: true, hits: ['proxy-implementation-empty'] });
    });

    it('Test 12: a zero implementation slot is not a proxy: only the token code is read', async () => {
        const { ctx } = makeCtx(async () => '0x6080604052' + '6306fdde0314');
        const result = await isMutableTokenForChain(ctx as any, TOKEN);
        expect(result).toEqual({ isMutable: false, hits: [] });
        expect(ctx.httpProvider.getStorage).toHaveBeenCalledWith(TOKEN, EIP1967_IMPLEMENTATION_SLOT);
        expect(ctx.httpProvider.getCode).toHaveBeenCalledTimes(1);
    });

    it('Test 13: an EIP-7702 delegation designator is refused with its own hit and log line; one byte more or less is not one', async () => {
        const { ctx, warn } = makeCtx(async () => '0xEF0100' + 'aB'.repeat(20));
        expect(await isMutableTokenForChain(ctx as any, TOKEN)).toEqual({ isMutable: true, hits: ['eip7702-delegated-account'] });
        expect(warn.mock.calls.some(([, msg]) => /EIP-7702 delegated account/.test(String(msg)))).toBe(true);
        for (const bytes of [19, 21]) {
            const other = makeCtx(async () => '0xef0100' + 'ab'.repeat(bytes));
            expect(await isMutableTokenForChain(other.ctx as any, TOKEN), `${bytes} bytes`).toEqual({ isMutable: false, hits: [] });
        }
    });

    it("Test 14: a delegated account that an earlier rule already refuses keeps that rule's exact hits", async () => {
        const IMPL = '0x00000000000000000000000000000000000000bb';
        const { ctx } = makeCtx(
            async (addr) => (addr === TOKEN ? '0xef0100' + 'ab'.repeat(20) : '0x6080604052'),
            async () => '0x' + '0'.repeat(24) + IMPL.slice(2), // every slot set, the admin slot included
        );
        expect(await isMutableTokenForChain(ctx as any, TOKEN)).toEqual({ isMutable: true, hits: ['proxy-upgrade-admin'] });
    });

    it('exposes all 19 selectors from the HONEY-12 verified table', () => {
        // Sanity check on the exported constant — guards against accidental
        // deletion of selectors via refactor.
        expect(MUTABLE_SELECTORS).toHaveLength(19);
        const required = [
            '2e5bb6ff',
            '667f6526',
            'dc1052e2',
            '8cd09d50',
            '6081752b',
            '49abdc14',
            '0b78f9c0',
            '5d0044ca',
            'ea1644d5',
            'ec28438a',
            '153b0d1e',
            '4e054a67',
            'f9f92be4',
            'e57f14e1',
            'c0246668',
            '1031e36e',
            '365ec5e5',
            '8f70ccf7',
            'c2e5ec04',
        ];
        for (const sel of required) {
            expect(MUTABLE_SELECTORS).toContain(sel);
        }
    });
});
