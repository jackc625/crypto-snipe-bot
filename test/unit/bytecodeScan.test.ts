// test/unit/bytecodeScan.test.ts
//
// HONEY-12 unit tests for `isMutableTokenForChain` (src/utils/honeypot/bytecodeScan.ts).
//
// Each case asserts both the return-value shape AND the reads the scan made (the eth_getCode / eth_getStorageAt
// requests the node received; Phase 17 D-04 observable-effect rigor — never just assert return values).
//
// Plan 24-11 Task 13 (AUD-BUY-014, OD-30, D-14): a selector counts only as a PUSH4 operand
// (0x63 + 4 bytes, found by walking the opcodes), and an EIP-1967 proxy's implementation is scanned
// too, so the fixtures place selectors as dispatcher entries (PUSH4 <sel> EQ, "63<sel>14") and the
// node answers eth_getStorageAt (the zero word unless a case sets a proxy). Cases 7-12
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

import { afterEach, beforeAll, describe, it, expect } from 'vitest';
import pino from 'pino';
import type { ChainContext } from '../../src/chain/index.ts';
import { isMutableTokenForChain, MUTABLE_SELECTORS, EIP1967_IMPLEMENTATION_SLOT, push4Operands } from '../../src/safety/honeypot/bytecodeScan.ts';
import { must } from '../helpers/must.ts';
import { initForTest } from '../rails/initSetup.ts';
import { startLoopbackRpc, type LoopbackRpc, type RpcReply } from '../helpers/loopbackRpc.ts';

// Plan 28-40 (D-10): the context is the real eth ChainContext (buildChainRegistry, createChainContext), its HTTP
// provider a real JsonRpcProvider on a loopback node that answers eth_getCode and eth_getStorageAt from the case's
// two functions (a thrown Error becomes a JSON-RPC error), and its logger a real pino logger whose lines are kept.
// The calls each case asserts are the requests the node received (addresses lower case, as ethers sends them).
const ZERO_WORD = '0x' + '0'.repeat(64);
type Answer<A extends unknown[]> = (...args: A) => string | Promise<string>;
let base: ChainContext;
const nodes: LoopbackRpc[] = [];

beforeAll(async () => {
    const reg = await import('../../src/chain/index.ts');
    await initForTest();
    base = reg.createChainContext({ ...must(reg.buildChainRegistry().get('eth'), 'the eth chain config'), wsRpcUrl: null });
});

afterEach(async () => {
    for (const n of nodes.splice(0)) await n.close();
});

async function reply(fn: () => string | Promise<string>): Promise<RpcReply> {
    try {
        return { result: await fn() };
    } catch (e) {
        return { error: { code: -32000, message: e instanceof Error ? e.message : String(e) } };
    }
}

async function makeCtx(getCodeImpl: Answer<[string]>, getStorageImpl: Answer<[string, string]> = () => ZERO_WORD) {
    const lines: Array<Record<string, unknown>> = [];
    const log = pino({ level: 'debug' }, { write: (line: string) => lines.push(JSON.parse(line) as Record<string, unknown>) });
    const node = await startLoopbackRpc((call) => {
        const [addr, slot] = call.params.map((p) => String(p));
        if (call.method === 'eth_getCode') return reply(() => getCodeImpl(must(addr, 'the address')));
        if (call.method === 'eth_getStorageAt') return reply(() => getStorageImpl(must(addr, 'the address'), must(slot, 'the slot')));
        return { error: { code: -32601, message: `unexpected method ${call.method}` } };
    });
    nodes.push(node);
    const ctx: ChainContext = { ...base, httpProvider: node.provider(1), log };
    return {
        ctx,
        /** The warn lines the scan logged, in order. */
        warns: (): Array<Record<string, unknown>> => lines.filter((l) => l.level === 40),
        codeReads: (): string[] => node.calls.filter((c) => c.method === 'eth_getCode').map((c) => String(c.params[0])),
        storageReads: (): string[][] => node.calls.filter((c) => c.method === 'eth_getStorageAt').map((c) => [String(c.params[0]), String(c.params[1])]),
    };
}

