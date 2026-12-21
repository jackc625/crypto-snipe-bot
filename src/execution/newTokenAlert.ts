// src/newTokenAlert.ts
// Phase 25 plan 25-19 (CLEAN-05, AUD-BUY-009; card OD-76, rulings D-04, D-05, D-06).
//
// The V2 and V3 "New Token Detected" alert texts, built from the honeypot result that gated the buy.
// Until 25-19 both handlers in src/bot.ts printed `Honeypot: No` from a constant hard-coded to false,
// which named no check. Under D-04 the line reports the gating result instead:
// `Honeypot check: ` followed by the backticked value `passed (<method>)` (`failed` for unsafe,
// `unknown` for unknown), where <method> is the result's evidence.method. The value is in backticks
// like every other field of the alert (recorded on card OD-76). The wording claims nothing beyond the
// check's verdict (25-SPEC P8, AC-62). Every other byte of both templates is unchanged.
//
// Pure: no I/O, no logger, no config. Only a type is imported.

import type { HoneypotResult } from '../safety/honeypot/types.ts';

const VERDICT_WORD: Record<HoneypotResult['verdict'], string> = {
    safe: 'passed',
    unsafe: 'failed',
    unknown: 'unknown',
};

/**
 * The value of the alert's honeypot line: the verdict word and the gating check's method, for
 * example `passed (on-chain-contract)`. The alert prints it as Honeypot check: `<value>`.
 */
export function formatHoneypotLine(result: HoneypotResult): string {
    return `${VERDICT_WORD[result.verdict]} (${result.evidence.method})`;
}

/** The honeypot line followed by the BuyTax / SellTax lines, which only a safe result carries. */
function honeypotSection(result: HoneypotResult): string {
    const safeEvidence = result.verdict === 'safe' ? result.evidence : null;
    const buyTaxLine = safeEvidence ? `BuyTax: \`${safeEvidence.buyTaxBps}bps\`\n` : '';
    const sellTaxLine = safeEvidence ? `SellTax: \`${safeEvidence.sellTaxBps}bps\`\n` : '';
    return `Honeypot check: \`${formatHoneypotLine(result)}\`\n${buyTaxLine}${sellTaxLine}`;
}

interface V2NewTokenAlertInput {
    symbol: string;
    decimals: number | bigint | string;
    /** The chain's native currency symbol (ETH, BNB). */
    nativeCurrency: string;
    /** The pair's native-currency reserve, already formatted ('?' when it could not be read). */
    nativeLiquidity: string;
    locked: boolean;
    hasLimits: boolean;
    targetToken: string;
    pairAddress: string;
    explorerUrl: string;
    /** The honeypot result that gated the buy. */
    honeypot: HoneypotResult;
}

interface V3NewTokenAlertInput {
    symbol: string;
    feeTier: number | bigint | string;
    hasLimits: boolean;
    targetToken: string;
    poolAddress: string;
    explorerUrl: string;
    /** The honeypot result that gated the buy. */
    honeypot: HoneypotResult;
}

/** The V2 "New Token Detected" alert text (src/bot.ts handleNewPairForChain). */
export function buildV2NewTokenAlert(a: V2NewTokenAlertInput): string {
    return `*New Token Detected!*\nSymbol: \`${a.symbol}\`\nDecimals: \`${a.decimals}\`\nW${a.nativeCurrency} LP: \`${a.nativeLiquidity} ${a.nativeCurrency}\`\nLocked: \`${a.locked ? 'Yes' : 'No'}\`\n${honeypotSection(a.honeypot)}Antibot: \`not checked\`\nBlocklist: \`not checked\`\nMaxTx/Wallet: \`${a.hasLimits ? 'Yes' : 'No'}\`\n\nToken: [\`${a.targetToken}\`](${a.explorerUrl}/token/${a.targetToken})\nPair: [\`${a.pairAddress}\`](${a.explorerUrl}/address/${a.pairAddress})`;
}

/** The V3 "New V3 Token Detected" alert text (src/bot.ts handleNewV3PoolForChain). */
export function buildV3NewTokenAlert(a: V3NewTokenAlertInput): string {
    return `*New V3 Token Detected!*\nSymbol: \`${a.symbol}\`\nFee Tier: \`${a.feeTier} bps\`\n${honeypotSection(a.honeypot)}Antibot: \`not checked\`\nBlocklist: \`not checked\`\nMaxTx/Wallet: \`${a.hasLimits ? 'Yes' : 'No'}\`\n\nToken: [\`${a.targetToken}\`](${a.explorerUrl}/token/${a.targetToken})\nPool: [\`${a.poolAddress}\`](${a.explorerUrl}/address/${a.poolAddress})`;
}
