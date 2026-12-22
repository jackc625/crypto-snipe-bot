// test/unit/newTokenAlert.test.ts
// Phase 25 plan 25-19 (CLEAN-05, AUD-BUY-009; AC-16, AC-17, AC-62; card OD-76, rulings D-04, D-05, D-06).
//
// The V2 and V3 New-Token alerts used to print `Honeypot: No` from a constant hard-coded to false.
// Under D-04 the line reports the honeypot result that gated the buy: `Honeypot check: ` followed by
// the backticked value `passed (<method>)`, `failed (<method>)` or `unknown (<method>)`, where
// <method> is the gating result's evidence.method. Every other byte of both templates stays as it
// was; the expected texts below copy today's template strings from src/bot.ts (V2
// handleNewPairForChain, V3 handleNewV3PoolForChain) with only the honeypot line replaced.
//
// Pure functions with inline fixtures; nothing is mocked.

import { must } from '../helpers/must.ts';
import { describe, expect, it } from 'vitest';
import { buildV2NewTokenAlert, buildV3NewTokenAlert, formatHoneypotLine } from '../../src/execution/newTokenAlert.ts';
import type { HoneypotResult } from '../../src/safety/honeypot/types.ts';

type Method = HoneypotResult['evidence']['method'];

const METHODS: readonly Method[] = ['on-chain-contract', 'eth_simulateV1', 'bytecode-scan'];

function safe(method: Method, buyTaxBps = 0, sellTaxBps = 0): HoneypotResult {
    return { verdict: 'safe', evidence: { method, buyTaxBps, sellTaxBps } };
}
function unsafe(method: Method): HoneypotResult {
    return { verdict: 'unsafe', reason: 'sell reverted', evidence: { method, buyTaxBps: 100, sellTaxBps: 9900 } };
}
function unknown(method: Method): HoneypotResult {
    return { verdict: 'unknown', reason: 'checker not deployed', evidence: { method } };
}

const TOKEN = '0x1111111111111111111111111111111111111111';
const PAIR = '0x2222222222222222222222222222222222222222';
const POOL = '0x3333333333333333333333333333333333333333';
const EXPLORER = 'https://etherscan.io';

const V2_FIELDS = {
    symbol: 'RPLT',
    decimals: 18,
    nativeCurrency: 'ETH',
    nativeLiquidity: '1.5',
    locked: true,
    hasLimits: false,
    targetToken: TOKEN,
    pairAddress: PAIR,
    explorerUrl: EXPLORER,
};

const V3_FIELDS = {
    symbol: 'RPLT',
    feeTier: 3000,
    hasLimits: false,
    targetToken: TOKEN,
    poolAddress: POOL,
    explorerUrl: EXPLORER,
};

/**
 * Today's V2 template (src/bot.ts, handleNewPairForChain) copied verbatim, with the old
 * `Honeypot: \`${isHoneypot ? 'Yes' : 'No'}\`\n` segment taken as a parameter.
 */
function todayV2(honeypotLine: string, buyTaxLine: string, sellTaxLine: string, f = V2_FIELDS): string {
    const { symbol, decimals, nativeLiquidity, locked, hasLimits, targetToken, pairAddress } = f;
    const ctx = { chain: { nativeCurrency: f.nativeCurrency, explorerUrl: f.explorerUrl } };
    return `*New Token Detected!*\nSymbol: \`${symbol}\`\nDecimals: \`${decimals}\`\nW${ctx.chain.nativeCurrency} LP: \`${nativeLiquidity} ${ctx.chain.nativeCurrency}\`\nLocked: \`${locked ? 'Yes' : 'No'}\`\n${honeypotLine}${buyTaxLine}${sellTaxLine}Antibot: \`not checked\`\nBlocklist: \`not checked\`\nMaxTx/Wallet: \`${hasLimits ? 'Yes' : 'No'}\`\n\nToken: [\`${targetToken}\`](${ctx.chain.explorerUrl}/token/${targetToken})\nPair: [\`${pairAddress}\`](${ctx.chain.explorerUrl}/address/${pairAddress})`;
}

/** Today's V3 template (src/bot.ts, handleNewV3PoolForChain) copied verbatim, the same way. */
function todayV3(honeypotLine: string, buyTaxLine: string, sellTaxLine: string, f = V3_FIELDS): string {
    const { symbol, feeTier, hasLimits, targetToken, poolAddress } = f;
    const ctx = { chain: { explorerUrl: f.explorerUrl } };
    return `*New V3 Token Detected!*\nSymbol: \`${symbol}\`\nFee Tier: \`${feeTier} bps\`\n${honeypotLine}${buyTaxLine}${sellTaxLine}Antibot: \`not checked\`\nBlocklist: \`not checked\`\nMaxTx/Wallet: \`${hasLimits ? 'Yes' : 'No'}\`\n\nToken: [\`${targetToken}\`](${ctx.chain.explorerUrl}/token/${targetToken})\nPool: [\`${poolAddress}\`](${ctx.chain.explorerUrl}/address/${poolAddress})`;
}

const CASES: ReadonlyArray<{ name: string; make: (m: Method) => HoneypotResult; word: string }> = [
    { name: 'safe', make: (m) => safe(m), word: 'passed' },
    { name: 'unsafe', make: unsafe, word: 'failed' },
    { name: 'unknown', make: unknown, word: 'unknown' },
];