const TOKEN = '0x1234567890abcdef1234567890abcdef12345678';

describe('isMutableTokenForChain (HONEY-12)', () => {
    it('Test 1: bytecode containing setTax(uint256) selector returns isMutable=true with the selector in hits', async () => {
        // setTax(uint256) selector: 2e5bb6ff (without 0x prefix). Embed into arbitrary bytecode prefix.
        const code = '0x6080604052' + '632e5bb6ff14' + '00';
        const t = await makeCtx(async () => code);

        const result = await isMutableTokenForChain(t.ctx, TOKEN);

        expect(result.isMutable).toBe(true);
        expect(result.hits).toContain('2e5bb6ff');
        // Observable-effect (Phase 17 D-04): assert the RPC was actually called.
        expect(t.codeReads()).toContain(TOKEN);
        expect(t.codeReads()).toHaveLength(1);
    });

    it('Test 2: bytecode with no matching selector returns isMutable=false and empty hits', async () => {
        const code = '0x6080604052aabbccdd11223344556677889900';
        const t = await makeCtx(async () => code);

        const result = await isMutableTokenForChain(t.ctx, TOKEN);

        expect(result.isMutable).toBe(false);
        expect(result.hits).toEqual([]);
        expect(t.codeReads()).toContain(TOKEN);
    });

    it('Test 3: getCode returning "0x" (empty / EOA / non-deployed) returns isMutable=false', async () => {
        const t = await makeCtx(async () => '0x');

        const result = await isMutableTokenForChain(t.ctx, TOKEN);

        expect(result.isMutable).toBe(false);
        expect(result.hits).toEqual([]);
        expect(t.codeReads()).toContain(TOKEN);
    });

    it('Test 4: getCode throws -> fail-closed: isMutable=true and hits=["scan-failed"]', async () => {
        const t = await makeCtx(async () => {
            throw new Error('RPC timeout');
        });

        const result = await isMutableTokenForChain(t.ctx, TOKEN);

        expect(result.isMutable).toBe(true);
        expect(result.hits).toEqual(['scan-failed']);
        // Observable effect: getCode was attempted AND warning was logged.
        expect(t.codeReads()).toContain(TOKEN);
        expect(t.warns().length).toBeGreaterThan(0);
        const warnCall = t.warns()[0];
        expect(warnCall?.check).toBe('bytecodeScan');
        expect(warnCall?.token).toBe(TOKEN);
    });

    it('Test 5: mixed-case selector "0X...632E5BB6FF" in bytecode matches via .toLowerCase()', async () => {
        // The node answers the code with upper-case digits (a real provider passes the hex through hexlify, which needs a
        // lower-case 0x prefix, so the prefix is 0x here; the selector digits keep their case).
        const code = '0x6080604052' + '632E5BB6FF14' + '00';
        const t = await makeCtx(async () => code);

        const result = await isMutableTokenForChain(t.ctx, TOKEN);

        expect(result.isMutable).toBe(true);
        expect(result.hits).toContain('2e5bb6ff');
        expect(t.codeReads()).toContain(TOKEN);
    });

    it('Test 6: bytecode containing TWO selectors yields hits of length 2 (both present)', async () => {
        // 2e5bb6ff = setTax(uint256); 153b0d1e = setBlacklist(address,bool)
        const code = '0x6080604052' + '632e5bb6ff14' + '63ffffffff14' + '63153b0d1e14' + '00';
        const t = await makeCtx(async () => code);

        const result = await isMutableTokenForChain(t.ctx, TOKEN);

        expect(result.isMutable).toBe(true);
        expect(result.hits).toHaveLength(2);
        expect(result.hits).toEqual(expect.arrayContaining(['2e5bb6ff', '153b0d1e']));
        expect(t.codeReads()).toContain(TOKEN);
    });

    it('Test 7: a listed selector only inside PUSH32 data, or as bare opcodes, is not a dispatcher entry and is not flagged', async () => {
        // PUSH32 <32 bytes holding f9f92be4 and 632e5bb6ff14> POP, then the bytes 2e5bb6ff as opcodes.
        const constant = '00112233' + 'f9f92be4' + '632e5bb6ff14' + '445566778899aabbccddeeff001122334455';
        expect(constant).toHaveLength(64);
        const code = '0x6080604052' + '7f' + constant + '50' + '2e5bb6ff' + '00';
        const t = await makeCtx(async () => code);
        const result = await isMutableTokenForChain(t.ctx, TOKEN);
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
        const t = await makeCtx(
            async (addr) => (addr.toLowerCase() === IMPL ? implCode : proxyCode),
            async (_addr, slot) => (BigInt(slot) === BigInt(EIP1967_IMPLEMENTATION_SLOT) ? '0x' + '0'.repeat(24) + IMPL.slice(2) : ZERO_WORD),
        );
        const result = await isMutableTokenForChain(t.ctx, TOKEN);
        expect(result).toEqual({ isMutable: true, hits: ['2e5bb6ff'] });
        expect(t.storageReads()).toContainEqual([TOKEN, EIP1967_IMPLEMENTATION_SLOT]);
        expect(t.codeReads()).toContain(IMPL);
    });

    it('Test 10: the implementation slot read throws -> fail-closed: isMutable=true and hits=["scan-failed"]', async () => {
        const t = await makeCtx(
            async () => '0x6080604052' + '6306fdde0314',
            async () => {
                throw new Error('RPC timeout');
            },
        );
        const result = await isMutableTokenForChain(t.ctx, TOKEN);
        expect(result).toEqual({ isMutable: true, hits: ['scan-failed'] });
        expect(t.warns().length).toBeGreaterThan(0);
    });

    it('Test 11: the implementation slot names an address with no code -> fail-closed: hits=["proxy-implementation-empty"]', async () => {
        const IMPL = '0x00000000000000000000000000000000000000bb';
        const t = await makeCtx(
            async (addr) => (addr.toLowerCase() === IMPL ? '0x' : '0x6080604052'),
            async () => '0x' + '0'.repeat(24) + IMPL.slice(2),
        );
        const result = await isMutableTokenForChain(t.ctx, TOKEN);
        expect(result).toEqual({ isMutable: true, hits: ['proxy-implementation-empty'] });
    });

    it('Test 12: a zero implementation slot is not a proxy: only the token code is read', async () => {
        const t = await makeCtx(async () => '0x6080604052' + '6306fdde0314');
        const result = await isMutableTokenForChain(t.ctx, TOKEN);
        expect(result).toEqual({ isMutable: false, hits: [] });
        expect(t.storageReads()).toContainEqual([TOKEN, EIP1967_IMPLEMENTATION_SLOT]);
        expect(t.codeReads()).toHaveLength(1);
    });

    it('Test 13: an EIP-7702 delegation designator is refused with its own hit and log line; one byte more or less is not one', async () => {
        const t = await makeCtx(async () => '0xEF0100' + 'aB'.repeat(20));
        expect(await isMutableTokenForChain(t.ctx, TOKEN)).toEqual({ isMutable: true, hits: ['eip7702-delegated-account'] });
        expect(t.warns().some((l) => /EIP-7702 delegated account/.test(String(l.msg)))).toBe(true);
        for (const bytes of [19, 21]) {
            const other = await makeCtx(async () => '0xef0100' + 'ab'.repeat(bytes));
            expect(await isMutableTokenForChain(other.ctx, TOKEN), `${bytes} bytes`).toEqual({ isMutable: false, hits: [] });
        }
    });

    it("Test 14: a delegated account that an earlier rule already refuses keeps that rule's exact hits", async () => {
        const IMPL = '0x00000000000000000000000000000000000000bb';
        const t = await makeCtx(
            async (addr) => (addr === TOKEN ? '0xef0100' + 'ab'.repeat(20) : '0x6080604052'),
            async () => '0x' + '0'.repeat(24) + IMPL.slice(2), // every slot set, the admin slot included
        );
        expect(await isMutableTokenForChain(t.ctx, TOKEN)).toEqual({ isMutable: true, hits: ['proxy-upgrade-admin'] });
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
