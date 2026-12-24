// src/utils/receiptDecoder.ts
// Decodes sell transaction receipts to extract ETH/BNB received, gas cost, and block number.
// Used by exitEngine.ts after sendTxWithRetry returns a tx hash.
//
// Scope: current sell builders only -- V2 swapExactTokensForETH (emits WETH Withdrawal)
// and V3 exactInputSingle with recipient=wallet (emits WETH Transfer to wallet).
// Multi-hop, custom routers, and exotic sell paths are out of scope.
//
// Per D-01: parses WETH Withdrawal (V2) and Transfer-to-wallet (V3) events.
// Per D-02: returns null amountOut with a warning if no matching event found.
// Per D-03: computes gasCost as receipt.gasUsed * receipt.gasPrice.
// Per D-05: retries once after 2s if receipt is null.
// Per D-06: extracts receipt.blockNumber.

import { Interface } from 'ethers';
import { mayBeMissing } from '../infra/guardReads.ts';
import type { JsonRpcProvider, TransactionReceipt } from 'ethers';
import { WETH_ABI } from '../infra/abis.ts';
import { logger } from '../infra/logger.ts';
import { delay } from '../infra/timers.ts';

const log = logger.child({ module: 'receiptDecoder' });

const wethIface = new Interface(WETH_ABI);

/**
 * A decoded log argument's text, as `value.toString()` gives it. A missing argument throws, as that call did, so
 * the caller's catch skips the log.
 */
function argText(value: unknown): string {
    const text = String(value);
    if (value === undefined || value === null) throw new TypeError('the log argument is missing');
    return text;
}

/** A decoded address argument in lower case; anything but text throws, as `.toLowerCase()` on it did. */
function argLower(value: unknown): string {
    if (typeof value !== 'string') throw new TypeError('the log argument is not text');
    return value.toLowerCase();
}

/**
 * Decoded receipt data written to the trades table.
 * Any field may be null:
 *   - amountOut: null when no recognized WETH event is present (D-02) or receipt unavailable
 *   - gasCost:   null when receipt.gasPrice is missing (defensive) or receipt unavailable
 *   - blockNumber: null only when receipt is unavailable
 */
export interface ReceiptData {
    amountOut: string | null; // ETH/BNB received as bigint string
    gasCost: string | null; // gasUsed * gasPrice as bigint string; null if gasPrice missing
    blockNumber: number | null;
}

export async function decodeReceipt(txHash: string, provider: JsonRpcProvider, wethAddress: string, walletAddress: string): Promise<ReceiptData> {
    // D-05: fetch receipt with one retry after 2s
    let receipt: TransactionReceipt | null = await provider.getTransactionReceipt(txHash);
    if (!receipt) {
        await delay('tx.receipt-retry', 2000);
        receipt = await provider.getTransactionReceipt(txHash);
    }
    if (!receipt) {
        log.warn({ txHash }, 'Receipt not available after retry, recording nulls');
        return { amountOut: null, gasCost: null, blockNumber: null };
    }

    // D-03: gas cost = gasUsed * gasPrice (receipt.gasPrice IS effectiveGasPrice in ethers v6).
    // Defensive: some chains/forks may return null gasPrice -- record null instead of throwing
    // or computing a wrong value.
    let gasCost: string | null;
    const gasPrice = mayBeMissing(receipt.gasPrice);
    if (gasPrice == null) {
        log.warn({ txHash, gasUsed: mayBeMissing(receipt.gasUsed)?.toString() }, 'receipt.gasPrice is null/undefined, recording gasCost as null');
        gasCost = null;
    } else {
        gasCost = (receipt.gasUsed * gasPrice).toString();
    }

    const blockNumber = receipt.blockNumber;

    // D-01: scan logs for WETH events, filtered by wethAddress
    // (T-14-01: only trust logs emitted by the known WETH contract).
    const wethLower = wethAddress.toLowerCase();
    const walletLower = walletAddress.toLowerCase();

    // Strategy 1: WETH Withdrawal (V2 path -- router unwraps WETH to native ETH).
    // First-match wins -- single-hop sells produce exactly one Withdrawal.
    for (const logEntry of receipt.logs) {
        if (logEntry.address.toLowerCase() !== wethLower) continue;
        try {
            const parsed = wethIface.parseLog({
                topics: logEntry.topics,
                data: logEntry.data,
            });
            if (parsed && parsed.name === 'Withdrawal') {
                log.info({ txHash, blockNumber, amountOut: argText(parsed.args.wad) }, 'Decoded WETH Withdrawal (V2)');
                return { amountOut: argText(parsed.args.wad), gasCost, blockNumber };
            }
        } catch {
            /* malformed log at WETH address -- fall through */
        }
    }

    // Strategy 2: WETH Transfer to wallet (V3 path -- WETH sent directly without unwrap).
    // First-match wins for multiple Transfer(to=wallet) -- single-hop sells produce exactly one.
    for (const logEntry of receipt.logs) {
        if (logEntry.address.toLowerCase() !== wethLower) continue;
        try {
            const parsed = wethIface.parseLog({
                topics: logEntry.topics,
                data: logEntry.data,
            });
            if (parsed && parsed.name === 'Transfer' && argLower(parsed.args.to) === walletLower) {
                log.info({ txHash, blockNumber, amountOut: argText(parsed.args.value) }, 'Decoded WETH Transfer (V3)');
                return { amountOut: argText(parsed.args.value), gasCost, blockNumber };
            }
        } catch {
            /* malformed log at WETH address -- fall through */
        }
    }

    // D-02: No matching event found.
    // Enriched with logCount to distinguish misconfigured WETH address from an empty receipt.
    log.warn({ txHash, blockNumber, logCount: receipt.logs.length }, 'No WETH Withdrawal or Transfer event found in receipt');
    return { amountOut: null, gasCost, blockNumber };
}