describe('formatHoneypotLine (D-04): the verdict word and the gating method, nothing more', () => {
    for (const c of CASES) {
        for (const method of METHODS) {
            it(`${c.name} via ${method} reads "${c.word} (${method})"`, () => {
                expect(formatHoneypotLine(c.make(method))).toBe(`${c.word} (${method})`);
            });
        }
    }

    it('claims nothing beyond the verdict (AC-62, P8): no "Verified", no "safe"', () => {
        for (const c of CASES) {
            for (const method of METHODS) {
                const value = formatHoneypotLine(c.make(method));
                expect(value).not.toMatch(/verified/i);
                expect(value).not.toMatch(/safe/i);
            }
        }
    });
});

describe("buildV2NewTokenAlert: today's V2 text with only the honeypot line replaced", () => {
    it('safe via on-chain-contract: the exact alert text', () => {
        expect(buildV2NewTokenAlert({ ...V2_FIELDS, honeypot: safe('on-chain-contract', 0, 0) })).toBe(
            '*New Token Detected!*\nSymbol: `RPLT`\nDecimals: `18`\nWETH LP: `1.5 ETH`\nLocked: `Yes`\nHoneypot check: `passed (on-chain-contract)`\nBuyTax: `0bps`\nSellTax: `0bps`\nAntibot: `not checked`\nBlocklist: `not checked`\nMaxTx/Wallet: `No`\n\n' +
                `Token: [\`${TOKEN}\`](${EXPLORER}/token/${TOKEN})\nPair: [\`${PAIR}\`](${EXPLORER}/address/${PAIR})`,
        );
    });

    for (const c of CASES) {
        for (const method of METHODS) {
            it(`${c.name} via ${method}: the line reads Honeypot check: \`${c.word} (${method})\` and every other byte is today's`, () => {
                const result = c.make(method);
                const text = buildV2NewTokenAlert({ ...V2_FIELDS, honeypot: result });
                const taxes =
                    result.verdict === 'safe' ? [`BuyTax: \`${result.evidence.buyTaxBps}bps\`\n`, `SellTax: \`${result.evidence.sellTaxBps}bps\`\n`] : ['', ''];
                expect(text).toBe(todayV2(`Honeypot check: \`${c.word} (${method})\`\n`, must(taxes[0], 'the buy tax'), must(taxes[1], 'the sell tax')));
                expect(text).not.toMatch(/^Honeypot: /m);
                expect(text.match(/^Honeypot check: .*$/m)?.[0]).toBe(`Honeypot check: \`${c.word} (${method})\``);
            });
        }
    }

    it('the text changes with the verdict (AC-17)', () => {
        const texts = CASES.map((c) => buildV2NewTokenAlert({ ...V2_FIELDS, honeypot: c.make('on-chain-contract') }));
        expect(new Set(texts).size).toBe(3);
    });

    it('carries the other fields through unchanged (unlocked, limits, non-zero taxes, another chain)', () => {
        const f = {
            ...V2_FIELDS,
            symbol: 'ABC',
            decimals: 9,
            nativeCurrency: 'BNB',
            nativeLiquidity: '?',
            locked: false,
            hasLimits: true,
            explorerUrl: 'https://bscscan.com',
        };
        expect(buildV2NewTokenAlert({ ...f, honeypot: safe('eth_simulateV1', 150, 275) })).toBe(
            todayV2('Honeypot check: `passed (eth_simulateV1)`\n', 'BuyTax: `150bps`\n', 'SellTax: `275bps`\n', f),
        );
    });
});

describe("buildV3NewTokenAlert: today's V3 text with only the honeypot line replaced", () => {
    it('safe via on-chain-contract: the exact alert text', () => {
        expect(buildV3NewTokenAlert({ ...V3_FIELDS, honeypot: safe('on-chain-contract', 0, 0) })).toBe(
            '*New V3 Token Detected!*\nSymbol: `RPLT`\nFee Tier: `3000 bps`\nHoneypot check: `passed (on-chain-contract)`\nBuyTax: `0bps`\nSellTax: `0bps`\nAntibot: `not checked`\nBlocklist: `not checked`\nMaxTx/Wallet: `No`\n\n' +
                `Token: [\`${TOKEN}\`](${EXPLORER}/token/${TOKEN})\nPool: [\`${POOL}\`](${EXPLORER}/address/${POOL})`,
        );
    });

    for (const c of CASES) {
        for (const method of METHODS) {
            it(`${c.name} via ${method}: the line reads Honeypot check: \`${c.word} (${method})\` and every other byte is today's`, () => {
                const result = c.make(method);
                const text = buildV3NewTokenAlert({ ...V3_FIELDS, honeypot: result });
                const taxes =
                    result.verdict === 'safe' ? [`BuyTax: \`${result.evidence.buyTaxBps}bps\`\n`, `SellTax: \`${result.evidence.sellTaxBps}bps\`\n`] : ['', ''];
                expect(text).toBe(todayV3(`Honeypot check: \`${c.word} (${method})\`\n`, must(taxes[0], 'the buy tax'), must(taxes[1], 'the sell tax')));
                expect(text).not.toMatch(/^Honeypot: /m);
                expect(text.match(/^Honeypot check: .*$/m)?.[0]).toBe(`Honeypot check: \`${c.word} (${method})\``);
            });
        }
    }

    it('the text changes with the verdict (AC-17)', () => {
        const texts = CASES.map((c) => buildV3NewTokenAlert({ ...V3_FIELDS, honeypot: c.make('on-chain-contract') }));
        expect(new Set(texts).size).toBe(3);
    });

    it('carries the other fields through unchanged (another fee tier, limits, another explorer)', () => {
        const f = { ...V3_FIELDS, symbol: 'XYZ', feeTier: 500, hasLimits: true, explorerUrl: 'https://basescan.org' };
        expect(buildV3NewTokenAlert({ ...f, honeypot: unknown('bytecode-scan') })).toBe(todayV3('Honeypot check: `unknown (bytecode-scan)`\n', '', '', f));
    });
});
