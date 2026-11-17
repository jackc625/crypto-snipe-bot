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
 * OR the sentinel string `'scan-failed'` if the underlying `getCode` RPC
 * threw — the fail-closed marker.
 */
export interface MutableScanResult {
    isMutable: boolean;
    hits: string[];
}

/**
 * Chain-aware bytecode selector scan (HONEY-12).
 *
 * Reads `getCode(tokenAddress)` and the token's EIP-1967 implementation slot,
 * and matches each of the 19 `MUTABLE_SELECTORS` against the PUSH4 operands
 * of the token's code and, for a proxy, of its implementation's code (plan
 * 24-11, AUD-BUY-014). Returns a `MutableScanResult` whose `isMutable`
 * field is `true` iff at least one selector matched.
 *
 * Fail-closed contract:
 *   - If `getCode` or the implementation-slot read throws, returns
 *     `{ isMutable: true, hits: ['scan-failed'] }`.
 *   - If the implementation slot names an address with no code, returns
 *     `{ isMutable: true, hits: ['proxy-implementation-empty'] }`.
 *   - If `getCode` returns `'0x'` (EOA / not-deployed), returns
 *     `{ isMutable: false, hits: [] }` (no contract code -> cannot have
 *     a mutable setter; the buy is independently blocked upstream by
 *     `isKnownBadTokenForChain`).
 *
 * Case-safety: bytecode is lowercased before matching, so mixed-case RPC
 * responses (`'0X632E5BB6FF...'`) still match the lowercase selector table.
 */
export async function isMutableTokenForChain(
    ctx: ChainContext,
    tokenAddress: string,
): Promise<MutableScanResult> {
    try {
        const code = await ctx.httpProvider.getCode(tokenAddress);
        if (!code || code === '0x') {
            return { isMutable: false, hits: [] };
        }
        const hits = new Set(setterHits(code));
        // EIP-1967: a non-zero implementation slot makes this a proxy; its implementation's
        // dispatcher is what the token really runs (plan 24-11, AUD-BUY-014).
        const slot = await ctx.httpProvider.getStorage(tokenAddress, EIP1967_IMPLEMENTATION_SLOT);
        if (BigInt(slot) !== 0n) {
            const implementation = `0x${slot.slice(-40)}`;
            const implCode = await ctx.httpProvider.getCode(implementation);
            if (!implCode || implCode === '0x') {
                ctx.log.warn({ token: tokenAddress, implementation, check: 'bytecodeScan' }, 'Proxy implementation has no code');
                return { isMutable: true, hits: ['proxy-implementation-empty'] };
            }
            for (const sel of setterHits(implCode)) hits.add(sel);
            ctx.log.info({ token: tokenAddress, implementation, check: 'bytecodeScan' }, 'EIP-1967 proxy: implementation scanned too');
        }
        const ordered = MUTABLE_SELECTORS.filter((sel) => hits.has(sel));
        return { isMutable: ordered.length > 0, hits: ordered };
    } catch (e) {
        ctx.log.warn(
            { err: e, token: tokenAddress, check: 'bytecodeScan' },
            'Bytecode scan failed',
        );
        // Fail-closed: treat unreachable RPC as "potentially mutable".
        return { isMutable: true, hits: ['scan-failed'] };
    }
}
