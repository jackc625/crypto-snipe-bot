import { ethers } from 'ethers';
import { EnvNumberError, readEnvNumber } from '../config/envNumber.ts';
import { type PreflightChain, errorText, type PreflightResult } from './checkResult.ts';

// ---------------------------------------------------------------------------
// Wallet balance — D-BALANCE-FLOOR (exported for Plan 20-04 mid-run reuse)
// ---------------------------------------------------------------------------

/**
 * Per-chain wallet floor check per D-BALANCE-FLOOR:
 *   floor = parseEther(snipeAmount) × MAX_OPEN_POSITIONS + parseEther(gasBuffer)
 *
 * Exported so Plan 20-04 mid-run setInterval can call this without duplicating
 * the formula (W4 fix recorded in plan acceptance_criteria).
 *
 * Fail-closed: if getBalance throws (e.g. RPC down) the result is passed:false
 * with a wrapped reason. T-20-W2-02 mitigation.
 */
export async function checkWalletBalance(chain: PreflightChain): Promise<PreflightResult> {
    // CR-01 fix: `||` treated MAX_OPEN_POSITIONS=0 as falsy → defaulted to 10,
    // inflating the wallet floor by 10x. An operator who deliberately sets
    // MAX_OPEN_POSITIONS=0 to halt new entries would either fail preflight on a
    // partially-funded wallet, or pass preflight with a falsely-high floor that
    // then trips spurious mid-run undercut auto-pauses. Use explicit
    // undefined/empty check + strict integer validation instead.
    // Plan 24-09 Task 1 (AUD-DB-001, OD-25, D-20): the same parser and default as the risk gate
    // (src/riskManager.ts), so preflight and canSnipe never disagree on the limit. A refused value
    // fails this check (fail-closed) with the parser's message naming the key and its range.
    let maxOpen: number;
    try {
        maxOpen = readEnvNumber('MAX_OPEN_POSITIONS');
    } catch (err) {
        if (!(err instanceof EnvNumberError)) throw err;
        return {
            chain: chain.name,
            check: 'wallet-balance',
            passed: false,
            reason: errorText(err),
            details: { maxOpenPositions: err.value },
        };
    }
    try {
        const balance = await chain.httpProvider.getBalance(chain.wallet.address);
        const floor = ethers.parseEther(chain.snipeAmount) * BigInt(maxOpen) + ethers.parseEther(chain.gasBuffer);
        const passed = balance >= floor;
        return {
            chain: chain.name,
            check: 'wallet-balance',
            passed,
            reason: passed ? undefined : `wallet balance below floor: ${ethers.formatEther(balance)} < ${ethers.formatEther(floor)} ${chain.nativeCurrency}`,
            details: {
                balance: ethers.formatEther(balance),
                floor: ethers.formatEther(floor),
                snipeAmount: chain.snipeAmount,
                maxOpenPositions: maxOpen,
                gasBuffer: chain.gasBuffer,
                chainNativeCurrency: chain.nativeCurrency,
            },
        };
    } catch (err) {
        return {
            chain: chain.name,
            check: 'wallet-balance',
            passed: false,
            reason: `wallet balance check threw: ${errorText(err)}`,
            details: {
                err: errorText(err),
                snipeAmount: chain.snipeAmount,
                maxOpenPositions: maxOpen,
                gasBuffer: chain.gasBuffer,
            },
        };
    }
}
