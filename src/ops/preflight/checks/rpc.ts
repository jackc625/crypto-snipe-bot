import { type PreflightChain, errorText, type PreflightResult } from '../../../risk/checkResult.ts';

// ---------------------------------------------------------------------------
// RPC chainId — replaces inline check at bot.ts:887-895 (Plan 20-04 removes)
// ---------------------------------------------------------------------------

/**
 * Plan 28-11 (QUAL-01): the eth_chainId answer as BigInt() read it before: a primitive as it is, anything else
 * through its text (BigInt() of an object converts it to that same text; an answer that is no number throws).
 */
function chainIdQuantity(answer: unknown): bigint {
    switch (typeof answer) {
        case 'string':
        case 'number':
        case 'bigint':
        case 'boolean':
            return BigInt(answer);
        default:
            return BigInt(answerText(answer));
    }
}

function answerText(value: unknown): string {
    return String(value);
}

export async function checkRpcChainId(chain: PreflightChain): Promise<PreflightResult> {
    try {
        // Phase 24 plan 24-06 (AUD-TX-028): the bot's HTTP providers have a static network, so
        // getNetwork() returns the configured chain without asking the RPC. Ask the RPC itself,
        // so a wrong-chain RPC URL still fails here by name.
        const answer: unknown = await chain.httpProvider.send('eth_chainId', []);
        const got = Number(chainIdQuantity(answer));
        const passed = got === chain.chainId;
        return {
            chain: chain.name,
            check: 'rpc-chainid',
            passed,
            reason: passed ? undefined : `chainId mismatch: expected ${chain.chainId}, got ${got}`,
            details: { expected: chain.chainId, got },
        };
    } catch (err) {
        return {
            chain: chain.name,
            check: 'rpc-chainid',
            passed: false,
            reason: `RPC unreachable: ${errorText(err)}`,
            details: { err: errorText(err), expected: chain.chainId },
        };
    }
}

// ---------------------------------------------------------------------------
// RPC block age — per-chain blockAgeToleranceSec ceiling
// ---------------------------------------------------------------------------

export async function checkRpcBlockAge(chain: PreflightChain): Promise<PreflightResult> {
    try {
        const block = await chain.httpProvider.getBlock('latest');
        if (!block) {
            return {
                chain: chain.name,
                check: 'rpc-block-age',
                passed: false,
                reason: 'getBlock("latest") returned null',
                details: { toleranceSec: chain.blockAgeToleranceSec },
            };
        }
        const nowSec = Math.floor(Date.now() / 1000);
        const blockAgeSec = nowSec - block.timestamp;
        const passed = blockAgeSec <= chain.blockAgeToleranceSec;
        return {
            chain: chain.name,
            check: 'rpc-block-age',
            passed,
            reason: passed ? undefined : `RPC block tip stale: ${blockAgeSec}s > ${chain.blockAgeToleranceSec}s tolerance`,
            details: { blockAgeSec, toleranceSec: chain.blockAgeToleranceSec },
        };
    } catch (err) {
        return {
            chain: chain.name,
            check: 'rpc-block-age',
            passed: false,
            reason: `block-age check threw: ${errorText(err)}`,
            details: { err: errorText(err), toleranceSec: chain.blockAgeToleranceSec },
        };
    }
}
