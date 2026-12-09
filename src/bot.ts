// SAFE-04 / D-07: must stay the FIRST statement; a direct start refuses here, before any stateful import runs (start via src/main.ts).
import './guards/directEntry';
import { ethers, Contract, WebSocketProvider } from 'ethers';
import { CONFIG } from './config';
import { getGasOptions } from './utils/gasManager';
import {
    checkTokenMetadata,
    isLiquidityLocked,
    simulateSwap,
    isLiquiditySufficient,
    isKnownBadToken,
    // hasHighTransferTax REMOVED (Phase 21.1 review-fix, WR-01): the single-chain
    // twin was a signer-connected swapExactETHForTokens(0n, …, {value}) WITHOUT
    // .staticCall — a real on-chain buy inside a "safety check" with broken NaN tax
    // math. Verified zero live callers; deleted from tokenSafety.ts (D-DELETE-LEGACY).
    hasMaxWalletOrTxLimits,
    // simulateSell REMOVED (Phase 24 plan 24-11, AUD-BUY-007, D-52): the dead "simulation" sent a
    // real approve of the whole balance outside withNonceLock; deleted from tokenSafety.ts.
} from './utils/tokenSafety';
import {
    // Plan 18-CR-01b fix-along: `checkHoneypotForChain` was dropped from the
    // V2 + V3 parallel banks because the on-chain `simulateHoneypotRoundtrip`
    // gate (Option D) is now the authoritative honeypot check. The import
    // was removed to satisfy tsc --noEmit strictness on unused imports.
    isLiquidityLockedForChain,
    simulateSwapForChain,
    isLiquiditySufficientForChain,
    isKnownBadTokenForChain,
    checkTokenMetadataForChain,
    // STOP-THE-LINE-01 + STOP-THE-LINE-03 (plan 21.1-03): the
    // hasHighTransferTaxForChain import was REMOVED — both the V2 (:303) and V3
    // (:610) call sites were deleted and the function itself was deleted from
    // tokenSafety.ts (zero callers, harmful dead code, D-ROLLBACK).
    hasMaxWalletOrTxLimitsForChain,
    // isBlacklistedTokenForChain REMOVED (Phase 24 plan 24-11, AUD-BUY-013, OD-30, D-14): the anti-bot
    // selector scan could never match; the alerts and logs say "Antibot: not checked".
} from './utils/tokenSafety';
// HONEY-07 / HONEY-08 (plan 18-10): the in-place V2 + V3 gate replacements
// dispatch through simulateHoneypotRoundtrip in src/utils/honeypot/index.ts.
// V2 path: 3-arg call (ctx, dex, token); V3 path: 4-arg call passing the
// runtime feeTier through to simulateViaContractV3 (iter-2 Blocker #1).
import { simulateHoneypotRoundtrip } from './utils/honeypot';
// HONEY-12 (plan 18-10): 9th gate on V2 parallel bank (6th on V3 parallel bank).
// Detects mutable-tax / blacklist / pause / max-wallet setter selectors in the
// token bytecode — closes the owner-flips-tax-mid-position attack vector that
// the buy->sell roundtrip cannot catch.
import { isMutableTokenForChain } from './utils/honeypot/bytecodeScan';
// Plan 18-CR-03 fix-along: defense-in-depth sanitizer applied at alert sites
// for any reason/revert string that flows into Telegram markdown + dashboard WS.
import { sanitizeReason } from './utils/honeypot/sanitize';
import { escapeTelegramMarkdown } from './utils/telegramMarkdown';
import { redactText } from './utils/redact';
// BLOCKLIST REMOVED (Phase 24 plan 24-11, AUD-BUY-013, OD-30, D-14): two empty sets nothing filled;
// src/utils/blocklist.ts is deleted and the alerts and logs say "Blocklist: not checked".
import { sendTelegramAlert } from './utils/notifier';
import { sendCtxAlert } from './utils/notifier';
import {
    db,
    insertTradeInTransaction,
    isTokenSniped,
    selectOpenBuyOfToken,
    updateTradeStatusById,
    getTradeById,
    upsertExitState,
    selectClosedBeforeRowIntents,
    writeClosedBeforeRowRecords,
    getLpBaseline,
    getPauseState,
    setPauseState,
    forceWalCheckpoint,
    getResumeExitMonitorTrades,
    getResumeAntiRugTrades,
    claimOrCheckDbOwner,
    closeZeroBalancePosition,
    hasUnresolvedExitAttempt,
    setBuyGasWei,
    insertBuyIntent,
    appendIntentHash,
    resolveBuyIntent,
    selectUnresolvedIntents,
    getBuyIntent,
    parseIntentHashes,
    ownIntentHashes,
    insertTradeAndLinkIntent,
    insertTradeAndHoldIntent,
    resolveHeldIntentLanded,
    getIntentPoolForTrade,
    UNRESOLVED_INTENT_STATES,
} from './utils/db';
import type { BuyIntentRow, ClosedSellRecord, InsertTradeParams, IntentSignedHash } from './utils/db';
import type { BroadcastHandle, FinalityHandler, SignedAttempt } from './utils/mevStrategies/types';
import { BuyGasAboveMaxError } from './utils/mevStrategies/types';
// Phase 20 / OPS-LIVE-01 + OPS-LIVE-02 — preflight is called before chain-context
// creation; checkWalletBalance is reused inside the mid-run setInterval so the
// floor formula lives in one place (D-BALANCE-FLOOR / W4 fix per Plan 20-02).
import { preflight, checkWalletBalance, checkEntryExitAffordability } from './preflight';
// Phase 20 / OPS-LIVE-02 — mid-run undercut broadcasts pause_state_change so the
// dashboard banner (Plan 20-05/06) reacts within one WS round-trip.
import { broadcast } from './api/ws/broadcaster';
import { logger } from './utils/logger';
import { getProvider, getWallet, type WsSubscriber } from './utils/provider';
import { chunkRanges, getLogsChunked } from './utils/logRange';
import { withinRpcTimeout } from './utils/boundedRequest';
import { scanForWalletNonce } from './utils/walletNonceScan';
import { FACTORY_ABI, ROUTER_ABI, ERC20_ABI, PAIR_ABI, V3_FACTORY_ABI, V3_POOL_ABI, V3_SWAP_ROUTER_ABI, V3_QUOTER_V2_ABI } from './utils/abis';
import { sendTxWithRetry, createMevStrategy, escalatePrivateBuy } from './utils/txManager';
import type { TransactionReceipt, TransactionRequest } from 'ethers';
// Phase 21.3 / Plan 21.3-03 (STOP-THE-LINE-05-B/C): the deliberate buy's
// no-double-buy guard reconciles the REAL broadcast hash via reconcileInclusion +
// buildReconcileConfig('buy') (the independent higher buy ceiling + confirm window
// from plan 01). Plan 24-11 Task 4 (AUD-BUY-003, D-09): both deliberate legs take their floor from
// the one helper floorFromQuote (src/utils/minOut.ts), not from the exit ladder's computePublicMinOut.
import { reconcileInclusion, buildReconcileConfig, startInclusionRecheck, publicFeeOverrides } from './utils/mevStrategies/reconciliation';
// Phase 21.2 Plan 21.2-13 / WR-01 (D-NONCE-AUTHORITY-ALL): the buy entry path
// joins the bot-wide per-wallet nonce authority. Every signing submit — buys,
// sells, anti-rug, public fallback, approvals, partial sells — routes through
// withNonceLock so a buy and a concurrent same-wallet sell/anti-rug can never
// fetch getTransactionCount('latest') and sign against the SAME nonce.
import { NonceLockError, assertNonceLockBounds, withNonceLock } from './utils/nonceAuthority';
// Phase 24 plan 24-18 Task 2 (AUD-BUY-011, OD-29, D-46): the dashboard per-chain Stop, read by every buy entry point.
import { chainPoller, isChainStopped, registerChainPoller, stopAllChainPollers, type ChainPollerHandle } from './chainStop';
import { settleUnderLock } from './utils/txSettle';
import { clearAllTimers, hasExitMonitorTimer } from './utils/exitManager';
import {
    startExitMonitor,
    resumeExitMonitor,
    setExitWorkerWatchdog,
    exitGiveUpMs,
    stopMonitoringReorgedBuy,
    registerIntentPosition,
    rebindExitPosition,
    liveExitState,
    serializeExitState,
    reconcileExitAttempts,
    type IntentSellRecord,
} from './exitEngine';
import { positionDexUnresolved, storedPositionDex } from './utils/positionDex';
import { approvePrivately } from './utils/privateApproval';
import { intentRef, positionKey, tradeRef } from './utils/positionRef';
import { decodeReceipt } from './utils/receiptDecoder';
// Finding B layer 1 (D-WATCHDOG-ABORT): the watchdog is a self-contained liveness
// primitive in its own helper module (kept out of the heavy bot.ts import graph so
// it is independently unit-testable). bot.ts owns the budget knob + install call
// and re-exports the factory for callers/tests.
import { makeExitWatchdog } from './utils/exitWatchdog';
export { makeExitWatchdog } from './utils/exitWatchdog';
export type { ExitWatchdogOptions } from './utils/exitWatchdog';
import {
    ChainConfig,
    DexConfig,
    DexConfigV2,
    DexConfigV3,
    ChainContext,
    buildChainRegistry,
    createChainContext,
    getEnabledChains,
    isDexV2,
    isDexV3,
} from './chainRegistry';
// Phase 19 / Plan 19-05 — anti-rug wiring imports. snapshotLpBaseline writes
// the V2/V3 LP baseline at buy success; registerAntiRugPosition hooks the
// position into the per-chain WS dispatch; verifyAllowlistAtStartup is the
// D-LIST-VERIFY startup-time getCode() audit per chain;
// startChainAntiRugListener arms the WS lifecycle.
import { snapshotLpBaseline, readLpBaseline, persistLpBaseline, type LpBaselineReading } from './anti-rug/lpBaseline';
import { registerAntiRugPosition, startChainAntiRugListener, rebindAntiRugPosition, getRegisteredPositions, stopAntiRugHttpPollers } from './anti-rug/detector';
import { findAllowlistEntriesWithoutCode, verifyAllowlistAtStartup } from './anti-rug/allowlist';
import {
    canSnipe,
    recordSnipe,
    reserveRiskBudget,
    releaseRiskBudget,
    evaluateDeliberateBuyGuards,
    DELIBERATE_BUY_GUARDS,
    type RiskReservation,
} from './riskManager';
import { isCircuitBreakerTripped, restoreCircuitBreakers } from './anti-rug/circuitBreaker';
import { recordDryRunOutcomes, DRY_RUN_OUTCOME_INTERVAL_MS } from './anti-rug/dryRunOutcomes';
import * as readline from 'readline';
import { assertEnvNumbers, assertEnvRules, EnvRuleError, readEnvNumber } from './utils/envNumber';
import { FloorRefused, floorFromQuote, pctToBps } from './utils/minOut';
import { startApiServer } from './api/server';
import { startTelegramListener, TelegramListenerHandle } from './telegramListener';

const log = logger.child({ module: 'bot' });

// ---------------------------------------------------------------------------
// V3 helper functions (QuoterV2 pricing, liquidity wait, min liquidity check)
// ---------------------------------------------------------------------------

async function getV3Price(ctx: ChainContext, quoterAddress: string, tokenAddress: string, feeTier: number, amount: bigint): Promise<bigint | null> {
    const quoter = new Contract(quoterAddress, V3_QUOTER_V2_ABI, ctx.httpProvider);
    try {
        const quoteParams = {
            tokenIn: tokenAddress,
            tokenOut: ctx.chain.wethAddress,
            amountIn: amount,
            fee: feeTier,
            sqrtPriceLimitX96: 0n,
        };
        const [amountOut] = await quoter.quoteExactInputSingle.staticCall(quoteParams);
        return amountOut;
    } catch {
        return null; // Pool illiquid or quoter revert (Pitfall 3)
    }
}

export async function waitForLiquidity(ctx: ChainContext, poolAddress: string, blockNumber: number): Promise<boolean> {
    const pool = new Contract(poolAddress, V3_POOL_ABI, ctx.httpProvider);

    // D-02: Same-block check first -- atomic launch scripts emit PoolCreated + Mint in one block
    try {
        const mintFilter = pool.filters.Mint();
        const existingMints = await pool.queryFilter(mintFilter, blockNumber, blockNumber);
        if (existingMints.length > 0) {
            ctx.log.info({ pool: poolAddress, block: blockNumber }, 'Mint found in same block as PoolCreated');
            return true;
        }
    } catch (e) {
        ctx.log.warn({ err: e, pool: poolAddress }, 'Error querying same-block Mints, falling through to subscription');
    }

    // D-01: Subscribe + timeout for future Mints (30 seconds)
    // Plan 24-25 Task 3 (AUD-BUY-054, IN-04): the watch is started by watchPoolMints, whose failure is
    // caught here: a watch that cannot start (its WebSocket provider was destroyed, as a reconnect leaves
    // it) drops the pool (no liquidity) instead of rejecting unhandled, which the process backstop would
    // turn into a shutdown of the whole bot. The watch is stopped once, on a Mint or the timeout.
    return new Promise<boolean>((resolve) => {
        let settled = false;
        let stopWatch: (() => void) | null = null;
        const finish = (hasLiquidity: boolean): void => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            stopWatch?.(); // Pitfall 7: prevent stale callbacks
            resolve(hasLiquidity);
        };
        const timeout = setTimeout(() => {
            ctx.log.info({ pool: poolAddress }, 'Mint timeout (30s), dropping opportunity');
            finish(false);
        }, 30_000);

        watchPoolMints(ctx, poolAddress, () => {
            if (settled) return;
            ctx.log.info({ pool: poolAddress }, 'Mint event received, proceeding to snipe');
            finish(true);
        }).then(
            (stop) => {
                if (settled) stop();
                else stopWatch = stop;
            },
            (err: unknown) => {
                if (settled) return;
                ctx.log.warn(
                    { err, pool: poolAddress, op: 'dex.v3.mint-watch.failed' },
                    'The Mint watch could not start (its provider is gone): dropping the opportunity',
                );
                finish(false);
            },
        );
    });
}

/** The V3 pool's Mint event topic (computed at first use). */
let v3MintTopic: string | null = null;
function mintTopic(): string {
    if (v3MintTopic === null) v3MintTopic = new ethers.Interface(V3_POOL_ABI).getEvent('Mint')!.topicHash;
    return v3MintTopic;
}

/** The socket internals of a WebSocketProvider the acknowledged Mint subscription uses. */
interface MintSocketProvider {
    send(method: string, params: unknown[]): Promise<unknown>;
    _register(filterId: unknown, subscriber: { _handleMessage(message: unknown): void }): void;
    readonly destroyed: boolean;
}

/**
 * Plan 24-25 Task 3 (AUD-BUY-054, IN-04): start watching `pool` for a Mint, calling `onMint` for each;
 * resolves to the function that stops the watch, and rejects when the watch cannot start.
 * On a WebSocket provider the bot sends the eth_subscribe itself and waits for the node's
 * acknowledgement, as the rug-log subscription does (src/anti-rug/detector.ts subscribeRugLogs): ethers'
 * Contract.on() resolves before the node answers and keeps its eth_subscribe request with no handler,
 * so on a destroyed provider ("provider destroyed; cancelled request") that request rejected unhandled
 * (twice: its stop() chains on it again). A provider without the socket internals (no WebSocket: the
 * HTTP provider's polling listener; a test stub) is watched through Contract.on(), caught.
 */
async function watchPoolMints(ctx: ChainContext, pool: string, onMint: () => void): Promise<() => void> {
    const ws = ctx.wsProvider;
    const sp = ws as unknown as Partial<MintSocketProvider> | null;
    if (ws && sp && typeof sp.send === 'function' && typeof sp._register === 'function') {
        const socket = sp as MintSocketProvider;
        const id = await socket.send('eth_subscribe', ['logs', { address: pool, topics: [mintTopic()] }]);
        if (socket.destroyed) throw new Error('the WebSocket provider was destroyed while the Mint watch subscribed');
        let active = true;
        socket._register(id, {
            _handleMessage: () => {
                if (active) onMint();
            },
        });
        return () => {
            active = false;
            if (!socket.destroyed)
                void Promise.resolve()
                    .then(() => socket.send('eth_unsubscribe', [id]))
                    .catch(() => undefined);
        };
    }
    const contract = new Contract(pool, V3_POOL_ABI, ws || ctx.httpProvider);
    const listener = (): void => onMint();
    await contract.on('Mint', listener);
    return () => {
        void Promise.resolve()
            .then(() => contract.off('Mint', listener))
            .catch((err: unknown) => ctx.log.warn({ err, pool, op: 'dex.v3.mint-watch.stop-failed' }, 'The Mint watch could not be removed'));
    };
}

/** A V3 pool the liquidity gate judges: its address, the target token and its DEX (the quoter). */
export interface V3PoolRef {
    address: string;
    token: string;
    dex: DexConfigV3;
}

/** The V3 liquidity gate's verdict: whether it passes, what it measured, and why it refused. */
export interface V3LiquidityVerdict {
    pass: boolean;
    measured: string;
    reason?: string;
}

/**
 * The ONE V3 liquidity gate (plan 24-11 Task 3, AUD-BUY-017, OD-31, D-11): the V3 handler and the
 * Telegram alpha path both call it, so the alpha check and the handler's gate can never drift.
 *
 * Plan 24-11 Task 6 (AUD-BUY-015, OD-30, D-14; UFV-07 agrees, D-49): a real depth check against the
 * per-chain <PREFIX>_MIN_LIQUIDITY (ctx.chain.minLiquidityThreshold), in wei. The measure is the
 * WETH the pool can actually pay a seller of the token, across every tick:
 *   1. QuoterV2 quoteExactOutputSingle(token -> WETH, amount = threshold, no price limit): the token
 *      input that buys exactly the threshold in WETH. With no price limit QuoterV2 requires the
 *      whole output, so a pool that cannot pay the threshold reverts here;
 *   2. quoteExactInputSingle(token -> WETH, amountIn = that input): the WETH that input really
 *      delivers, which must be at least the threshold (a second, independent read of the same depth,
 *      so a quoter that answered a partial fill without reverting cannot pass the gate).
 * The measured depth is step 2's WETH. Any failure (a revert, an RPC error, a zero input) refuses
 * (fail closed). Not used: the pool's in-range liquidity() and slot0 (a narrow position at the
 * current tick inflates in-range liquidity with almost no capital) and "the quoter did not revert"
 * on an exact-input buy quote (UFV-07: a 0.01 WETH pool answered a 0.5 ETH exact-input quote).
 */
export async function v3LiquidityGate(ctx: ChainContext, pool: V3PoolRef, feeTier: number): Promise<V3LiquidityVerdict> {
    const threshold = ethers.parseEther(ctx.chain.minLiquidityThreshold);
    const quoter = new Contract(pool.dex.quoterAddress, V3_QUOTER_V2_ABI, ctx.httpProvider);
    const refuse = (measured: string, detail: string): V3LiquidityVerdict => {
        ctx.log.info(
            { op: 'buy.skip.liquidity-v3-depth', token: pool.token, pool: pool.address, feeTier, threshold: threshold.toString(), measured, detail },
            'V3 pool depth below the minimum liquidity',
        );
        return { pass: false, measured, reason: 'liquidity-v3-depth' };
    };
    let tokensIn: bigint;
    try {
        const [amountIn] = await quoter.quoteExactOutputSingle.staticCall({
            tokenIn: pool.token,
            tokenOut: ctx.chain.wethAddress,
            amount: threshold,
            fee: feeTier,
            sqrtPriceLimitX96: 0n,
        });
        tokensIn = BigInt(amountIn);
    } catch (err) {
        return refuse('0', `the pool cannot pay ${threshold} wei WETH to a seller: ${err instanceof Error ? err.message.slice(0, 120) : String(err)}`);
    }
    if (tokensIn <= 0n) return refuse('0', 'the exact-output quote answered a zero input');
    let delivered: bigint;
    try {
        const [amountOut] = await quoter.quoteExactInputSingle.staticCall({
            tokenIn: pool.token,
            tokenOut: ctx.chain.wethAddress,
            amountIn: tokensIn,
            fee: feeTier,
            sqrtPriceLimitX96: 0n,
        });
        delivered = BigInt(amountOut);
    } catch (err) {
        return refuse('0', `the exact-input re-check failed: ${err instanceof Error ? err.message.slice(0, 120) : String(err)}`);
    }
    if (delivered < threshold) return refuse(delivered.toString(), `${tokensIn} token wei deliver only ${delivered} wei WETH`);
    return { pass: true, measured: delivered.toString() };
}

// ---------------------------------------------------------------------------
// submitBuyTx — the nonce-locked BUY-submit seam (Phase 21.2-13 / WR-01)
// ---------------------------------------------------------------------------
//
// D-NONCE-AUTHORITY-ALL: the buy entry path was the one signing submit that
// bypassed the per-wallet nonce authority (the V2 + V3 swap submits called
// sendTxWithRetry directly, OUTSIDE any lock). A buy and a concurrent same-wallet
// sell/anti-rug (different tokens) could both fetch getTransactionCount('latest')
// before either landed and sign two txs against ONE nonce — the cross-submit
// collision the lock exists to close. The strategy's per-attempt stop-on-advance
// only catches advancement on the NEXT attempt, not the initial collision.
//
// Both buy sites now call this helper. It wraps the submit in
// withNonceLock(ctx.chain.name, ctx.wallet.address, …), mirroring the sell-side idiom
// (executePublicFallbackSell / executePartialSell). NO DOUBLE-LOCK: the buy sites
// (handleNewPairForChain / handleNewV3PoolForChain — the top-level pair/pool event
// handlers) are NOT nested inside any other same-wallet withNonceLock hold, so this
// is a single-level acquire (the CR-01 re-entrant-deadlock class does not apply).
// sendTxWithRetry still owns nonce-safe retry (re-fetch 'latest' per attempt); the
// lock only guarantees no two same-wallet submits run concurrently.
// Phase 21.3 / Plan 21.3-03 (STOP-THE-LINE-05-B/D, D-BUY-INCLUSION-PRIVATE-FIRST):
// the SNIPE vs DELIBERATE distinction lives entirely in the CALLER — the gating
// (enforceEntryExitAffordability's `mode`) and what the caller does on a throw (a
// snipe fails clean; the deliberate path runs the no-double-buy guard + public
// fallback). submitBuyTx does NOT branch on mode — both modes route through the
// SAME nonce-locked private submit.
// IN-01 (21.3-06): the former `_mode` parameter was dead (`_`-prefixed, never read)
// and implied a behavioral switch that did not exist. Dropped, along with its two
// snipe call-site arguments. `BuyMode` is retained — it is the type of
// enforceEntryExitAffordability's `mode`, which IS load-bearing.
export type BuyMode = 'snipe' | 'deliberate';

// ---------------------------------------------------------------------------
// One gas basis for a buy: the chain maxGasLimit (Phase 24 plan 24-12, AUD-TX-027, OD-72, D-18)
// ---------------------------------------------------------------------------

/**
 * Check a buy's gas limit (the node's estimate, which ethers populateTransaction fills, or the
 * explicit estimate of the deliberate public leg) against the chain's `gas.maxGasLimit`, the basis
 * the entry gate prices the buy and the exit at. At or below it the buy goes on with min(estimate,
 * maxGasLimit), the estimate; a transaction with no gas limit gets maxGasLimit. Above it the buy is
 * skipped before anything is signed: logged `buy.skip.gas-above-max`, alerted, and a
 * BuyGasAboveMaxError thrown (a skip, never a failure or "not landed").
 */
async function capBuyGasLimit(ctx: ChainContext, tx: TransactionRequest, token: string, route: string): Promise<TransactionRequest> {
    const maxGasLimit = ctx.chain.gas.maxGasLimit;
    if (tx.gasLimit === undefined || tx.gasLimit === null) return { ...tx, gasLimit: maxGasLimit };
    const estimate = BigInt(tx.gasLimit);
    if (estimate <= maxGasLimit) return { ...tx, gasLimit: estimate };
    const reason = `its gas estimate ${estimate} exceeds the chain maxGasLimit ${maxGasLimit}`;
    ctx.log.error(
        { op: 'buy.skip.gas-above-max', token, chain: ctx.chain.name, route, estimate: estimate.toString(), maxGasLimit: maxGasLimit.toString() },
        'Buy SKIPPED: the gas estimate exceeds the chain maxGasLimit (the one gas basis the entry gate and the exit reserve use); nothing was sent',
    );
    await sendCtxAlert(ctx, `*Buy SKIPPED* \`${token}\` on ${ctx.chain.name} (${route}): ${reason}; nothing was sent.`);
    throw new BuyGasAboveMaxError(estimate, maxGasLimit, `buy skipped: ${reason}`);
}

/**
 * The buy's transaction builder, capped at the chain maxGasLimit (capBuyGasLimit). Plan 24-25 Task 2
 * (AUD-BUY-047, WR-02, D-46, D-26; AUD-BUY-045, CR-04, D-63): every build (the first attempt's and each
 * later attempt's rebuild, BroadcastHandle.rebuild) ends with `refuseAttempt`, the live Stop, pause and
 * shutdown check of its caller, which throws to refuse that attempt's signature. Only a new signature is
 * refused: an attempt already sent still settles, decided from chain truth by the caller.
 */
function cappedBuyBuilder(
    ctx: ChainContext,
    txBuilder: () => Promise<TransactionRequest>,
    token: string,
    route: string,
    refuseAttempt: () => void,
): () => Promise<TransactionRequest> {
    return async () => {
        const tx = await capBuyGasLimit(ctx, await txBuilder(), token, route);
        refuseAttempt();
        return tx;
    };
}

/**
 * Plan 24-31 Task 1 (AUD-EXIT-049, 24-REVIEW.md WR-75; D-57, D-12): a buy intent could not append the hash of a D-57
 * anti-rug transaction that takes its settling nonce over (a busy or failing database). That transaction is another
 * op's, not this buy's, and its own exit attempt holds it: the failure is logged (tx.takeover.record-failed) and
 * alerted once per buy (never awaited), and nothing is thrown, so the taker still sends. The intent's later chain-truth
 * decision finds the wallet's transaction at its nonce without it; the alert names it for the operator.
 */
function takeoverAppendFailed(
    ctx: ChainContext,
    f: { intentId: number; lenderOp: string; token: string; hash: string; nonce: number; takerOp: string },
    err: unknown,
    once: { sent: boolean },
): void {
    ctx.log.error(
        {
            op: 'tx.takeover.record-failed',
            where: 'buy-intent',
            intentId: f.intentId,
            lenderOp: f.lenderOp,
            takerOp: f.takerOp,
            token: f.token,
            hash: f.hash,
            nonce: f.nonce,
            err,
        },
        `Buy intent ${f.intentId} could not record the takeover transaction ${f.hash} of ${f.takerOp} at nonce ${f.nonce}; the takeover is sent anyway`,
    );
    if (once.sent) return;
    once.sent = true;
    sendCtxAlert(
        ctx,
        `*[TAKEOVER NOT RECORDED]* \`${f.token}\` on ${ctx.chain.name}: the buy (intent ${f.intentId}, op ${f.lenderOp}) could not record the anti-rug transaction ${f.hash} (${f.takerOp}) ` +
            `that takes its nonce ${f.nonce} over (${err instanceof Error ? err.message : String(err)}). The anti-rug transaction is sent anyway. If the buy is later reported as a nonce used by another transaction, that transaction is this anti-rug one.`,
    ).catch((e: unknown) =>
        ctx.log.warn({ err: e, op: 'tx.takeover.alert-failed', intentId: f.intentId }, 'The takeover-not-recorded alert could not be sent'),
    );
}

/**
 * The one snipe buy submit: under the wallet's nonce lock, the Stop/pause/shutdown check, the held-token
 * and risk re-checks, the D-12 write-ahead intent row, then the strategy's escalation.
 *
 * Plan 24-25 Task 2 (AUD-BUY-053, WR-08, D-12, D-ROLLBACK): `intent` is required. The intent-less branch
 * (a buy signed with no intent row, no held-token and no risk re-check) is deleted; a call without an
 * intent throws before the lock is taken, and nothing is signed.
 */
export async function submitBuyTx(
    ctx: ChainContext,
    rawTxBuilder: () => Promise<TransactionRequest>,
    broadcast: BroadcastHandle | undefined,
    intent: BuyIntentHandle,
): Promise<string> {
    if (!intent) throw new Error('submitBuyTx: a buy needs its write-ahead intent (D-12); nothing was signed');
    // AUD-TX-027 (OD-72, D-18): every snipe's gas limit is capped at the chain maxGasLimit; a buy whose
    // estimate exceeds it is skipped before anything is signed.
    const txBuilder = cappedBuyBuilder(ctx, rawTxBuilder, intent.token, intent.source, () => refuseIfStoppedOrPaused(ctx, 'attempt'));
    // AUD-TX-003 (OD-17, D-02): a buy escalation; it yields the wallet to an anti-rug exit queued in
    // the lock's priority lane once its current attempt can no longer land (NONCE_LOCK_PREEMPTED).
    const handle: BroadcastHandle = broadcast ?? {};
    handle.leg = 'buy';
    // Plan 24-12 Task 10 (D-57): the token is named in the buy settle's takeover grant and alerts.
    handle.token = intent.token;
    return withNonceLock(
        ctx.chain.name,
        ctx.wallet.address,
        async () => {
            // D-12 (plan 24-10, AUD-DB-004; OD-18): the write-ahead intent, inside the nonce lock and before
            // the strategy runs. better-sqlite3 commits it before the next line, so from here on a crash,
            // kill or stop leaves a durable record that boot reconciliation checks against the chain.
            // created_block is the head now: the lower bound of the reconciliation's nonce-identity scan.
            const createdBlock = await ctx.httpProvider.getBlockNumber();
            // Plan 24-18 Task 2 (AUD-BUY-011, OD-29, D-46; review concern L425@0b6e6a0): a buy that passed
            // its entry checks and then waited for this lock while the operator pressed Stop for the chain
            // (or the global pause) is dropped here, after the last await and before the intent row and the
            // first signature; its handler then releases the claim and the risk reservation.
            refuseIfStoppedOrPaused(ctx);
            // Plan 24-10 Task 6 (AUD-BUY-004, OD-28, D-13): re-checked inside the lock, in the same
            // synchronous step as the intent insert: a token this chain already holds (its trades row), or
            // one with an unresolved buy intent (a buy whose outcome is still open, from this process or
            // an earlier one), is not bought again.
            refuseIfTokenHeld(ctx, intent.token);
            // Plan 24-10 Task 7 (AUD-BUY-010, OD-28, D-13): the caps are re-checked inside the lock without
            // this buy's own reservation, and the reservation is handed to the intent row in the same
            // synchronous step that inserts it (no await between): from here the intent carries the slot
            // and the exposure, so the buy is counted exactly once (riskManager.ts, the hand-over rule).
            const recheck = canSnipe(ctx.chain.name, ctx.chain.snipeAmount, ctx.chain.maxCapital, { exclude: intent.reservation ?? null });
            if (!recheck.allowed)
                throw new BuySkipError('buy.skip.risk', `the risk re-check inside the wallet lock refused the buy (${recheck.reason}: ${recheck.details})`);
            const id = Number(
                insertBuyIntent.run({
                    chain: ctx.chain.name,
                    token: intent.token,
                    wallet: ctx.wallet.address,
                    source: intent.source,
                    poolType: intent.poolType,
                    dexName: intent.dexName,
                    feeTier: intent.feeTier,
                    pairOrPool: intent.pairOrPool,
                    amountInWei: intent.amountInWei.toString(),
                    createdBlock,
                }).lastInsertRowid,
            );
            intent.id = id;
            releaseRiskBudget(intent.reservation);
            // Each attempt's signed hash, nonce and validity window are appended BEFORE its send (the
            // strategies' onSigned hook): a Flashbots bundle's last target block, else the swap deadline.
            // Plan 24-12 Task 10 (D-57): an anti-rug transaction that takes this buy's settling nonce over is
            // appended too, tagged takeover (it extends no window), before it is broadcast. Plan 24-30 Task 2
            // (AUD-TX-052, D-600): the bloXroute nonce cancel's own transfer is appended tagged cancel, never as a
            // buy hash (a status-1 receipt of it is not a landed buy).
            // Plan 24-31 Task 1 (AUD-EXIT-049, 24-REVIEW.md WR-75, D-57): a takeover-tagged hash that cannot be appended is
            // logged and alerted (takeoverAppendFailed), never thrown to the anti-rug taker; this buy's own hashes still throw.
            const takeoverAlert = { sent: false };
            handle.onSigned = (a) => {
                const el =
                    a.takeover !== undefined
                        ? { hash: a.hash, nonce: a.nonce, takeover: a.takeover }
                        : a.cancel === true
                          ? { hash: a.hash, nonce: a.nonce, cancel: true as const }
                          : a.lastTargetBlock !== undefined
                            ? { hash: a.hash, nonce: a.nonce, lastTargetBlock: a.lastTargetBlock }
                            : { hash: a.hash, nonce: a.nonce, deadlineTs: intent.deadlineTs };
                if (a.takeover !== undefined) {
                    try {
                        appendIntentHash.run(id, el);
                        inFlightBuys.add(id);
                    } catch (err) {
                        takeoverAppendFailed(
                            ctx,
                            { intentId: id, lenderOp: 'buy.snipe', token: intent.token, hash: a.hash, nonce: a.nonce, takerOp: a.takeover.by },
                            err,
                            takeoverAlert,
                        );
                    }
                    return;
                }
                appendIntentHash.run(id, el);
                inFlightBuys.add(id);
            };
            try {
                return await sendTxWithRetry(txBuilder, ctx, undefined, undefined, undefined, undefined, handle);
            } catch (e) {
                // D-13: an intent that never reached 'signed' (a refusal or failure before anything was
                // signed) is resolved not-landed in this same synchronous step, still inside the lock, so
                // it holds nothing; a signed one is left to chain truth.
                const row = getBuyIntent.get(id);
                if (row && row.state === 'claimed') {
                    resolveBuyIntent.run({
                        id,
                        state: 'not-landed',
                        reason: `refused-before-sign: ${(e instanceof Error ? e.message : String(e)).slice(0, 300)}`,
                    });
                } else if (row && row.state === 'signed' && !isBuyPreempted(e) && handle.sendStarted === true) {
                    // Plan 24-10 Task 4 (AUD-BUY-002, OD-27, D-12): a signed buy that threw after an attempt's
                    // send started (the strategy sets the handle's sendStarted right before its first network
                    // send; a hash that was signed but never sent, such as a bundle whose simulation failed,
                    // cannot land) while
                    // one of its recorded windows is still open could still land on this nonce, so the lock
                    // (and the claim) is kept and the chain re-checked each block until a receipt appears, the
                    // nonce is used, or every window has passed (bounded by the window itself); the handler
                    // then decides the outcome from chain truth. AUD-TX-008's bounded relay call keeps freeing
                    // the lock when nothing was sent.
                    await holdWhileBuyCanLand(ctx, row, e);
                }
                throw e;
            }
        },
        { op: 'buy.snipe' },
    );
}

/**
 * D-12 (plan 24-10, AUD-DB-004): what a buy handler's write-ahead intent records. `id` is filled by
 * submitBuyTx once the row is inserted (null until then, and when the buy failed before it).
 */
export interface BuyIntentHandle {
    token: string;
    source: string;
    poolType: 'v2' | 'v3';
    dexName: string;
    feeTier: number | null;
    pairOrPool: string;
    amountInWei: bigint;
    /** The swap deadline (unix seconds): the validity window of a public or bloXroute transaction. */
    deadlineTs: number;
    id: number | null;
    /** Plan 24-10 Task 7 (D-13): the handler's risk reservation, handed to the intent row at its insert. */
    reservation?: RiskReservation | null;
}

// ---------------------------------------------------------------------------
// In-flight buys and their shutdown drain (D-12, plan 24-10 Task 3(c), AUD-DB-004)
//
// A buy is in flight from its first signed hash (onSigned) until its handler wrote the trades row and
// armed the position (exit_state, lp_baseline), or gave up. The first shutdown signal waits for the in-flight buys (registerShutdownDrain
// 'in-flight-buys', within SIGINT_GRACE_MS); a buy still in flight at the deadline is logged as left
// to the boot reconciliation of the next start (its intent row holds every signed hash). A second
// signal still forces the exit.
// ---------------------------------------------------------------------------

const inFlightBuys = new Set<number>();
const inFlightWaiters: Array<() => void> = [];

function endInFlightBuy(id: number | null): void {
    if (id === null || !inFlightBuys.delete(id)) return;
    if (inFlightBuys.size === 0) for (const w of inFlightWaiters.splice(0)) w();
}

/** The drain: null when no buy is in flight, else a promise that settles when the last one ends. */
function drainInFlightBuys(): Promise<void> | null {
    if (inFlightBuys.size === 0) return null;
    log.info(
        { op: 'shutdown.drain.in-flight-buys', intents: [...inFlightBuys] },
        'Waiting for in-flight buys to write their trades row and arm the position before closing the database',
    );
    return new Promise<void>((resolve) => inFlightWaiters.push(resolve));
}

function reportInFlightBuysLeft(): void {
    if (inFlightBuys.size === 0) return;
    log.warn(
        { op: 'shutdown.drain.in-flight-buys-left', intents: [...inFlightBuys] },
        'Buys still in flight at the shutdown deadline: left to the boot reconciliation of the next start (their intent rows hold every signed hash)',
    );
}

// ---------------------------------------------------------------------------
// One submission per chain:token (plan 24-10 Task 6, AUD-BUY-004, OD-28, D-13, AC-29)
//
// Each buy handler claims `<chain>:<token lowercase>` synchronously, before its first await, and
// releases the claim when it returns (a checksummed and a lowercase address are the same token; the
// same token on two chains is two claims). While a claim is held, a second detection of the token on
// that chain (the WebSocket listener and the HTTP poller, a V2 pair and a V3 pool, a Telegram alpha
// drop and a factory event) is skipped with op buy.skip.claimed. Inside the nonce lock, right before
// the intent row, the handler re-checks the token's trades row and any unresolved buy intent of the
// same chain and token (refuseIfTokenHeld): after a recorded buy the row holds the token, and after a
// buy whose outcome is still open its intent row does, so the in-memory claim is never kept past its
// handler (a claim leaked by a crash path would block the token until a restart).
// ---------------------------------------------------------------------------

const buyClaims = new Set<string>();

function buyClaimKey(chain: string, token: string): string {
    return `${chain}:${token.toLowerCase()}`;
}

/**
 * Claim chain:token for this handler; null (logged) when another handler holds it, when the chain is
 * stopped from the dashboard, or when a shutdown began. Synchronous.
 */
function claimBuy(ctx: ChainContext, token: string, source: string): string | null {
    // Plan 24-25 Task 2 (AUD-BUY-045, CR-04, D-63): once a shutdown began (a signal, or the controlled
    // shutdown after an unhandled rejection or uncaught exception) no new buy starts.
    if (isShuttingDown()) {
        ctx.log.info({ op: 'buy.skip.shutting-down', token, chain: ctx.chain.name, source }, 'The bot is shutting down, skipping this detection');
        return null;
    }
    // Plan 24-18 Task 2 (AUD-BUY-011, OD-29, D-46): every buy entry point (the WebSocket factory
    // handlers, the HTTP pollers' dispatches, the Telegram alpha drops) reaches a buy handler here, its
    // first step: a chain stopped from the dashboard buys nothing.
    if (isChainStopped(ctx.chain.name)) {
        ctx.log.info({ op: 'buy.skip.chain-stopped', token, chain: ctx.chain.name, source }, 'Chain stopped from the dashboard, skipping this detection');
        return null;
    }
    const key = buyClaimKey(ctx.chain.name, token);
    if (buyClaims.has(key)) {
        ctx.log.info(
            { op: 'buy.skip.claimed', token, chain: ctx.chain.name, source },
            'Token already claimed by a buy in progress on this chain, skipping this detection',
        );
        return null;
    }
    buyClaims.add(key);
    return key;
}

function releaseBuyClaim(key: string): void {
    buyClaims.delete(key);
}

/**
 * Plan 24-10 Task 7 (AUD-BUY-010, D-13): what a buy handler holds while it runs, released by its
 * exported wrapper when it returns: the risk reservation taken before its first await (null once it is
 * handed to the buy's intent row, or when none was taken).
 */
interface BuyAttempt {
    reservation: RiskReservation | null;
}

/**
 * Plan 24-25 Task 6 (AUD-BUY-056, 24-REVIEW.md IN-07): what a buy handler came to, for the Telegram
 * alpha routing, which marks an address processed only on 'evaluated'.
 *   'evaluated'          the token itself was judged: bought, refused by a gate about the token (the
 *                        wrapped-native rule, already sniped, known bad, honeypot, the safety bank,
 *                        liquidity) or stopped after it was judged (a pause, a failed buy);
 *   'skipped-transient'  nothing was decided about the token, because of the bot's own passing state:
 *                        the D-13 claim held by another detection of it, or a risk-gate refusal
 *                        (cooldown, open-position cap, exposure, daily loss and the other limits).
 */
export type BuyHandlerOutcome = 'evaluated' | 'skipped-transient';

/** A buy refused inside the nonce lock because the chain already holds the token (D-13). Not a failure. */
/**
 * Plan 24-11 Task 4 (AUD-BUY-003, OD-15, D-27): the deliberate buy refused before sending anything,
 * because its private-leg quote gives no floor. The message ends "no buy was sent".
 */
export class DeliberateBuyRefused extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'DeliberateBuyRefused';
    }
}

/**
 * Plan 24-13 Task 1 (AUD-BUY-001, OD-26, D-24, D-12): what one deliberate buy has recorded so far, read
 * by executeDeliberateBuy's outcome step: its intent row (null until it is inserted inside the private
 * leg's nonce lock), the trades row its own insert returned, and the hash that row records.
 */
interface DeliberateRun {
    intentId: number | null;
    tradeId: number | null;
    landedHash: string | null;
}

/**
 * Plan 24-13 (operator ruling D-70, OD-26, OD-69; D-12, D-13): why the chain still holds the token for a
 * deliberate buy, or null. It holds it while it has an OPEN position in it (a buy row with status
 * 'pending', D-23: a held position after a failed exit included), because a full exit sells the wallet's
 * whole balance of the token, so two positions in one token cannot be exited apart; and while a buy of it
 * is still in flight (an unresolved buy intent, from this process or an earlier one), so one chain:token
 * never has two buys in flight. Lowercase compare. A token whose earlier buys are all closed ('sold') or
 * never landed ('failed') is not held. The ONE check both deliberate refusals use: before the typed
 * confirmation (checkDeliberateBuyGuards, so the operator is never asked to confirm a buy that will be
 * refused) and inside the nonce lock right before the intent row (refuseDeliberateIfHeld, for a snipe that
 * landed while the operator typed). Not one of D-26's guards: it cannot be overridden.
 */
function deliberateHeldReason(
    ctx: ChainContext,
    token: string,
): { reason: 'open-position' | 'intent-unresolved'; detail: string; tradeId: number | null; intentId: number | null } | null {
    const t = token.toLowerCase();
    const open = selectOpenBuyOfToken.get(t, ctx.chain.name) as { id: number; status: string } | undefined;
    if (open) {
        return {
            reason: 'open-position',
            detail: `the chain ${ctx.chain.name} still holds an open position in the token ${t} (trade ${open.id}); a deliberate buy cannot add to an open position`,
            tradeId: open.id,
            intentId: null,
        };
    }
    const intent = selectUnresolvedIntents.all().find((r) => r.chain === ctx.chain.name && r.token.toLowerCase() === t);
    if (intent) {
        return {
            reason: 'intent-unresolved',
            detail: `the token ${t} has an unresolved buy intent (${intent.id}, ${intent.state}) on ${ctx.chain.name}`,
            tradeId: null,
            intentId: intent.id,
        };
    }
    return null;
}

/** Log (op deliberate.skip.held) and alert a deliberate buy refused because the chain still holds the token (D-70); not awaited. */
function logDeliberateHeld(
    ctx: ChainContext,
    token: string,
    held: NonNullable<ReturnType<typeof deliberateHeldReason>>,
    where: 'before-confirmation' | 'in-lock',
): void {
    ctx.log.warn(
        {
            op: 'deliberate.skip.held',
            token,
            chain: ctx.chain.name,
            reason: held.reason,
            where,
            tradeId: held.tradeId,
            intentId: held.intentId,
            detail: held.detail,
        },
        `Deliberate buy REFUSED (${where}): ${held.detail}; nothing was sent. The bot keeps running.`,
    );
    sendCtxAlert(ctx, `*[DELIBERATE BUY REFUSED]* \`${token}\` on ${ctx.chain.name}: ${held.detail}; nothing was sent.`).catch((e: unknown) =>
        ctx.log.warn({ err: e, op: 'deliberate.alert-failed' }, 'The deliberate-buy alert could not be sent'),
    );
}

/**
 * Plan 24-13 Task 2 (AUD-SCRIPTS-004, OD-69, D-26; review L313@0b6e6a0, L318): the operator's typed
 * confirmation of ONE deliberate buy, produced only by confirmDeliberateBuy: the exact instruction (chain,
 * token, amount), the guards the operator overrode for it by typing OVERRIDE <guard>, and when. Checked
 * against the instruction at signing time (a mismatch refuses), so an override never applies to another
 * buy. `reservation` is the startup flow's forced risk reservation (left out of the signing-time guards,
 * which count the buy by its amount, and handed to the intent row). Never stored; never a standing switch.
 */
export interface DeliberateBuyAuthorization {
    chain: string;
    token: string;
    amountWei: bigint;
    overriddenGuards: readonly string[];
    confirmedAt: number;
    reservation?: RiskReservation | null;
}

/** The live pause flag and the chain's anti-rug circuit breaker, read now (the state the snipes read). */
function deliberateGuardState(ctx: ChainContext): { paused: boolean; breakerTripped: boolean } {
    return { paused: (getPauseState.get() as { paused: number }).paused === 1, breakerTripped: isCircuitBreakerTripped(ctx.chain.name) };
}

/**
 * Plan 24-13 Task 2 (D-26; review L312@0b6e6a0, L317, L318): inside the nonce lock, before the intent row
 * and the first signature. No authorization (a direct caller) means nothing overridden. An authorization
 * for another chain, token or amount refuses; any refusing guard not in overriddenGuards refuses with
 * DeliberateBuyRefused('<guard> refused at signing time; no buy was sent'), logged
 * deliberate.refused.at-sign and alerted; nothing is sent.
 *
 * Plan 24-25 Task 1 (AUD-BUY-048, WR-03, D-46): a chain stopped from the dashboard refuses first, with
 * guard 'chain-stopped', which no override covers. Plan 24-25 Task 1 (AUD-BUY-044, CR-03, D-26): the
 * public leg runs this check too, inside its own nonce lock right before it signs; `ownIntentId` is then
 * the buy's own intent row, left out of the in-flight buys (its amount is counted by itself), so the
 * buy does not refuse itself on the cooldown or the caps.
 */
function refuseDeliberateAtSign(
    ctx: ChainContext,
    token: string,
    amountWei: bigint,
    authorization: DeliberateBuyAuthorization | undefined,
    ownIntentId: number | null = null,
): void {
    const refuse = (guards: string[], why: string): never => refuseDeliberateSignature(ctx, token, amountWei, guards, why, 'no buy was sent');
    // Plan 24-25 Task 2 (AUD-BUY-045, CR-04, D-63): a shutdown that began refuses first (no override).
    if (isShuttingDown()) refuse(['shutting-down'], 'a shutdown of the bot began');
    if (isChainStopped(ctx.chain.name)) refuse(['chain-stopped'], `the chain ${ctx.chain.name} was stopped from the dashboard`);
    if (authorization) {
        const same =
            authorization.chain === ctx.chain.name && authorization.token.toLowerCase() === token.toLowerCase() && authorization.amountWei === amountWei;
        if (!same) {
            refuse(
                ['authorization'],
                `the authorization (${authorization.chain} ${authorization.token} ${authorization.amountWei}) does not match this buy (${ctx.chain.name} ${token} ${amountWei})`,
            );
        }
    }
    const overridden = new Set(authorization?.overriddenGuards ?? []);
    const refusing = evaluateDeliberateBuyGuards(
        ctx,
        { amountWei },
        { excludeReservation: authorization?.reservation ?? null, excludeIntentId: ownIntentId, state: deliberateGuardState(ctx) },
    ).filter((g) => !overridden.has(g));
    if (refusing.length > 0) refuse(refusing, `${refusing.join(', ')} refused at signing time`);
}

/**
 * Refuse a deliberate buy's signature: logged deliberate.refused.at-sign (guards, reason), alerted (not
 * awaited, D-33), and thrown as DeliberateBuyRefused('<why>; <outcome>').
 */
function refuseDeliberateSignature(ctx: ChainContext, token: string, amountWei: bigint, guards: string[], why: string, outcome: string): never {
    ctx.log.warn(
        { op: 'deliberate.refused.at-sign', token, chain: ctx.chain.name, guards, amountWei: amountWei.toString(), reason: why },
        `Deliberate buy REFUSED at signing time (${why}); ${outcome}`,
    );
    sendCtxAlert(ctx, `*[DELIBERATE BUY REFUSED AT SIGNING]* \`${token}\` on ${ctx.chain.name}: ${why}; ${outcome}.`).catch((e: unknown) =>
        ctx.log.warn({ err: e, op: 'deliberate.alert-failed' }, 'The deliberate-buy alert could not be sent'),
    );
    throw new DeliberateBuyRefused(`${why}; ${outcome}`);
}

/**
 * Plan 24-25 Task 2 (AUD-BUY-047, WR-02, D-26, D-46; AUD-BUY-045, CR-04, D-63): the end of every build of
 * a deliberate private attempt (cappedBuyBuilder), so no further private attempt is signed once a shutdown
 * began, the chain was stopped from the dashboard, or the live pause or circuit breaker refuses (each of
 * those two only when this buy's authorization did not override it; the risk guards were checked at the
 * first signature). Refuses through refuseDeliberateSignature; an attempt already sent is decided from
 * chain truth by executeDeliberateBuy.
 */
function refuseDeliberateAttempt(ctx: ChainContext, token: string, amountWei: bigint, authorization: DeliberateBuyAuthorization | undefined): void {
    const outcome = 'no further private attempt was signed (an attempt already sent settles from chain truth), and no public buy is sent';
    if (isShuttingDown()) refuseDeliberateSignature(ctx, token, amountWei, ['shutting-down'], 'a shutdown of the bot began', outcome);
    if (isChainStopped(ctx.chain.name))
        refuseDeliberateSignature(ctx, token, amountWei, ['chain-stopped'], `the chain ${ctx.chain.name} was stopped from the dashboard`, outcome);
    const overridden = new Set(authorization?.overriddenGuards ?? []);
    const state = deliberateGuardState(ctx);
    const refusing = [state.breakerTripped ? 'circuit-breaker' : null, state.paused ? 'pause' : null].filter(
        (g): g is string => g !== null && !overridden.has(g),
    );
    if (refusing.length > 0) refuseDeliberateSignature(ctx, token, amountWei, refusing, `${refusing.join(', ')} refused a further private attempt`, outcome);
}

/**
 * Inside the nonce lock, in the same synchronous step as the deliberate buy's intent insert (D-12, D-13,
 * D-70): the chain still holds the token (deliberateHeldReason) refuses with DeliberateBuyRefused, logged
 * deliberate.skip.held and alerted; nothing is sent.
 */
function refuseDeliberateIfHeld(ctx: ChainContext, token: string): void {
    const held = deliberateHeldReason(ctx, token);
    if (!held) return;
    logDeliberateHeld(ctx, token, held, 'in-lock');
    throw new DeliberateBuyRefused(`${held.detail}; no buy was sent`);
}

class BuySkipError extends Error {
    constructor(
        readonly op:
            | 'buy.skip.sniped'
            | 'buy.skip.intent-unresolved'
            | 'buy.skip.risk'
            | 'buy.skip.chain-stopped-at-sign'
            | 'buy.skip.paused-at-sign'
            | 'buy.skip.shutting-down',
        message: string,
        readonly intentId: number | null = null,
    ) {
        super(message);
        this.name = 'BuySkipError';
    }
}

/**
 * Plan 24-18 Task 2 (AUD-BUY-011, OD-29, D-46): inside the nonce lock, right before the intent row and
 * the first signature: throw BuySkipError when the chain is stopped from the dashboard
 * (buy.skip.chain-stopped-at-sign) or the bot is paused (buy.skip.paused-at-sign). Nothing was written
 * or signed; the handler's wrapper releases the claim and the reservation.
 *
 * Plan 24-25 Task 2 (AUD-BUY-045, CR-04, D-63): a shutdown that began refuses first
 * (buy.skip.shutting-down). (AUD-BUY-047, WR-02): the same check ends every build of the buy's
 * transaction (`at` 'attempt', cappedBuyBuilder), so no further escalation attempt is signed once the
 * chain is stopped, the bot paused or a shutdown began; an attempt already sent still settles, decided
 * from chain truth (submitBuyTx's catch, settleSnipeAfterError).
 */
function refuseIfStoppedOrPaused(ctx: ChainContext, at: 'sign' | 'attempt' = 'sign'): void {
    const when =
        at === 'sign'
            ? 'while the buy waited for the wallet; nothing was signed'
            : 'before this buy attempt was signed; no further attempt is signed (an attempt already sent settles from chain truth)';
    if (isShuttingDown()) throw new BuySkipError('buy.skip.shutting-down', `a shutdown of the bot began ${when}`);
    if (isChainStopped(ctx.chain.name))
        throw new BuySkipError('buy.skip.chain-stopped-at-sign', `the chain ${ctx.chain.name} was stopped from the dashboard ${when}`);
    if ((getPauseState.get() as { paused: number }).paused === 1) throw new BuySkipError('buy.skip.paused-at-sign', `the bot was paused ${when}`);
}

/** Inside the nonce lock: throw BuySkipError when the chain holds the token (a trades row or an unresolved intent). */
function refuseIfTokenHeld(ctx: ChainContext, token: string): void {
    const t = token.toLowerCase();
    if (isTokenSniped.get(t, ctx.chain.name)) throw new BuySkipError('buy.skip.sniped', `the token ${t} already has a trades row on ${ctx.chain.name}`);
    const open = selectUnresolvedIntents.all().find((r) => r.chain === ctx.chain.name && r.token.toLowerCase() === t);
    if (open)
        throw new BuySkipError(
            'buy.skip.intent-unresolved',
            `the token ${t} has an unresolved buy intent (${open.id}, ${open.state}) on ${ctx.chain.name}`,
            open.id,
        );
}

/** True for the error a buy escalation gives up with when it yields to an anti-rug exit (D-02). */
function isBuyPreempted(e: unknown): e is NonceLockError {
    return e instanceof NonceLockError && e.code === 'NONCE_LOCK_PREEMPTED';
}

/**
 * AUD-TX-003 (OD-17, D-02): a buy whose escalation yielded the wallet to an anti-rug exit. Its
 * attempt could no longer land (head past its last target block, no receipt, nonce not advanced),
 * so nothing was bought and nothing is retried. One log line and one alert; the payload carries only
 * public values. (24-10 releases the D-13 claim and reservation on this error.)
 */
async function reportBuyPreempted(ctx: ChainContext, token: string, kind: 'snipe' | 'deliberate', err: NonceLockError): Promise<void> {
    // Plan 24-12 Task 10 (D-57; plan check round 2): a buy whose settling nonce an anti-rug sell took over
    // (cause via 'nonce-takeover'). The settle already sent the ONE alert naming both transactions
    // (tx.preempted.antirug), so this sends none of its own.
    const cause = err.cause as { via?: string; takeoverHash?: string } | undefined;
    if (cause?.via === 'nonce-takeover') {
        ctx.log.warn(
            {
                op: 'buy.preempted-by-antirug',
                token,
                chain: ctx.chain.name,
                kind,
                via: 'nonce-takeover',
                takeoverHash: cause.takeoverHash ?? null,
                reason: err.message,
            },
            'Buy gave up for an anti-rug exit that took its settling nonce over: nothing was bought, and it is not retried',
        );
        return;
    }
    ctx.log.warn(
        { op: 'buy.preempted-by-antirug', token, chain: ctx.chain.name, kind, reason: err.message },
        'Buy gave up for an anti-rug exit: its attempt could no longer land, nothing was bought, and it is not retried',
    );
    await sendCtxAlert(
        ctx,
        `*[BUY PREEMPTED]* ${kind} buy of \`${token}\` gave up the wallet to an anti-rug exit: its attempt could no longer land, ` +
            'nothing was bought, and it is not retried.',
    );
}

// ---------------------------------------------------------------------------
// Buy finality repair (Phase 24 plan 24-05, AUD-TX-012, OD-54, D-04; review L129@0b6e6a0)
//
// A snipe's inclusion is reported provisionally: the handler writes the pending trades row and
// arms the exit monitor and anti-rug at once (arming is not delayed). The shared reconciliation
// re-checks the inclusion at <PREFIX>_CONFIRM_DEPTH and calls this repair with the outcome. It never
// takes the nonce lock (it signs nothing), so it runs while another op of the wallet holds it.
//   - final: nothing to do.
//   - relanded (the same signed transaction in another block): logged; a buy row stores no block.
//   - reorged-out: the position is not dropped while its transaction could still land (a public or
//     bloXroute transaction can return to a pool until its swap deadline or until its nonce is
//     taken; a Flashbots bundle cannot land after its last target block). It stays pending and armed
//     with one alert (op mev.inclusion.reorged-pending), and the repair re-checks each block: the
//     hash's receipt (landed again: kept), the token balance (above zero: kept as held, alerted),
//     the wallet nonce and the validity window. Once the window passed, or the nonce was taken by
//     another transaction, with a zero balance, the row is set 'failed' by its own id (D-23: the buy
//     never landed on the canonical chain), the reason reorged-out is carried by the log line
//     mev.inclusion.reorged-failed and the alert, and its exit monitor and anti-rug are stopped.
// The in-memory watch does not survive a restart; the durable records that replace it at boot are
// 24-10's buy intents (every signed hash), which boot reconciliation re-checks from chain truth.
//
// AUD-TX-031 (OD-54, D-04; REORG-REVIEW-01): the deliberate buy uses the same repair for both legs
// (executeDeliberateBuy): its private leg passes it to the shared re-check, a late-landed private
// buy and the public leg start their own re-check. `baselineBalance` is the token balance the
// wallet held before the buy (a deliberate buy can be of a token already held), so "the wallet
// holds the token" means more than it held before; a snipe passes 0.
// ---------------------------------------------------------------------------

/** The longest the reorged-out buy repair keeps re-checking (a backstop above every validity window). */
const BUY_REORG_WATCH_MAX_MS = 60 * 60_000;

interface BuyFinalityWatch {
    broadcast: BroadcastHandle;
    /**
     * AUD-BUY-018 (OD-32, D-16): each attempt is rebuilt with its own swap deadline; the builder moves
     * the repair's validity window to the latest one.
     */
    setDeadline(sec: number): void;
    /** The buy's trades row, once written (the repair waits for it). */
    bind(tradeId: number): void;
    /** The buy wrote no row (it threw): the repair has nothing to repair. */
    unbind(): void;
}

function sleepMs(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Plan 24-11 Task 4 (AUD-BUY-003, OD-15, D-09): a snipe whose quote failed, quoted 0, or gives no
 * floor (FloorRefused) is skipped at once with an alert (op buy.skip.no-floor); never retried, never
 * sent with amountOutMin 0.
 */
/**
 * Plan 24-11 Task 7 (AUD-BUY-027, OD-30, D-14): a factory pair or pool whose token0 and token1 do not
 * include the chain's wrapped-native token (case-insensitive) is skipped before any safety read,
 * with reason pair-not-wrapped-native (was: an A/B pair was judged on its own reserves, B read as
 * native, while the buy went WETH -> A through a pool no check had looked at). The target is always
 * the non-WETH side, and every safety read after this uses that WETH pair. Returns true when skipped.
 */
function skipIfNotWrappedNative(ctx: ChainContext, token0: string, token1: string, where: Record<string, unknown>): boolean {
    const weth = ctx.chain.wethAddress.toLowerCase();
    const t0 = token0.toLowerCase();
    const t1 = token1.toLowerCase();
    if ((t0 === weth) !== (t1 === weth)) return false;
    ctx.log.info(
        { op: 'buy.skip.pair-not-wrapped-native', reason: 'pair-not-wrapped-native', token0: t0, token1: t1, ...where },
        'Pair or pool has no wrapped-native side, skipping before any safety read',
    );
    return true;
}

async function skipBuyNoFloor(ctx: ChainContext, token: string, route: 'v2' | 'v3', err: unknown): Promise<void> {
    const reason = err instanceof FloorRefused ? err.code : 'quote-failed';
    ctx.log.warn(
        { op: 'buy.skip.no-floor', token, route, reason, err: err instanceof Error ? err.message : String(err) },
        'Buy skipped: no real minimum output (the quote failed, quoted 0, or the floor rounds to 0); no retry',
    );
    await sendCtxAlert(ctx, `*Buy skipped: no price floor* (${route}, ${reason}) \`${token}\` -- nothing was sent`);
}

function buyFinalityWatch(ctx: ChainContext, tokenAddress: string, deadlineSec: number, baselineBalance: bigint = 0n): BuyFinalityWatch {
    let settle!: (tradeId: number | null) => void;
    const bound = new Promise<number | null>((resolve) => (settle = resolve));
    const onFinality: FinalityHandler = async (outcome, info) => {
        if (outcome.kind === 'final') return;
        const tradeId = await Promise.race([
            bound,
            new Promise<null>((resolve) => {
                const t = setTimeout(() => resolve(null), 120_000);
                if (t.unref) t.unref();
            }),
        ]);
        if (tradeId === null) {
            ctx.log.warn(
                { token: tokenAddress, hash: info.hash, outcome: outcome.kind, op: 'mev.inclusion.reorged-unbound' },
                'Buy inclusion changed after a reorg, but the buy wrote no trades row; nothing to repair',
            );
            return;
        }
        if (outcome.kind === 'relanded') {
            ctx.log.warn(
                { token: tokenAddress, tradeId, hash: info.hash, block: outcome.blockNumber, op: 'buy.inclusion.relanded' },
                'Buy relanded in another block after a reorg (a buy row stores no block)',
            );
            return;
        }
        const token = new Contract(tokenAddress, ERC20_ABI, ctx.wallet);
        const end = Date.now() + BUY_REORG_WATCH_MAX_MS;
        let pendingAlerted = false;
        for (;;) {
            const receipt = await ctx.httpProvider.getTransactionReceipt(info.hash);
            if (receipt && receipt.status === 1) {
                ctx.log.warn(
                    { token: tokenAddress, tradeId, hash: info.hash, block: receipt.blockNumber, op: 'mev.inclusion.relanded-after-reorg' },
                    'The reorged-out buy landed again; the position stays as recorded',
                );
                if (pendingAlerted)
                    await sendCtxAlert(
                        ctx,
                        `*[REORG]* \`${tokenAddress}\` buy landed again in block ${receipt.blockNumber} after being reorged out; the position stays recorded and monitored.`,
                    );
                return;
            }
            const balance: bigint = await token.balanceOf(ctx.wallet.address);
            if (balance > baselineBalance) {
                ctx.log.warn(
                    { token: tokenAddress, tradeId, hash: info.hash, balance: balance.toString(), op: 'mev.inclusion.reorged-held' },
                    'The buy was reorged out, but the wallet holds the token; kept as held',
                );
                await sendCtxAlert(
                    ctx,
                    `*[REORG]* \`${tokenAddress}\` buy was reorged out of the chain, but the wallet holds ${balance.toString()} of the token: kept as a held position and monitored. Inspect it by hand.`,
                );
                return;
            }
            const nonce = await ctx.httpProvider.getTransactionCount(ctx.wallet.address, 'latest');
            const head = await ctx.httpProvider.getBlockNumber();
            const nonceTaken = outcome.nonceConsumedByOther || nonce > info.submittedNonce;
            const windowPassed = info.lastTargetBlock !== null ? head > info.lastTargetBlock : Math.floor(Date.now() / 1000) > deadlineSec;
            if (nonceTaken || windowPassed || Date.now() >= end) {
                updateTradeStatusById.run('failed', tradeId);
                stopMonitoringReorgedBuy(ctx, tokenAddress, tradeId);
                ctx.log.error(
                    { token: tokenAddress, tradeId, reason: 'reorged-out', hash: info.hash, nonceTaken, windowPassed, op: 'mev.inclusion.reorged-failed' },
                    'Buy reorged out of the chain and can no longer land: recorded failed, monitoring stopped',
                );
                await sendCtxAlert(
                    ctx,
                    `*[REORG]* \`${tokenAddress}\` buy was reorged out of the chain and did not land again; recorded failed (reorged-out); monitoring stopped.`,
                );
                return;
            }
            if (!pendingAlerted) {
                pendingAlerted = true;
                ctx.log.warn(
                    { token: tokenAddress, tradeId, hash: info.hash, lastTargetBlock: info.lastTargetBlock, deadlineSec, op: 'mev.inclusion.reorged-pending' },
                    'Buy reorged out, but it could still land: kept pending and armed, re-checking each block',
                );
                await sendCtxAlert(
                    ctx,
                    `*[REORG]* \`${tokenAddress}\` buy was reorged out of the chain; it could still land, so the position stays pending and monitored while the bot re-checks each block.`,
                );
            }
            await sleepMs(ctx.chain.blockTimeMs ?? 12_000);
        }
    };
    return {
        broadcast: { onFinality },
        setDeadline: (sec: number) => {
            if (sec > deadlineSec) deadlineSec = sec;
        },
        bind: (tradeId: number) => settle(tradeId),
        unbind: () => settle(null),
    };
}

/** AUD-BUY-018 (OD-32, D-16): a snipe's swap deadline window (s); every build takes now + this. */
const SNIPE_DEADLINE_SEC = 60;
function freshSnipeDeadline(): number {
    return Math.floor(Date.now() / 1000) + SNIPE_DEADLINE_SEC;
}

// ---------------------------------------------------------------------------
// Buy-time entry affordability gate — Finding A / D-EXIT-AFFORDABILITY-GATE
// (Phase 21.2 / Plan 21.2-08, STOP-THE-LINE-04-A)
//
// NEVER enter a position the wallet cannot guarantee an exit from. Called at BOTH
// the V2 and V3 buy submit sites, JUST BEFORE sendTxWithRetry. Refuses the snipe
// unless the wallet balance covers
//   snipeValue + worstCaseBuyGas + worstCasePublicSellGas + cushion
// where worstCasePublicSellGas prices the GUARANTEED PUBLIC exit (a normal-priced
// public sell — base fee × EXIT_GATE_SELL_GAS_BUFFER + approval gas), NOT the
// optimistic private priority-fee path. The decision logic + math lives in
// preflight.checkEntryExitAffordability (single source of truth, fails CLOSED on
// any RPC error). On a REFUSE this emits structured pino + a Telegram alert with a
// remediation pointer (D-ALERTS) and the caller SKIPS the buy (the trap is made
// impossible to ENTER, not merely survivable).
//
// Returns true when the snipe may proceed, false when it must be refused.
// ---------------------------------------------------------------------------
async function enforceEntryExitAffordability(ctx: ChainContext, targetToken: string, mode: BuyMode = 'snipe', buyValueWei?: bigint): Promise<boolean> {
    // checkEntryExitAffordability consumes a PreflightChain (the chain config plus
    // its live httpProvider + wallet) — exactly the fields ChainContext already
    // holds. Reuse them rather than reconstruct (no duplicated formula).
    // Phase 21.3 / Plan 21.3-03 (D-BUY-AFFORDABILITY-EXTEND): thread `mode` into the
    // mode-aware gate (plan 02). A deliberate buy reserves its OWN worst-case
    // public-fallback buy gas; a genuine snipe (default 'snipe') reserves ZERO
    // public-buy gas it will never use — the snipe floor is byte-for-byte the 21.2
    // floor. mode defaults to 'snipe' so the snipe call sites are unchanged.
    // Phase 21.3 / Plan 21.3-06 (CR-01): thread `buyValueWei` so the gate prices the
    // floor against the OPERATOR'S REAL deliberate spend, not chain.snipeAmount. The
    // snipe call sites pass NOTHING → buyValueWei undefined → the gate defaults to
    // parseEther(chain.snipeAmount) → byte-for-byte the pre-21.3-06 snipe floor.
    const result = await checkEntryExitAffordability(
        {
            ...ctx.chain,
            httpProvider: ctx.httpProvider,
            wallet: ctx.wallet,
        },
        mode,
        buyValueWei,
    );
    if (result.passed) {
        return true;
    }
    // REFUSE — structured op-log + Telegram with a remediation pointer (D-ALERTS).
    ctx.log.error(
        {
            op: 'entry.exit-affordability.refused',
            token: targetToken,
            chain: ctx.chain.name,
            mode,
            reason: result.reason,
            details: result.details,
        },
        'Entry REFUSED: wallet cannot guarantee an exit (worst-case public sell + buffer) — skipping buy',
    );
    await sendCtxAlert(
        ctx,
        `*Entry REFUSED* for \`${targetToken}\` — wallet cannot guarantee an exit (worst-case public sell + buffer). ${sanitizeReason(result.reason ?? 'unaffordable')}`,
    );
    return false;
}

// ---------------------------------------------------------------------------
// Snipe fail-clean structured alert — STOP-THE-LINE-05-D / D-SNIPE-FAIL-CLEAN +
// D-ALERTS (Phase 21.3 / Plan 21.3-03).
//
// A genuine snipe that exhausts hardened private inclusion FAILS CLEAN — snipes
// NEVER auto-go-public (front-run protection preserved; the deliberate/operator
// path is the manual escape). The trade row is written ONLY after a returned hash,
// so a throw is structurally zero-spend / no-trades-row; this surfaces the hard
// structured alert. The per-builder getBundleStatsV2 inclusion telemetry is logged
// inside the strategy (op:'flashbots.bundle.stats') on every attempt — it is NOT
// threaded out through the strategy's throw, so we point the operator at those
// structured log entries via `statsRef` rather than fabricate a summary we do not
// hold. CRITICAL (T-21.3-03-06): the payload carries ONLY public values — token,
// chain, attempts, the error MESSAGE — NEVER the FLASHBOTS_AUTH_KEY or a signed raw
// tx.
// ---------------------------------------------------------------------------
function emitSnipeFailClean(ctx: ChainContext, token: string, poolType: 'v2' | 'v3', feeTier: number | null, err: unknown, attempts: number): void {
    // Plan 24-25 Task 4 (AUD-BUY-057, IN-08): `attempts` is the number of attempts the escalation signed
    // (signedAttempts: the buy intent's recorded hashes), not the budget (was: the constant 4, the
    // default budget of sendTxWithRetry, whatever the escalation ran).
    const reason = err instanceof Error ? err.message : String(err);
    ctx.log.error(
        {
            op: 'buy.snipe.fail-clean',
            token,
            chain: ctx.chain.name,
            poolType,
            feeTier,
            attempts,
            // Per-builder inclusion telemetry is in the strategy's structured logs.
            statsRef: 'op:flashbots.bundle.stats',
            reason,
            remediation:
                're-attempt as a deliberate buy (scripts/deliberate-buy.ts) if the token is worth public exposure; or raise MEV_BUY_MAX_PRIORITY_FEE_GWEI / inspect per-builder coverage in the op:flashbots.bundle.stats logs',
        },
        'Snipe FAILED CLEAN: hardened private inclusion exhausted — zero ETH spent, no trades row; snipes never auto-go-public',
    );
}

// ---------------------------------------------------------------------------
// armPositionMonitoring — the SINGLE shared register->monitor helper for a
// landed V2 position (Phase 21.3 / Plan 21.3-05, STOP-THE-LINE-06).
//
// Extracted VERBATIM from the snipe handler's inline register->monitor block
// (handleNewPairForChain :908-947) so the V2 snipe handler AND
// executeDeliberateBuy share ONE wiring and can NEVER drift again. A landed buy
// — snipe OR deliberate — MUST arm the exit monitor (startExitMonitor) AND
// register anti-rug protection (snapshotLpBaseline + registerAntiRugPosition) or
// the held position is left UNMONITORED / RUG-UNPROTECTED (the LADYS-class harm
// v6.17 exists to prevent).
//
// ORDERING (preserved from the snipe): startExitMonitor is awaited BEFORE the
// snapshotLpBaseline/registerAntiRugPosition try/catch, so an anti-rug baseline
// failure NEVER costs the exit monitor — the exit monitor stays armed even when
// the baseline snapshot throws (the catch logs op:'antirug.baseline-snapshot-
// failed' and SKIPS the register, leaving the position anti-rug-UNMONITORED but
// still exit-monitored).
//
// The CR-03 `await registerAntiRugPosition` is preserved verbatim: without the
// await its rejection becomes an unhandled promise rejection that bypasses the
// surrounding try/catch — the documented op:'antirug.baseline-snapshot-failed'
// log never fires and the position appears registered when it is not.
//
// Phase 24 plan 24-10 Task 5 (AUD-BUY-020, AUD-ANTIRUG-027; OD-27, D-12, D-66):
// the helper now arms the V2 snipe, the V3 snipe (feeTier) and the deliberate
// buy, always for the id its own trades insert returned (never "the latest
// pending row of this token"). The LP baseline is read BEFORE that insert and
// stored in the same transaction as the trades row (writeLandedBuy), so a hard
// kill can no longer leave a recorded position with no baseline; baselineStored
// says it is there. Only when that read failed does this helper take the
// snapshot itself (a second chance after the row, as before the fix).
// ---------------------------------------------------------------------------
async function armPositionMonitoring(
    ctx: ChainContext,
    dex: DexConfig,
    tokenAddress: string,
    pairAddress: string,
    tradeId: number,
    originalTokenAmount: bigint,
    buyAmountNative: string,
    feeTier: number | null,
    baselineStored: boolean,
    sellTaxBps?: number,
): Promise<void> {
    // Plan 24-16 Task 1 (AUD-EXIT-001, OD-14, D-28): the buy's measured sell tax (its honeypot verdict)
    // rides on the position for its net-of-tax V2 sell floor; a buy with none assumes the chain maximum.
    await startExitMonitor(ctx, dex, tokenAddress, feeTier, buyAmountNative, tradeRef(tradeId), originalTokenAmount, sellTaxBps);

    // Phase 19 / Plan 19-05 — parallel anti-rug attach. registerAntiRugPosition
    // hooks the position into the per-chain anti-rug WS dispatch table from its
    // stored baseline. On baseline failure, the catch logs
    // op='antirug.baseline-snapshot-failed' and SKIPS the register — the position
    // is left UNMONITORED for anti-rug (alerted, D-44) but the standard exit
    // monitor remains active.
    try {
        if (!baselineStored) await snapshotLpBaseline(ctx, dex, tradeId, pairAddress, feeTier);
        // CR-03: registerAntiRugPosition is async (awaits
        // startChainAntiRugListener → backfillSinceLastSeen which
        // performs RPC + DB writes). Without await, rejections
        // become unhandled promise rejections and bypass the
        // surrounding try/catch — the documented
        // op='antirug.baseline-snapshot-failed' log path never
        // fires and the position appears registered when it isn't.
        await registerAntiRugPosition(ctx, dex, tokenAddress, pairAddress, tradeRef(tradeId), feeTier);
    } catch (err) {
        ctx.log.error(
            {
                err,
                op: 'antirug.baseline-snapshot-failed',
                tradeId,
                pair: pairAddress,
                feeTier,
            },
            'Anti-rug baseline snapshot failed; position UNMONITORED',
        );
        // Phase 24 plan 24-07 (AUD-ANTIRUG-008, OD-52, D-44): a skipped registration alerts.
        alertAntiRugNotArmed(ctx, tokenAddress, tradeId, err);
    }

    // Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31; review L381@0b6e6a0): approve-at-buy. Started only
    // now, after the exit monitor and the anti-rug registration are armed, and never awaited by the buy
    // handler (contained: a failure is logged and alerted, and the first exit approves instead).
    contain(
        approveAtBuy(ctx, dex, tokenAddress, tradeId, originalTokenAmount),
        ctx,
        'approval.at-buy.failed',
        `APPROVE-AT-BUY FAILED for ${tokenAddress}: the position is armed; its first exit approves the sell router instead`,
        { token: tokenAddress, tradeId },
    );
}

/**
 * Plan 24-16 Task 4 (AUD-EXIT-004, OD-37, D-31, D-17; D-57, D-58): right after a buy lands and is armed,
 * one approval of the received balance to the router the position sells through (the stored DEX: the V2
 * router or SwapRouter02), privately and under the routine total ceiling, in the routine lane of the
 * wallet lock (approvePrivately). Its private settle steps aside for a queued anti-rug op at an attempt
 * boundary. On a public-only chain a queued anti-rug op may take its settling nonce over (D-57, D-58):
 * then nothing of it executed, it is not a failure and is not retried; the allowance is re-read (the
 * anti-rug exit may have re-sent this very approval) and any shortfall is left to the exit-time
 * approval (D-31).
 */
async function approveAtBuy(ctx: ChainContext, dex: DexConfig, tokenAddress: string, tradeId: number, amount: bigint): Promise<void> {
    if (amount <= 0n) return;
    const spender = dex.dexType === 'v3' ? dex.swapRouterAddress : dex.routerAddress;
    ctx.log.info(
        { op: 'approval.at-buy.start', token: tokenAddress, tradeId, spender, amount: amount.toString() },
        'Approve-at-buy started (the position is armed)',
    );
    const result = await approvePrivately(ctx, tokenAddress, spender, amount, 'sell', { caller: 'bot.approveAtBuy' });
    if (result.kind === 'sent-public') throw new Error('approveAtBuy: the approval was handed back unsettled');
    if (result.kind === 'preempted-by-antirug') {
        const allowance: bigint = await new Contract(tokenAddress, ERC20_ABI, ctx.httpProvider).allowance(ctx.wallet.address, spender);
        ctx.log.warn(
            {
                op: 'approval.preempted-by-antirug',
                token: tokenAddress,
                tradeId,
                spender,
                nonce: result.nonce,
                takenBy: result.takenBy,
                takeoverHash: result.takeoverHash,
                allowance: allowance.toString(),
                short: allowance < amount,
            },
            'Approve-at-buy was taken over by an anti-rug op: no failure, no retry; any short allowance is left to the exit-time approval',
        );
        return;
    }
    ctx.log.info(
        { op: 'approval.at-buy.settled', token: tokenAddress, tradeId, spender, amount: amount.toString(), hash: result.hash },
        'Approve-at-buy landed',
    );
}

/**
 * Plan 24-10 Task 5 (AUD-BUY-020, AUD-ANTIRUG-027; OD-27, D-12, D-66): the chain reads a landed buy's
 * one recording transaction needs, made before its trades row is written: the LP baseline of its pair
 * or pool and the buy gas from its receipt. Never throws: a failed read is kept with its error, the row
 * is written without that part, and the caller reports it once the row id exists.
 */
interface BuyRecordInputs {
    baseline: LpBaselineReading | null;
    baselineErr: unknown;
    gasWei: string | null;
    gasUnrecorded: 'no-receipt' | 'receipt-read-failed' | null;
    gasErr: unknown;
}

async function readBuyRecordInputs(ctx: ChainContext, dex: DexConfig, pairOrPool: string, feeTier: number | null, txHash: string): Promise<BuyRecordInputs> {
    const inputs: BuyRecordInputs = { baseline: null, baselineErr: null, gasWei: null, gasUnrecorded: null, gasErr: null };
    try {
        inputs.baseline = await readLpBaseline(ctx, dex, pairOrPool, feeTier);
    } catch (err) {
        inputs.baselineErr = err;
    }
    try {
        const receipt = await ctx.httpProvider.getTransactionReceipt(txHash);
        if (!receipt) inputs.gasUnrecorded = 'no-receipt';
        else if (typeof receipt.gasUsed !== 'bigint' || typeof receipt.gasPrice !== 'bigint') throw new Error('the buy receipt carries no gasUsed or gasPrice');
        else inputs.gasWei = (receipt.gasUsed * receipt.gasPrice).toString();
    } catch (err) {
        inputs.gasUnrecorded = 'receipt-read-failed';
        inputs.gasErr = err;
    }
    return inputs;
}

/**
 * The landed buy's one recording transaction (D-12 "the post-buy writes go in one transaction", D-66):
 * the trades row, its intent link (when the buy has an intent row), its buy gas and its LP baseline.
 * Returns the inserted row id, the only id every later link uses (AUD-BUY-020). A refused write writes
 * nothing and throws (the snipe's outcome routine then records the landed buy from chain truth).
 */
function writeLandedBuy(intentId: number | null, row: InsertTradeParams, inputs: BuyRecordInputs): number {
    const also = (tradeId: number): void => {
        if (inputs.gasWei !== null) setBuyGasWei.run(inputs.gasWei, tradeId);
        if (inputs.baseline) persistLpBaseline(tradeId, inputs.baseline);
    };
    return intentId !== null ? insertTradeAndLinkIntent(intentId, row, also) : insertTradeInTransaction(row, also);
}

/** After that transaction, with the row id known: a part that could not be read is reported. */
function reportBuyRecordGaps(ctx: ChainContext, tradeId: number, txHash: string, pairOrPool: string, inputs: BuyRecordInputs): void {
    if (inputs.gasUnrecorded === 'no-receipt') {
        ctx.log.warn(
            { tradeId, hash: txHash, op: 'buy.gas.unrecorded', reason: 'no-receipt' },
            'Buy gas not recorded: no receipt for the buy hash; the daily loss counts it as 0',
        );
    } else if (inputs.gasUnrecorded === 'receipt-read-failed') {
        ctx.log.warn(
            { err: inputs.gasErr, tradeId, hash: txHash, op: 'buy.gas.unrecorded', reason: 'receipt-read-failed' },
            'Buy gas not recorded: the receipt read failed; the daily loss counts it as 0',
        );
    }
    if (!inputs.baseline) {
        ctx.log.warn(
            { err: inputs.baselineErr, tradeId, pair: pairOrPool, op: 'antirug.baseline-read-failed' },
            'The LP baseline could not be read before the trades row was written; the arming takes the snapshot once more',
        );
    }
}

/**
 * Phase 24 plan 24-07 (AUD-ANTIRUG-008, OD-52, D-44): a position left without anti-rug (its LP
 * baseline could not be taken, or its registration failed) alerts the operator once, naming the
 * token and the chain (was: an error log line only). Not awaited (D-33).
 */
function alertAntiRugNotArmed(ctx: ChainContext, tokenAddress: string, tradeId: number, err: unknown): void {
    // Plan 24-25 Task 4 (AUD-DB-027, CR-02): the error text is escaped for the alert's legacy Markdown;
    // plan 24-31 (AUD-DB-042): redacted and bounded first (alertErrorText).
    const reason = alertErrorText(err);
    void Promise.resolve()
        .then(() =>
            sendCtxAlert(
                ctx,
                `*[ANTI-RUG NOT ARMED]* ${ctx.chain.name} — token ${tokenAddress.toLowerCase()} (trade ${tradeId}) has NO anti-rug protection: its LP baseline snapshot or registration failed (${reason}). The exit monitor still runs; check the position.`,
            ),
        )
        .catch((alertErr: unknown) => ctx.log.error({ err: alertErr, op: 'antirug.alert.failed' }, 'Anti-rug alert could not be sent'));
}

// ---------------------------------------------------------------------------
// executeDeliberateBuy — the EXPLICIT deliberate/capture buy engine path
// (Phase 21.3 / Plan 21.3-03, STOP-THE-LINE-05-B/C; D-DELIBERATE-EXPLICIT-ONLY +
// D-DELIBERATE-PRIVATE-FIRST + D-NO-DOUBLE-BUY + D-NONCE-AUTHORITY-ALL).
//
// THE ONLY buy path that may reach the PUBLIC mempool. Reachable ONLY from the
// operator-run scripts/deliberate-buy.ts (NO heuristic, NO flag on the snipe path —
// D-DELIBERATE-EXPLICIT-ONLY). It tries hardened-private FIRST (escalatePrivateBuy,
// budget DELIBERATE_BUY_PRIVATE_ATTEMPTS), then — only if the private leg genuinely
// did not land AND the stricter no-double-buy guard clears — the fee-on-transfer-safe
// public buy.
//
// The no-double-buy guard mirrors exitEngine.ts:902-979 INVERTED. A double-BUY
// spends real ETH twice for one intent (UNrecoverable — worse than a double-sell),
// so the guard biases even harder toward "do not broadcast when in doubt":
//   structural half  : the single per-wallet nonce (withNonceLock) makes two
//                       same-nonce txs impossible (D-NONCE-AUTHORITY-ALL).
//   procedural half  : reconcile the REAL broadcast hash (BroadcastHandle, NEVER a
//                       pre-signed phantom — CR-02). included → ABORT (private landed
//                       late, record the real hash); landed-not-ours / inconclusive →
//                       FAIL-CLOSED (do NOT broadcast). reverted / not-landed → the
//                       STRICTER chain-is-truth defense-in-depth: before broadcasting
//                       ALSO require balanceOf(token) == 0 (no tokens already received)
//                       AND the nonce was NOT consumed
//                       (getTransactionCount('latest') == submittedNonce). The sell
//                       guard checks balance only; the buy checks BOTH.
//
// Returns the real on-chain tx hash on a landed buy (private or public), or null
// when the buy was correctly NOT broadcast (fail-closed / private landed but already
// recorded / nothing to do). The startup step renders the outcome.
//
// Phase 24 plan 24-13 Task 1 (AUD-BUY-001, OD-26, D-24, D-12; review L290@0b6e6a0): the buy runs inside
// the main bot (startMultiChainBot's deliberate-buy step, never a separate script), and the D-12 intent
// path lives HERE, so every caller (that startup step and the tests that call this directly) produces
// the same records. Inside the private leg's nonce lock, right before the first signature, the in-lock
// re-check refuses a token the chain already holds (op deliberate.skip.held) and the intent row is
// inserted ('claimed'); every signed hash of both legs (each private attempt, the public send and each
// same-nonce replacement of a stuck public send, and a D-57 takeover hash tagged takeover) is appended to
// it before it is sent. A landed buy's trades row is written with the intent link in one transaction and
// armed by the id that insert returned (AUD-BUY-020). A never-signed intent is resolved not-landed
// (refused-before-sign, D-13); a throw after anything was signed, a D-57 takeover included, is decided
// from chain truth (decideIntent: receipts, the nonce, the token balance), never as a clean zero-spend
// failure; a run that signed but recorded no landing is decided the same way and, while still open,
// re-checked each block, so a late landing is recorded and armed.
// ---------------------------------------------------------------------------

export async function executeDeliberateBuy(
    ctx: ChainContext,
    targetToken: string,
    amountInWei: bigint,
    dex: DexConfigV2,
    authorization?: DeliberateBuyAuthorization,
): Promise<string | null> {
    const run: DeliberateRun = { intentId: null, tradeId: null, landedHash: null };
    try {
        const hash = await deliberateBuyBody(ctx, targetToken, amountInWei, dex, run, authorization);
        if (hash === null && run.intentId !== null) await settleDeliberateIntent(ctx, run.intentId);
        return hash;
    } catch (e) {
        if (run.intentId === null) throw e;
        return await deliberateOutcomeAfterError(ctx, targetToken, run, e);
    } finally {
        // D-12: the buy stops counting as in flight once it is recorded and armed (or decided).
        endInFlightBuy(run.intentId);
    }
}

/**
 * Plan 24-13 Task 1 (D-12, D-13): a deliberate run that returned without recording a landing. A never
 * signed intent is resolved not-landed (refused-before-sign); a signed one is decided from chain truth
 * now and, while it could still land or is unknown, re-checked each block (watchIntent).
 */
async function settleDeliberateIntent(ctx: ChainContext, id: number): Promise<void> {
    const row = getBuyIntent.get(id);
    if (!row || !(UNRESOLVED_INTENT_STATES as readonly string[]).includes(row.state)) return;
    if (row.state === 'claimed') {
        resolveBuyIntent.run({ id, state: 'not-landed', reason: 'refused-before-sign: the deliberate buy signed nothing' });
        return;
    }
    const d = await decideIntent(ctx, row, true);
    if (d.kind === 'open' || d.kind === 'held' || d.kind === 'intent') watchIntent(ctx, id);
}

/**
 * Plan 24-13 Task 1 (D-12, D-13, D-57; AUD-BUY-002's rule for the snipes): the outcome of a deliberate
 * buy that threw once its intent row existed. Nothing signed: the intent is resolved not-landed
 * (refused-before-sign) and the error rethrown. A D-57 takeover (or any preemption): chain truth resolves
 * the intent (decideIntent, the one owner: preempted-by-antirug: <takeover hash>) and the error is
 * rethrown (not done, not retried). Landed and recorded: the position is kept and armed, retried each
 * block (the hash is returned). Otherwise decided from chain truth: landed (recorded, or armed under its
 * intent identity) returns the hash; still open is re-checked each block and the error rethrown; not
 * landed rethrows.
 */
async function deliberateOutcomeAfterError(ctx: ChainContext, token: string, run: DeliberateRun, err: unknown): Promise<string | null> {
    const id = run.intentId as number;
    const row = getBuyIntent.get(id);
    if (!row) throw err;
    if (row.state === 'claimed') {
        resolveBuyIntent.run({ id, state: 'not-landed', reason: `refused-before-sign: ${errText(err)}` });
        throw err;
    }
    const unresolved = (UNRESOLVED_INTENT_STATES as readonly string[]).includes(row.state);
    if (isBuyPreempted(err)) {
        if (unresolved) {
            const d = await decideIntent(ctx, row, true);
            if (d.kind === 'open' || d.kind === 'held' || d.kind === 'intent') watchIntent(ctx, id);
        }
        throw err;
    }
    const reason = errText(err);
    if (run.tradeId !== null) {
        ctx.log.error(
            {
                op: 'buy.outcome.bookkeeping-error',
                kind: 'deliberate',
                intentId: id,
                tradeId: run.tradeId,
                token,
                reason: err instanceof Error ? err.message : String(err),
            },
            'The deliberate buy landed and is recorded; a bookkeeping step after it failed: the position is kept open and armed',
        );
        alertOnce(
            ctx,
            id,
            'bookkeeping',
            `*[DELIBERATE BUY LANDED — BOOKKEEPING ERROR]* \`${token}\` on ${ctx.chain.name}: the buy landed (trade ${run.tradeId}); bookkeeping error: ${reason}. The position is kept open and armed (retried each block until armed).`,
        );
        await ensureArmedWithRetry(ctx, getBuyIntent.get(id) ?? row, run.tradeId, run.landedHash);
        return run.landedHash;
    }
    if (!unresolved) throw err;
    ctx.log.warn(
        { op: 'buy.outcome.deciding', kind: 'deliberate', intentId: id, token, reason: err instanceof Error ? err.message : String(err) },
        'A signed deliberate buy threw: deciding its outcome from chain truth',
    );
    const d = await decideIntent(ctx, row, true);
    if (d.kind === 'recovered' || d.kind === 'held') {
        if (d.kind === 'held') watchIntent(ctx, id);
        alertOnce(
            ctx,
            id,
            'bookkeeping',
            `*[DELIBERATE BUY LANDED — BOOKKEEPING ERROR]* \`${token}\` on ${ctx.chain.name}: the buy landed; bookkeeping error: ${reason}. It is recorded from chain truth (trade ${d.tradeId}) and armed.`,
        );
        const trade = getTradeById.get(d.tradeId) as { tx_hash: string | null } | undefined;
        return trade?.tx_hash ?? null;
    }
    if (d.kind === 'intent') {
        watchIntent(ctx, id);
        const own = ownIntentHashes(getBuyIntent.get(id) ?? row);
        return own.length ? own[own.length - 1].hash : null;
    }
    if (d.kind === 'open') {
        watchIntent(ctx, id);
        alertOnce(
            ctx,
            id,
            'outcome-open',
            `*[DELIBERATE BUY OUTCOME PENDING]* \`${token}\` on ${ctx.chain.name}: the buy threw (${reason}) after it was signed, and the chain does not show yet whether it landed (${d.why}); it is re-checked each block and tracked if it lands.`,
        );
    }
    throw err;
}

async function deliberateBuyBody(
    ctx: ChainContext,
    targetToken: string,
    amountInWei: bigint,
    dex: DexConfigV2,
    run: DeliberateRun,
    authorization: DeliberateBuyAuthorization | undefined,
): Promise<string | null> {
    // Plan 24-09 Task 1 (AUD-DB-001, OD-25, D-19, D-20): both deliberate-buy settings through the one
    // strict parser, read before anything is quoted or signed, so a malformed value refuses the buy
    // (it is never swallowed by the private quote's catch below and never falls back silently).
    const deliberateSlippagePct = readEnvNumber('DELIBERATE_BUY_SLIPPAGE_PCT');
    const deliberateAttempts = readEnvNumber('DELIBERATE_BUY_PRIVATE_ATTEMPTS');

    // (0) Mode-aware affordability gate (D-BUY-AFFORDABILITY-EXTEND): a deliberate
    // buy MUST be able to afford its OWN public-fallback buy gas. Refuse → return.
    // 21.3-06 / CR-01: thread the REAL amountInWei (the operator's deliberate spend,
    // typically LARGER than chain.snipeAmount) so the gate prices the floor against
    // what is actually being spent — a deliberate buy the wallet cannot also afford
    // to EXIT is REFUSED ("never enter what you cannot exit" holds on this path too).
    if (!(await enforceEntryExitAffordability(ctx, targetToken, 'deliberate', amountInWei))) {
        return null;
    }

    const router = new Contract(dex.routerAddress, ROUTER_ABI, ctx.wallet);
    const path = [ctx.chain.wethAddress, targetToken];

    // (0b) WR-02 (21.3-06): snapshot the held token balance BEFORE any submit, so the
    // no-double-buy chain-truth check (2b) can compare a DELTA (tokens received by
    // THIS buy) rather than an absolute balanceOf==0. An already-held token (a prior
    // partial position, an airdrop, dust) must NOT permanently block the public
    // fallback when the nonce proves the private buy did not land. Fail-closed posture:
    // if the snapshot read throws (RPC blip), treat the baseline as unknown — re-throw
    // is not desired (the gate already passed); we record 0n and the chain-truth check
    // then compares against the live balance (the conservative absolute behavior),
    // which is the safe direction (more likely to ABORT, never to over-broadcast).
    let heldBalanceBefore: bigint = 0n;
    try {
        const preTokenContract = new Contract(targetToken, ERC20_ABI, ctx.httpProvider);
        heldBalanceBefore = await preTokenContract.balanceOf(ctx.wallet.address);
    } catch (err) {
        ctx.log.warn(
            { err, token: targetToken, op: 'buy.deliberate.baseline-balance-failed' },
            'Deliberate buy: pre-buy balanceOf snapshot failed — chain-truth will compare against an assumed-0 baseline (conservative / fail-closed)',
        );
    }

    // (1) Build the PRIVATE buy tx (swapExactETHForTokens — the standard private
    // snipe buy shape). Quote → slippage-adjusted minOut through the one floor helper
    // (floorFromQuote, integer basis points), so the private and public legs agree.
    // Plan 24-11 Task 4 (AUD-BUY-003, OD-15, D-27, D-09): a private-quote failure, a quote of 0
    // or a floor that rounds to 0 REFUSES the buy (DeliberateBuyRefused, nothing is sent). Was
    // (IN-03): the private leg went out with minOut 0, accepting any output.
    let privMinOut: bigint;
    try {
        const amounts: bigint[] = await router.getAmountsOut(amountInWei, path);
        privMinOut = floorFromQuote(amounts[1], pctToBps(deliberateSlippagePct));
    } catch (err) {
        const reason = err instanceof FloorRefused ? err.code : sanitizeReason(err instanceof Error ? err.message : String(err));
        ctx.log.error(
            { token: targetToken, op: 'buy.deliberate.quote-failed', reason },
            'Deliberate buy REFUSED: the private-leg quote gives no floor (failed, 0, or rounds to 0); nothing was sent',
        );
        throw new DeliberateBuyRefused(`quote failed: ${reason}; no buy was sent`);
    }
    // AUD-BUY-018 (OD-32, D-16): each private attempt is rebuilt with its own fresh deadline.
    const privDeadline = freshSnipeDeadline();
    // Plan 24-13 Task 1 (D-12): the validity window an appended hash carries (each private attempt's own
    // swap deadline, then the public leg's), and the pair the intent records for a chain-truth recovery.
    let hookDeadline = privDeadline;
    const pairAddress = await resolveDeliberatePair(ctx, dex, targetToken, null);
    // Plan 24-31 Task 1 (AUD-EXIT-049, 24-REVIEW.md WR-75, D-57): a takeover-tagged hash (an anti-rug op's transaction
    // on this buy's lent nonce) that cannot be appended is logged and alerted, never thrown to the taker; this buy's own
    // hashes still throw (a buy sends nothing it could not record, D-12).
    const takeoverAlert = { sent: false };
    const intentHook = (a: SignedAttempt): void => {
        const id = run.intentId;
        if (id === null) throw new Error('executeDeliberateBuy: a transaction was signed before the intent row existed; nothing is sent');
        const el =
            a.takeover !== undefined
                ? { hash: a.hash, nonce: a.nonce, takeover: a.takeover }
                : a.cancel === true
                  ? { hash: a.hash, nonce: a.nonce, cancel: true as const }
                  : a.lastTargetBlock !== undefined
                    ? { hash: a.hash, nonce: a.nonce, lastTargetBlock: a.lastTargetBlock }
                    : { hash: a.hash, nonce: a.nonce, deadlineTs: hookDeadline };
        if (a.takeover !== undefined) {
            try {
                appendIntentHash.run(id, el);
                inFlightBuys.add(id);
            } catch (err) {
                takeoverAppendFailed(
                    ctx,
                    { intentId: id, lenderOp: 'buy.deliberate', token: targetToken, hash: a.hash, nonce: a.nonce, takerOp: a.takeover.by },
                    err,
                    takeoverAlert,
                );
            }
            return;
        }
        appendIntentHash.run(id, el);
        inFlightBuys.add(id);
    };
    // AUD-TX-027 (OD-72, D-18): the private leg's gas limit is capped at the chain maxGasLimit; above it
    // the deliberate buy is refused before anything is signed (no public leg).
    const privBuyTxBuilder = cappedBuyBuilder(
        ctx,
        () => {
            const attemptDeadline = freshSnipeDeadline();
            privWatch.setDeadline(attemptDeadline);
            hookDeadline = attemptDeadline;
            return ctx.wallet.populateTransaction({
                to: dex.routerAddress,
                data: router.interface.encodeFunctionData('swapExactETHForTokens', [privMinOut, path, ctx.wallet.address, attemptDeadline]),
                value: amountInWei,
            });
        },
        targetToken,
        'deliberate-private',
        () => refuseDeliberateAttempt(ctx, targetToken, amountInWei, authorization),
    );

    // (1) HARDENED-PRIVATE FIRST (D-DELIBERATE-PRIVATE-FIRST). escalatePrivateBuy
    // normalizes not-landed into a structured result (it does NOT throw) so the
    // deliberate ladder can fall through to the no-double-buy guard. The budget is
    // DELIBERATE_BUY_PRIVATE_ATTEMPTS (default 2 → 2 private submissions). The
    // strategy's submit is nonce-safe; the WHOLE private leg runs under withNonceLock
    // so it serializes with every other same-wallet submit (D-NONCE-AUTHORITY-ALL).
    const attempts = deliberateAttempts;
    // AUD-TX-031 (OD-54, D-04): the private leg's inclusion is provisional; the shared re-check at
    // <PREFIX>_CONFIRM_DEPTH calls this repair (the snipe's buyFinalityWatch: pending and armed while
    // the bundle could still land, then failed by row id with its monitoring stopped). Bound to the
    // row below; a private leg that wrote no row unbinds it.
    const privWatch = buyFinalityWatch(ctx, targetToken, privDeadline, heldBalanceBefore);
    let priv: Awaited<ReturnType<typeof escalatePrivateBuy>>;
    try {
        priv = await withNonceLock(
            ctx.chain.name,
            ctx.wallet.address,
            async () => {
                // D-12 (plan 24-13 Task 1): the write-ahead intent, inside the nonce lock and before the
                // first signature. created_block is the head now (the lower bound of the reconciliation's
                // nonce-identity scan). D-13: the in-lock re-check runs in the same synchronous step as the
                // insert, so a token this chain already holds is never bought again.
                const createdBlock = await ctx.httpProvider.getBlockNumber();
                // Plan 24-13 Task 2 (AUD-SCRIPTS-004, OD-69, D-26; review L312@0b6e6a0, L318): confirmation-
                // time approval is not signing-time safety. Immediately before the intent row and the first
                // signature, the authorization must match this exact instruction and every guard is evaluated
                // again on the live state; a guard the authorization did not override refuses (nothing sent).
                refuseDeliberateAtSign(ctx, targetToken, amountInWei, authorization);
                refuseDeliberateIfHeld(ctx, targetToken);
                run.intentId = Number(
                    insertBuyIntent.run({
                        chain: ctx.chain.name,
                        token: targetToken.toLowerCase(),
                        wallet: ctx.wallet.address,
                        source: 'deliberate',
                        poolType: 'v2',
                        dexName: dex.name,
                        feeTier: null,
                        pairOrPool: pairAddress || null,
                        amountInWei: amountInWei.toString(),
                        createdBlock,
                    }).lastInsertRowid,
                );
                // D-13 hand-over (riskManager.ts): from this synchronous step the intent row counts the buy's
                // slot and exposure, so the startup flow's forced reservation is released here.
                releaseRiskBudget(authorization?.reservation ?? null);
                // Plan 24-25 Task 2 (AUD-BUY-047): a refused further attempt (DeliberateBuyRefused from the
                // builder) is rethrown, never normalized into "not landed", which would go on to the public leg.
                return escalatePrivateBuy(
                    privBuyTxBuilder,
                    ctx,
                    attempts,
                    privWatch.broadcast.onFinality,
                    { onSigned: intentHook, token: targetToken.toLowerCase() },
                    (e) => e instanceof DeliberateBuyRefused,
                );
            },
            { op: 'buy.deliberate.private' },
        );
    } catch (e) {
        // AUD-TX-027 (OD-72, D-18): skipped before signing (capBuyGasLimit logged and alerted it).
        if (e instanceof BuyGasAboveMaxError) {
            privWatch.unbind();
            throw new DeliberateBuyRefused(`gas estimate ${e.estimate} exceeds the chain maxGasLimit ${e.maxGasLimit}; no buy was sent`);
        }
        // AUD-TX-003 (OD-17, D-02): the private leg yielded to an anti-rug exit once its attempt could
        // no longer land; the deliberate buy gives up (no public fallback, no retry).
        privWatch.unbind();
        if (!isBuyPreempted(e)) throw e;
        await reportBuyPreempted(ctx, targetToken, 'deliberate', e);
        return null;
    }

    if (priv.landed && priv.txHash) {
        // The private bundle landed (possibly late-reconciled by 21.1). Done — record
        // the real hash. No public buy.
        ctx.log.info({ token: targetToken, txHash: priv.txHash, op: 'buy.deliberate.private-landed' }, 'Deliberate buy: private bundle landed');
        // STOP-THE-LINE-06: record AND arm monitoring for the landed position.
        const privTradeId = await recordAndArmDeliberateBuy(ctx, targetToken, dex, amountInWei, priv.txHash, run, pairAddress);
        if (privTradeId !== null) privWatch.bind(privTradeId);
        else privWatch.unbind();
        return priv.txHash;
    }
    // The private leg reported nothing included, so the shared re-check never runs for it; a late
    // landing found below starts its own.
    privWatch.unbind();

    // (2) NO-DOUBLE-BUY GUARD before going public (D-NO-DOUBLE-BUY). Mirror
    // exitEngine.ts:902-979, INVERTED. Reconcile the REAL broadcast handle.
    // IN-02 (21.3-06): the former `publicBuyAllowed` sentinel + its unreachable
    // `if (!publicBuyAllowed) return null` guard were dead code (every abort path
    // returns first; it was only ever set true). Removed — each branch below either
    // returns (fail-closed / recorded) or falls through to the broadcast, so the
    // fail-closed posture is enforced by the explicit returns, not a sentinel.
    if (priv.lastSignedHash && priv.lastNonce != null) {
        const rcfg = buildReconcileConfig(process.env, ctx.chain.gas.maxGasLimit, attempts, 'buy', ctx.chain);
        const recon = await reconcileInclusion(priv.lastSignedHash, priv.lastNonce, ctx.wallet, ctx.httpProvider, rcfg.confirmWindowMs, rcfg.pollMs);
        if (recon.outcome === 'included') {
            // The private bundle landed LATE → ABORT the public buy (record the real
            // reconciled hash). A double-spend of ETH is the unrecoverable harm.
            const landedHash = recon.hash ?? priv.lastSignedHash;
            ctx.log.info(
                { token: targetToken, txHash: landedHash, op: 'buy.fallback.aborted.late-land' },
                'No-double-buy guard: the private buy landed late — aborting the public buy',
            );
            await sendCtxAlert(
                ctx,
                `*[DELIBERATE BUY GUARD]* private buy landed late (reconciled) — public buy ABORTED to prevent a double-SPEND of ETH for \`${targetToken}\`.`,
            );
            // STOP-THE-LINE-06: record AND arm monitoring for the late-landed position.
            const lateTradeId = await recordAndArmDeliberateBuy(ctx, targetToken, dex, amountInWei, landedHash, run, pairAddress);
            // AUD-TX-031: the late landing is provisional too; re-check it at the confirmation depth
            // with the same repair (its swap deadline bounds when it could land again).
            if (lateTradeId !== null) {
                const lateWatch = buyFinalityWatch(ctx, targetToken, privDeadline, heldBalanceBefore);
                startInclusionRecheck({
                    hash: landedHash,
                    submittedNonce: priv.lastNonce,
                    receipt: recon.receipt ?? null,
                    lastTargetBlock: null,
                    wallet: ctx.wallet,
                    provider: ctx.httpProvider,
                    finality: deliberateFinality(ctx),
                    onFinality: lateWatch.broadcast.onFinality,
                });
                lateWatch.bind(lateTradeId);
            }
            return landedHash;
        }
        if (recon.outcome === 'landed-not-ours' || recon.outcome === 'reverted') {
            // reverted → the private buy mined-but-reverted (status 0): NO public
            // resubmit (a same-intent retry could double-spend if the revert was
            // transient at the node). landed-not-ours → the nonce was consumed but our
            // hash has no receipt — we CANNOT prove the private buy did NOT land.
            // FAIL-CLOSED for both: do NOT broadcast the public buy.
            ctx.log.warn(
                {
                    token: targetToken,
                    signedTxHash: priv.lastSignedHash,
                    submittedNonce: priv.lastNonce,
                    outcome: recon.outcome,
                    op: 'buy.fallback.failsafe.inconclusive',
                },
                'No-double-buy guard: private inclusion INCONCLUSIVE — failing CLOSED, NOT running the public buy (avoid double-SPEND)',
            );
            await sendCtxAlert(
                ctx,
                `*[DELIBERATE BUY GUARD]* private buy inclusion is INCONCLUSIVE (${recon.outcome}) for \`${targetToken}\` — public buy DEFERRED to avoid a double-SPEND of ETH. Remediation: inspect whether the private buy landed before re-attempting.`,
            );
            return null;
        }
        // recon.outcome === 'not-landed' → fall through to the stricter chain-is-truth
        // defense-in-depth below.
    }

    // (2b) STRICTER chain-is-truth defense-in-depth (the buy inversion of the sell's
    // balanceOf check). Before the public buy ALSO require:
    //   WR-02 (21.3-06): the balanceOf DELTA (heldBalanceNow - heldBalanceBefore) == 0
    //                    (no tokens received by THIS buy → the private buy did NOT
    //                    land). Comparing the DELTA — not an absolute balanceOf==0 —
    //                    lets a deliberate buy of an ALREADY-HELD token (a prior
    //                    partial position, airdrop, dust) still use the public fallback
    //                    when the nonce proves the private buy did not land. The
    //                    absolute check wrongly tripped on any non-zero starting
    //                    balance, permanently (and confusingly) blocking a legitimate
    //                    deliberate buy.
    //   AND getTransactionCount('latest') == priv.lastNonce  (the submitted nonce was
    //                    NOT consumed → no same-nonce tx landed)
    // The sell guard checks balance only; the buy checks BOTH (a double-BUY is the
    // unrecoverable harm). If EITHER fails → ABORT fail-closed.
    const tokenContract = new Contract(targetToken, ERC20_ABI, ctx.httpProvider);
    const heldBalanceNow: bigint = await tokenContract.balanceOf(ctx.wallet.address);
    const tokensReceived = heldBalanceNow - heldBalanceBefore;
    const latestNonce = await ctx.httpProvider.getTransactionCount(ctx.wallet.address, 'latest');
    const nonceConsumed = priv.lastNonce != null && latestNonce !== priv.lastNonce;

    // Fail-closed on EITHER: any tokens received by THIS buy (delta != 0 — note a
    // NEGATIVE delta, e.g. a concurrent manual sell, is also treated as a trip since
    // it proves chain state changed under us) OR a consumed nonce.
    if (tokensReceived !== 0n || nonceConsumed) {
        ctx.log.warn(
            {
                token: targetToken,
                heldBalanceBefore: heldBalanceBefore.toString(),
                heldBalanceNow: heldBalanceNow.toString(),
                tokensReceived: tokensReceived.toString(),
                latestNonce,
                submittedNonce: priv.lastNonce ?? null,
                nonceConsumed,
                op: 'buy.fallback.aborted.chain-truth',
            },
            'No-double-buy guard: chain-is-truth check failed (this buy received tokens OR nonce consumed) — aborting the public buy',
        );
        await sendCtxAlert(
            ctx,
            `*[DELIBERATE BUY GUARD]* chain-is-truth ABORT for \`${targetToken}\` — ` +
                `${tokensReceived !== 0n ? 'this buy received tokens (balanceOf delta != 0)' : 'nonce was consumed (a same-nonce tx landed)'}; ` +
                `public buy NOT broadcast (avoid double-SPEND).`,
        );
        return null;
    }

    // (2c) HI-01 — PRE-BROADCAST LIVE AFFORDABILITY RE-CHECK (21.3-06).
    // The public leg is a direct router.swap that does NOT pass through
    // submitWithReconciliation / computeAffordablePriorityFee, so nothing re-validates
    // that — after this amountInWei spend at the LIVE base fee — the wallet still holds
    // the guaranteed-public-exit reserve. The step-0 gate priced the LIVE state at gate
    // time; the base fee may have risen or the private leg may have escalated gas since.
    // Re-run the SAME single-source-of-truth gate (checkEntryExitAffordability — it
    // internally reuses computeWorstCasePublicExitGas; we do NOT hand-roll a new reserve)
    // against the LIVE balance + the REAL amountInWei (mode 'deliberate'). FAIL CLOSED on
    // refusal — never enter a public buy that strands the exit (the only path that
    // actually broadcasts fresh ETH into a position).
    const reCheck = await checkEntryExitAffordability({ ...ctx.chain, httpProvider: ctx.httpProvider, wallet: ctx.wallet }, 'deliberate', amountInWei);
    if (!reCheck.passed) {
        ctx.log.error(
            {
                op: 'buy.fallback.affordability.refused',
                token: targetToken,
                amountIn: amountInWei.toString(),
                reason: reCheck.reason,
                details: reCheck.details,
            },
            'Deliberate public buy ABORTED: pre-broadcast live affordability re-check failed (a base-fee rise / gas escalation since the gate would strand the exit) — failing closed',
        );
        await sendCtxAlert(
            ctx,
            `*[DELIBERATE BUY → PUBLIC ABORTED]* live affordability re-check failed for \`${targetToken}\` ` +
                `(a base-fee rise since the entry gate would strand the guaranteed exit) — public buy NOT broadcast (fail-closed). ` +
                `${sanitizeReason(reCheck.reason ?? 'unaffordable')}`,
        );
        return null;
    }

    // (3) PUBLIC-MEMPOOL FEE-ON-TRANSFER-SAFE BUY (the manual escape; nonce-locked).
    // ETH value sent — NO approve (a buy spends ETH). Fresh quote → slippage minOut
    // via the single-source helper + the 21.3-00 FoT BUY ABI fragment.
    const slippagePct = deliberateSlippagePct;
    // WR-03 (21.3-06): GUARD the public quote. getAmountsOut can revert (e.g. the pair
    // was removed mid-flight) or return a short/empty array; an unguarded amountsOut[1]
    // then crashes uncaught inside computePublicMinOut (bigint TypeError) AFTER the
    // no-double-buy guard cleared but BEFORE the broadcast. Fail CLOSED with a
    // structured op:'buy.fallback.quote-failed' alert + return null (no swap), rather
    // than an ungraceful crash on a recoverable condition. The private quote (above)
    // is already wrapped; this restores parity.
    let expectedOut: bigint;
    try {
        const amountsOut: bigint[] = await router.getAmountsOut(amountInWei, path);
        if (!Array.isArray(amountsOut) || amountsOut.length < 2 || amountsOut[1] == null) {
            throw new Error(`getAmountsOut returned a malformed/short array (length ${Array.isArray(amountsOut) ? amountsOut.length : 'n/a'})`);
        }
        expectedOut = amountsOut[1];
    } catch (err) {
        ctx.log.error(
            { err, token: targetToken, amountIn: amountInWei.toString(), op: 'buy.fallback.quote-failed' },
            'Deliberate public buy ABORTED: public getAmountsOut quote failed (revert / malformed array) — failing closed, NOT broadcasting',
        );
        await sendCtxAlert(
            ctx,
            `*[DELIBERATE BUY → PUBLIC ABORTED]* public price quote (getAmountsOut) failed for \`${targetToken}\` ` +
                `(pair removed mid-flight or RPC error) — public buy NOT broadcast (fail-closed). ${sanitizeReason((err as Error).message)}`,
        );
        return null;
    }
    // Plan 24-11 Task 4 (AUD-BUY-003, OD-15, D-09): the public floor through the one helper; a quote
    // of 0 (or any FloorRefused) refuses the public buy (was: computePublicMinOut(0, pct) = 0 sent as
    // an unbounded swap). The exit paths keep computePublicMinOut until 24-16.
    let minOut: bigint;
    try {
        minOut = floorFromQuote(expectedOut, pctToBps(slippagePct));
    } catch (err) {
        const code = err instanceof FloorRefused ? err.code : 'quote-zero';
        ctx.log.error(
            {
                token: targetToken,
                amountIn: amountInWei.toString(),
                expectedOut: String(expectedOut),
                slippagePct,
                reason: code,
                op: 'buy.fallback.floor-refused',
            },
            'Deliberate public buy ABORTED: the public quote gives no floor — failing closed, NOT broadcasting',
        );
        await sendCtxAlert(
            ctx,
            `*[DELIBERATE BUY → PUBLIC ABORTED]* public buy NOT broadcast: quote ${String(expectedOut)} gives no floor (${code}) for \`${targetToken}\`.`,
        );
        return null;
    }
    const deadline = Math.floor(Date.now() / 1000) + 600;
    hookDeadline = deadline;
    // Plan 24-13 Task 3 (AUD-BUY-030, OD-34, D-25): the public leg is signed on the nonce the private
    // attempts used, the value this buy recorded through onSigned in its own intent row (never a fresh
    // 'latest' or 'pending' read, which the provider's 250 ms identical-request cache can answer stale),
    // so a late private landing makes the public transaction invalid (nonce too low, or replaced) instead
    // of a second buy. With nothing signed privately (a budget of 0) there is no nonce to pin: the public
    // leg takes the wallet's next nonce as before. D-57 / D-58: the private attempts' hashes at that nonce
    // go to the public leg's settle as priorHashes, so a late private landing, even one racing an anti-rug
    // takeover of the settling public leg (the taker reads them from the grant and re-signs on the next
    // nonce), is this buy's own outcome ('lost-race': recorded as the private landing), never a
    // cancellation and never "consumed by a transaction that is not ours".
    const intentAtPublic = run.intentId !== null ? getBuyIntent.get(run.intentId) : undefined;
    const signedPrivately = intentAtPublic ? ownIntentHashes(intentAtPublic) : [];
    const pinnedNonce: number | null = signedPrivately.length > 0 && intentAtPublic?.nonce != null ? intentAtPublic.nonce : (priv.lastNonce ?? null);
    const privateHashesAtNonce = pinnedNonce === null ? [] : signedPrivately.filter((h) => h.nonce === pinnedNonce).map((h) => h.hash);

    // AUD-TX-027 (OD-72, D-18): the public leg's gas limit is the node's estimate capped at the chain
    // maxGasLimit (sent explicitly, so ethers does not estimate again); above it the public buy is
    // skipped before anything is signed (capBuyGasLimit logged and alerted it).
    let publicGasLimit: bigint;
    try {
        const estimate = await router.swapExactETHForTokensSupportingFeeOnTransferTokens.estimateGas(minOut, path, ctx.wallet.address, deadline, {
            value: amountInWei,
        });
        const capped = await capBuyGasLimit(ctx, { gasLimit: estimate }, targetToken, 'deliberate-public');
        publicGasLimit = BigInt(capped.gasLimit!);
    } catch (err) {
        if (err instanceof BuyGasAboveMaxError) return null;
        // A failed estimate throws as it did when ethers estimated inside the send (nothing was signed).
        throw err;
    }

    ctx.log.info(
        {
            token: targetToken,
            amountIn: amountInWei.toString(),
            expectedOut: expectedOut.toString(),
            minOut: minOut.toString(),
            slippagePct,
            op: 'buy.fallback.public.submit',
        },
        'Deliberate public-mempool buy (private inclusion did not land; no-double-buy guard cleared)',
    );
    await sendCtxAlert(
        ctx,
        `*[DELIBERATE BUY → PUBLIC]* private inclusion did not land — buying \`${targetToken}\` on the public mempool (slippage ${slippagePct}%).`,
    );

    let mined: { hash: string; nonce: number; receipt: TransactionReceipt };
    try {
        const settled = await withNonceLock(
            ctx.chain.name,
            ctx.wallet.address,
            async () => {
                // Plan 24-25 Task 1 (AUD-BUY-044, CR-03, D-26; AUD-BUY-048, WR-03, D-46): signing-time safety
                // for the public leg, a separate transaction signed long after the private leg's check. Before
                // anything is populated or signed, the same check as the private leg runs on the live state:
                // the dashboard Stop, the authorization, the pause, the circuit breaker and the risk guards (the
                // buy's own intent left out of the in-flight buys). A refusal throws DeliberateBuyRefused and
                // nothing public is sent; executeDeliberateBuy then decides the signed private attempts from
                // chain truth.
                refuseDeliberateAtSign(ctx, targetToken, amountInWei, authorization, run.intentId);
                // AUD-TX-019 (OD-55, D-17): the fee ethers would fill, clamped to the buy's total gas-price
                // ceiling; above it the buy is not sent (alerted). AUD-BUY-029, AUD-TX-049 (D-17): its priority
                // fee is held at the buy leg's tip ceiling there too (logged tx.public.tip-capped).
                const feeOverrides = await publicFeeOverrides(ctx, 'buy', { alert: (m) => sendCtxAlert(ctx, m), logSink: ctx.log });
                // Plan 24-13 Task 1 (D-12): signed, its hash appended to the intent row, then broadcast (the
                // steps the wallet's own sendTransaction runs: populate, drop `from`, sign, broadcast), so a
                // crash after the send can never lose the hash; a throw from the hook sends nothing.
                const unsigned = await router.swapExactETHForTokensSupportingFeeOnTransferTokens.populateTransaction(
                    minOut,
                    path,
                    ctx.wallet.address,
                    deadline,
                    { value: amountInWei, gasLimit: publicGasLimit, ...feeOverrides, ...(pinnedNonce !== null ? { nonce: pinnedNonce } : {}) },
                );
                const pop = await ctx.wallet.populateTransaction(unsigned);
                delete pop.from;
                const signedRaw = await ctx.wallet.signTransaction(ethers.Transaction.from(pop));
                const signedPublic = ethers.Transaction.from(signedRaw);
                intentHook({ hash: ethers.keccak256(signedRaw), nonce: signedPublic.nonce });
                const stx = await ctx.httpProvider.broadcastTransaction(signedRaw);
                // AUD-BUY-025 (OD-54, OD-17; D-52, D-04, D-05, D-57, D-58): the public leg settles inside this
                // wallet lock through the one settle helper, never through an unbounded wait(): bounded by
                // PUBLIC_TX_WAIT_MS per send, decided from chain truth, resent on the same nonce at a valid bump
                // capped by the buy leg's ceilings while still pending, the wallet quarantined (lock kept) when
                // the ceiling blocks a valid replacement, and its nonce taken over by a queued anti-rug (from
                // 24-18, Emergency Sell All) op at any wait. Plan 24-13 Task 1 (D-12, D-05, D-57; review
                // L290@0b6e6a0): the intent hook goes to the settle, so each same-nonce replacement hash, and a
                // takeover hash tagged takeover, is in the intent row before it is broadcast.
                const outcome = await settleUnderLock(stx, ctx.wallet, ctx, 'buy', {
                    kind: 'buy',
                    token: targetToken,
                    deadlineTs: deadline,
                    what: 'deliberate buy',
                    onSigned: (hash, nonce, validity) => intentHook(validity.takeover ? { hash, nonce, takeover: validity.takeover } : { hash, nonce }),
                    priorHashes: privateHashesAtNonce,
                });
                return { outcome, nonce: stx.nonce };
            },
            { op: 'buy.deliberate.public' },
        );
        const settledBuy = settled.outcome;
        if (settledBuy.kind === 'preempted-by-antirug') {
            // D-57: an anti-rug sell took the settling nonce over (the settle sent the ONE alert naming
            // both transactions); nothing of the deliberate buy executed and it is not retried.
            throw new NonceLockError(
                'NONCE_LOCK_PREEMPTED',
                `The deliberate public buy at nonce ${settledBuy.nonce} was taken over by ${settledBuy.takenBy} (${settledBuy.takeoverHash}); nothing of it executed`,
                { chain: ctx.chain.name, wallet: ctx.wallet.address.toLowerCase(), heldBy: settledBuy.takenBy, requestedBy: 'buy.deliberate.public' },
                { via: 'nonce-takeover', nonce: settledBuy.nonce, cancelledHashes: settledBuy.cancelledHashes, takeoverHash: settledBuy.takeoverHash },
            );
        }
        if (settledBuy.kind === 'reverted') {
            // Mined with status 0: gas paid, no tokens bought. The unbounded wait() threw here (ethers'
            // CALL_EXCEPTION); the settle reports it and the deliberate buy fails the same way.
            ctx.log.error(
                { token: targetToken, txHash: settledBuy.hash, blockNumber: settledBuy.receipt.blockNumber, op: 'buy.fallback.public.reverted' },
                'Deliberate public-mempool buy mined but REVERTED (status 0): nothing was bought',
            );
            throw new Error(`deliberate public buy ${settledBuy.hash} reverted (status 0): nothing was bought`);
        }
        if (settledBuy.kind === 'nonce-consumed') {
            // The nonce was taken by a transaction that is not this buy (no receipt for any of its hashes,
            // and no repriced copy of it at the nonce): fail closed, no trades row, and tell the operator.
            ctx.log.warn(
                { token: targetToken, nonce: settledBuy.nonce, consumedBy: settledBuy.hash, op: 'buy.fallback.public.nonce-consumed' },
                'Deliberate public buy: its nonce was consumed by another transaction; nothing is recorded (fail-closed)',
            );
            await sendCtxAlert(
                ctx,
                `*[DELIBERATE BUY → PUBLIC NOT CONFIRMED]* the public buy of \`${targetToken}\` did not mine: its nonce ${settledBuy.nonce} was consumed by ` +
                    `${settledBuy.hash ?? 'a transaction the bot could not find'}, which is not this buy. Nothing is recorded; inspect the wallet before buying again.`,
            );
            return null;
        }
        if (settledBuy.kind === 'lost-race') {
            // Plan 24-13 Task 3 (D-25, D-57): a private attempt at the pinned nonce mined first, so the public
            // buy never happened. A status-1 receipt is this buy's own landing (recorded and armed below under
            // the private hash); a status-0 one bought nothing.
            if (settledBuy.receipt.status !== 1) {
                ctx.log.error(
                    { token: targetToken, txHash: settledBuy.hash, nonce: settledBuy.nonce, op: 'buy.fallback.private-late.reverted' },
                    'Deliberate buy: the late private attempt at the pinned nonce mined but REVERTED (status 0); the public buy did not happen, nothing was bought',
                );
                throw new Error(`the late private attempt ${settledBuy.hash} at nonce ${settledBuy.nonce} reverted (status 0): nothing was bought`);
            }
            ctx.log.info(
                {
                    token: targetToken,
                    txHash: settledBuy.hash,
                    nonce: settledBuy.nonce,
                    blockNumber: settledBuy.receipt.blockNumber,
                    op: 'buy.fallback.public.lost-to-private',
                },
                'Deliberate buy: the private attempt landed late at the pinned nonce, so the public buy did not happen; recording the private landing',
            );
            await sendCtxAlert(
                ctx,
                `*[DELIBERATE BUY GUARD]* the private buy of \`${targetToken}\` landed late at nonce ${settledBuy.nonce}, so the public buy on that nonce did not happen (one buy, no double-SPEND).`,
            );
            mined = { hash: settledBuy.hash, nonce: settled.nonce, receipt: settledBuy.receipt };
        } else if (settledBuy.kind !== 'mined') {
            throw new Error(`executeDeliberateBuy: unexpected settle outcome ${settledBuy.kind} (no upgrade signal was passed)`);
        } else {
            ctx.log.info(
                {
                    token: targetToken,
                    txHash: settledBuy.hash,
                    blockNumber: settledBuy.receipt.blockNumber,
                    replaced: settledBuy.replaced,
                    op: 'buy.fallback.public.mined',
                },
                'Deliberate public-mempool buy mined',
            );
            mined = { hash: settledBuy.hash, nonce: settled.nonce, receipt: settledBuy.receipt };
        }
    } catch (e) {
        if (!isBuyPreempted(e)) throw e;
        await reportBuyPreempted(ctx, targetToken, 'deliberate', e);
        // Plan 24-13 Task 1 (D-57): reported not done and rethrown; executeDeliberateBuy resolves the
        // intent from chain truth (preempted-by-antirug: <takeover hash>) and it is never retried.
        throw e;
    }
    const txHash = mined.hash;

    // STOP-THE-LINE-06: record AND arm monitoring for the public-landed position.
    const pubTradeId = await recordAndArmDeliberateBuy(ctx, targetToken, dex, amountInWei, txHash, run, pairAddress);
    // AUD-TX-031 (OD-54, D-04): the public leg's inclusion is provisional; re-check it at the
    // confirmation depth with the buy repair. A reorged-out public transaction returns to the pool
    // and could land until its 600 s swap deadline or until its nonce is taken, so the row stays
    // pending and armed until then.
    if (pubTradeId !== null) {
        const pubWatch = buyFinalityWatch(ctx, targetToken, deadline, heldBalanceBefore);
        startInclusionRecheck({
            hash: txHash,
            submittedNonce: mined.nonce,
            receipt: mined.receipt ?? null,
            lastTargetBlock: null,
            wallet: ctx.wallet,
            provider: ctx.httpProvider,
            finality: deliberateFinality(ctx),
            onFinality: pubWatch.broadcast.onFinality,
        });
        pubWatch.bind(pubTradeId);
    }
    return txHash;
}

/** The chain's inclusion re-check settings (as src/utils/txManager.ts sendTxWithRetry fills them). */
function deliberateFinality(ctx: ChainContext): { depth: number; blockTimeMs: number; alert: (msg: string) => Promise<void> } {
    return { depth: ctx.chain.confirmDepth ?? 3, blockTimeMs: ctx.chain.blockTimeMs ?? 12_000, alert: (msg: string) => sendCtxAlert(ctx, msg) };
}

// Record a successful deliberate buy in the trades audit trail. Kept separate so
// every landed-buy branch (private / late-land / public) records identically.
// Plan 24-10 Task 5 (AUD-BUY-020, OD-27, D-12, D-66): the row is written in one transaction with its
// buy gas and LP baseline (writeLandedBuy), and the id that insert returned is the one every later
// link uses.
function recordDeliberateBuy(
    ctx: ChainContext,
    targetToken: string,
    dex: DexConfigV2,
    amountInWei: bigint,
    txHash: string,
    inputs: BuyRecordInputs,
    intentId: number | null,
): number {
    recordSnipe(ctx.chain.name);
    // Plan 24-13 Task 1 (D-12): the trades row and its intent link in one transaction.
    return writeLandedBuy(
        intentId,
        {
            token: targetToken.toLowerCase(),
            chain: ctx.chain.name,
            action: 'buy',
            txHash: txHash ?? 'mev_bundle',
            block: null,
            timestamp: Math.floor(Date.now() / 1000),
            amountIn: amountInWei.toString(), // Plan 24-09 Task 8 (AUD-DB-002, D-21): native cost in wei
            amountOut: null,
            gasCost: null,
            priceAtAction: null,
            status: 'pending',
            poolType: 'v2',
            feeTier: null,
            dexName: dex.name,
        },
        inputs,
    );
}

/**
 * The deliberate buy's V2 pair through the dex factory (FACTORY_ABI getPair(weth, token), the codebase
 * pattern, e.g. alphaDrop.ts / pairDiscovery.ts); '' when the read fails (logged).
 */
async function resolveDeliberatePair(ctx: ChainContext, dex: DexConfigV2, targetToken: string, txHash: string | null): Promise<string> {
    try {
        const factory = new Contract(dex.factoryAddress, FACTORY_ABI, ctx.httpProvider);
        return await factory.getPair(ctx.chain.wethAddress, targetToken);
    } catch (err) {
        ctx.log.error(
            { err, op: 'buy.deliberate.pair-resolve-failed', token: targetToken, hash: txHash },
            'Deliberate buy: failed to resolve V2 pair for anti-rug; arming exit monitor, anti-rug baseline will be skipped',
        );
        return '';
    }
}

// ---------------------------------------------------------------------------
// recordAndArmDeliberateBuy — record a landed deliberate buy AND arm monitoring
// (Phase 21.3 / Plan 21.3-05, STOP-THE-LINE-06).
//
// Closes the gap where a landed deliberate buy was recorded but left UNMONITORED
// (no exit monitor) and RUG-UNPROTECTED (no anti-rug registration / no
// lp_baseline → silently dropped from getResumeAntiRugTrades' INNER JOIN on
// restart). EVERY landed deliberate branch (private-landed, late-land-included,
// public-fallback) routes through here so a held deliberate position gets the
// SAME register->monitor wiring the snipe handler uses (the shared
// armPositionMonitoring helper) — they cannot drift again.
//
// Steps (mirror the snipe handler's post-buy block; plan 24-10 Task 5, AUD-BUY-020,
// OD-27, D-12, D-66):
//   1. resolve the V2 pair via the dex factory getPair(weth, token) (the
//      codebase pattern, e.g. alphaDrop.ts / pairDiscovery.ts) — the pair the
//      LP baseline and registerAntiRugPosition need.
//   2. read the LP baseline and the buy gas (readBuyRecordInputs), then
//      recordDeliberateBuy writes the trades row with them in ONE transaction and
//      returns the inserted row id, the id every later link uses (never "the
//      latest pending row of this token", which a second buy of a held token, or
//      a clock stepped back, made the other row).
//   3. originalTokenAmount = post-buy balanceOf (token amount received) — the
//      partial-sell denominator the exit monitor needs (D-07).
//   4. arm via the shared helper (the exit monitor is armed FIRST so an anti-rug
//      baseline failure never costs it).
//
// The buyAmountNative passed to the monitor is ethers.formatEther(amountInWei)
// (the DELIBERATE buy size), mirroring the snipe's ctx.chain.snipeAmount.
// ---------------------------------------------------------------------------
async function recordAndArmDeliberateBuy(
    ctx: ChainContext,
    targetToken: string,
    dex: DexConfigV2,
    amountInWei: bigint,
    txHash: string,
    run: DeliberateRun,
    knownPair: string,
): Promise<number | null> {
    // The V2 pair (an ANTI-RUG input: the LP baseline + registerAntiRugPosition need it; the exit
    // monitor does NOT), read before the buy (plan 24-13 Task 1: the intent records it); read once more
    // here when that read failed. Still '' after that: the baseline read fails, the row is written without
    // a baseline, and armPositionMonitoring arms the exit monitor FIRST, then its snapshot fails inside
    // its try/catch → logs op:'antirug.baseline-snapshot-failed' and SKIPS the register, leaving the exit
    // monitor ARMED (T-21.3-05-05). A pair-resolve failure never costs the exit monitor of a held position.
    const pairAddress = knownPair || (await resolveDeliberatePair(ctx, dex, targetToken, txHash));

    const record = await readBuyRecordInputs(ctx, dex, pairAddress, null, txHash);
    const tradeId = recordDeliberateBuy(ctx, targetToken, dex, amountInWei, txHash, record, run.intentId);
    // Plan 24-13 Task 1 (D-12, AUD-BUY-002's rule): from here a failure is a bookkeeping error of a
    // recorded buy (kept open and armed), never a failed buy.
    run.tradeId = tradeId;
    run.landedHash = txHash;
    reportBuyRecordGaps(ctx, tradeId, txHash, pairAddress, record);

    // Post-buy token balance (D-07: original buy amount needed for partial sells).
    const exitTokenContract = new Contract(targetToken, ERC20_ABI, ctx.wallet);
    const originalTokenAmount: bigint = await exitTokenContract.balanceOf(ctx.wallet.address);

    await armPositionMonitoring(
        ctx,
        dex,
        targetToken,
        pairAddress,
        tradeId,
        originalTokenAmount,
        ethers.formatEther(amountInWei),
        null,
        record.baseline !== null,
    );
    return tradeId;
}

/**
 * Phase 24 plan 24-09 Task 9 (AUD-DB-013, OD-58, D-21; schema version 11): record what a landed buy
 * paid for gas, gasUsed x effectiveGasPrice of its own receipt, on its trades row (buy_gas_wei), so
 * the daily loss counts it. Called by every landed-buy writer once the row exists and the position is
 * armed (it never delays the arming). It never throws: a receipt that cannot be read leaves
 * buy_gas_wei NULL, which the risk readers count as 0, with a warning (op buy.gas.unrecorded).
 */
async function recordBuyGas(ctx: ChainContext, tradeId: number, txHash: string): Promise<void> {
    try {
        const receipt = await ctx.httpProvider.getTransactionReceipt(txHash);
        if (!receipt) {
            ctx.log.warn(
                { tradeId, hash: txHash, op: 'buy.gas.unrecorded', reason: 'no-receipt' },
                'Buy gas not recorded: no receipt for the buy hash; the daily loss counts it as 0',
            );
            return;
        }
        setBuyGasWei.run((receipt.gasUsed * receipt.gasPrice).toString(), tradeId);
    } catch (err) {
        ctx.log.warn(
            { err, tradeId, hash: txHash, op: 'buy.gas.unrecorded', reason: 'receipt-read-failed' },
            'Buy gas not recorded: the receipt read failed; the daily loss counts it as 0',
        );
    }
}

// ---------------------------------------------------------------------------
// Chain-aware pair handler
// ---------------------------------------------------------------------------

export async function handleNewPairForChain(
    ctx: ChainContext,
    dex: DexConfigV2,
    token0: string,
    token1: string,
    pairAddress: string,
): Promise<BuyHandlerOutcome> {
    // Plan 24-10 Task 6 (AUD-BUY-004, OD-28, D-13): claim chain:token before the first await; the
    // claim is released when the handler returns (see claimBuy).
    const claimed = token0.toLowerCase() === ctx.chain.wethAddress.toLowerCase() ? token1 : token0;
    const claim = claimBuy(ctx, claimed, 'v2:' + dex.name);
    if (claim === null) return 'skipped-transient';
    const attempt: BuyAttempt = { reservation: null };
    try {
        return (await snipeNewPair(ctx, dex, token0, token1, pairAddress, attempt)) ?? 'evaluated';
    } finally {
        // Plan 24-10 Task 7 (D-13): a reservation not handed to an intent row is released on every
        // path (a skip, a gate, a failure, NONCE_LOCK_PREEMPTED, a lock wait that gave up).
        releaseRiskBudget(attempt.reservation);
        releaseBuyClaim(claim);
    }
}

async function snipeNewPair(
    ctx: ChainContext,
    dex: DexConfigV2,
    token0: string,
    token1: string,
    pairAddress: string,
    attempt: BuyAttempt,
): Promise<'skipped-transient' | void> {
    // Plan 24-11 Task 7 (AUD-BUY-027, OD-30, D-14): only a wrapped-native pair is judged and bought.
    if (skipIfNotWrappedNative(ctx, token0, token1, { pair: pairAddress, dex: dex.name, route: 'v2' })) return;

    const targetToken = token0.toLowerCase() === ctx.chain.wethAddress.toLowerCase() ? token1 : token0;

    if (isTokenSniped.get(targetToken.toLowerCase(), ctx.chain.name)) {
        ctx.log.info({ token: targetToken }, 'Already sniped token, skipping');
        await sendCtxAlert(ctx, `*Already sniped token:* \`${targetToken}\``);
        return;
    }

    ctx.log.info({ pair: pairAddress, dex: dex.name }, 'New pair detected');

    // Plan 24-10 Task 7 (AUD-BUY-010, OD-28, D-13): the risk gate checks and reserves this buy's slot
    // and exposure here, before the handler's first await, so concurrent handlers for different tokens
    // cannot all pass it (was: canSnipe after the known-bad lookup, nothing reserved until the trades
    // row, many awaits later). Per D-13 the known-bad lookup now runs after it.
    const reserved = reserveRiskBudget(ctx.chain.name, ctx.chain.snipeAmount, ctx.chain.maxCapital);
    if (!reserved.reservation) {
        const riskResult = reserved.result;
        ctx.log.warn({ token: targetToken, reason: riskResult.reason, details: riskResult.details }, 'Risk check failed, skipping snipe');
        await sendCtxAlert(ctx, `*Risk: ${riskResult.details}* -- skipping \`${targetToken}\``);
        return 'skipped-transient';
    }
    attempt.reservation = reserved.reservation;

    const isBad = await isKnownBadTokenForChain(ctx, targetToken);
    if (isBad) {
        ctx.log.info({ token: targetToken }, 'Known bad token or creator, skipping');
        await sendCtxAlert(ctx, `*Known bad token or creator* \`${targetToken}\``);
        return;
    }

    // Risk management gate (per D-13 -- all risk rules checked before safety pipeline): checked and
    // reserved above, before the first await (plan 24-10 Task 7).

    // HONEY-07 (plan 18-10): in-place V2 honeypot gate — dispatch via the
    // HoneypotChecker on-chain roundtrip (Option D) and skip the buy on any
    // verdict !== 'safe'. Replaces the broken simulateSellForChain (V2 sell-sim
    // balance=0 hard-block) DELETED in plan 18-09 per D-ROLLBACK.
    const honeypotResult = await simulateHoneypotRoundtrip(ctx, dex, targetToken);
    if (honeypotResult.verdict !== 'safe') {
        ctx.log.warn(
            {
                token: targetToken,
                verdict: honeypotResult.verdict,
                reason: honeypotResult.reason,
                buyTaxBps: honeypotResult.evidence.buyTaxBps,
                sellTaxBps: honeypotResult.evidence.sellTaxBps,
                method: honeypotResult.evidence.method,
                dexType: honeypotResult.evidence.dexType,
            },
            'Honeypot gate blocked V2 snipe',
        );
        // D-ALERTS tiered skip alert
        const evBuy = honeypotResult.evidence.buyTaxBps;
        const evSell = honeypotResult.evidence.sellTaxBps;
        const taxInfo = evBuy !== undefined && evSell !== undefined ? ` tax: buy ${evBuy}bps sell ${evSell}bps` : '';
        // Plan 18-CR-03 fix-along: sanitize at the alert site as defense-in-depth.
        // The wrapper already sanitizes (checkerContract.ts catches), but a future
        // caller into this code path that constructs a HoneypotResult by hand
        // should not be able to inject markdown via reason.
        const safeReason = sanitizeReason(honeypotResult.reason);
        await sendCtxAlert(
            ctx,
            `*SKIP* \`${targetToken}\` -- ${honeypotResult.verdict} (${safeReason})${taxInfo}\n[Etherscan](${ctx.chain.explorerUrl}/token/${targetToken})`,
        );
        return;
    }

    // Parallel safety checks using chain-aware versions.
    // HONEY-12 (plan 18-10): 9th gate `isMutableTokenForChain` blocks tokens
    // whose bytecode contains setTax / setBlacklist / pauseTrading / etc.
    // selectors — closes the owner-flips-tax-mid-position attack the roundtrip
    // cannot catch.
    //
    // Plan 18-CR-01b fix-along: `checkHoneypotForChain` (third-party
    // honeypot.is / GoPlus HTTP API) is intentionally NOT in this bank — the
    // on-chain `simulateHoneypotRoundtrip` gate above (line 232) is the
    // authoritative honeypot gate (Option D). The third-party API has known
    // false-positive issues that would block legitimate snipes the on-chain
    // probe says are safe; running both gates doubled cost without improving
    // safety, and a config drift could mask divergence. `isHoneypot` from
    // here on is hard-coded `false` so the existing log + alert lines that
    // reference it continue to type-check.
    // STOP-THE-LINE-03 (plan 21.1-03, D-V2-TAX-REMOVE): the
    // hasHighTransferTaxForChain call was REMOVED from this V2 bank — the exact
    // mirror of the V3 removal above. It was redundant (the simulateHoneypotRoundtrip
    // gate at bot.ts:253, HONEY-07, already enforces V2 buy+sell tax fail-closed
    // BEFORE this bank) AND actively HARMFUL: tokenSafety.ts fired a signer-connected
    // swapExactETHForTokens(amountOutMin=0, {value: snipeAmount}) with NO .staticCall
    // — i.e. a REAL on-chain buy at zero slippage on EVERY V2 snipe — then misread the
    // TransactionResponse as a bigint[] so taxPercent=NaN -> returned false (a silent
    // false-negative). This fired on the 21-07 capture path (a V2 token), spending a
    // second snipeAmount with uncapped slippage. canSwap (simulateSwapForChain) is
    // KEPT — it is a clean read-only .staticCall (audited 21.1-03, no real tx).
    // Plan 24-11 (AUD-BUY-013, OD-30, D-14): no anti-bot selector scan (it could never match).
    const [locked, sufficientLiquidity, validMetadata, canSwap, hasLimits, mutableResult] = await Promise.all([
        // Plan 24-11 (AUD-BUY-016, OD-30, D-14): the token goes with the pair, because GoPlus answers
        // lock data for the token (base, Arbitrum, BSC's Mudra fallback).
        isLiquidityLockedForChain(ctx, targetToken, pairAddress),
        isLiquiditySufficientForChain(ctx, pairAddress),
        checkTokenMetadataForChain(ctx, targetToken),
        simulateSwapForChain(ctx, dex.routerAddress, targetToken),
        hasMaxWalletOrTxLimitsForChain(ctx, targetToken),
        isMutableTokenForChain(ctx, targetToken),
    ]);
    const isHoneypot = false;

    const tokenContract = new Contract(targetToken, ERC20_ABI, ctx.httpProvider);

    let symbol = '?',
        name = '?',
        decimals = 18;
    try {
        [symbol, name, decimals] = await Promise.all([tokenContract.symbol(), tokenContract.name(), tokenContract.decimals()]);
    } catch (e) {
        ctx.log.debug({ err: e, token: targetToken }, 'Failed to fetch token metadata, using defaults');
    }

    const lp = new Contract(pairAddress, PAIR_ABI, ctx.httpProvider);

    let nativeLiquidity = '?';
    try {
        const [token0Addr, reserves] = await Promise.all([lp.token0(), lp.getReserves()]);

        const wethReserve = token0Addr.toLowerCase() === ctx.chain.wethAddress.toLowerCase() ? reserves.reserve0 : reserves.reserve1;
        nativeLiquidity = ethers.formatEther(wethReserve);
    } catch (e) {
        ctx.log.debug({ err: e, token: targetToken, pair: pairAddress }, 'Failed to fetch LP reserve data');
    }

    // D-ALERTS (plan 18-10): augment the safe-path "New Token Detected" alert
    // with BuyTax / SellTax bps from the honeypot roundtrip evidence. The early-
    // return at the SKIP branch above guarantees that reaching this point means
    // honeypotResult.verdict === 'safe' — the discriminated-union HoneypotResult
    // requires numeric buyTaxBps / sellTaxBps on the 'safe' variant (HONEY-06),
    // so these accesses are type-safe.
    const safeEvidence = honeypotResult.verdict === 'safe' ? honeypotResult.evidence : null;
    const buyTaxLine = safeEvidence ? `BuyTax: \`${safeEvidence.buyTaxBps}bps\`\n` : '';
    const sellTaxLine = safeEvidence ? `SellTax: \`${safeEvidence.sellTaxBps}bps\`\n` : '';
    await sendCtxAlert(
        ctx,
        `*New Token Detected!*\nSymbol: \`${symbol}\`\nDecimals: \`${decimals}\`\nW${ctx.chain.nativeCurrency} LP: \`${nativeLiquidity} ${ctx.chain.nativeCurrency}\`\nLocked: \`${locked ? 'Yes' : 'No'}\`\nHoneypot: \`${isHoneypot ? 'Yes' : 'No'}\`\n${buyTaxLine}${sellTaxLine}Antibot: \`not checked\`\nBlocklist: \`not checked\`\nMaxTx/Wallet: \`${hasLimits ? 'Yes' : 'No'}\`\n\nToken: [\`${targetToken}\`](${ctx.chain.explorerUrl}/token/${targetToken})\nPair: [\`${pairAddress}\`](${ctx.chain.explorerUrl}/address/${pairAddress})`,
    );

    if (isHoneypot || !locked || !sufficientLiquidity || !validMetadata || !canSwap || hasLimits || mutableResult.isMutable) {
        ctx.log.info(
            {
                token: targetToken,
                checks: {
                    isHoneypot,
                    antibot: 'not checked',
                    blocklist: 'not checked',
                    locked,
                    sufficientLiquidity,
                    validMetadata,
                    canSwap,
                    hasLimits,
                    mutable: mutableResult.isMutable,
                    mutableHits: mutableResult.hits,
                },
            },
            'Safety checks failed, skipping',
        );
        return;
    }

    ctx.log.info({ token: targetToken, symbol }, 'All safety checks passed, buying');

    // Phase 20 / OPS-LIVE-08 D-KILLSWITCH-CP1 — post-safety-bank pause check.
    // Pause flag set → return BEFORE bundle construction. No expensive RPC/MEV work.
    {
        const pauseStateCp1 = getPauseState.get() as { paused: number };
        if (pauseStateCp1.paused === 1) {
            ctx.log.info({ op: 'killswitch.cp1', token: targetToken, reason: 'global-pause' }, 'CP1 pause-check: aborting before bundle construction');
            return;
        }
    }

    const path = [ctx.chain.wethAddress, targetToken];
    // AUD-BUY-018 (OD-32, D-16): the first build's deadline; every build (each escalation attempt)
    // takes its own fresh one, recorded on the intent and the reorg repair before it is signed.
    const deadline = freshSnipeDeadline();
    // AUD-TX-012: the reorg repair of this buy (its validity window ends at the swap deadline).
    const finality = buyFinalityWatch(ctx, targetToken, deadline);
    const amountIn = ethers.parseEther(ctx.chain.snipeAmount);

    const dexRouter = new Contract(dex.routerAddress, ROUTER_ABI, ctx.wallet);

    // Plan 24-11 Task 4 (AUD-BUY-003, OD-15, D-09): fail closed. A quote that fails or is 0, or a
    // slippage setting that leaves no floor, skips the buy at once with an alert; there is no retry and
    // no default of 0 (was: minOut 0n on any failure, an unbounded swap). The floor is integer basis
    // points through the one helper (floorFromQuote: rounded down, never above the quote, never 0).
    let minOut: bigint;
    try {
        const amountsOut = await dexRouter.getAmountsOut(amountIn, path);
        minOut = floorFromQuote(amountsOut[1], pctToBps(CONFIG.slippagePercent));
    } catch (err) {
        await skipBuyNoFloor(ctx, targetToken, 'v2', err);
        return;
    }

    // Phase 20 / OPS-LIVE-08 D-KILLSWITCH-CP2 — post-bundle-build, pre-submit.
    // Pause flag set → discard built bundle, do NOT submit.
    // WR-01 NOTE: there is a TOCTOU window between the pause-read here and the
    // network call inside sendTxWithRetry (microseconds to seconds depending on
    // event-loop saturation and MEV strategy). A pause flipped DURING that
    // window will NOT abort the in-flight submit — there is no abort signal
    // threaded into sendTxWithRetry. CP3 below logs (audit only) the
    // after-the-fact case; pause never panic-sells per D-PAUSE-SHAPE.
    {
        const pauseStateCp2 = getPauseState.get() as { paused: number };
        if (pauseStateCp2.paused === 1) {
            ctx.log.info({ op: 'killswitch.cp2', token: targetToken, reason: 'global-pause' }, 'CP2 pause-check: discarding bundle before submit');
            return;
        }
    }

    // Phase 21.2 / Plan 21.2-08 (Finding A, D-EXIT-AFFORDABILITY-GATE): buy-time
    // entry affordability gate — JUST BEFORE the buy submit. NEVER enter a position
    // the wallet cannot guarantee an exit from (worst-case normal-priced public
    // sell + buffer). Fails CLOSED on RPC error inside the gate; on a refuse it
    // alerts (D-ALERTS) and we SKIP the buy. This is the thin-wallet trap (Finding
    // A) made impossible to ENTER.
    // Phase 21.3 / Plan 21.3-03 (D-BUY-AFFORDABILITY-EXTEND): the pair-event snipe
    // path is mode 'snipe' — it reserves ZERO public-buy gas it will never use (a
    // genuine snipe NEVER auto-goes-public; D-BUY-INCLUSION-PRIVATE-FIRST).
    if (!(await enforceEntryExitAffordability(ctx, targetToken, 'snipe'))) {
        return;
    }

    // D-12 (plan 24-10, AUD-DB-004): the buy's write-ahead intent; submitBuyTx writes it inside the
    // nonce lock before the strategy runs and records every signed hash before its send.
    const intent: BuyIntentHandle = {
        token: targetToken.toLowerCase(),
        source: 'snipe-v2',
        poolType: 'v2',
        dexName: dex.name,
        feeTier: null,
        pairOrPool: pairAddress,
        amountInWei: amountIn,
        deadlineTs: deadline,
        id: null,
        reservation: attempt.reservation,
    };
    // AUD-BUY-002 (OD-27, OD-6, D-12): what the catch needs to decide the outcome from chain truth.
    let insertedTradeId: number | null = null;
    let submittedHash: string | null = null;
    try {
        // D-RECORD-REAL-HASH: capture the REAL on-chain tx hash the strategy now
        // returns (post-21.1-04 it reconciles late inclusion to the real hash;
        // post-21.1-05 sendTxWithRetry's type is Promise<string>) so the buy row
        // records it instead of the 'mev_bundle' placeholder — restoring the
        // position-tracking auditability the LADYS false-negative destroyed.
        // WR-01 (21.2-13): the buy submit routes through withNonceLock via
        // submitBuyTx so it serializes with every other same-wallet signing site.
        // Phase 21.3 / Plan 21.3-03 (D-BUY-INCLUSION-PRIVATE-FIRST): mode 'snipe' —
        // private-only. The hardened multi-builder private inclusion (plan 01) is the
        // ONLY lever; a snipe NEVER reaches a public buy. On a genuine not-landed /
        // ceiling-hit the strategy THROWS → the catch below fails clean (no trades
        // row, zero spend) + a structured op:'buy.snipe.fail-clean' alert.
        const realHash = await submitBuyTx(
            ctx,
            () => {
                // AUD-BUY-018 (OD-32, D-16): a fresh deadline for this build (attempt), on the intent
                // (each signed hash's validity window) and the reorg repair.
                const attemptDeadline = freshSnipeDeadline();
                intent.deadlineTs = attemptDeadline;
                finality.setDeadline(attemptDeadline);
                return ctx.wallet.populateTransaction({
                    to: dex.routerAddress,
                    data: dexRouter.interface.encodeFunctionData('swapExactETHForTokens', [minOut, path, ctx.wallet.address, attemptDeadline]),
                    value: amountIn,
                });
            },
            finality.broadcast,
            intent,
        );
        submittedHash = realHash;

        // Phase 20 / OPS-LIVE-08 D-KILLSWITCH-CP3 — post-MEV-submit audit log.
        // Bundle is in flight; pause flipped between submit and record-trade.
        // Trade IS recorded, exit monitor IS started. Pause never panic-sells.
        {
            const pauseStateCp3 = getPauseState.get() as { paused: number };
            if (pauseStateCp3.paused === 1) {
                ctx.log.info(
                    { op: 'killswitch.cp3', token: targetToken, reason: 'global-pause-after-submit' },
                    'CP3 pause-check: bundle already submitted, recording trade and arming exit monitor',
                );
                // intentionally fall through — do NOT return; pause never panic-sells
            }
        }

        recordSnipe(ctx.chain.name);

        const buyRow: InsertTradeParams = {
            token: targetToken.toLowerCase(),
            chain: ctx.chain.name,
            action: 'buy',
            // D-RECORD-REAL-HASH: persist the real reconciled hash at insert time
            // (single atomic write, no schema change, no extra UPDATE). The
            // `?? 'mev_bundle'` is a belt-and-suspenders null-guard; with the
            // Promise<string> return from 21.1-05 this is always the real hash.
            txHash: realHash ?? 'mev_bundle',
            block: null,
            timestamp: Math.floor(Date.now() / 1000),
            // Plan 24-09 Task 8 (AUD-DB-002, D-21): a buy row stores its native cost in wei.
            amountIn: ethers.parseEther(ctx.chain.snipeAmount).toString(),
            amountOut: null,
            gasCost: null,
            priceAtAction: null,
            status: 'pending',
            poolType: 'v2',
            feeTier: null,
            dexName: dex.name,
        };
        // D-12 (plan 24-10, AUD-DB-004): the trades row and the intent link in one transaction.
        // Plan 24-10 Task 5 (AUD-BUY-020, AUD-ANTIRUG-027; OD-27, D-12, D-66): the same transaction also
        // stores the buy gas and the LP baseline, read from the chain first, so a hard kill can no longer
        // leave the recorded position without its anti-rug baseline; every later link uses this row id.
        const record = await readBuyRecordInputs(ctx, dex, pairAddress, null, realHash);
        insertedTradeId = writeLandedBuy(intent.id, buyRow, record);
        finality.bind(insertedTradeId);
        reportBuyRecordGaps(ctx, insertedTradeId, realHash, pairAddress, record);
        await sendCtxAlert(ctx, `*Buy TX sent via ${ctx.chain.mevStrategy}* for \`${symbol}\``);
        ctx.log.info({ token: targetToken, symbol, strategy: ctx.chain.mevStrategy }, 'MEV bundle submitted');
        // Plan 18-WR-07 fix-along: dropped the misleading "TX confirmed" log +
        // alert. sendTxWithRetry returns the tx hash on success but does NOT
        // wait for the transaction to be mined / confirmed (depends on MEV
        // strategy). Actual settlement status arrives later via the receipt
        // decoder, which updates the trades row from status='pending' to
        // status='sold' (or 'failed'). Emitting "TX confirmed" here would
        // mislead the operator into believing the trade settled.

        // Capture token balance for exit engine (D-07: original buy amount needed for partial sells)
        const exitTokenContract = new Contract(targetToken, ERC20_ABI, ctx.wallet);
        const originalTokenAmount: bigint = await exitTokenContract.balanceOf(ctx.wallet.address);

        // Phase 21.3 / Plan 21.3-05 (STOP-THE-LINE-06): the register->monitor
        // wiring lives in the SINGLE shared armPositionMonitoring helper (this
        // handler, the V3 handler and executeDeliberateBuy): startExitMonitor FIRST,
        // then the (CR-03 awaited) registerAntiRugPosition under the
        // op:'antirug.baseline-snapshot-failed' try/catch — the exit monitor stays
        // armed even if the anti-rug baseline fails. Plan 24-10 Task 5 (AUD-BUY-020):
        // for the row id this handler's own insert returned.
        await armPositionMonitoring(
            ctx,
            dex,
            targetToken,
            pairAddress,
            insertedTradeId,
            originalTokenAmount,
            ctx.chain.snipeAmount,
            null,
            record.baseline !== null,
            safeEvidence?.sellTaxBps,
        );
        // D-12 (AUD-DB-004): the buy stops counting as in flight once it is recorded AND armed, so the
        // shutdown drain never closes the database between the trades row and the arming writes
        // (exit_state, lp_baseline).
        endInFlightBuy(intent.id);
    } catch (e) {
        // Phase 24 plan 24-10 Task 4 (AUD-BUY-002, OD-27, OD-6, D-12): the outcome of a throw is
        // decided from chain truth, never assumed. Before, this one catch called every error after
        // the submit a clean zero-spend failure and flipped the token's pending rows to 'failed'
        // (a landed buy with a balanceOf error, a refused trades write, a fan-out error after a send,
        // an earlier attempt that landed). Now: nothing signed, or every recorded window passed with
        // the nonce unused, is still a fail-clean (zero spend, truthfully); a landed buy is recorded
        // (from chain truth when the row is missing) and armed, under its intent identity when the
        // trades table refuses the write; a buy that could still land is re-checked each block. No
        // trades row is ever set 'failed' here (D-23: 'failed' is a buy that never landed, and only
        // its own row by id). The snipe never goes public (D-SNIPE-FAIL-CLEAN). The buy stays in flight
        // until the outcome routine has recorded it and made its first arming attempt, so the shutdown
        // drain never closes the database between its trades row and its arming writes (D-12).
        if (insertedTradeId !== null) finality.bind(insertedTradeId);
        else finality.unbind();
        await settleSnipeAfterError(ctx, {
            intent,
            err: e,
            poolType: 'v2',
            feeTier: null,
            token: targetToken,
            symbol,
            tradeId: insertedTradeId,
            realHash: submittedHash,
            sendStarted: finality.broadcast.sendStarted === true,
        });
        endInFlightBuy(intent.id);
    }
}

// ---------------------------------------------------------------------------
// V3 pool handler (parallel to handleNewPairForChain)
// ---------------------------------------------------------------------------

export async function handleNewV3PoolForChain(
    ctx: ChainContext,
    dex: DexConfigV3,
    token0: string,
    token1: string,
    feeTier: number,
    poolAddress: string,
    blockNumber: number,
    // Plan 24-11 Task 3 (AUD-BUY-017, OD-31, D-11): 'mint-wait' (a pool the factory just created:
    // wait for its first Mint, as before) or 'present' (an existing pool whose current liquidity the
    // caller already judged with v3LiquidityGate, the Telegram alpha path): no Mint wait.
    liquidity: 'mint-wait' | 'present' = 'mint-wait',
): Promise<BuyHandlerOutcome> {
    // Plan 24-10 Task 6 (AUD-BUY-004, OD-28, D-13): the same chain:token claim as the V2 handler, so a
    // V2 pair and a V3 pool of one token are one buy.
    const claimed = token0.toLowerCase() === ctx.chain.wethAddress.toLowerCase() ? token1 : token0;
    const claim = claimBuy(ctx, claimed, 'v3:' + dex.name);
    if (claim === null) return 'skipped-transient';
    const attempt: BuyAttempt = { reservation: null };
    try {
        return (await snipeNewV3Pool(ctx, dex, token0, token1, feeTier, poolAddress, blockNumber, attempt, liquidity)) ?? 'evaluated';
    } finally {
        releaseRiskBudget(attempt.reservation);
        releaseBuyClaim(claim);
    }
}

async function snipeNewV3Pool(
    ctx: ChainContext,
    dex: DexConfigV3,
    token0: string,
    token1: string,
    feeTier: number,
    poolAddress: string,
    blockNumber: number,
    attempt: BuyAttempt,
    liquidity: 'mint-wait' | 'present',
): Promise<'skipped-transient' | void> {
    // Plan 24-11 Task 7 (AUD-BUY-027, OD-30, D-14): only a wrapped-native pool is judged and bought.
    if (skipIfNotWrappedNative(ctx, token0, token1, { pool: poolAddress, dex: dex.name, route: 'v3', feeTier })) return;

    const targetToken = token0.toLowerCase() === ctx.chain.wethAddress.toLowerCase() ? token1 : token0;

    // D-07: First pool wins dedup -- same isAlreadySniped check as V2, cross-DEX dedup
    if (isTokenSniped.get(targetToken.toLowerCase(), ctx.chain.name)) {
        ctx.log.info({ token: targetToken, feeTier }, 'Already sniped token (cross-DEX dedup), skipping V3 pool');
        return;
    }

    ctx.log.info({ pool: poolAddress, dex: dex.name, feeTier }, 'New V3 pool detected');

    // Plan 24-10 Task 7 (AUD-BUY-010, OD-28, D-13): the risk gate checks and reserves here, before the
    // first await (was: after the liquidity wait and the known-bad lookup), as on the V2 path.
    const reserved = reserveRiskBudget(ctx.chain.name, ctx.chain.snipeAmount, ctx.chain.maxCapital);
    if (!reserved.reservation) {
        const riskResult = reserved.result;
        ctx.log.warn({ token: targetToken, reason: riskResult.reason, details: riskResult.details }, 'Risk check failed, skipping V3 snipe');
        await sendCtxAlert(ctx, `*Risk: ${riskResult.details}* -- skipping V3 \`${targetToken}\``);
        return 'skipped-transient';
    }
    attempt.reservation = reserved.reservation;

    // V3-02: Wait for liquidity (D-01 subscribe+timeout, D-02 same-block check). Plan 24-11 Task 3
    // (AUD-BUY-017): only for a pool the factory just created; an existing pool routed from a
    // Telegram alpha drop was judged on its current liquidity by v3LiquidityGate before routing.
    const hasLiquidity = liquidity === 'present' ? true : await waitForLiquidity(ctx, poolAddress, blockNumber);
    if (!hasLiquidity) {
        ctx.log.info({ token: targetToken, pool: poolAddress }, 'No Mint event within timeout, dropping V3 opportunity');
        await sendCtxAlert(ctx, `*V3 pool no liquidity (30s timeout)* \`${targetToken}\``);
        return;
    }

    // D-03: Minimum liquidity threshold check, through the one V3 liquidity gate (plan 24-11 Task 3).
    const liquidityVerdict = await v3LiquidityGate(ctx, { address: poolAddress, token: targetToken, dex }, feeTier);
    if (!liquidityVerdict.pass) {
        ctx.log.info(
            { token: targetToken, feeTier, threshold: ctx.chain.minLiquidityThreshold, measured: liquidityVerdict.measured, reason: liquidityVerdict.reason },
            'V3 pool below min liquidity threshold, skipping',
        );
        await sendCtxAlert(ctx, `*V3 pool below min liquidity* \`${targetToken}\``);
        return;
    }

    const isBad = await isKnownBadTokenForChain(ctx, targetToken);
    if (isBad) {
        ctx.log.info({ token: targetToken }, 'Known bad token or creator, skipping');
        await sendCtxAlert(ctx, `*Known bad token or creator* \`${targetToken}\``);
        return;
    }

    // Risk management gate (per D-13)
    // The V3 risk gate: checked and reserved above, before the first await (plan 24-10 Task 7).

    // HONEY-08 (plan 18-10 — iter-2 Blocker #1): in-place V3 honeypot gate —
    // dispatch via the HoneypotChecker on-chain V3 roundtrip, passing the
    // runtime feeTier through to simulateViaContractV3 (plan 18-09 V3 wrapper
    // calls checkV3 with the feeTier embedded in calldata). Replaces the
    // vacuous-pass simulateSellV3ForChain (V3 sell-sim early-returned `true`
    // on zero balance — the worst failure mode of all gates) DELETED in plan
    // 18-09 per D-ROLLBACK.
    const honeypotResult = await simulateHoneypotRoundtrip(ctx, dex, targetToken, feeTier);
    if (honeypotResult.verdict !== 'safe') {
        ctx.log.warn(
            {
                token: targetToken,
                verdict: honeypotResult.verdict,
                reason: honeypotResult.reason,
                buyTaxBps: honeypotResult.evidence.buyTaxBps,
                sellTaxBps: honeypotResult.evidence.sellTaxBps,
                method: honeypotResult.evidence.method,
                dexType: honeypotResult.evidence.dexType,
                feeTier,
            },
            'Honeypot gate blocked V3 snipe',
        );
        // D-ALERTS tiered skip alert
        const evBuy = honeypotResult.evidence.buyTaxBps;
        const evSell = honeypotResult.evidence.sellTaxBps;
        const taxInfo = evBuy !== undefined && evSell !== undefined ? ` tax: buy ${evBuy}bps sell ${evSell}bps` : '';
        // Plan 18-CR-03 fix-along: sanitize at the alert site as defense-in-depth.
        // See V2 handler at the corresponding line for full rationale.
        const safeReason = sanitizeReason(honeypotResult.reason);
        await sendCtxAlert(
            ctx,
            `*SKIP* \`${targetToken}\` -- ${honeypotResult.verdict} (${safeReason})${taxInfo}\n[Etherscan](${ctx.chain.explorerUrl}/token/${targetToken})`,
        );
        return;
    }

    // Plan 24-16 Task 3 (AUD-EXIT-006, OD-39, D-34): a token whose round trip reports a transfer tax
    // (buy or sell) is refused on V3. Uniswap documents that fee-on-transfer tokens do not work with its
    // V3 routers, so no V3 sell path could exit such a position; on V2 the supporting sell call handles it.
    if (honeypotResult.evidence.buyTaxBps > 0 || honeypotResult.evidence.sellTaxBps > 0) {
        const { buyTaxBps, sellTaxBps } = honeypotResult.evidence;
        ctx.log.warn(
            { token: targetToken, feeTier, buyTaxBps, sellTaxBps, reason: 'v3-taxed-token', op: 'buy.skip.v3-taxed-token' },
            'V3 snipe skipped: the token takes a transfer tax, which the V3 routers cannot sell (D-34)',
        );
        await sendCtxAlert(
            ctx,
            `*SKIP* \`${targetToken}\` -- v3-taxed-token (buy tax ${buyTaxBps}bps, sell tax ${sellTaxBps}bps): a fee-on-transfer token cannot be sold through the V3 routers\n[Etherscan](${ctx.chain.explorerUrl}/token/${targetToken})`,
        );
        return;
    }

    // Parallel safety checks (reuse existing ForChain functions -- same checks apply to V3 tokens)
    // Note: V3 has no pair address for liquidity lock checks, so we skip isLiquidityLockedForChain
    // and isLiquiditySufficientForChain (those are V2-pair-specific). V3 liquidity is checked above.
    // HONEY-12 (plan 18-10): 6th gate `isMutableTokenForChain` extends bytecode
    // mutability detection to the V3 path — protects V3 buys from
    // owner-flips-tax-mid-position attacks that the V3 roundtrip cannot catch.
    //
    // Plan 18-CR-01b fix-along: `checkHoneypotForChain` (third-party
    // honeypot.is / GoPlus HTTP API) is intentionally NOT in this V3 bank —
    // the on-chain `simulateHoneypotRoundtrip` gate above (line 459) is the
    // authoritative honeypot gate (Option D). See the V2 handler comment for
    // the full rationale. `isHoneypot` is hard-coded `false` so the existing
    // log + alert lines that reference it continue to type-check.
    // STOP-THE-LINE-01 (plan 21.1-03, D-V3-TAX-REMOVE): the V2-only
    // hasHighTransferTaxForChain call was REMOVED from this V3 bank. It passed
    // the V3 SwapRouter into a V2-router ABI (getAmountsOut / swapExactETHForTokens),
    // which reverts on the SwapRouter -> the function's catch fail-closed
    // hasTax=true -> EVERY V3 buy aborted. The on-chain simulateHoneypotRoundtrip
    // gate above (bot.ts ~566, fail-closed, HONEY-09 maxBuyTaxBps/maxSellTaxBps)
    // already enforces V3 buy+sell tax BEFORE this bank, so the removed check was
    // redundant AND broken. The whole hasHighTransferTaxForChain function was
    // deleted (zero callers after the V2 removal too) so it can never be miscalled
    // again (D-ROLLBACK).
    // Plan 24-11 (AUD-BUY-013, OD-30, D-14): no anti-bot selector scan (it could never match).
    const [validMetadata, hasLimits, mutableResult] = await Promise.all([
        checkTokenMetadataForChain(ctx, targetToken),
        hasMaxWalletOrTxLimitsForChain(ctx, targetToken),
        isMutableTokenForChain(ctx, targetToken),
    ]);
    const isHoneypot = false;

    const tokenContract = new Contract(targetToken, ERC20_ABI, ctx.httpProvider);
    let symbol = '?',
        name = '?',
        decimals = 18;
    try {
        [symbol, name, decimals] = await Promise.all([tokenContract.symbol(), tokenContract.name(), tokenContract.decimals()]);
    } catch (e) {
        ctx.log.debug({ err: e, token: targetToken }, 'Failed to fetch token metadata, using defaults');
    }

    // D-ALERTS (plan 18-10): augment the safe-path "New V3 Token Detected"
    // alert with BuyTax / SellTax bps from the V3 honeypot roundtrip evidence.
    // The discriminated-union HoneypotResult requires numeric buyTaxBps /
    // sellTaxBps on the 'safe' variant (HONEY-06), so these accesses are
    // type-safe given the verdict !== 'safe' early-return above.
    const safeEvidence = honeypotResult.verdict === 'safe' ? honeypotResult.evidence : null;
    const buyTaxLine = safeEvidence ? `BuyTax: \`${safeEvidence.buyTaxBps}bps\`\n` : '';
    const sellTaxLine = safeEvidence ? `SellTax: \`${safeEvidence.sellTaxBps}bps\`\n` : '';
    await sendCtxAlert(
        ctx,
        `*New V3 Token Detected!*\nSymbol: \`${symbol}\`\nFee Tier: \`${feeTier} bps\`\nHoneypot: \`${isHoneypot ? 'Yes' : 'No'}\`\n${buyTaxLine}${sellTaxLine}Antibot: \`not checked\`\nBlocklist: \`not checked\`\nMaxTx/Wallet: \`${hasLimits ? 'Yes' : 'No'}\`\n\nToken: [\`${targetToken}\`](${ctx.chain.explorerUrl}/token/${targetToken})\nPool: [\`${poolAddress}\`](${ctx.chain.explorerUrl}/address/${poolAddress})`,
    );

    if (isHoneypot || !validMetadata || hasLimits || mutableResult.isMutable) {
        ctx.log.info(
            {
                token: targetToken,
                checks: {
                    isHoneypot,
                    antibot: 'not checked',
                    blocklist: 'not checked',
                    validMetadata,
                    hasLimits,
                    mutable: mutableResult.isMutable,
                    mutableHits: mutableResult.hits,
                },
            },
            'Safety checks failed, skipping V3 snipe',
        );
        return;
    }

    ctx.log.info({ token: targetToken, symbol, feeTier }, 'All V3 safety checks passed, buying');

    // Phase 20 / OPS-LIVE-08 D-KILLSWITCH-CP1 (V3 path)
    {
        const pauseStateCp1 = getPauseState.get() as { paused: number };
        if (pauseStateCp1.paused === 1) {
            ctx.log.info(
                { op: 'killswitch.cp1', token: targetToken, feeTier, reason: 'global-pause' },
                'V3 CP1 pause-check: aborting before V3 bundle construction',
            );
            return;
        }
    }

    const amountIn = ethers.parseEther(ctx.chain.snipeAmount);

    // Calculate minOut via QuoterV2 with slippage (V3-03). Plan 24-11 Task 4 (AUD-BUY-003, OD-15,
    // D-09): fail closed exactly as the V2 path; no default of 0.
    let minOut: bigint;
    try {
        const quoter = new Contract(dex.quoterAddress, V3_QUOTER_V2_ABI, ctx.httpProvider);
        const quoteParams = {
            tokenIn: ctx.chain.wethAddress,
            tokenOut: targetToken,
            amountIn: amountIn,
            fee: feeTier,
            sqrtPriceLimitX96: 0n,
        };
        const [expectedOut] = await quoter.quoteExactInputSingle.staticCall(quoteParams);
        minOut = floorFromQuote(expectedOut, pctToBps(CONFIG.slippagePercent));
    } catch (err) {
        await skipBuyNoFloor(ctx, targetToken, 'v3', err);
        return;
    }

    // AUD-TX-012: the reorg repair of this buy (its validity window ends at the swap deadline set
    // below, now + 60 s).
    const finality = buyFinalityWatch(ctx, targetToken, freshSnipeDeadline());
    let intent: BuyIntentHandle | null = null;
    // AUD-BUY-002 (OD-27, OD-6, D-12): what the catch needs to decide the outcome from chain truth.
    let insertedTradeId: number | null = null;
    let submittedHash: string | null = null;
    try {
        // V3-03: Buy via SwapRouter02 exactInputSingle with multicall deadline wrapper
        const v3Router = new Contract(dex.swapRouterAddress, V3_SWAP_ROUTER_ABI, ctx.wallet);
        // AUD-BUY-018 (OD-32, D-16): the first build's deadline; every build takes its own fresh one.
        const deadline = freshSnipeDeadline();

        const swapParams = {
            tokenIn: ctx.chain.wethAddress,
            tokenOut: targetToken,
            fee: feeTier,
            recipient: ctx.wallet.address,
            amountIn: amountIn,
            amountOutMinimum: minOut,
            sqrtPriceLimitX96: 0n, // D-05: pass 0, rely on amountOutMinimum for slippage protection
        };

        // Use multicall for deadline enforcement on SwapRouter02 (Pitfall 1: no deadline in struct)
        const swapData = v3Router.interface.encodeFunctionData('exactInputSingle', [swapParams]);
        // Plan 24-11 Task 5 (AUD-BUY-033, D-52; UFV-08 agrees): refundETH() in the SAME multicall,
        // after the swap, so ETH a partial fill leaves in the router comes back to the wallet in this
        // transaction instead of waiting there for anyone to call refundETH (Uniswap's standard
        // pattern; the fork showed 0.0398 ETH of a 0.05 ETH buy left behind without it).
        const refundData = v3Router.interface.encodeFunctionData('refundETH', []);

        // Phase 20 / OPS-LIVE-08 D-KILLSWITCH-CP2 (V3 path)
        // WR-01 NOTE: TOCTOU window between this pause-read and the network
        // call inside sendTxWithRetry — pause flipped during that window will
        // NOT abort the in-flight submit. CP3 logs the after-the-fact case.
        {
            const pauseStateCp2 = getPauseState.get() as { paused: number };
            if (pauseStateCp2.paused === 1) {
                ctx.log.info(
                    { op: 'killswitch.cp2', token: targetToken, feeTier, reason: 'global-pause' },
                    'V3 CP2 pause-check: discarding V3 bundle before submit',
                );
                return;
            }
        }

        // Phase 21.2 / Plan 21.2-08 (Finding A, D-EXIT-AFFORDABILITY-GATE): buy-time
        // entry affordability gate on the V3 path — identical posture to V2. The
        // thin-wallet trap is the same on both paths, so the gate (single source of
        // truth in preflight.checkEntryExitAffordability) guards BOTH. Fails CLOSED
        // on RPC error; on a refuse it alerts (D-ALERTS) and SKIPS the buy.
        // Phase 21.3 / Plan 21.3-03 (D-BUY-AFFORDABILITY-EXTEND): the V3 pair-event
        // snipe path is mode 'snipe' — identical posture to V2; reserves ZERO
        // public-buy gas (a snipe never auto-goes-public; D-BUY-INCLUSION-PRIVATE-FIRST).
        if (!(await enforceEntryExitAffordability(ctx, targetToken, 'snipe'))) {
            return;
        }

        // D-RECORD-REAL-HASH (V3): capture the real on-chain hash the strategy
        // returns so the V3 buy row records it instead of the 'mev_bundle'
        // placeholder (see the V2 analog above; CONTEXT names both bot.ts:429 V2
        // and :728 V3 for consistent landed-buy auditability).
        // WR-01 (21.2-13): the V3 buy submit routes through withNonceLock via
        // submitBuyTx (identical posture to V2) so it serializes with every other
        // same-wallet signing site.
        // Phase 21.3 / Plan 21.3-03 (D-BUY-INCLUSION-PRIVATE-FIRST): mode 'snipe' —
        // private-only. A snipe NEVER reaches a public buy; on a not-landed/ceiling-hit
        // throw the catch fails clean (no trades row, zero spend) + the fail-clean alert.
        // D-12 (plan 24-10, AUD-DB-004): the buy's write-ahead intent (as on the V2 path).
        const v3Intent: BuyIntentHandle = {
            token: targetToken.toLowerCase(),
            source: 'snipe-v3',
            poolType: 'v3',
            dexName: dex.name,
            feeTier,
            pairOrPool: poolAddress,
            amountInWei: amountIn,
            deadlineTs: deadline,
            id: null,
            reservation: attempt.reservation,
        };
        intent = v3Intent;
        const realHash = await submitBuyTx(
            ctx,
            () => {
                // AUD-BUY-018 (OD-32, D-16): a fresh deadline for this build (attempt).
                const attemptDeadline = freshSnipeDeadline();
                v3Intent.deadlineTs = attemptDeadline;
                finality.setDeadline(attemptDeadline);
                return ctx.wallet.populateTransaction({
                    to: dex.swapRouterAddress,
                    data: v3Router.interface.encodeFunctionData('multicall', [attemptDeadline, [swapData, refundData]]),
                    value: amountIn, // Pitfall 5: send ETH value since tokenIn is WETH
                });
            },
            finality.broadcast,
            v3Intent,
        );
        submittedHash = realHash;

        // Phase 20 / OPS-LIVE-08 D-KILLSWITCH-CP3 (V3 path) — audit log only
        {
            const pauseStateCp3 = getPauseState.get() as { paused: number };
            if (pauseStateCp3.paused === 1) {
                ctx.log.info(
                    { op: 'killswitch.cp3', token: targetToken, feeTier, reason: 'global-pause-after-submit' },
                    'V3 CP3 pause-check: bundle already submitted',
                );
                // intentionally fall through — do NOT return; pause never panic-sells
            }
        }

        recordSnipe(ctx.chain.name);

        const buyRow: InsertTradeParams = {
            token: targetToken.toLowerCase(),
            chain: ctx.chain.name,
            action: 'buy',
            // D-RECORD-REAL-HASH (V3): persist the real reconciled hash atomically
            // at insert time (no schema change, no extra UPDATE). The
            // `?? 'mev_bundle'` null-guard is belt-and-suspenders; with the
            // Promise<string> return from 21.1-05 this is always the real hash.
            txHash: realHash ?? 'mev_bundle',
            block: null,
            timestamp: Math.floor(Date.now() / 1000),
            // Plan 24-09 Task 8 (AUD-DB-002, D-21): a buy row stores its native cost in wei.
            amountIn: ethers.parseEther(ctx.chain.snipeAmount).toString(),
            amountOut: null,
            gasCost: null,
            priceAtAction: null,
            status: 'pending',
            poolType: 'v3',
            feeTier: feeTier,
            dexName: dex.name,
        };
        // D-12 (plan 24-10, AUD-DB-004): the trades row and the intent link in one transaction.
        // Plan 24-10 Task 5 (AUD-BUY-020, AUD-ANTIRUG-027; OD-27, D-12, D-66): with the buy gas and the
        // pool's LP baseline in the same transaction (as on the V2 path).
        const record = await readBuyRecordInputs(ctx, dex, poolAddress, feeTier, realHash);
        insertedTradeId = writeLandedBuy(v3Intent.id, buyRow, record);
        finality.bind(insertedTradeId);
        reportBuyRecordGaps(ctx, insertedTradeId, realHash, poolAddress, record);

        await sendCtxAlert(ctx, `*V3 Buy TX sent via ${ctx.chain.mevStrategy}* for \`${symbol}\` (fee: ${feeTier}bps)`);
        ctx.log.info({ token: targetToken, symbol, strategy: ctx.chain.mevStrategy, feeTier }, 'V3 MEV bundle submitted');
        // Plan 18-WR-07 fix-along: dropped the misleading "V3 TX confirmed"
        // log + alert (same rationale as V2 handler — see comment there).

        // Capture token balance for exit engine (D-07)
        const exitTokenContract = new Contract(targetToken, ERC20_ABI, ctx.wallet);
        const originalTokenAmount: bigint = await exitTokenContract.balanceOf(ctx.wallet.address);

        // Phase 19 / Plan 19-05 — parallel anti-rug attach (V3) through the shared
        // helper, which threads poolAddress + feeTier into registerAntiRugPosition
        // (and into its snapshot when the pre-row read failed). Baseline failure →
        // log + skip register; position is UNMONITORED but the standard exit
        // monitor remains active. Plan 24-10 Task 5 (AUD-BUY-020): the inserted row id.
        await armPositionMonitoring(
            ctx,
            dex,
            targetToken,
            poolAddress,
            insertedTradeId,
            originalTokenAmount,
            ctx.chain.snipeAmount,
            feeTier,
            record.baseline !== null,
            safeEvidence?.sellTaxBps,
        );
        // D-12 (AUD-DB-004): in flight until recorded AND armed (as on the V2 path).
        endInFlightBuy(v3Intent.id);
    } catch (e) {
        // Phase 24 plan 24-10 Task 4 (AUD-BUY-002, OD-27, OD-6, D-12): as the V2 handler, the outcome
        // is decided from chain truth, no row is set 'failed' here, and the buy stays in flight until the
        // outcome routine has recorded it and made its first arming attempt.
        if (insertedTradeId !== null) finality.bind(insertedTradeId);
        else finality.unbind();
        await settleSnipeAfterError(ctx, {
            intent,
            err: e,
            poolType: 'v3',
            feeTier,
            token: targetToken,
            symbol,
            tradeId: insertedTradeId,
            realHash: submittedHash,
            sendStarted: finality.broadcast.sendStarted === true,
        });
        endInFlightBuy(intent?.id ?? null);
    }
}

// ---------------------------------------------------------------------------
// WebSocket DEX listeners: subscribers of the chain's WebSocket owner (D-11, D-38)
// ---------------------------------------------------------------------------
//
// Phase 24 plan 24-07 (AUD-BUY-008, AUD-ANTIRUG-001, OD-11, OD-6, D-38): each DEX listener registers
// with the chain's WebSocket owner (src/utils/provider.ts ChainWsOwner) as a kind 'dex' subscriber
// named after its DEX; the owner alone reconnects and re-attaches it after every reconnect. Before,
// every startDexListener call added its own close handler and reconnect loop on the socket (each
// building a provider, writing ctx.wsProvider, never destroying what it replaced), and the dashboard
// Start stacked one more per DEX. Registering the same DEX again (the dashboard Start's onRestart)
// replaces the subscriber in place, so one socket close reconnects each DEX once. After a reconnect
// the listener replays the factory events of the blocks it missed (from the last live block), read
// with the shared chunked eth_getLogs helper (D-41, C11).

/** The owner subscriber name of a DEX listener. */
export function dexWsSubscriberName(dex: DexConfig): string {
    return `dex:${dex.name}`;
}

/** Send a Telegram alert without awaiting it (D-33: an alert never delays the reconnect). */
function dexAlertQuietly(ctx: ChainContext, message: string): void {
    void Promise.resolve()
        .then(() => sendCtxAlert(ctx, message))
        .catch((err: unknown) => ctx.log.error({ err, op: 'dex.ws.alert-failed' }, 'DEX WebSocket alert could not be sent'));
}

/** The socket internals of a WebSocketProvider the acknowledged factory subscription uses. */
interface FactorySocketProvider extends MintSocketProvider {
    _wrapLog(value: unknown, network: unknown): ethers.Log;
    readonly _network: unknown;
}

/**
 * Plan 24-25 (AUD-BUY-058, OD-6, D-01): subscribe the DEX factory's `eventName` logs on `provider`,
 * calling `onEvent` with each log's decoded arguments and the log, and `onSubscribed` once the node
 * acknowledged the subscription; resolves at once to the function that stops it (it never rejects; its
 * eth_unsubscribe is not awaited). As the owner's own block stream (src/utils/provider.ts subscribeHeads)
 * and the rug-log subscription (src/anti-rug/detector.ts subscribeRugLogs) do, the bot sends the
 * eth_subscribe itself and handles every outcome of it. Before, ethers' Contract.on() kept its
 * eth_subscribe request with no handler, so a refused subscription, or one a destroyed provider
 * cancelled, rejected unhandled (and again at off()), which the process backstop turns into a shutdown of
 * the whole bot. The answer is not awaited here: the attach runs in the WebSocket owner's queue, and a
 * node that does not answer must not hold every other subscriber's re-attach. It is bounded by
 * RPC_TIMEOUT_MS: a refused or unanswered subscription on a live socket is logged
 * (dex.ws.subscribe-failed) and alerted ([DEX NOT LISTENING], one per refused subscription: this DEX's launches are not seen until
 * the WebSocket reconnects, when the owner attaches the DEX again). An answer for a subscription already
 * stopped, or that arrives after the timeout, is unsubscribed again; one on a destroyed socket (a
 * reconnect replaced it, or the shutdown) is dropped without a report. A provider without the socket
 * internals (a unit-test stub) is subscribed through Contract.on() and removed through off(), both
 * awaited by the owner, which logs a failure of either.
 */
async function watchFactoryEvents(
    ctx: ChainContext,
    dex: DexConfig,
    provider: WebSocketProvider,
    abi: readonly string[],
    eventName: string,
    onEvent: (args: readonly any[], log: ethers.Log | undefined) => void,
    onSubscribed: () => void,
): Promise<() => void | Promise<void>> {
    const sp = provider as unknown as Partial<FactorySocketProvider>;
    if (typeof sp.send !== 'function' || typeof sp._register !== 'function' || typeof sp._wrapLog !== 'function') {
        const factory = new Contract(dex.factoryAddress, abi, provider);
        // ethers calls a contract event listener with the event's arguments, then its payload (which has the log).
        const listener = (...a: unknown[]): void => {
            const last = a[a.length - 1];
            const payload = last !== null && typeof last === 'object' && 'log' in last ? (last as { log?: ethers.Log }) : undefined;
            onEvent(payload ? a.slice(0, -1) : a, payload?.log);
        };
        await factory.on(eventName, listener);
        onSubscribed();
        return async () => {
            await factory.off(eventName, listener);
        };
    }
    const socket = sp as FactorySocketProvider;
    const iface = new ethers.Interface(abi);
    const topic = iface.getEvent(eventName)!.topicHash;
    const unsubscribe = (subscriptionId: unknown): void => {
        if (!socket.destroyed)
            void Promise.resolve()
                .then(() => socket.send('eth_unsubscribe', [subscriptionId]))
                .catch(() => undefined);
    };
    let active = true;
    let id: unknown = null;
    let timedOut = false;
    const request = socket.send('eth_subscribe', ['logs', { address: [dex.factoryAddress.toLowerCase()], topics: [topic] }]);
    // An answer after the timeout: an id the node did hand out is unsubscribed again.
    request.then(
        (lateId) => {
            if (timedOut) unsubscribe(lateId);
        },
        () => undefined,
    );
    withinRpcTimeout(request, `the ${dex.name} factory eth_subscribe`)
        .then(
            (acknowledged) => {
                if (!active || socket.destroyed) {
                    unsubscribe(acknowledged);
                    return;
                }
                id = acknowledged;
                socket._register(acknowledged, {
                    _handleMessage: (message: unknown) => {
                        if (!active) return;
                        let log: ethers.Log;
                        let parsed: ethers.LogDescription | null;
                        try {
                            log = socket._wrapLog(message, socket._network);
                            parsed = iface.parseLog(log);
                        } catch (err) {
                            ctx.log.error(
                                { dex: dex.name, err: err instanceof Error ? err.message : String(err), op: 'dex.ws.bad-log' },
                                'A DEX factory log could not be read',
                            );
                            return;
                        }
                        if (parsed) onEvent(parsed.args, log);
                    },
                });
                onSubscribed();
            },
            (err: unknown) => {
                timedOut = true;
                if (!active || socket.destroyed) return;
                const detail = err instanceof Error ? err.message : String(err);
                ctx.log.error(
                    { dex: dex.name, factory: dex.factoryAddress, err: detail, op: 'dex.ws.subscribe-failed' },
                    'The DEX factory subscription was not acknowledged by the node: launches on this DEX are not seen',
                );
                dexAlertQuietly(
                    ctx,
                    `*[DEX NOT LISTENING]* ${dex.name} on ${ctx.chain.name}: the node refused or did not answer the factory subscription (${escapeTelegramMarkdown(detail.slice(0, 200))}); launches on this DEX are not seen until the WebSocket reconnects`,
                );
            },
        )
        .catch((err: unknown) =>
            ctx.log.error(
                { dex: dex.name, err: err instanceof Error ? err.message : String(err), op: 'dex.ws.subscribe-handler-failed' },
                'Handling the DEX factory subscription answer failed',
            ),
        );
    return () => {
        active = false;
        if (id !== null) unsubscribe(id);
    };
}

export async function startDexListener(ctx: ChainContext, dex: DexConfig, _registry: Map<string, ChainConfig>): Promise<void> {
    const wsProvider = ctx.wsProvider;
    if (!wsProvider) {
        ctx.log.warn({ dex: dex.name }, 'No WebSocket URL configured, using HTTP polling fallback');
        // AUD-BUY-005 (D-01): un-awaited; its first getBlockNumber can reject.
        contain(
            startHttpPollingListener(ctx, dex),
            ctx,
            'dex.http-poller.start-failed',
            `HTTP POLLER NOT STARTED for ${dex.name}: no new pairs are seen on this DEX`,
            { dex: dex.name },
        );
        return;
    }
    const subscriber = dexWsSubscriber(ctx, dex);
    const owner = ctx.wsOwner ?? null;
    if (!owner) {
        // A hand-built context whose provider no owner holds (unit-test stubs): subscribe on it
        // directly, with no reconnect.
        await subscriber.attach(wsProvider, { reconnect: false, generation: 0 });
        return;
    }
    await owner.register(subscriber);
}

/** The DEX listener as a WebSocket owner subscriber (V2 PairCreated or V3 PoolCreated). */
function dexWsSubscriber(ctx: ChainContext, dex: DexConfig): WsSubscriber {
    const v3 = isDexV3(dex);
    const eventName = v3 ? 'PoolCreated' : 'PairCreated';
    const abi = v3 ? V3_FACTORY_ABI : FACTORY_ABI;
    // V3: Subscribe to PoolCreated events (V3-01, D-06: all fee tiers)
    const v3Listener = (token0: string, token1: string, fee: bigint, _tickSpacing: bigint, pool: string, event: any): void => {
        const feeTier = Number(fee);
        const blockNumber = event?.log?.blockNumber ?? 0;
        // AUD-BUY-005 (D-01): the handler is un-awaited; contain its rejection here.
        contain(
            handleNewV3PoolForChain(ctx, dex as DexConfigV3, token0, token1, feeTier, pool, blockNumber),
            ctx,
            'dex.v3.pool-handler-failed',
            `V3 POOL HANDLER FAILED for pool ${pool} on ${dex.name}: the pool was skipped, listening continues`,
            { dex: dex.name, pool, token0, token1, feeTier },
        );
    };
    // V2: existing PairCreated logic
    const v2Listener = (token0: string, token1: string, pair: string): void => {
        // AUD-BUY-005 (D-01): the handler is un-awaited; contain its rejection here.
        contain(
            handleNewPairForChain(ctx, dex as DexConfigV2, token0, token1, pair),
            ctx,
            'dex.v2.pair-handler-failed',
            `V2 PAIR HANDLER FAILED for pair ${pair} on ${dex.name}: the pair was skipped, listening continues`,
            { dex: dex.name, pair, token0, token1 },
        );
    };
    return {
        name: dexWsSubscriberName(dex),
        kind: 'dex',
        attach: (provider: WebSocketProvider, { reconnect }) =>
            // Plan 24-25 (AUD-BUY-058, OD-6, D-01): the factory subscription is the bot's own acknowledged
            // eth_subscribe (watchFactoryEvents), every outcome of it handled; the listening (or
            // re-subscribed) line and the reconnect alert come once the node acknowledged it.
            watchFactoryEvents(
                ctx,
                dex,
                provider,
                abi,
                eventName,
                (args, log) => {
                    if (v3) v3Listener(args[0], args[1], args[2], args[3], args[4], { log });
                    else v2Listener(args[0], args[1], args[2]);
                },
                () => {
                    if (reconnect) {
                        ctx.log.info(
                            { dex: dex.name },
                            v3 ? 'WebSocket reconnected, re-subscribed to V3 PoolCreated' : 'WebSocket reconnected, re-subscribed to PairCreated',
                        );
                        dexAlertQuietly(ctx, `WebSocket reconnected for ${dex.name}`);
                    } else {
                        ctx.log.info(
                            { dex: dex.name, factory: dex.factoryAddress },
                            v3 ? 'Listening for V3 PoolCreated events via WebSocket' : 'Listening for PairCreated events via WebSocket',
                        );
                    }
                },
            ),
        backfill: async (fromBlock: number, toBlock: number) => {
            const missed = toBlock - fromBlock + 1;
            if (missed > ctx.chain.antiRug.maxBackfillBlocks) {
                // A launch older than the anti-rug backfill bound is not bought late: fail closed and tell
                // the operator, as the anti-rug backfill does for its own gap.
                ctx.log.error(
                    { dex: dex.name, fromBlock, toBlock, missed, maxBackfillBlocks: ctx.chain.antiRug.maxBackfillBlocks, op: 'dex.backfill.gap-too-large' },
                    'DEX backfill skipped: the WebSocket outage is longer than the backfill bound',
                );
                dexAlertQuietly(
                    ctx,
                    `*[DEX GAP]* ${dex.name} on ${ctx.chain.name} missed ${missed} blocks (${fromBlock}-${toBlock}) while the WebSocket was down; launches in that window were not replayed`,
                );
                return;
            }
            const iface = new ethers.Interface(abi);
            const topic = iface.getEvent(eventName)!.topicHash;
            const logs = await getLogsChunked(
                ctx.httpProvider,
                { address: dex.factoryAddress, topics: [topic] },
                fromBlock,
                toBlock,
                ctx.chain.antiRug.backfillCapBlocks,
            );
            ctx.log.info(
                { dex: dex.name, fromBlock, toBlock, events: logs.length, op: 'dex.backfill.window' },
                'DEX backfill window replayed after the WebSocket reconnect',
            );
            for (const log of logs) {
                const parsed = iface.parseLog(log);
                if (!parsed) continue;
                const a = parsed.args;
                if (v3) v3Listener(a[0], a[1], a[2], a[3], a[4], { log });
                else v2Listener(a[0], a[1], a[2]);
            }
        },
        onLifecycle: (event) => {
            if (event.type !== 'disconnected') return;
            ctx.log.warn({ dex: dex.name }, v3 ? 'WebSocket disconnected (V3), reconnecting' : 'WebSocket disconnected, reconnecting');
            dexAlertQuietly(ctx, `WebSocket disconnected for ${dex.name}, reconnecting...`);
        },
    };
}

// ---------------------------------------------------------------------------
// HTTP polling fallback for chains without WebSocket
// ---------------------------------------------------------------------------

/** The bound of a poller's set of evaluated pairs or pools (D-16: de-duplicated by pair, bounded). */
const FACTORY_EVALUATED_CAP = 10_000;

/** A bounded set of lowercase keys; adding past the cap drops the key added longest ago. */
function boundedKeySet(cap: number): { has(key: string): boolean; add(key: string): void } {
    const keys = new Set<string>();
    return {
        has: (key) => keys.has(key),
        add: (key) => {
            keys.delete(key);
            keys.add(key);
            while (keys.size > cap) keys.delete(keys.values().next().value as string);
        },
    };
}

/**
 * Plan 24-11 Task 8 (AUD-BUY-019, OD-33, D-16): the factory logs of the rescan range behind the head,
 * [head - <PREFIX>_FACTORY_RESCAN_BLOCKS, lastBlock], read with the shared chunked eth_getLogs helper
 * (C11, chunk = the chain's anti-rug backfill cap). Factory events are still acted on at the head
 * (the poll's own lastBlock+1..head read); this re-reads the blocks already behind it, so a log the
 * head read never returned (a replaced block, a skipped poll, a start one block late) is still seen.
 */
async function rescanFactoryLogs(
    ctx: ChainContext,
    factoryAddress: string,
    abi: readonly string[],
    eventName: 'PairCreated' | 'PoolCreated',
    currentBlock: number,
    lastBlock: number,
    floor = 0,
): Promise<Array<{ args: ReadonlyArray<unknown>; blockNumber: number }>> {
    const rescan = ctx.chain.factoryRescanBlocks;
    if (!Number.isSafeInteger(rescan) || rescan <= 0) return [];
    // Plan 24-18 Task 2 (D-46): a poller started again after a dashboard Stop never rescans below its
    // start (floor), so a launch made while the chain was stopped is not bought late.
    const from = Math.max(0, currentBlock - rescan, floor);
    if (lastBlock < from) return [];
    const iface = new ethers.Interface(abi as string[]);
    const topic = iface.getEvent(eventName)!.topicHash;
    const logs = await getLogsChunked(ctx.httpProvider, { address: factoryAddress, topics: [topic] }, from, lastBlock, ctx.chain.antiRug.backfillCapBlocks);
    const out: Array<{ args: ReadonlyArray<unknown>; blockNumber: number }> = [];
    for (const log of logs) {
        const parsed = iface.parseLog(log);
        if (parsed) out.push({ args: parsed.args, blockNumber: log.blockNumber });
    }
    return out;
}

/**
 * Start the HTTP poller of a DEX on a chain without a WebSocket URL. Plan 24-18 Task 2 (AUD-BUY-011,
 * OD-29, D-46): one poller per chain:dex, registered with src/chainStop.ts; the dashboard Stop stops it
 * (its interval is cleared) and the next Start starts the same poller again, so a second Start never
 * adds a second poller (was: a setInterval whose handle was discarded, so Stop could not stop it and
 * each Start stacked one more).
 */
async function startHttpPollingListener(ctx: ChainContext, dex: DexConfig): Promise<void> {
    let poller = chainPoller(ctx.chain.name, dex.name);
    if (!poller) {
        poller = createHttpPoller(ctx, dex);
        registerChainPoller(ctx.chain.name, dex.name, poller);
    }
    await poller.start();
}

/**
 * The HTTP poller of one DEX (V2 PairCreated or V3 PoolCreated).
 *
 * Plan 24-10 Task 6 (AUD-BUY-004, OD-28, D-13, TH-BUY-10): a tick is skipped while the previous one
 * still runs (lastBlock advances only after its loop, so an overlapping tick read the same range and
 * dispatched the same event again), and a pair or pool is dispatched once per tick.
 * Plan 24-11 Task 8 (AUD-BUY-019, OD-33, D-16): each tick acts on the head range and also rescans the
 * last <PREFIX>_FACTORY_RESCAN_BLOCKS blocks; a pair or pool is evaluated once ever (bounded set).
 * Plan 24-18 Task 2 (AUD-BUY-011, D-46): stop() clears the interval; a tick that was running when the
 * poller was stopped (or stopped and started again) dispatches nothing and leaves lastBlock alone (its
 * generation is over). A start after a stop reads from the head at that start, and its rescan never
 * reaches below it: a launch made while the chain was stopped is not bought after Start (the WebSocket
 * listener's resume replays nothing either). The set of evaluated pairs is kept across a stop.
 * Plan 24-19 Task 6 (AUD-BUY-036, D-41, D-52): the head range [lastBlock + 1, head] is read with the
 * shared chunked eth_getLogs helper (chunk = the chain's anti-rug backfill cap, the provider's
 * log-range limit), each chunk's launches dispatched and lastBlock advanced per chunk, so after an
 * RPC outage the poller catches up in provider-sized requests and a failed chunk resumes from the last
 * finished one (was: one queryFilter over the whole range, refused on every tick once the gap was
 * wider than the provider limit). A gap above maxBackfillBlocks is not read, as the WebSocket
 * listener's reconnect backfill does not (24-07): a launch older than that bound is not bought late;
 * the operator is told ([DEX GAP]) and the poller resumes at the head.
 */
function createHttpPoller(ctx: ChainContext, dex: DexConfig): ChainPollerHandle {
    const v3 = isDexV3(dex);
    const eventName = v3 ? 'PoolCreated' : 'PairCreated';
    const abi = v3 ? V3_FACTORY_ABI : FACTORY_ABI;
    const factory = new Contract(dex.factoryAddress, abi, ctx.httpProvider);
    const evaluated = boundedKeySet(FACTORY_EVALUATED_CAP);
    let timer: ReturnType<typeof setInterval> | null = null;
    let starting: Promise<void> | null = null;
    let generation = 0;
    let startedBefore = false;
    let lastBlock = 0;
    let rescanFloor = 0;
    let polling = false;

    const dispatch = (args: ReadonlyArray<unknown>, blockNumber: number, from: 'head' | 'rescan'): void => {
        if (v3) {
            const pool = String(args[4]);
            const poolKey = pool.toLowerCase();
            if (evaluated.has(poolKey)) return;
            evaluated.add(poolKey);
            const feeTier = Number(args[2]); // fee is the 3rd arg
            if (from === 'rescan') ctx.log.info({ op: 'dex.rescan.found', dex: dex.name, pool, feeTier }, 'Factory rescan found a pool the head read missed');
            // AUD-BUY-005 (D-01): un-awaited dispatch, contained per pool.
            contain(
                handleNewV3PoolForChain(ctx, dex as DexConfigV3, String(args[0]), String(args[1]), feeTier, pool, blockNumber),
                ctx,
                'dex.v3.pool-handler-failed',
                `V3 POOL HANDLER FAILED for pool ${pool} on ${dex.name}: the pool was skipped, polling continues`,
                { dex: dex.name, pool, feeTier },
            );
            return;
        }
        const pair = String(args[2]);
        const pairKey = pair.toLowerCase();
        if (evaluated.has(pairKey)) return;
        evaluated.add(pairKey);
        if (from === 'rescan') ctx.log.info({ op: 'dex.rescan.found', dex: dex.name, pair }, 'Factory rescan found a pair the head read missed');
        // AUD-BUY-005 (D-01): un-awaited dispatch, contained per pair.
        contain(
            handleNewPairForChain(ctx, dex as DexConfigV2, String(args[0]), String(args[1]), pair),
            ctx,
            'dex.v2.pair-handler-failed',
            `V2 PAIR HANDLER FAILED for pair ${pair} on ${dex.name}: the pair was skipped, polling continues`,
            { dex: dex.name, pair },
        );
    };

    const tick = async (gen: number): Promise<void> => {
        if (polling) {
            ctx.log.debug(
                { op: 'dex.poll.skip-in-flight', dex: dex.name },
                v3 ? 'V3 HTTP poll tick skipped: the previous tick is still running' : 'HTTP poll tick skipped: the previous tick is still running',
            );
            return;
        }
        // D-46: a stopped chain's poller has no interval; this holds if a tick still fires. Plan 24-28 Task 4 (AUD-API-028,
        // D-259): the stopped set is read from the saved stops on first use, and that read can fail; the tick is then
        // skipped (fail closed, logged), never left to reject the un-awaited tick.
        let stoppedNow: boolean;
        try {
            stoppedNow = isChainStopped(ctx.chain.name);
        } catch (err) {
            ctx.log.error(
                { err, op: 'dex.poll.stop-read-failed', chain: ctx.chain.name, dex: dex.name },
                'HTTP poll tick skipped: the saved chain stops could not be read',
            );
            return;
        }
        if (stoppedNow) {
            ctx.log.info(
                { op: 'buy.skip.chain-stopped', chain: ctx.chain.name, dex: dex.name, source: 'http-poller' },
                'HTTP poll tick skipped: the chain is stopped from the dashboard',
            );
            return;
        }
        polling = true;
        try {
            const currentBlock = await ctx.httpProvider.getBlockNumber();
            if (gen !== generation || currentBlock <= lastBlock) return;

            // Plan 24-19 Task 6 (AUD-BUY-036): the head range in provider-sized chunks, lastBlock advanced per chunk.
            const before = lastBlock;
            const missed = currentBlock - before;
            if (missed > ctx.chain.antiRug.maxBackfillBlocks) {
                ctx.log.error(
                    {
                        dex: dex.name,
                        fromBlock: before + 1,
                        toBlock: currentBlock,
                        missed,
                        maxBackfillBlocks: ctx.chain.antiRug.maxBackfillBlocks,
                        op: 'dex.poll.gap-too-large',
                    },
                    'HTTP poll catch-up skipped: the gap is longer than the backfill bound',
                );
                dexAlertQuietly(
                    ctx,
                    `*[DEX GAP]* ${dex.name} on ${ctx.chain.name} missed ${missed} blocks (${before + 1}-${currentBlock}) while the RPC was unreachable; launches in that window were not replayed`,
                );
                lastBlock = currentBlock;
                return;
            }
            const topic = factory.interface.getEvent(eventName)!.topicHash;
            const cap = ctx.chain.antiRug.backfillCapBlocks;
            for (const [from, to] of chunkRanges(before + 1, currentBlock, cap)) {
                const logs = await getLogsChunked(ctx.httpProvider, { address: dex.factoryAddress, topics: [topic] }, from, to, cap);
                // Stopped (or stopped and started again) while this tick read: it dispatches nothing.
                if (gen !== generation) return;
                for (const log of logs) {
                    const parsed = factory.interface.parseLog(log);
                    if (parsed) dispatch(parsed.args, log.blockNumber, 'head');
                }
                lastBlock = to;
            }
            const rescanned = await rescanFactoryLogs(ctx, dex.factoryAddress, abi, eventName, currentBlock, before, rescanFloor);
            if (gen !== generation) return;
            for (const parsed of rescanned) dispatch(parsed.args, parsed.blockNumber, 'rescan');
        } catch (err) {
            ctx.log.error({ err, dex: dex.name }, v3 ? 'V3 HTTP polling error' : 'HTTP polling error');
        } finally {
            polling = false;
        }
    };

    const begin = async (): Promise<void> => {
        const head = await ctx.httpProvider.getBlockNumber();
        // A Stop pressed while the head was read: the poller stays stopped.
        if (isChainStopped(ctx.chain.name)) {
            ctx.log.info(
                { op: 'dex.http-poller.start-skipped', dex: dex.name, chain: ctx.chain.name },
                'HTTP poller not started: the chain was stopped from the dashboard while it started',
            );
            return;
        }
        generation += 1;
        const gen = generation;
        lastBlock = head;
        if (startedBefore) rescanFloor = head + 1;
        startedBefore = true;
        timer = setInterval(() => void tick(gen), 2000); // poll every 2 seconds
        ctx.log.info(
            { dex: dex.name, factory: dex.factoryAddress, startBlock: head },
            v3 ? 'Listening for V3 PoolCreated events via HTTP polling' : 'Listening for PairCreated events via HTTP polling',
        );
    };

    return {
        start: (): Promise<void> => {
            if (timer !== null) {
                ctx.log.info({ op: 'dex.http-poller.already-running', dex: dex.name, chain: ctx.chain.name }, 'HTTP poller already running, not started again');
                return Promise.resolve();
            }
            if (starting) return starting;
            starting = begin().finally(() => {
                starting = null;
            });
            return starting;
        },
        stop: (): void => {
            if (timer === null) return;
            clearInterval(timer);
            timer = null;
            generation += 1;
            ctx.log.info(
                { op: 'dex.http-poller.stopped', dex: dex.name, chain: ctx.chain.name },
                'HTTP poller stopped: the chain was stopped from the dashboard',
            );
        },
    };
}

// ---------------------------------------------------------------------------
// Multi-chain bot orchestrator (replaces startBot)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// The deliberate buy inside the main bot (Phase 24 plan 24-13, AUD-BUY-001, OD-26, D-24)
//
// The operator stops the bot, then starts it with a one-shot instruction on the command line
// (`npm start -- --deliberate-buy --chain eth --token <0x…> --amount <eth>`, parsed by src/main.ts,
// or scripts/deliberate-buy.ts, a thin launcher of that command). It is never written to .env, config or
// the database, so a later plain start can never buy. startMultiChainBot takes its locks, boots,
// reconciles the buy intents, resumes and arms every open position and starts everything else, and
// only then runs the instruction: the guard check (checkDeliberateBuyGuards), the banner and the
// confirmation (confirmDeliberateBuy), the buy (executeDeliberateBuy, under its own nonce lock and the
// D-12 intent path, which records and arms the landed position by the id its insert returned). It then
// keeps running as the normal bot, monitoring the new position with the others (exit monitor and
// anti-rug in this same long-lived process). A refused, failed or cancelled deliberate buy is logged
// and alerted, never retried, and the bot keeps running; the step never throws into the start.
// ---------------------------------------------------------------------------

/** The operator's one-shot deliberate-buy instruction (command line only, never stored). */
export interface DeliberateBuyInstruction {
    /** An enabled chain's name (lowercase). */
    chain: string;
    /** The token to buy (checksummed). */
    token: string;
    /** The native amount to spend, in wei (above 0). */
    amountWei: bigint;
    /** The amount exactly as the operator typed it. */
    amountText: string;
}

/**
 * Where the deliberate-buy step talks to the operator. Default: stdout and stdin read line by line
 * (stdioDeliberateBuyIo; no TTY needed). A test seam through a function parameter only.
 */
export interface DeliberateBuyIo {
    write(text: string): void;
    /** The next line the operator typed, or null at end of input. */
    readLine(): Promise<string | null>;
    /** Release the input (the step calls it when it is done). */
    close?(): void;
}

/** The process's own stdout and stdin (readline, line by line; end of input reads null). */
export function stdioDeliberateBuyIo(): DeliberateBuyIo {
    let rl: readline.Interface | null = null;
    let ended = false;
    const lines: string[] = [];
    const waiters: Array<(line: string | null) => void> = [];
    const open = (): void => {
        if (rl || ended) return;
        rl = readline.createInterface({ input: process.stdin, terminal: false });
        rl.on('line', (line) => {
            const w = waiters.shift();
            if (w) w(line);
            else lines.push(line);
        });
        rl.on('close', () => {
            ended = true;
            for (const w of waiters.splice(0)) w(null);
        });
    };
    return {
        write: (text) => void process.stdout.write(text),
        readLine: () => {
            open();
            if (lines.length > 0) return Promise.resolve(lines.shift() as string);
            if (ended) return Promise.resolve(null);
            return new Promise<string | null>((resolve) => waiters.push(resolve));
        },
        close: () => {
            rl?.close();
        },
    };
}

/**
 * The deliberate buy's hold and guard verdict (plan 24-13 Task 2, D-13, D-26): the chain:token claim and
 * the forced risk reservation it took (null when the claim was refused) and every guard that refuses it.
 */
export interface DeliberateBuyGuardVerdict {
    passed: boolean;
    refusals: string[];
    claim: string | null;
    reservation: RiskReservation | null;
    /** D-70: why the chain still holds the token (refusal 'held', never overridable), when it does. */
    heldDetail?: string;
}

/**
 * Plan 24-13 Task 2 (AUD-SCRIPTS-004, OD-69, D-26, D-13; review L313@0b6e6a0): synchronously, before the
 * step's first await, the deliberate buy takes the token's chain:token claim (already claimed by a buy in
 * progress: refused, op deliberate.skip.claimed) and its risk reservation, with force (recorded even over a
 * cap, so it blocks the snipes while the operator types; a cap it exceeds is reported as an overridable
 * guard), then evaluates every guard against the state with that reservation held (its own reservation
 * excluded). The caller releases both (releaseDeliberateHold) when the step ends. Operator ruling D-70:
 * before the claim, a token the chain still holds (an open position in it, or a buy of it in flight:
 * deliberateHeldReason, the same check the nonce lock repeats) refuses at once with refusal 'held'
 * (logged deliberate.skip.held and alerted; not overridable), so the operator is never asked to confirm a
 * buy that would be refused.
 */
export function checkDeliberateBuyGuards(ctx: ChainContext, instruction: DeliberateBuyInstruction): DeliberateBuyGuardVerdict {
    if (buyClaims.has(buyClaimKey(ctx.chain.name, instruction.token))) {
        ctx.log.warn(
            { op: 'deliberate.skip.claimed', token: instruction.token, chain: ctx.chain.name },
            'Deliberate buy REFUSED: a buy of this token is already in progress on this chain; nothing was sent',
        );
        return { passed: false, refusals: ['claimed'], claim: null, reservation: null };
    }
    const held = deliberateHeldReason(ctx, instruction.token);
    if (held) {
        logDeliberateHeld(ctx, instruction.token, held, 'before-confirmation');
        return { passed: false, refusals: ['held'], claim: null, reservation: null, heldDetail: held.detail };
    }
    const claim = claimBuy(ctx, instruction.token, 'deliberate');
    // Plan 24-25 Task 1 (AUD-BUY-048, WR-03, D-46): claimBuy refuses (null, logged) only when the chain is
    // stopped from the dashboard or (Task 2, AUD-BUY-045, D-63) a shutdown began; a claim held by another
    // buy is refused above. A null claim refuses the deliberate buy as 'shutting-down' or 'chain-stopped',
    // which no override covers (the confirmation step prints, logs and alerts the refusal); no reservation
    // is taken.
    if (claim === null) return { passed: false, refusals: [isShuttingDown() ? 'shutting-down' : 'chain-stopped'], claim: null, reservation: null };
    const { reservation } = reserveRiskBudget(ctx.chain.name, ethers.formatEther(instruction.amountWei), ctx.chain.maxCapital, { force: true });
    const refusals = evaluateDeliberateBuyGuards(ctx, instruction, { excludeReservation: reservation, state: deliberateGuardState(ctx) });
    return { passed: refusals.length === 0, refusals, claim, reservation };
}

/** Release the deliberate buy's claim and reservation (idempotent; the trades row or the intent row then holds the token). */
export function releaseDeliberateHold(verdict: DeliberateBuyGuardVerdict | null): void {
    if (!verdict) return;
    releaseRiskBudget(verdict.reservation);
    if (verdict.claim) releaseBuyClaim(verdict.claim);
}

/** What each guard checks, for its refusal line. */
const DELIBERATE_GUARD_TEXT: Record<string, string> = {
    'max-position-size': 'the amount is above MAX_POSITION_SIZE',
    'max-open-positions': 'the open positions are at MAX_OPEN_POSITIONS',
    'max-total-exposure': 'the exposure would exceed MAX_TOTAL_EXPOSURE',
    'max-capital': "the chain's deployed capital would exceed its MAX_CAPITAL",
    cooldown: "the chain's snipe cooldown is active (or another buy is in flight on it)",
    'daily-loss': "the chain's daily loss limit is reached",
    'circuit-breaker': "the chain's anti-rug circuit breaker is tripped",
    pause: 'the bot is paused',
    'chain-stopped': 'the chain is stopped from the dashboard',
    'shutting-down': 'the bot is shutting down',
};

/** Log and alert a deliberate buy refused before signing (op deliberate.refused); not awaited (D-33). */
function logDeliberateRefused(ctx: ChainContext, instruction: DeliberateBuyInstruction, reason: string, guards: readonly string[], detail: string): void {
    ctx.log.warn(
        { op: 'deliberate.refused', chain: ctx.chain.name, token: instruction.token, reason, guards: [...guards], detail },
        `Deliberate buy REFUSED (${detail}); nothing was sent. The bot keeps running.`,
    );
    sendCtxAlert(ctx, `*[DELIBERATE BUY REFUSED]* \`${instruction.token}\` on ${ctx.chain.name}: ${detail}; nothing was sent.`).catch((e: unknown) =>
        ctx.log.warn({ err: e, op: 'deliberate.alert-failed' }, 'The deliberate-buy alert could not be sent'),
    );
}

/**
 * Plan 24-13 Task 2 (AUD-SCRIPTS-004, OD-69, D-26; replaces Task 1's timed press-to-abort pause): each guard
 * that refuses is printed and one line read: `OVERRIDE <guard>` overrides that guard for this one buy
 * (logged deliberate.override and alerted); anything else, or end of input, refuses. Then the
 * address/value banner (HIGH-STAKES OPS PROTOCOL: before any signing; no private key is ever printed) and
 * one line that must be exactly `BUY <amount> <chain> <token>` (the amount as given on the command line,
 * the chain's name, the token address in any letter case); anything else, or end of input, refuses
 * (reason confirmation). Returns the authorization for exactly this instruction, or null when refused
 * (logged deliberate.refused and alerted). A claim refused by another buy in progress refuses at once.
 * Overrides are never stored: a later buy asks again.
 */
export async function confirmDeliberateBuy(
    io: DeliberateBuyIo,
    ctx: ChainContext,
    dex: DexConfigV2,
    instruction: DeliberateBuyInstruction,
    verdict?: DeliberateBuyGuardVerdict,
): Promise<DeliberateBuyAuthorization | null> {
    const chain = ctx.chain;
    const held = verdict ? null : deliberateHeldReason(ctx, instruction.token);
    if (held) logDeliberateHeld(ctx, instruction.token, held, 'before-confirmation');
    const v: DeliberateBuyGuardVerdict =
        verdict ??
        (held
            ? { passed: false, refusals: ['held'], claim: null, reservation: null, heldDetail: held.detail }
            : { passed: true, refusals: evaluateDeliberateBuyGuards(ctx, instruction, { state: deliberateGuardState(ctx) }), claim: null, reservation: null });
    if (v.refusals.includes('claimed')) {
        logDeliberateRefused(ctx, instruction, 'claimed', ['claimed'], 'a buy of this token is already in progress on this chain');
        io.write('\n--- RESULT: DELIBERATE BUY REFUSED ---\n  A buy of this token is already in progress on this chain; nothing was sent.\n');
        return null;
    }
    if (v.refusals.includes('held')) {
        // D-70: refused before the banner; logged deliberate.skip.held and alerted by the check itself.
        io.write(
            `\n--- RESULT: DELIBERATE BUY REFUSED ---\n  ${v.heldDetail ?? 'the chain still holds this token'}; nothing was sent. Close that position first; a fully closed token can be bought again.\n`,
        );
        return null;
    }
    const overriddenGuards: string[] = [];
    for (const guard of v.refusals) {
        const overridable = (DELIBERATE_BUY_GUARDS as readonly string[]).includes(guard);
        io.write(`\n  GUARD REFUSES THIS BUY: ${guard} (${DELIBERATE_GUARD_TEXT[guard] ?? guard})\n`);
        if (!overridable) {
            const rest = v.refusals.filter((g) => !overriddenGuards.includes(g));
            logDeliberateRefused(ctx, instruction, 'guard', rest, `${guard} refuses this buy and cannot be overridden`);
            io.write(`  ${guard} cannot be overridden; nothing was sent.\n`);
            return null;
        }
        io.write(`  Type OVERRIDE ${guard} to override it for this one buy; anything else refuses:\n`);
        const line = await io.readLine();
        if (line === null || line.trim().toUpperCase() !== `OVERRIDE ${guard.toUpperCase()}`) {
            const rest = v.refusals.filter((g) => !overriddenGuards.includes(g));
            logDeliberateRefused(ctx, instruction, 'guard', rest, `refused by ${rest.join(', ')}${line === null ? ' (end of input)' : ''}`);
            io.write(`  Not overridden: refused by ${rest.join(', ')}; nothing was sent.\n`);
            return null;
        }
        overriddenGuards.push(guard);
        ctx.log.warn(
            { op: 'deliberate.override', chain: chain.name, token: instruction.token, guard, amountWei: instruction.amountWei.toString() },
            `Deliberate buy: the operator overrode the ${guard} guard for this one buy`,
        );
        sendCtxAlert(
            ctx,
            `*[DELIBERATE BUY OVERRIDE]* \`${instruction.token}\` on ${chain.name}: the operator overrode the ${guard} guard (${DELIBERATE_GUARD_TEXT[guard] ?? guard}) for this one buy.`,
        ).catch((e: unknown) => ctx.log.warn({ err: e, op: 'deliberate.alert-failed' }, 'The deliberate-buy alert could not be sent'));
    }
    const net = await ctx.httpProvider.getNetwork();
    const walletBalance = await ctx.httpProvider.getBalance(ctx.wallet.address);
    const phrase = `BUY ${instruction.amountText} ${chain.name} ${instruction.token}`;
    io.write('\n');
    io.write('=== DELIBERATE BUY (signs + broadcasts a REAL tx — no dry-run) ===\n');
    io.write(`  Chain:         ${chain.name} (${chain.displayName}) chainId=${net.chainId}\n`);
    io.write(`  Wallet:        ${ctx.wallet.address}\n`);
    io.write(`  Wallet balance: ${ethers.formatEther(walletBalance)} ${chain.nativeCurrency}\n`);
    io.write(`  Token:         ${instruction.token}\n`);
    io.write(`  DEX:           ${dex.name} (router ${dex.routerAddress})\n`);
    io.write(`  Spend (value): ${ethers.formatEther(instruction.amountWei)} ${chain.nativeCurrency}\n`);
    io.write('  Path:          hardened-PRIVATE first → (no-double-buy guard) → public fee-on-transfer buy\n');
    if (overriddenGuards.length > 0) io.write(`  Overridden for this buy only: ${overriddenGuards.join(', ')}\n`);
    io.write(`  Type exactly: ${phrase}\n  to sign and send it; anything else (or end of input) refuses.\n`);
    ctx.log.info(
        {
            op: 'deliberate-buy.banner',
            chain: chain.name,
            chainId: Number(net.chainId),
            wallet: ctx.wallet.address,
            token: instruction.token,
            dex: dex.name,
            valueWei: instruction.amountWei.toString(),
            overriddenGuards,
        },
        'Deliberate buy address/value banner (pre-signing); waiting for the typed confirmation',
    );
    const line = await io.readLine();
    const parts = line === null ? [] : line.trim().split(/\s+/);
    const confirmed =
        parts.length === 4 &&
        parts[0] === 'BUY' &&
        parts[1] === instruction.amountText &&
        parts[2] === chain.name &&
        parts[3].toLowerCase() === instruction.token.toLowerCase();
    if (!confirmed) {
        logDeliberateRefused(ctx, instruction, 'confirmation', [], line === null ? 'no confirmation (end of input)' : 'the confirmation line does not match');
        io.write(`  Not confirmed (${line === null ? 'end of input' : 'the line does not match'}); nothing was sent.\n`);
        return null;
    }
    return {
        chain: chain.name,
        token: instruction.token,
        amountWei: instruction.amountWei,
        overriddenGuards,
        confirmedAt: Date.now(),
        reservation: v.reservation,
    };
}

/**
 * Plan 24-13 Task 1 (D-24): run the operator's deliberate-buy instruction once the bot is fully started.
 * Contained: it never throws into the start (the bot keeps running and monitoring whatever happens).
 */
export async function runDeliberateBuy(contexts: ChainContext[], instruction: DeliberateBuyInstruction, io: DeliberateBuyIo): Promise<void> {
    const ctx = contexts.find((c) => c.chain.name === instruction.chain);
    const refuse = (reason: string, alertCtx: ChainContext | undefined): void => {
        log.warn(
            { op: 'deliberate.refused', chain: instruction.chain, token: instruction.token, reason },
            `Deliberate buy REFUSED: ${reason}; nothing was sent. The bot keeps running.`,
        );
        io.write(`\n--- RESULT: DELIBERATE BUY REFUSED ---\n  ${reason}; nothing was sent. The bot keeps running and monitoring its open positions.\n`);
        if (alertCtx) {
            sendCtxAlert(alertCtx, `*[DELIBERATE BUY REFUSED]* \`${instruction.token}\`: ${reason}; nothing was sent.`).catch((e: unknown) =>
                alertCtx.log.warn({ err: e, op: 'deliberate.alert-failed' }, 'The deliberate-buy alert could not be sent'),
            );
        }
    };
    if (!ctx) {
        refuse(`the chain ${instruction.chain} is not enabled in this bot`, contexts[0]);
        return;
    }
    const dex = ctx.chain.dexes.find(isDexV2) as DexConfigV2 | undefined;
    if (!dex) {
        refuse(`the chain ${instruction.chain} has no V2 DEX configured for the deliberate public buy`, ctx);
        return;
    }
    // Plan 24-13 Task 2 (D-13, D-26): the claim and the forced reservation are taken synchronously, before
    // the first await, and held through the buy; released in the finally on every path (after a recorded
    // buy its trades row holds the token, after an unresolved buy its intent row does; a D-57 takeover has
    // its intent resolved not-landed, so nothing holds it afterwards).
    const verdict = checkDeliberateBuyGuards(ctx, instruction);
    try {
        const authorization = await confirmDeliberateBuy(io, ctx, dex, instruction, verdict);
        if (!authorization) {
            io.write('\n--- RESULT: DELIBERATE BUY REFUSED ---\n  Nothing was sent. The bot keeps running and monitoring its open positions.\n');
            return;
        }
        io.write('\nSubmitting deliberate buy (private-first)...\n');
        const txHash = await executeDeliberateBuy(ctx, instruction.token, instruction.amountWei, dex, authorization);
        if (txHash) {
            const explorer = ctx.chain.explorerUrl ? `${ctx.chain.explorerUrl}/tx/${txHash}` : txHash;
            io.write(
                `\n--- RESULT: BUY LANDED ---\n  tx hash: ${txHash}\n  explorer: ${explorer}\n  The bot keeps running and monitors this position (exit monitor and anti-rug) with the others.\n`,
            );
            ctx.log.info(
                { op: 'deliberate-buy.landed', chain: ctx.chain.name, token: instruction.token, txHash },
                'Deliberate buy landed; the running bot monitors the position',
            );
            return;
        }
        // null = the buy was correctly NOT broadcast (the affordability gate refused, or the no-double-buy
        // guard failed closed, or a public-leg check refused); the structured logs and alerts inside
        // executeDeliberateBuy explain which. Capital is safe (no double-spend).
        io.write(
            '\n--- RESULT: NO BUY BROADCAST (fail-clean / aborted) ---\n  The buy was NOT broadcast — see the op:buy.* structured logs + Telegram for the reason. The bot keeps running.\n',
        );
        ctx.log.warn(
            { op: 'deliberate-buy.no-broadcast', chain: ctx.chain.name, token: instruction.token },
            'Deliberate buy did not broadcast (fail-clean / aborted)',
        );
    } catch (err) {
        if (err instanceof DeliberateBuyRefused) {
            refuse(err.message, ctx);
            return;
        }
        if (isBuyPreempted(err) && (err.cause as { via?: string } | undefined)?.via === 'nonce-takeover') {
            // D-57: an anti-rug sell took the settling public buy's nonce over; the settle sent the ONE
            // alert naming both transactions, so none here. Not retried (a new deliberate buy needs a new command).
            ctx.log.warn(
                { op: 'deliberate.preempted-by-antirug', chain: ctx.chain.name, token: instruction.token, reason: err.message },
                'Deliberate buy cancelled: an anti-rug sell took its settling nonce over; nothing was bought, it is not retried, and the bot keeps running',
            );
            io.write('\n--- RESULT: DELIBERATE BUY CANCELLED (anti-rug takeover) ---\n  Nothing was bought and it is not retried. The bot keeps running.\n');
            return;
        }
        if (isBuyPreempted(err)) {
            ctx.log.warn(
                { op: 'deliberate.preempted', chain: ctx.chain.name, token: instruction.token, reason: err.message },
                'Deliberate buy gave the wallet up to an anti-rug exit; nothing was bought, it is not retried',
            );
            io.write('\n--- RESULT: DELIBERATE BUY CANCELLED (anti-rug exit) ---\n  Nothing was bought and it is not retried. The bot keeps running.\n');
            return;
        }
        escalate(
            ctx,
            'deliberate.failed',
            err,
            `DELIBERATE BUY FAILED for ${instruction.token}: its outcome is decided from chain truth and tracked if it landed; the bot keeps running`,
            { token: instruction.token },
        );
        io.write(
            `\n--- RESULT: DELIBERATE BUY FAILED ---\n  ${err instanceof Error ? err.message : String(err)}\n  A landed buy is tracked from chain truth. The bot keeps running.\n`,
        );
    } finally {
        releaseDeliberateHold(verdict);
        io.close?.();
    }
}

/**
 * Plan 24-27 Task 1 (AUD-EXIT-044, 24-REVIEW.md IN-11; ruling D-258, enforcing D-28's deferred note): refuse
 * the boot when an enabled chain's MEV strategy is passthrough (Base and Arbitrum in src/chainRegistry.ts;
 * BSC uses the bloXroute relay and ETH Flashbots, neither is refused). On such a chain the anti-rug
 * "private" sell (ANTIRUG_PRIVATE_MIN_OUT, amountOutMin 0) goes through that strategy, a public submission
 * at amountOutMin 0, which D-28 deferred until those chains are revisited. The rule is the strategy, not a
 * list of chains, and no setting or flag lifts it: only the code change that implements the D-28 revisit.
 * The error names every refused chain and D-28.
 */
export function assertNoPassthroughChains(registry: Map<string, ChainConfig>): void {
    const refused = getEnabledChains(registry)
        .filter((c) => c.mevStrategy === 'passthrough')
        .map((c) => c.name);
    if (refused.length === 0) return;
    const keys = refused.map((name) => `"${name}"`).join(', ');
    throw new Error(
        `Boot refused: the enabled chain(s) ${refused.join(', ')} use the passthrough MEV strategy, where the anti-rug ` +
            `private sell is a public send at amountOutMin 0 (D-28, deferred until these chains are revisited; D-258). ` +
            `Remove ${keys} from ENABLED_CHAINS. No setting lifts this refusal; only the code change that implements ` +
            `the D-28 revisit does.`,
    );
}

/** What startMultiChainBot runs once the bot is fully started (plan 24-13, D-24). */
export interface StartMultiChainBotOptions {
    /** The operator's one-shot deliberate-buy instruction (src/main.ts --deliberate-buy). */
    deliberateBuy?: DeliberateBuyInstruction;
    /** Where the deliberate-buy step talks to the operator (default stdout/stdin). */
    deliberateIo?: DeliberateBuyIo;
}

export async function startMultiChainBot(opts: StartMultiChainBotOptions = {}): Promise<void> {
    // Phase 24 plan 24-06 (D-01): the shutdown object and the unhandledRejection handler come first,
    // so a rejection at any later boot step (preflight, resume, arming) gets the alert and the
    // controlled shutdown; each step below registers what it creates, and the boot stops at the
    // next step once a shutdown began. Plan 24-07 (D-63, amends D-01): the uncaughtException handler
    // is installed with it, on the same one-time shutdown state, so it covers the same window.
    const shutdown = createBootShutdown();
    // D-12 (plan 24-10 Task 3(c), AUD-DB-004): the first shutdown signal waits for in-flight buys to
    // write their trades row (within SIGINT_GRACE_MS); with none in flight it does not wait.
    registerShutdownDrain('in-flight-buys', drainInFlightBuys, reportInFlightBuysLeft);
    const mainLog = logger.child({ module: 'bot' });
    const stopped = (step: string): boolean => {
        if (!isShuttingDown()) return false;
        mainLog.warn({ op: 'boot.stopped-by-shutdown', step }, 'Boot stopped: a shutdown began before this step');
        return true;
    };
    mainLog.info('Starting multi-chain bot');

    // 1. Build chain registry
    const registry = buildChainRegistry();
    // Phase 24 plan 24-05 (AUD-TX-003, OD-17, D-06): the wallet nonce-lock wait bounds are read at
    // every queued acquire; reading them once here refuses boot on a malformed value (it names the
    // key, the value and the allowed range) instead of failing the first contended signing op.
    assertNonceLockBounds();
    // Phase 24 plan 24-09 Task 1 (AUD-DB-001, OD-25, D-19, D-20): every numeric setting of the shared
    // parser's table is read once here, so a malformed or out-of-range value of a key that is
    // otherwise read only at a buy, an exit or a timer refuses the boot, naming the key (the
    // registry above already read every per-chain key; the risk gate read its limits at load).
    assertEnvNumbers();
    // Phase 24 plan 24-11 Task 1 (AUD-BUY-006, OD-16, D-10): the non-numeric rule keys are checked here
    // too, before preflight and before any position is resumed: with the Telegram listener configured
    // (TELEGRAM_API_ID, TELEGRAM_API_HASH, TELEGRAM_SESSION set), a missing, blank or unknown
    // TELEGRAM_ALLOW_MODE refuses the boot naming the key and its four allowed values.
    assertEnvRules();
    // Plan 24-27 Task 1 (AUD-EXIT-044, 24-REVIEW.md IN-11, D-258): an enabled chain whose MEV strategy is
    // passthrough refuses the boot, before preflight and before any position is resumed.
    assertNoPassthroughChains(registry);

    // Phase 20 / OPS-LIVE-01: preflight before any chain context creation.
    // Performs per-chain wallet/RPC/MEV/checker checks + cross-env validation.
    // FATAL non-zero exit if any check fails on any chain (collect-all-then-exit
    // per D-PREFLIGHT-FLOW). NO escape hatch per D-ROLLBACK.
    //
    // Note: the previous inline chainId / RPC-connect FATAL block now lives in
    // src/preflight.ts checkRpcChainId and runs as part of preflight() above
    // — removed below to avoid duplicate checking.
    //
    // PreflightRegistry shape adapter: preflight() needs httpProvider + wallet
    // alongside each chain config. We attach them here (using the same per-chain
    // provider/wallet helpers the chain-context loop uses below) so preflight
    // can run BEFORE chain-context creation per OPS-LIVE-01.
    const preflightRegistry = new Map<string, unknown>();
    const walletAddresses = new Set<string>();
    for (const [name, chain] of registry) {
        const httpProvider = getProvider(chain.name, chain.httpRpcUrl, chain.chainId);
        const wallet = getWallet(chain.name, chain.httpRpcUrl, chain.chainId);
        preflightRegistry.set(name, { ...chain, httpProvider, wallet });
        walletAddresses.add(wallet.address.toLowerCase());
    }

    // Phase 24 plan 24-06 (D-08, OD-59, AUD-DB-015): one database belongs to one wallet. Before
    // preflight and before any position is resumed, an unclaimed database (the first start after
    // the schema 8 migration) is claimed for this bot's wallet, and a database another wallet owns
    // refuses the start (DB_REFUSED_OTHER_WALLET), so a second wallet can never resume, mark or sell
    // the owner's positions. Every chain signs with the same key, so there is exactly one wallet.
    if (walletAddresses.size !== 1) {
        throw new Error(
            `Boot refused: expected exactly one wallet across the chain registry, found ${walletAddresses.size}; the database owner cannot be checked`,
        );
    }
    const [bootWallet] = [...walletAddresses];
    try {
        const owner = claimOrCheckDbOwner(bootWallet);
        if (owner.claimed)
            mainLog.info({ op: 'db.owner.claimed', wallet: owner.owner }, 'Database ownership claimed for this wallet (first start on this database)');
    } catch (err) {
        mainLog.error(
            { op: 'db.owner.refused', wallet: bootWallet, err },
            'Boot refused: the database belongs to another wallet or its owner record cannot be read',
        );
        throw err;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await preflight(preflightRegistry as any);
    if (stopped('chain contexts')) return;

    // 1.5. Exit-worker watchdog (Finding B layer 1, D-WATCHDOG-ABORT) — bound each
    // serial-worker submit by WATCHDOG_BUDGET_MS so no single hung submit parks
    // the loop; on overrun it frees the worker + alerts + keeps the bot alive.
    // Phase 24 plan 24-06 (AUD-EXIT-019, OD-38, D-33): installed here, before the
    // first DEX listener (a new snipe arms an exit monitor) and before the exit-monitor
    // resume, so no exit, resumed or new, can run before the watchdog bounds it. The
    // budget is unchanged.
    installExitWatchdog();

    // 2. For each enabled chain
    const contexts: ChainContext[] = [];
    shutdown.resources.contexts = contexts;
    for (const chain of getEnabledChains(registry)) {
        const ctx = createChainContext(chain);

        // 3. MEV health check (per D-07) — kept as a warn-and-continue so the
        // bot still boots if MEV recovers later in the runtime. The FATAL path
        // for fully-broken MEV also fires inside preflight() above (Plan 20-02
        // checkMevHealth), so a hard-down MEV will have already exited before
        // this point.
        const strategy = createMevStrategy(chain);
        const mevHealthy = await strategy.healthCheck();
        if (!mevHealthy) {
            mainLog.warn({ chain: chain.name }, 'MEV service unreachable at startup -- chain will run but snipes will be rejected until MEV recovers');
            await sendCtxAlert(ctx, 'MEV service unreachable at startup');
        }

        contexts.push(ctx);
        // 4. The DEX listeners start later, after the resume (plan 24-25 Task 3, AUD-BUY-050, WR-06).
    }
    if (stopped('periodic checks')) return;

    // 5. Periodic MEV health check every 5 minutes (per D-07)
    // AUD-BUY-005 (D-01): a timer callback's rejection is dropped by setInterval; each chain's
    // step is contained, so one chain's failure neither ends the bot nor skips the other chains.
    setInterval(
        async () => {
            for (const ctx of contexts) {
                try {
                    const strategy = createMevStrategy(ctx.chain);
                    const healthy = await strategy.healthCheck();
                    if (!healthy) {
                        ctx.log.warn('MEV service unreachable during periodic check');
                        await sendCtxAlert(ctx, 'MEV service unreachable -- snipes will be rejected');
                    }
                } catch (err) {
                    escalate(ctx, 'mev.health-check.failed', err, 'PERIODIC MEV HEALTH CHECK FAILED: retried at the next check');
                }
            }
        },
        5 * 60 * 1000,
    );

    // Phase 20 / D-MID-RUN-CHECK / OPS-LIVE-02 — periodic wallet balance re-check.
    // Reuses the same setInterval pattern as the MEV health check above. On
    // undercut: flip global pause flag (paused_by='preflight') + broadcast
    // pause_state_change to dashboard + Telegram alert + pino fatal log.
    // Exit monitors keep running per D-PAUSE-SHAPE; operator must refund + resume.
    //
    // T-20-04 idempotence: the if-guard against currentPause.paused === 1
    // skips the DB write + broadcast + alert so a sustained undercut does not
    // flood the operator. One alert per pause-cycle (cleared on resume).
    // WR-07: validate MID_RUN_CHECK_INTERVAL_SEC. Previously bad values silently
    // misbehaved: 'abc' → NaN → setInterval(cb, NaN) → fires every event-loop tick,
    // hammering RPC + DB; '0' → '0'||'300' = '300' (incidental safe behavior but
    // not designed). Use ?? and reject anything non-finite or < 10s.
    // Plan 24-09 Task 1 (AUD-DB-001, OD-25, D-19, D-20): through the one strict parser, with the
    // minimum the bot enforced (10 s) and Node's longest timer (2147483 s) as the range; the boot
    // already read it (assertEnvNumbers), so a bad value never reaches this step, and an empty one
    // now means the default 300 instead of refusing.
    const midRunSec = readEnvNumber('MID_RUN_CHECK_INTERVAL_SEC');
    const midRunIntervalMs = midRunSec * 1000;
    // AUD-BUY-005 (D-01): as for the MEV health check, each chain's step is contained; a check that
    // throws (a failed read, a database error) is escalated and retried at the next interval.
    setInterval(async () => {
        for (const ctx of contexts) {
            try {
                const pchain = { ...ctx.chain, httpProvider: ctx.httpProvider, wallet: ctx.wallet };
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const result = await checkWalletBalance(pchain as any);
                if (!result.passed) {
                    // T-20-04 idempotence: skip duplicate alerts when already paused
                    const currentPause = getPauseState.get() as { paused: number };
                    if (currentPause.paused !== 1) {
                        setPauseState.run(Math.floor(Date.now() / 1000), 'preflight', result.reason ?? 'wallet undercut');
                        // CR-04: force WAL fsync so the auto-pause survives SIGKILL + restart.
                        // Mid-run undercut is the most safety-critical pause path; if this write
                        // is lost the bot restarts believing it can still buy with insufficient gas.
                        forceWalCheckpoint();
                        broadcast('pause_state_change', { paused: true, pausedBy: 'preflight', reason: result.reason });
                        ctx.log.fatal({ ...result }, 'Mid-run wallet balance check failed; bot paused');
                        await sendCtxAlert(ctx, `*BOT PAUSED* (wallet undercut) -- ${result.reason}`);
                    }
                }
            } catch (err) {
                escalate(ctx, 'wallet.mid-run-check.failed', err, 'MID-RUN WALLET BALANCE CHECK FAILED: retried at the next interval');
            }
        }
    }, midRunIntervalMs);

    // Plan 24-25 Task 3 (AUD-BUY-043, CR-01, D-01): from the reconciliation on, the boot arms positions
    // and starts buying, so a failure that escapes a step is no longer a failed start (main.ts
    // escalateStartupFailure: stderr and exit 1 at once, which would kill every armed exit monitor with
    // no alert, no drain and no closeDb). It alerts that positions are UNMONITORED and starts the
    // controlled shutdown, and the start itself resolves, so main.ts never exits over it.
    try {
        await bootFromResume(contexts, registry, shutdown, opts, stopped, mainLog);
    } catch (err) {
        failBootAfterResumeBegan(contexts, err);
    }
}

/**
 * Plan 24-25 Task 3 (AUD-BUY-043, CR-01, D-01): a boot step from the reconciliation on threw. During a
 * shutdown it is logged only (the boot stops at its next step anyway). Otherwise it is logged (op
 * boot.failed-after-resume-began), alerted once (the positions on the enabled chains are now
 * UNMONITORED; restart with npm start) and starts the controlled shutdown, which waits for that alert
 * before it closes the database and exits 1, as the process backstops do.
 */
function failBootAfterResumeBegan(contexts: ChainContext[], err: unknown): void {
    if (isShuttingDown()) {
        log.warn({ op: 'boot.failed-during-shutdown', err }, 'A boot step failed while the shutdown runs: logged only');
        return;
    }
    const chains = contexts.map((c) => c.chain.name);
    const chainList = chains.length > 0 ? chains.join(', ') : 'every enabled chain';
    log.error(
        { op: 'boot.failed-after-resume-began', err, chains },
        'The boot failed after it began resuming positions: alerting and starting the controlled shutdown',
    );
    const alert = sendTelegramAlert(
        `*BOT STOPPED* during its start (${alertErrorText(err)}). Positions on ${chainList} are now UNMONITORED: no exit monitor and no anti-rug until you restart the bot with npm start.`,
    ).catch((e: unknown) => log.warn({ err: e, op: 'boot.failed-after-resume-began.alert-failed' }, 'The shutdown alert could not be sent'));
    beginControlledShutdown('boot-failed', [alert]);
}

/** The boot from the reconciliation on (startMultiChainBot's steps 7 to 8b, the DEX listeners included). */
async function bootFromResume(
    contexts: ChainContext[],
    registry: Map<string, ChainConfig>,
    shutdown: BootShutdown,
    opts: StartMultiChainBotOptions,
    stopped: (step: string) => boolean,
    mainLog: typeof log,
): Promise<void> {
    // 7. Resume monitoring for pending trades (chain-aware). Phase 24 plan 24-06 (AUD-BUY-038,
    // D-52): awaited to completion, so every resumed position's balance read and exit-monitor
    // start have finished before the anti-rug resume begins. A failure of the resume as a whole
    // (for example its database read) is escalated per chain, and the anti-rug resume still runs
    // after it: a failed exit resume must not also leave anti-rug off.
    // D-12 (plan 24-10, AUD-DB-004): every unresolved buy intent is reconciled against the chain
    // before the resume, so a buy that landed while no process tracked it becomes a pending trades row
    // (with its LP baseline) that the exit and anti-rug resumes below arm. A failure of the pass as a
    // whole is escalated per chain; the resume still runs.
    if (stopped('buy intent reconciliation')) return;
    try {
        await reconcileBuyIntents(contexts);
    } catch (err) {
        for (const ctx of contexts) {
            escalate(ctx, 'buy.intent.reconcile-failed', err, 'BUY INTENT RECONCILIATION FAILED: unresolved buys are not tracked until the next start', {
                chain: ctx.chain.name,
            });
        }
    }
    // Plan 24-17 Task 10 (AUD-EXIT-017, OD-42, D-36): every unresolved exit attempt is decided from chain truth
    // before the resume, so the resume sees the true state: a tier whose sale landed is completed (never sold
    // again), a position whose sale landed is sold with the landed sale's row (never failed). A failure of the
    // pass as a whole is escalated per chain; the resume still runs.
    if (stopped('exit attempt reconciliation')) return;
    try {
        await reconcileExitAttempts(contexts);
    } catch (err) {
        for (const ctx of contexts) {
            escalate(
                ctx,
                'exit.attempt.reconcile-failed',
                err,
                'EXIT ATTEMPT RECONCILIATION FAILED: unresolved exit sells are not recorded until the next start',
                { chain: ctx.chain.name },
            );
        }
    }
    if (stopped('exit-monitor resume')) return;
    try {
        await resumeMultiChainMonitoring(contexts);
    } catch (err) {
        for (const ctx of contexts) {
            escalate(ctx, 'exit.resume.failed', err, 'EXIT MONITOR RESUME FAILED', { chain: ctx.chain.name });
        }
    }
    if (stopped('anti-rug resume')) return;

    // Phase 19 / Plan 19-05 — resume anti-rug monitoring for pending trades
    // after exit-engine resume. The lifecycle ordering is intentional:
    // exit-engine first (so existing trailing-stop / stop-loss timers re-arm
    // before the anti-rug detector starts re-evaluating events), then
    // anti-rug. Allowlist verification (D-LIST-VERIFY) runs per chain inside
    // resumeAntiRugMonitoring before the per-position re-register loop.
    // Plan 24-25 Task 3 (AUD-BUY-043, CR-01): each position's registration and each chain's arm are
    // contained inside it (alerted, retried each block); a failure of the resume as a whole (for example
    // its database read) is escalated per chain, and the boot goes on, as for the exit resume above.
    try {
        await resumeAntiRugMonitoring(contexts);
    } catch (err) {
        for (const ctx of contexts) {
            escalate(
                ctx,
                'antirug.resume.failed',
                err,
                'ANTI-RUG RESUME FAILED: the open positions have no anti-rug protection until the next start (their exit monitors run)',
                { chain: ctx.chain.name },
            );
        }
    }
    // Plan 24-19 Task 10 (AUD-DASH-003, OD-67, D-45): the dry-run outcome job (src/anti-rug/dryRunOutcomes.ts),
    // once now, after the resume (a detection whose hour passed while the bot was stopped is measured at once,
    // marked late), then every DRY_RUN_OUTCOME_INTERVAL_MS. Not awaited: its quotes never hold the boot. Each run
    // contains its own failures; the interval is unref'd and cleared by the shutdown cleanup.
    const runDryRunOutcomes = (): void => {
        recordDryRunOutcomes(contexts).catch((err: unknown) => {
            mainLog.error({ err, op: 'antirug.dry-run.outcomes-run-failed' }, 'Dry-run outcome run failed; retried at the next interval');
        });
    };
    runDryRunOutcomes();
    const dryRunOutcomeTimer = setInterval(runDryRunOutcomes, DRY_RUN_OUTCOME_INTERVAL_MS);
    if (dryRunOutcomeTimer.unref) dryRunOutcomeTimer.unref();
    shutdown.resources.dryRunOutcomeTimer = dryRunOutcomeTimer;
    // D-12: the intents the boot pass left open are re-checked once per block from here on.
    startBuyIntentWatchers();
    if (stopped('DEX listeners')) return;

    // 4. Start listeners per DEX (per D-03, D-10). Plan 24-25 Task 3 (AUD-BUY-050, WR-06): only now,
    // after the intents are reconciled, the exit attempts decided, the exit monitors and anti-rug
    // resumed and the intent watchers started, so no launch is sniped while the boot is still deciding
    // what the wallet holds (was: right after each chain context, before all of that). A launch mined
    // during the boot is not bought.
    for (const ctx of contexts) {
        if (stopped('DEX listeners')) return;
        for (const dex of ctx.chain.dexes) {
            await startDexListener(ctx, dex, registry);
        }
        ctx.log.info({ dexCount: ctx.chain.dexes.length }, 'Chain listeners started');
    }
    if (stopped('API server')) return;

    // 7.5. Build onRestart callback for chain restart via dashboard (revised D-09)
    const onRestart = async (ctx: ChainContext): Promise<{ warnings: string[] }> => {
        const warnings: string[] = [];

        // D-11 (Phase 24 plan 24-07, D-38): the chain's WebSocket owner alone builds and reconnects
        // the provider (a dropped connection is already being reconnected by it), so Start builds
        // none; it resumes each DEX listener on the owner below (one registration per DEX, never a
        // second one: AUD-BUY-008).
        if (!ctx.chain.wsRpcUrl) {
            warnings.push('No WebSocket URL configured, using HTTP polling');
        }

        // Phase 24 plan 24-18 (AUD-API-002, OD-51, OD-11, D-39): Stop paused the chain's DEX factory
        // subscribers on the owner (anti-rug was never touched), so Start resumes them with
        // resume('dex'), idempotent: a subscriber that is not paused is left as it is, so nothing is
        // attached twice. A DEX with no subscriber on the owner (its boot registration failed) is
        // registered here. Both are queued synchronously, before this callback's first await, so a
        // Stop pressed while Start runs is queued after them and wins.
        // Each queued step's outcome is caught at once (the error, or null), so a rejection while the
        // MEV check below runs is never an unhandled rejection; it is reported per DEX below.
        const settledOutcome = (p: Promise<void>): Promise<unknown> =>
            p.then(
                () => null,
                (err: unknown) => err ?? new Error('rejected'),
            );
        const wsReattach = new Map<string, Promise<unknown>>();
        // Plan 24-24 Task 6 (AUD-BUY-042, WR-52): a WebSocket chain is told by its owner alone (was: owner
        // AND ctx.wsProvider, its current provider). A missing DEX subscriber is registered on the owner
        // directly (attached at once, or on the new connection during a reconnect), never through
        // startDexListener, which starts an HTTP poller when the owner holds no provider. A destroyed
        // owner (the bot is shutting down) answers with a warning and starts nothing (was: one HTTP
        // DEX poller per DEX on the WebSocket chain).
        let wsOwnerDestroyed = false;
        if (ctx.wsOwner) {
            const owner = ctx.wsOwner;
            if (owner.destroyed) {
                wsOwnerDestroyed = true;
                warnings.push('The chain WebSocket was shut down (the bot is stopping); no DEX listener was started');
                ctx.log.warn({ op: 'chain.restart.ws-owner-destroyed' }, 'Start: the chain WebSocket owner was destroyed (shutdown); no DEX listener started');
            } else {
                const registered = new Set(owner.subscribers().map((s) => s.name));
                for (const dex of ctx.chain.dexes) {
                    if (!registered.has(dexWsSubscriberName(dex))) wsReattach.set(dex.name, settledOutcome(owner.register(dexWsSubscriber(ctx, dex))));
                }
                const resumed = settledOutcome(owner.resume('dex'));
                for (const dex of ctx.chain.dexes) {
                    if (!wsReattach.has(dex.name)) wsReattach.set(dex.name, resumed);
                }
            }
        }

        // D-10: MEV health check (warn only, don't block)
        try {
            const strategy = createMevStrategy(ctx.chain);
            const mevHealthy = await strategy.healthCheck();
            if (!mevHealthy) {
                warnings.push('MEV service unreachable');
                ctx.log.warn('MEV service unreachable during chain restart');
            }
        } catch (err) {
            warnings.push(`MEV health check failed: ${err instanceof Error ? err.message : String(err)}`);
        }

        // Re-attach listeners per DEX (D-12: collect per-DEX results). A WebSocket chain's were queued
        // above; a chain without one starts its HTTP poller per DEX. A destroyed owner starts none.
        for (const dex of wsOwnerDestroyed ? [] : ctx.chain.dexes) {
            try {
                const queued = wsReattach.get(dex.name);
                if (queued) {
                    const err = await queued;
                    if (err !== null) throw err;
                } else {
                    await startDexListener(ctx, dex, registry);
                }
                ctx.log.info({ dex: dex.name }, 'DEX listener restarted');
            } catch (err) {
                const msg = `Failed to restart ${dex.name}: ${err instanceof Error ? err.message : String(err)}`;
                warnings.push(msg);
                ctx.log.error({ err, dex: dex.name }, 'Failed to restart DEX listener');
            }
        }

        if (warnings.length > 0) {
            ctx.log.warn({ warnings }, 'Chain restarted with warnings');
        }

        return { warnings };
    };

    // 7.6. Declare telegram handle before starting API server (closure captures mutable reference)
    let telegramHandle: TelegramListenerHandle = { client: null, connected: false };

    // 7.7. Start API/dashboard server with onRestart and telegram status getter (per D-03, revised D-09)
    const apiServer = startApiServer(contexts, onRestart, () => ({
        connected: telegramHandle.connected,
        error: !telegramHandle.connected ? 'Not connected' : null,
    }));
    mainLog.info('API server started');
    shutdown.resources.apiServer = apiServer;
    if (stopped('Telegram listener')) return;

    // 7.8. Start Telegram listener (D-13, D-14, D-15)
    try {
        telegramHandle = await startTelegramListener(contexts);
        shutdown.resources.telegramHandle = telegramHandle;
        if (telegramHandle.connected) {
            mainLog.info('Telegram listener integrated into orchestrator');
        } else {
            mainLog.info('Telegram listener skipped (not configured or failed to connect)');
        }
    } catch (err) {
        // D-10: a missing or unknown TELEGRAM_ALLOW_MODE is a boot refusal, never a skipped listener
        // (assertEnvRules above refuses first; this keeps the listener's own refusal from being swallowed).
        if (err instanceof EnvRuleError) throw err;
        mainLog.error({ err }, 'Unexpected error starting Telegram listener');
    }
    if (stopped('shutdown resources')) return;

    // 8b. Shutdown handler (D-20: includes telegram disconnect). Plan 24-25 Task 3 (AUD-BUY-050, WR-06):
    // the late resources join the cleanup's registry here; the two-stage SIGINT/SIGTERM handlers were
    // installed with the shutdown object at the start of the boot (createBootShutdown).
    initMultiChainShutdownHandler(shutdown, apiServer, telegramHandle);

    mainLog.info({ chains: contexts.map((c) => c.chain.name) }, 'Multi-chain bot fully started');

    // Plan 24-13 Task 1 (AUD-BUY-001, OD-26, D-24): the operator's one-shot deliberate buy, run only now
    // that every open position is resumed and armed; the bot keeps running afterwards.
    if (opts.deliberateBuy) {
        if (stopped('deliberate buy')) return;
        await runDeliberateBuy(contexts, opts.deliberateBuy, opts.deliberateIo ?? stdioDeliberateBuyIo());
    }
}

// ---------------------------------------------------------------------------
// Boot reconciliation of buy intents (D-12, plan 24-10 Task 3(b), AUD-DB-004; OD-18, OD-27)
//
// startMultiChainBot calls reconcileBuyIntents(contexts) after the database migrated (db.ts at import)
// and BEFORE resumeMultiChainMonitoring, so a buy that landed while no process tracked it becomes a
// pending trades row (with its LP baseline) that the normal exit and anti-rug resumes arm. Every
// unresolved intent is decided from chain truth only:
//   - a status-1 receipt of a recorded hash: the trades row is written from the receipt (the amount
//     the wallet received from its Transfer logs; else the balance) and linked in one transaction,
//     the LP baseline snapshotted for it, alert op buy.intent.recovered;
//   - a status-0 receipt of ours: resolved 'reverted', alerted;
//   - the wallet's nonce consumed with no receipt for any recorded hash: never resolved from the
//     missing receipt alone (receipts can lag nonce visibility, review L242@0b6e6a0). A balance
//     above dust is tracked and armed now (a trades row from the balance, the intent
//     'held-receipt-pending', alert op buy.intent.held-receipt-pending) until a receipt confirms it;
//     else the intent stays 'signed' and is re-checked each block, with a nonce-identity scan of the
//     blocks since its created_block: it is resolved 'landed-not-ours' only when the wallet's
//     transaction at that nonce is found, its hash is not one we recorded, and the balance is zero;
//   - the nonce not consumed and every recorded window passed (head above lastTargetBlock, or the
//     latest block's time above deadlineTs): resolved 'not-landed' (window-passed);
//   - the nonce not consumed while a window is still open: left 'signed', alerted once (op
//     buy.intent.may-still-land), re-checked each block;
//   - an intent still 'claimed' (the process died before anything was signed): resolved
//     'not-landed' (never-signed); nothing it holds can land;
//   - any failed read: inconclusive, re-checked each block, never resolved.
// "Above dust" is the decimals-aware threshold of AUD-EXIT-022, max(1, 10^decimals / 10000) raw
// units; a failed decimals read counts as above dust (the fail-closed direction).
// The intents still open after the boot pass are re-checked once per chain block time from
// startBuyIntentWatchers (called after the exit and anti-rug resumes), so a buy that lands after the
// boot is tracked and armed then (recovered live: the trades row, then the same arming a landed snipe
// gets). A re-check stops once its intent is resolved or a shutdown began.
// ---------------------------------------------------------------------------

const ERC20_TRANSFER_TOPIC = ethers.id('Transfer(address,address,uint256)');

/** Intents left open by the boot pass, re-checked by startBuyIntentWatchers. */
const intentsToWatch: Array<{ ctx: ChainContext; id: number }> = [];
/** Intents whose re-check loop is running (one per intent). */
const watchedIntents = new Set<number>();
/** Per intent: the next block its nonce-identity scan reads, and the head when its nonce was first seen used with no conclusion. */
const scanCursor = new Map<number, number>();
const unresolvedSince = new Map<number, number>();
/** Intents whose "may still land" / "check by hand" alert was sent (once each). */
const intentAlerted = new Map<number, Set<string>>();

type IntentDecision =
    | { kind: 'recovered'; tradeId: number }
    | { kind: 'held'; tradeId: number }
    /** Plan 24-10 Task 4 (AUD-BUY-002): landed, its trades row refused; armed under its intent identity. */
    | { kind: 'intent' }
    | { kind: 'resolved'; state: 'not-landed' | 'reverted' | 'landed-not-ours' | 'landed' }
    | { kind: 'open'; why: string };

function alertOnce(ctx: ChainContext, id: number, key: string, message: string): void {
    let keys = intentAlerted.get(id);
    if (!keys) intentAlerted.set(id, (keys = new Set()));
    if (keys.has(key)) return;
    keys.add(key);
    sendCtxAlert(ctx, message).catch((err: unknown) =>
        ctx.log.warn({ err, op: 'buy.intent.alert-failed', intentId: id }, 'A buy-intent alert could not be sent'),
    );
}

/**
 * Plan 24-17 Task 8 (AUD-EXIT-013, OD-44, D-37): the DEX the intent's buy was sent through (its stored
 * dex_name), never the chain's first DEX of the type; undefined when it is not configured (every caller
 * escalates loudly and arms nothing through another DEX).
 */
function intentDex(ctx: ChainContext, row: BuyIntentRow): DexConfig | undefined {
    return storedPositionDex(ctx, row) ?? undefined;
}

/** The token units the wallet received in this receipt (its Transfer logs to the wallet), or null. */
function receivedInReceipt(receipt: ethers.TransactionReceipt, token: string, wallet: string): bigint | null {
    let sum = 0n;
    let seen = false;
    for (const l of receipt.logs) {
        if (l.address.toLowerCase() !== token.toLowerCase() || l.topics.length < 3 || l.topics[0] !== ERC20_TRANSFER_TOPIC) continue;
        if (ethers.getAddress(ethers.dataSlice(l.topics[2], 12)).toLowerCase() !== wallet.toLowerCase()) continue;
        sum += BigInt(l.data);
        seen = true;
    }
    return seen ? sum : null;
}

async function aboveDust(ctx: ChainContext, token: string, balance: bigint): Promise<boolean> {
    if (balance === 0n) return false;
    try {
        const decimals = Number(await new Contract(token, ERC20_ABI, ctx.httpProvider).decimals());
        if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) return true;
        const scaled = 10n ** BigInt(decimals) / 10_000n;
        return balance > (scaled > 1n ? scaled : 1n);
    } catch {
        return true;
    }
}

function recoveredTradeRow(ctx: ChainContext, row: BuyIntentRow, txHash: string, block: number | null): InsertTradeParams {
    return {
        token: row.token.toLowerCase(),
        chain: ctx.chain.name,
        action: 'buy',
        txHash,
        block,
        timestamp: Math.floor(Date.now() / 1000),
        amountIn: row.amount_in_wei,
        amountOut: null,
        gasCost: null,
        priceAtAction: null,
        status: 'pending',
        poolType: row.pool_type ?? 'v2',
        feeTier: row.fee_tier,
        dexName: row.dex_name,
    };
}

/** The LP baseline of a recovered position (the anti-rug resume reads it); a failure is alerted. */
async function snapshotRecoveredBaseline(ctx: ChainContext, row: BuyIntentRow, tradeId: number): Promise<void> {
    const dex = intentDex(ctx, row);
    if (!dex || !row.pair_or_pool) {
        alertAntiRugNotArmed(ctx, row.token, tradeId, new Error(`no configured DEX ${String(row.dex_name)} or no pool recorded for the recovered buy`));
        return;
    }
    try {
        await snapshotLpBaseline(ctx, dex, tradeId, row.pair_or_pool, row.pool_type === 'v3' ? row.fee_tier : null);
    } catch (err) {
        ctx.log.error(
            { err, op: 'antirug.baseline-snapshot-failed', tradeId, pair: row.pair_or_pool, intentId: row.id },
            'Anti-rug baseline snapshot failed for a recovered buy; position UNMONITORED by anti-rug',
        );
        alertAntiRugNotArmed(ctx, row.token, tradeId, err);
    }
}

/**
 * One chain-truth decision for one unresolved intent (no throw: a failed read is 'open'). `live`
 * means the boot's resume already ran, so a position recovered now is armed here.
 */
async function decideIntent(ctx: ChainContext, row: BuyIntentRow, live: boolean): Promise<IntentDecision> {
    const wallet = ctx.wallet.address.toLowerCase();
    if (row.state === 'claimed') {
        resolveBuyIntent.run({ id: row.id, state: 'not-landed', reason: 'never-signed: the process ended before the buy signed anything' });
        ctx.log.info(
            { op: 'buy.intent.never-signed', intentId: row.id, token: row.token },
            'Buy intent resolved not-landed: nothing was signed before the process ended',
        );
        return { kind: 'resolved', state: 'not-landed' };
    }
    let hashes: IntentSignedHash[];
    let takeovers: IntentSignedHash[];
    let cancels: IntentSignedHash[];
    let all: IntentSignedHash[];
    try {
        all = parseIntentHashes(row);
        hashes = ownIntentHashes(row);
        takeovers = all.filter((h) => h.takeover);
        cancels = all.filter((h) => h.cancel && !h.takeover);
    } catch (err) {
        escalate(
            ctx,
            'buy.intent.unreadable',
            err,
            `BUY INTENT ${row.id} UNREADABLE for ${row.token}: its signed hashes cannot be parsed; check the wallet by hand`,
            { intentId: row.id },
        );
        return { kind: 'open', why: 'unreadable' };
    }
    try {
        for (const h of hashes) {
            const receipt = await ctx.httpProvider.getTransactionReceipt(h.hash);
            if (!receipt) continue;
            if (receipt.status === 1) {
                const received = receivedInReceipt(receipt, row.token, wallet);
                if (row.state === 'held-receipt-pending' && row.trade_id !== null) {
                    resolveHeldIntentLanded.run(row.id, null);
                    ctx.log.info(
                        {
                            op: 'buy.intent.receipt-confirmed',
                            intentId: row.id,
                            tradeId: row.trade_id,
                            hash: h.hash,
                            block: receipt.blockNumber,
                            received: received?.toString() ?? null,
                        },
                        'The held buy now has its receipt: intent resolved landed (the position was already tracked)',
                    );
                    return { kind: 'resolved', state: 'landed' };
                }
                return await recordLandedIntent(ctx, row, { hash: h.hash, block: receipt.blockNumber, held: false, received, balance: null }, live);
            }
            resolveBuyIntent.run({ id: row.id, state: 'reverted', reason: `reverted: ${h.hash}` });
            ctx.log.warn(
                { op: 'buy.intent.reverted', intentId: row.id, token: row.token, hash: h.hash, block: receipt.blockNumber },
                'The buy reverted on-chain: intent resolved reverted',
            );
            alertOnce(
                ctx,
                row.id,
                'reverted',
                `*[BUY REVERTED]* \`${row.token}\` on ${ctx.chain.name}: the buy ${h.hash} was mined with status 0 (reverted); nothing was bought.`,
            );
            return { kind: 'resolved', state: 'reverted' };
        }
        // Plan 24-12 Task 10 (D-57 durability): a receipt (any status) for an anti-rug transaction that
        // took the buy's settling nonce over, with none for the buy's own hashes: nothing of the buy
        // executed. Resolved not-landed (preempted-by-antirug), never a trades row from that receipt and
        // never landed-not-ours. Live and at boot (reconcileBuyIntents) alike.
        for (const t of takeovers) {
            const receipt = await ctx.httpProvider.getTransactionReceipt(t.hash);
            if (!receipt) continue;
            resolveBuyIntent.run({ id: row.id, state: 'not-landed', reason: `preempted-by-antirug: ${t.hash}` });
            ctx.log.info(
                {
                    op: 'buy.intent.preempted-by-antirug',
                    intentId: row.id,
                    token: row.token,
                    nonce: row.nonce,
                    takeoverHash: t.hash,
                    takenBy: t.takeover?.by ?? null,
                    block: receipt.blockNumber,
                },
                "An anti-rug sell took the buy's nonce over: intent resolved not-landed, nothing was bought",
            );
            return { kind: 'resolved', state: 'not-landed' };
        }
        // Plan 24-30 Task 2 (AUD-TX-052, D-600): a receipt (any status) of the bloXroute nonce cancel's own
        // 0-value transfer, with none for the buy's own hashes or a takeover: the buy's nonce was cancelled and
        // nothing was bought. Resolved not-landed (cancelled), never a trades row from that receipt.
        for (const c of cancels) {
            const receipt = await ctx.httpProvider.getTransactionReceipt(c.hash);
            if (!receipt) continue;
            resolveBuyIntent.run({ id: row.id, state: 'not-landed', reason: `cancelled: ${c.hash}` });
            ctx.log.info(
                { op: 'buy.intent.cancelled', intentId: row.id, token: row.token, nonce: row.nonce, cancelHash: c.hash, block: receipt.blockNumber },
                "The buy's nonce was cancelled by the bot's own 0-value transfer: intent resolved not-landed, nothing was bought",
            );
            return { kind: 'resolved', state: 'not-landed' };
        }
        if (row.state === 'held-receipt-pending') return { kind: 'open', why: 'held, receipt not yet visible' };
        const intentNonce = row.nonce;
        if (intentNonce === null) return { kind: 'open', why: 'no nonce recorded' };
        const latest = await ctx.httpProvider.getTransactionCount(ctx.wallet.address, 'latest');
        const head = await ctx.httpProvider.getBlockNumber();
        if (latest > intentNonce) {
            const balance: bigint = await new Contract(row.token, ERC20_ABI, ctx.httpProvider).balanceOf(ctx.wallet.address);
            if (await aboveDust(ctx, row.token, balance)) {
                const lastHash = hashes.length ? hashes[hashes.length - 1].hash : null;
                return await recordLandedIntent(ctx, row, { hash: lastHash ?? 'unconfirmed', block: null, held: true, received: null, balance }, live);
            }
            // Every hash the intent recorded (its own, a takeover, the cancel) is ours: only a transaction that is
            // none of them is another transaction of the wallet (plan 24-30, AUD-TX-052).
            const ours = new Set(all.map((h) => h.hash.toLowerCase()));
            const scan = await scanForWalletNonce(ctx.httpProvider, scanCursor, row.id, wallet, intentNonce, row.created_block, head);
            if (scan.found && !ours.has(scan.hash.toLowerCase()) && balance === 0n) {
                resolveBuyIntent.run({ id: row.id, state: 'landed-not-ours', reason: `landed-not-ours: ${scan.hash}` });
                ctx.log.warn(
                    { op: 'buy.intent.landed-not-ours', intentId: row.id, token: row.token, nonce: intentNonce, foreignHash: scan.hash },
                    'The buy nonce was used by another transaction of the wallet and the token is not held: intent resolved landed-not-ours',
                );
                alertOnce(
                    ctx,
                    row.id,
                    'not-ours',
                    `*[BUY NONCE USED]* \`${row.token}\` on ${ctx.chain.name}: the buy's nonce ${intentNonce} was used by another transaction (${scan.hash}); the token is not held, nothing was bought.`,
                );
                return { kind: 'resolved', state: 'landed-not-ours' };
            }
            const depth = ctx.chain.confirmDepth ?? 3;
            const since = unresolvedSince.get(row.id) ?? head;
            unresolvedSince.set(row.id, since);
            if (head - since >= 2 * depth) {
                alertOnce(
                    ctx,
                    row.id,
                    'by-hand',
                    `*[BUY UNRESOLVED]* \`${row.token}\` on ${ctx.chain.name}: the buy's nonce ${intentNonce} is used but no receipt of its hashes is visible and the token is not held; the bot keeps checking each block. Check the wallet by hand.`,
                );
            }
            return { kind: 'open', why: scan.found ? 'nonce used by our hash without a receipt' : 'nonce used, transaction not identified yet' };
        }
        const latestBlock = await ctx.httpProvider.getBlock('latest');
        const blockPassed = row.valid_until_block === null || head > row.valid_until_block;
        const timePassed = row.valid_until_ts === null || (latestBlock !== null && latestBlock.timestamp > row.valid_until_ts);
        if (blockPassed && timePassed) {
            resolveBuyIntent.run({ id: row.id, state: 'not-landed', reason: 'window-passed' });
            ctx.log.info(
                {
                    op: 'buy.intent.not-landed',
                    intentId: row.id,
                    token: row.token,
                    head,
                    validUntilBlock: row.valid_until_block,
                    validUntilTs: row.valid_until_ts,
                },
                'Buy intent resolved not-landed: every recorded window passed with no receipt and the nonce unused',
            );
            return { kind: 'resolved', state: 'not-landed' };
        }
        ctx.log.warn(
            {
                op: 'buy.intent.may-still-land',
                intentId: row.id,
                token: row.token,
                head,
                validUntilBlock: row.valid_until_block,
                validUntilTs: row.valid_until_ts,
            },
            'A recorded buy could still land: left open and re-checked each block',
        );
        alertOnce(
            ctx,
            row.id,
            'may-still-land',
            `*[BUY MAY STILL LAND]* \`${row.token}\` on ${ctx.chain.name}: a buy signed before the restart could still land (its window ends at ${row.valid_until_block !== null ? `block ${row.valid_until_block}` : `time ${String(row.valid_until_ts)}`}); the bot re-checks each block and tracks it if it lands.`,
        );
        return { kind: 'open', why: 'window open' };
    } catch (err) {
        ctx.log.warn(
            { err, op: 'buy.intent.inconclusive', intentId: row.id, token: row.token },
            'Buy intent re-check inconclusive (a chain read failed): left open, re-checked at the next block',
        );
        return { kind: 'open', why: 'inconclusive' };
    }
}

/**
 * The boot pass (D-12): every unresolved intent decided once from chain truth, before the exit and
 * anti-rug resumes; the ones left open are re-checked by startBuyIntentWatchers. A failure of one
 * intent never stops the others.
 */
export async function reconcileBuyIntents(contexts: ChainContext[]): Promise<void> {
    const rows = selectUnresolvedIntents.all();
    if (rows.length === 0) {
        reconcileClosedBeforeRowIntents(contexts);
        return;
    }
    log.info({ op: 'buy.intent.reconcile', count: rows.length }, 'Reconciling unresolved buy intents against the chain before the resume');
    for (const row of rows) {
        const ctx = contexts.find((c) => c.chain.name === row.chain);
        if (!ctx) {
            log.warn(
                { op: 'buy.intent.no-chain', intentId: row.id, chain: row.chain, token: row.token },
                'An unresolved buy intent names a chain that is not enabled: left open',
            );
            continue;
        }
        const d = await decideIntent(ctx, row, false);
        if (d.kind === 'open' || d.kind === 'held' || d.kind === 'intent') intentsToWatch.push({ ctx, id: row.id });
    }
    reconcileClosedBeforeRowIntents(contexts);
}

/** Re-check every intent the boot pass left open, once per chain block time, until it is resolved. */
export function startBuyIntentWatchers(): void {
    for (const { ctx, id } of intentsToWatch.splice(0)) watchIntent(ctx, id);
}

function watchIntent(ctx: ChainContext, id: number): void {
    if (watchedIntents.has(id)) return;
    watchedIntents.add(id);
    const tick = (): void => {
        const t = setTimeout(() => {
            void (async () => {
                if (isShuttingDown()) return void watchedIntents.delete(id);
                const row = getBuyIntent.get(id);
                if (!row || !(UNRESOLVED_INTENT_STATES as readonly string[]).includes(row.state)) return void watchedIntents.delete(id);
                const d = await decideIntent(ctx, row, true);
                if (d.kind === 'resolved' || d.kind === 'recovered') return void watchedIntents.delete(id);
                tick();
            })().catch((err: unknown) => {
                escalate(ctx, 'buy.intent.watch-failed', err, `BUY INTENT RE-CHECK FAILED for intent ${id}: retried at the next block`, { intentId: id });
                tick();
            });
        }, ctx.chain.blockTimeMs ?? 12_000);
        if (t.unref) t.unref();
    };
    tick();
}

// ---------------------------------------------------------------------------
// The outcome of a buy after any error once it was signed (Phase 24 plan 24-10 Task 4, AUD-BUY-002,
// OD-27, OD-6, D-12; review L243@0b6e6a0; plan check rounds 1-3)
//
// One routine decides from chain truth (decideIntent: every recorded hash's receipt, the wallet nonce,
// balanceOf), never "a clean zero-spend failure" by assumption:
//   - landed, its trades row written: the row is kept (never 'failed') and the position armed, the
//     arming retried each block until it holds (ensureArmedWithRetry); one alert names the error.
//   - landed, no trades row: the row is written from chain truth (recordLandedIntent), retried once at
//     once. When the trades table still refuses it (a persistent SQLite fault), the position is armed
//     under its intent identity (armUnderIntent): the exit monitor keeps its state in memory, anti-rug
//     judges it against an LP baseline read from the chain and held in memory (lp_baseline references
//     trades(id)); the intent stays unresolved, so it keeps counting as an open buy, and its watcher
//     retries the trades insert each block. When the insert succeeds, the row, its exit_state seed
//     (from the in-memory monitor state) and its LP baseline (its original snapshot_block kept) are
//     written in one transaction and the monitor and the anti-rug registration are rebound to the
//     trade id in the same synchronous step (rebindIntentPosition). A restart while the fault holds
//     recovers it the same way at boot (reconcileBuyIntents).
//   - a position that closes while armed under its intent identity (its sell landed; its sell row is
//     refused too) resolves its intent 'landed' with reason 'closed-before-row: <sell hash>' in the
//     close's own synchronous step (onIntentPositionClosed), so it stops counting and no retry or
//     boot reconciliation can write a 'pending' row for it; a contained writer then writes its closed
//     records once per block until the trades table accepts them (one transaction: the buy row
//     'sold', its buy gas and position units, its sell rows linked by buy_trade_id, the intent's
//     trade_id). At boot an intent left that way is written from chain truth (its buy receipt and the
//     sell receipts its reason names) by the same writer (reconcileClosedBeforeRowIntents).
//   - not landed with every recorded window passed and the nonce unused: a fail-clean, truthfully.
//   - could still land, or unknown: left open and re-checked each block (watchIntent); while a
//     signed buy's window is open its nonce lock is kept (holdWhileBuyCanLand).
// ---------------------------------------------------------------------------

/** What chain truth says landed for an intent: the receipt's hash (or, held, the latest recorded hash). */
interface LandedTruth {
    hash: string;
    block: number | null;
    /** true: the nonce is used and the token held, but no receipt is visible yet (held-receipt-pending). */
    held: boolean;
    /** The token units the receipt's Transfer logs paid the wallet, when known. */
    received: bigint | null;
    /** The wallet's balance, when the caller read it. */
    balance: bigint | null;
}

/** A position armed under its intent identity (no trades row yet). */
interface IntentArmed {
    ctx: ChainContext;
    dex: DexConfig;
    baseline: LpBaselineReading | null;
    buyHash: string;
    buyBlock: number | null;
    originalTokenAmount: bigint;
}

const intentArmed = new Map<number, IntentArmed>();
/** Closed-before-row intents whose closed-record writer is running (one per intent). */
const closedWriters = new Set<number>();

function errText(err: unknown): string {
    return (err instanceof Error ? err.message : String(err)).slice(0, 300);
}

/** The most characters of an error message an alert carries (plan 24-31, AUD-DB-042). */
const ALERT_ERROR_TEXT_MAX = 300;

/**
 * Error text for an alert. Plan 24-25 Task 4 (AUD-DB-027, CR-02): escaped for the alert's legacy
 * Markdown (escapeTelegramMarkdown), so a raw ethers message (`code=CALL_EXCEPTION`) never opens an
 * entity; the notifier also resends a refused alert as plain text.
 * Plan 24-31 Task 10 (AUD-DB-042, CR-20; D-01, D-63, D-50): redacted first (redactText: every URL's
 * path, query and userinfo masked, every configured secret value removed), then bounded to
 * ALERT_ERROR_TEXT_MAX characters, then escaped. An ethers SERVER_ERROR's message carries the RPC URL
 * with its key and the whole response body; before, the escalation and BOT STOPPED alerts sent it
 * whole, over Telegram's 4096-character limit (lost) and with the key (to Telegram and every dashboard
 * session). Every alert that embeds an error message's text goes through here.
 */
function alertErrorText(err: unknown): string {
    return escapeTelegramMarkdown(redactText(err instanceof Error ? err.message : String(err)).slice(0, ALERT_ERROR_TEXT_MAX));
}

function intentFeeTier(row: BuyIntentRow): number | null {
    return row.pool_type === 'v3' ? row.fee_tier : null;
}

/**
 * Record a landed intent from chain truth (D-12): the trades row and the intent link (or the
 * held-receipt-pending hold) in one transaction, retried once at once; a position already armed under
 * its intent identity is rebound in the same step. Returns the decision; never throws for a refused
 * write (it arms under the intent identity instead).
 */
async function recordLandedIntent(ctx: ChainContext, row: BuyIntentRow, landed: LandedTruth, live: boolean): Promise<IntentDecision> {
    const tradeRow = recoveredTradeRow(ctx, row, landed.hash, landed.block);
    const write = (also?: (tradeId: number) => void): number =>
        landed.held ? insertTradeAndHoldIntent(row.id, tradeRow, also) : insertTradeAndLinkIntent(row.id, tradeRow, also);
    const armed = intentArmed.get(row.id);
    if (armed) {
        // The per-block retry of a position armed under its intent identity.
        let tradeId: number;
        try {
            tradeId = write((id) => seedReboundPosition(row.id, id, armed));
        } catch (err) {
            ctx.log.warn(
                { err, op: 'buy.intent.trades-retry-failed', intentId: row.id, token: row.token },
                'The trades row of a position armed under its buy intent still cannot be written; retried at the next block',
            );
            return { kind: 'intent' };
        }
        rebindIntentPosition(ctx, row, tradeId, armed, landed.held);
        return landed.held ? { kind: 'held', tradeId } : { kind: 'recovered', tradeId };
    }
    // Plan 24-10 Task 5 (AUD-ANTIRUG-027, OD-27, D-12, D-66): the LP baseline is read before the trades
    // row and stored in the same transaction, so a kill right after this write cannot leave the
    // recovered position without its anti-rug baseline. A failed read writes the row without it; the
    // arming below takes the snapshot once more and alerts if that fails too.
    const dex = intentDex(ctx, row);
    let baseline: LpBaselineReading | null = null;
    if (dex && row.pair_or_pool) {
        try {
            baseline = await readLpBaseline(ctx, dex, row.pair_or_pool, intentFeeTier(row));
        } catch (err) {
            ctx.log.warn(
                { err, op: 'antirug.baseline-read-failed', intentId: row.id, pair: row.pair_or_pool },
                'The LP baseline of a recovered buy could not be read before its trades row was written; the arming takes the snapshot once more',
            );
        }
    }
    const readBaseline = baseline;
    const storeBaseline = readBaseline ? (id: number): void => persistLpBaseline(id, readBaseline) : undefined;
    let tradeId: number | null = null;
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 2 && tradeId === null; attempt++) {
        try {
            tradeId = write(storeBaseline);
        } catch (err) {
            lastErr = err;
            ctx.log.error(
                { err, op: 'buy.intent.trades-write-failed', intentId: row.id, token: row.token, hash: landed.hash, attempt },
                'The trades row of a landed buy could not be written',
            );
        }
    }
    if (tradeId === null) {
        const now = getBuyIntent.get(row.id);
        if (!now || !(UNRESOLVED_INTENT_STATES as readonly string[]).includes(now.state)) return { kind: 'resolved', state: 'landed' };
        await armUnderIntent(ctx, row, landed, lastErr);
        return { kind: 'intent' };
    }
    if (landed.held) {
        ctx.log.warn(
            {
                op: 'buy.intent.held-receipt-pending',
                intentId: row.id,
                tradeId,
                token: row.token,
                balance: landed.balance?.toString() ?? null,
                hash: landed.hash,
                unconfirmed: true,
            },
            'The buy nonce is consumed and the token is held, but no receipt is visible yet: tracked and armed from chain truth; the intent stays open until a receipt confirms it',
        );
        alertOnce(
            ctx,
            row.id,
            'recovered',
            `*[BUY RECOVERED]* \`${row.token}\` on ${ctx.chain.name}: the wallet holds ${landed.balance?.toString() ?? 'some'} of the token from a buy whose receipt is not visible yet (last hash ${landed.hash}, unconfirmed); tracked (trade ${tradeId}) and armed, re-checked each block.`,
        );
    } else {
        ctx.log.warn(
            {
                op: 'buy.intent.recovered',
                intentId: row.id,
                tradeId,
                token: row.token,
                hash: landed.hash,
                block: landed.block,
                received: landed.received?.toString() ?? null,
            },
            'A buy that landed with no trades row was recovered from chain truth: trades row written, position armed',
        );
        alertOnce(
            ctx,
            row.id,
            'recovered',
            `*[BUY RECOVERED]* \`${row.token}\` on ${ctx.chain.name}: the buy ${landed.hash} landed in block ${String(landed.block)} while no trades row existed; recorded from chain truth (trade ${tradeId}) and armed.`,
        );
    }
    if (live) await ensureArmedWithRetry(ctx, row, tradeId, landed.held ? null : landed.hash);
    else {
        if (!readBaseline) await snapshotRecoveredBaseline(ctx, row, tradeId);
        if (!landed.held) await recordBuyGas(ctx, tradeId, landed.hash);
    }
    return landed.held ? { kind: 'held', tradeId } : { kind: 'recovered', tradeId };
}

/**
 * Arm a landed position under its intent identity (D-12, review L243@0b6e6a0): its trades row cannot
 * be written, so the exit monitor runs with its state in memory and anti-rug judges it against a
 * baseline read from the chain now and held in memory. One alert names the write error and says the
 * position is monitored in memory. The intent stays unresolved (it keeps counting as an open buy, and
 * its watcher retries the trades insert each block). A failed chain read throws (the caller's re-check
 * is then inconclusive and runs again at the next block).
 */
async function armUnderIntent(ctx: ChainContext, row: BuyIntentRow, landed: LandedTruth, cause: unknown): Promise<void> {
    const ref = intentRef(row.id);
    const dex = intentDex(ctx, row);
    if (!dex) {
        escalate(
            ctx,
            'buy.intent.arm-failed',
            new Error(`no configured DEX ${String(row.dex_name)}`),
            `LANDED BUY NOT ARMED for ${row.token} (buy intent ${row.id}): its trades row cannot be written and its DEX is unknown; check the wallet by hand`,
            { intentId: row.id },
        );
        return;
    }
    const balance: bigint = landed.balance ?? (await new Contract(row.token, ERC20_ABI, ctx.httpProvider).balanceOf(ctx.wallet.address));
    // Plan 24-25 Task 4 (AUD-BUY-049, WR-04): an intent with no pool recorded is still armed (the exit
    // monitor needs none); anti-rug reads the pool from the factory, and a failed read is handled as a
    // failed baseline read (alerted once; the position has no anti-rug).
    let pool: string | null = row.pair_or_pool;
    let baseline: LpBaselineReading | null = null;
    try {
        pool ??= await factoryPool(ctx, dex, row.token, intentFeeTier(row));
        baseline = await readLpBaseline(ctx, dex, pool, intentFeeTier(row));
    } catch (err) {
        ctx.log.error(
            { err, op: 'antirug.baseline-snapshot-failed', intentId: row.id, pair: row.pair_or_pool },
            'Anti-rug baseline read failed for a position armed under its buy intent; position UNMONITORED by anti-rug',
        );
        alertOnce(
            ctx,
            row.id,
            'antirug-not-armed',
            `*[ANTI-RUG NOT ARMED]* ${ctx.chain.name} — token ${row.token.toLowerCase()} (buy intent ${row.id}, no trade row yet) has NO anti-rug protection: its LP baseline could not be read (${errText(err)}). The exit monitor still runs; check the position.`,
        );
    }
    const armed: IntentArmed = { ctx, dex, baseline, buyHash: landed.hash, buyBlock: landed.block, originalTokenAmount: balance };
    intentArmed.set(row.id, armed);
    registerIntentPosition(row.id, (sells) => onIntentPositionClosed(ctx, row.id, sells));
    const reason = errText(cause);
    ctx.log.error(
        { op: 'buy.intent.armed-in-memory', intentId: row.id, token: row.token, hash: landed.hash, position: positionKey(ref), reason },
        'A landed buy whose trades row cannot be written: armed under its buy intent (exit monitor and anti-rug in memory); the trades row is retried each block',
    );
    alertOnce(
        ctx,
        row.id,
        'bookkeeping',
        `*[BUY LANDED — RECORD NOT WRITTEN]* \`${row.token}\` on ${ctx.chain.name}: the buy ${landed.hash} landed, but its trades row could not be written (${reason}). The position is monitored in memory under buy intent ${row.id} (exit monitor and anti-rug); the row is retried each block.`,
    );
    await startExitMonitor(ctx, dex, row.token, intentFeeTier(row), ctx.chain.snipeAmount, ref, balance);
    if (baseline && pool) await registerAntiRugPosition(ctx, dex, row.token, pool, ref, intentFeeTier(row), baseline);
}

/** Inside the trades-insert transaction of a rebind: the exit_state seed and the LP baseline for the new id. */
function seedReboundPosition(intentId: number, tradeId: number, armed: IntentArmed): void {
    const state = liveExitState(intentRef(intentId));
    if (state) upsertExitState.run(serializeExitState({ ...state, ref: undefined, tradeId }));
    if (armed.baseline) persistLpBaseline(tradeId, armed.baseline);
}

/** Right after that transaction, in the same synchronous step: the monitor and anti-rug move to the trade id. */
function rebindIntentPosition(ctx: ChainContext, row: BuyIntentRow, tradeId: number, armed: IntentArmed, held: boolean): void {
    const from = intentRef(row.id);
    const monitor = rebindExitPosition(ctx.chain.name, from, tradeId);
    const antiRug = rebindAntiRugPosition(ctx.chain.name, from, tradeRef(tradeId));
    intentArmed.delete(row.id);
    ctx.log.warn(
        { op: 'buy.intent.rebound', intentId: row.id, tradeId, token: row.token, monitor, antiRug, held },
        'The trades row of a position armed under its buy intent is written: exit_state seeded, LP baseline stored, monitor and anti-rug rebound to the trade row',
    );
    alertOnce(
        ctx,
        row.id,
        'rebound',
        `*[BUY RECORDED]* \`${row.token}\` on ${ctx.chain.name}: the trades row of the buy monitored in memory is now written (trade ${tradeId}); exit monitor and anti-rug continue on it.`,
    );
    if (!held) void recordBuyGas(ctx, tradeId, armed.buyHash);
}

/**
 * Arm a landed position that has its trades row (idempotent: an exit monitor or anti-rug registration
 * already in place is kept), retried once per block until it holds; it stops once the row is no longer
 * an open buy or a shutdown began. Records the buy gas once armed. Contained: never throws (D-01).
 */
function ensureArmedWithRetry(ctx: ChainContext, row: BuyIntentRow, tradeId: number, buyHash: string | null): Promise<void> {
    const ref = tradeRef(tradeId);
    const attempt = async (): Promise<void> => {
        const trade = getTradeById.get(tradeId) as { status: string; action: string } | undefined;
        if (!trade || trade.action !== 'buy' || trade.status !== 'pending') return;
        const dex = intentDex(ctx, row);
        if (!dex) {
            escalate(
                ctx,
                'buy.intent.arm-failed',
                new Error(`no configured DEX ${String(row.dex_name)}`),
                `LANDED BUY NOT ARMED for ${row.token} (trade ${tradeId})`,
                { intentId: row.id, tradeId },
            );
            return;
        }
        // Plan 24-25 Task 4 (AUD-BUY-049, WR-04): the exit monitor needs no pool, so it starts whenever the
        // DEX is known (was: nothing armed, and no retry, when the intent recorded no pool, as a deliberate
        // buy whose pair read failed leaves it). Anti-rug resolves the pool from the factory when the intent
        // has none (poolForTrade); a failed resolve alerts once and is retried each block like any arming step.
        if (!hasExitMonitorTimer(ctx.chain.name, row.token, positionKey(ref))) {
            const balance: bigint = await new Contract(row.token, ERC20_ABI, ctx.httpProvider).balanceOf(ctx.wallet.address);
            await startExitMonitor(ctx, dex, row.token, intentFeeTier(row), ctx.chain.snipeAmount, ref, balance);
        }
        if (!getRegisteredPositions(ctx.chain.name).some((p) => positionKey(p.ref) === positionKey(ref))) {
            let pool: string;
            try {
                pool = row.pair_or_pool ?? (await poolForTrade(ctx, dex, tradeId, row.token, intentFeeTier(row)));
            } catch (err) {
                alertOnce(
                    ctx,
                    row.id,
                    'antirug-no-pool',
                    `*[ANTI-RUG NOT ARMED]* ${ctx.chain.name} — token ${row.token.toLowerCase()} (trade ${tradeId}) has NO anti-rug protection yet: its pool was not recorded and the factory read failed (${alertErrorText(err)}). The exit monitor runs; the pool is retried each block.`,
                );
                throw err;
            }
            if (!getLpBaseline.get(tradeId)) await snapshotLpBaseline(ctx, dex, tradeId, pool, intentFeeTier(row));
            await registerAntiRugPosition(ctx, dex, row.token, pool, ref, intentFeeTier(row));
        }
        if (buyHash) await recordBuyGas(ctx, tradeId, buyHash);
        ctx.log.info({ op: 'buy.outcome.armed', intentId: row.id, tradeId, token: row.token }, 'The landed buy is armed (exit monitor and anti-rug)');
    };
    const run = (): Promise<void> =>
        attempt().catch((err: unknown) => {
            ctx.log.warn(
                { err, op: 'buy.outcome.arm-retry', intentId: row.id, tradeId, token: row.token },
                'Arming the landed buy failed; retried at the next block',
            );
            if (isShuttingDown()) return;
            const t = setTimeout(() => void run(), ctx.chain.blockTimeMs ?? 12_000);
            if (t.unref) t.unref();
        });
    // The returned promise settles once the first attempt did (armed, or its retry scheduled).
    return run();
}

/**
 * The close hook of a position armed under its intent identity (exitEngine teardownIntentClose), in the
 * close's synchronous step: the intent is resolved 'landed' with reason closed-before-row naming its
 * sells, so it stops counting as an open buy and nothing writes a pending row for it (the watcher stops,
 * and insertTradeAndLinkIntent refuses a resolved intent); then the closed-record writer starts.
 */
function onIntentPositionClosed(ctx: ChainContext, intentId: number, sells: IntentSellRecord[]): void {
    const armed = intentArmed.get(intentId);
    intentArmed.delete(intentId);
    const full = sells.filter((x) => x.row.action === 'sell' && x.row.txHash).map((x) => x.row.txHash as string);
    const partials = sells.filter((x) => x.row.action === 'partial_sell' && x.row.txHash).map((x) => x.row.txHash as string);
    const reason = `closed-before-row: ${full[full.length - 1] ?? 'no-sell'}${partials.length ? ` partials=${partials.join(',')}` : ''}`;
    resolveBuyIntent.run({ id: intentId, state: 'landed', reason });
    const row = getBuyIntent.get(intentId);
    ctx.log.warn(
        { op: 'buy.intent.closed-before-row', intentId, token: row?.token, reason, sells: sells.length },
        'A position monitored under its buy intent closed before its trades row was written: intent resolved; its closed records are written once the trades table accepts them',
    );
    if (!row || !armed) {
        escalate(
            ctx,
            'buy.intent.closed-records-unknown',
            new Error(`intent ${intentId} has no arming record`),
            `CLOSED POSITION RECORDS NOT WRITTEN for buy intent ${intentId}: check its trades by hand`,
            { intentId },
        );
        return;
    }
    startClosedRecordWriter(ctx, row, async () => {
        const gas = await readBuyGas(ctx, armed.buyHash);
        return {
            buyRow: closedBuyRow(ctx, row, armed.buyHash, armed.buyBlock),
            buyGasWei: gas,
            units: armed.originalTokenAmount.toString(),
            sells: sells.map((x) => ({ row: x.row, rowId: x.rowId })),
        };
    });
}

/** A closed-before-row position's buy row (written 'sold' by the writer). */
function closedBuyRow(ctx: ChainContext, row: BuyIntentRow, hash: string, block: number | null): InsertTradeParams {
    return { ...recoveredTradeRow(ctx, row, hash, block), status: 'sold' };
}

/** gasUsed x effectiveGasPrice of a receipt, or null when it cannot be read. */
async function readBuyGas(ctx: ChainContext, hash: string): Promise<string | null> {
    try {
        const r = await ctx.httpProvider.getTransactionReceipt(hash);
        return r ? (r.gasUsed * r.gasPrice).toString() : null;
    } catch {
        return null;
    }
}

interface ClosedRecords {
    buyRow: InsertTradeParams;
    buyGasWei: string | null;
    units: string;
    sells: ClosedSellRecord[];
}

/**
 * Write a closed-before-row position's records (writeClosedBeforeRowRecords, one transaction), at once
 * and then once per block until the trades table accepts them; it stops once the intent has its
 * trade_id or a shutdown began. A failure is logged, and alerted once. Contained (D-01).
 */
function startClosedRecordWriter(ctx: ChainContext, row: BuyIntentRow, source: () => Promise<ClosedRecords>): void {
    if (closedWriters.has(row.id)) return;
    closedWriters.add(row.id);
    const tick = (): void => {
        void (async () => {
            const now = getBuyIntent.get(row.id);
            if (!now || now.trade_id !== null || isShuttingDown()) return void closedWriters.delete(row.id);
            const rec = await source();
            const tradeId = writeClosedBeforeRowRecords(row.id, rec.buyRow, rec.buyGasWei, rec.units, rec.sells);
            closedWriters.delete(row.id);
            ctx.log.warn(
                { op: 'buy.intent.closed-records-written', intentId: row.id, tradeId, token: row.token, sells: rec.sells.length },
                'The closed records of a position that closed before its trades row was written are written (buy row sold, sell rows linked)',
            );
            alertOnce(
                ctx,
                row.id,
                'closed-written',
                `*[CLOSED POSITION RECORDED]* \`${row.token}\` on ${ctx.chain.name}: the position that closed while its trades could not be written is now recorded (trade ${tradeId}, sold, ${rec.sells.length} sell row(s)).`,
            );
        })().catch((err: unknown) => {
            ctx.log.warn(
                { err, op: 'buy.intent.closed-records-retry', intentId: row.id, token: row.token },
                'The closed records of a closed-before-row position could not be written; retried at the next block',
            );
            alertOnce(
                ctx,
                row.id,
                'closed-write-failed',
                `*[CLOSED POSITION NOT RECORDED YET]* \`${row.token}\` on ${ctx.chain.name}: the position closed, but its trades rows cannot be written yet (${errText(err)}); retried each block.`,
            );
            if (isShuttingDown()) return void closedWriters.delete(row.id);
            const t = setTimeout(tick, ctx.chain.blockTimeMs ?? 12_000);
            if (t.unref) t.unref();
        });
    };
    tick();
}

/** Token units the wallet sent in a receipt (its Transfer logs from the wallet), or null. */
function sentInReceipt(receipt: ethers.TransactionReceipt, token: string, wallet: string): bigint | null {
    let sum = 0n;
    let seen = false;
    for (const l of receipt.logs) {
        if (l.address.toLowerCase() !== token.toLowerCase() || l.topics.length < 3 || l.topics[0] !== ERC20_TRANSFER_TOPIC) continue;
        if (ethers.getAddress(ethers.dataSlice(l.topics[1], 12)).toLowerCase() !== wallet.toLowerCase()) continue;
        sum += BigInt(l.data);
        seen = true;
    }
    return seen ? sum : null;
}

/**
 * Boot (D-12, plan check round 3): every closed-before-row intent with no trade_id gets its closed
 * records written from chain truth: the buy receipt among its recorded hashes and the sell receipts its
 * reason names (the last named sell a full sell, the partials partial sells). Never a pending row.
 */
function reconcileClosedBeforeRowIntents(contexts: ChainContext[]): void {
    for (const row of selectClosedBeforeRowIntents.all()) {
        const ctx = contexts.find((c) => c.chain.name === row.chain);
        if (!ctx) {
            log.warn(
                { op: 'buy.intent.no-chain', intentId: row.id, chain: row.chain, token: row.token },
                'A closed-before-row buy intent names a chain that is not enabled: left as it is',
            );
            continue;
        }
        log.warn(
            { op: 'buy.intent.closed-before-row.boot', intentId: row.id, token: row.token, reason: row.resolution_reason },
            'A position closed before its trades row was written: writing its closed records from chain truth',
        );
        startClosedRecordWriter(ctx, row, () => closedRecordsFromChain(ctx, row));
    }
}

async function closedRecordsFromChain(ctx: ChainContext, row: BuyIntentRow): Promise<ClosedRecords> {
    const wallet = ctx.wallet.address.toLowerCase();
    let buy: { hash: string; receipt: ethers.TransactionReceipt } | null = null;
    for (const h of ownIntentHashes(row)) {
        const r = await ctx.httpProvider.getTransactionReceipt(h.hash);
        if (r && r.status === 1) {
            buy = { hash: h.hash, receipt: r };
            break;
        }
    }
    if (!buy) throw new Error(`closed-before-row intent ${row.id}: no landed buy receipt among its recorded hashes`);
    const units = receivedInReceipt(buy.receipt, row.token, wallet) ?? 0n;
    const m = /^closed-before-row: (\S+)(?: partials=(\S+))?/.exec(row.resolution_reason ?? '');
    const fullHash = m && m[1] !== 'no-sell' ? m[1] : null;
    const partialHashes = m?.[2] ? m[2].split(',') : [];
    const sells: ClosedSellRecord[] = [];
    for (const [hash, action] of [...partialHashes.map((h) => [h, 'partial_sell'] as const), ...(fullHash ? [[fullHash, 'sell'] as const] : [])]) {
        const r = await ctx.httpProvider.getTransactionReceipt(hash);
        if (!r) throw new Error(`closed-before-row intent ${row.id}: no receipt for its sell ${hash} yet`);
        const decoded = await decodeReceipt(hash, ctx.httpProvider, ctx.chain.wethAddress, ctx.wallet.address);
        sells.push({
            rowId: null,
            row: {
                token: row.token.toLowerCase(),
                chain: ctx.chain.name,
                action,
                txHash: hash,
                block: decoded.blockNumber,
                timestamp: Math.floor(Date.now() / 1000),
                amountIn: (sentInReceipt(r, row.token, wallet) ?? 0n).toString(),
                amountOut: decoded.amountOut,
                gasCost: decoded.gasCost,
                priceAtAction: null,
                status: 'sold',
                poolType: row.pool_type ?? 'v2',
                feeTier: row.fee_tier,
                dexName: row.dex_name,
            },
        });
    }
    return {
        buyRow: closedBuyRow(ctx, row, buy.hash, buy.receipt.blockNumber),
        buyGasWei: (buy.receipt.gasUsed * buy.receipt.gasPrice).toString(),
        units: units.toString(),
        sells,
    };
}

/**
 * Inside the nonce lock, after a signed buy threw (submitBuyTx): wait while a recorded window is still
 * open, the nonce unused and no receipt visible, checking once per block. Bounded by the window itself
 * (and a 10-minute backstop); returns at once on any chain-read failure (the handler's outcome routine
 * then re-checks each block without the lock).
 */
async function holdWhileBuyCanLand(ctx: ChainContext, row: BuyIntentRow, err: unknown): Promise<void> {
    if (row.nonce === null) return;
    const backstop = Date.now() + 10 * 60_000;
    let logged = false;
    for (;;) {
        try {
            const hashes = ownIntentHashes(row);
            for (const h of hashes) if (await ctx.httpProvider.getTransactionReceipt(h.hash)) return;
            if ((await ctx.httpProvider.getTransactionCount(ctx.wallet.address, 'latest')) > row.nonce) return;
            const head = await ctx.httpProvider.getBlockNumber();
            const latest = await ctx.httpProvider.getBlock('latest');
            const blockPassed = row.valid_until_block === null || head > row.valid_until_block;
            const timePassed = row.valid_until_ts === null || (latest !== null && latest.timestamp > row.valid_until_ts);
            if ((blockPassed && timePassed) || Date.now() >= backstop || isShuttingDown()) return;
            if (!logged) {
                logged = true;
                ctx.log.warn(
                    {
                        op: 'buy.outcome.holding-lock',
                        intentId: row.id,
                        token: row.token,
                        head,
                        validUntilBlock: row.valid_until_block,
                        validUntilTs: row.valid_until_ts,
                        reason: errText(err),
                    },
                    'A signed buy threw while it could still land: its nonce lock is kept and the chain re-checked each block until it lands or its window passes',
                );
            }
        } catch {
            return;
        }
        await sleepMs(ctx.chain.blockTimeMs ?? 12_000);
    }
}

/** What a snipe handler's catch hands to the outcome routine. */
interface SnipeErrorContext {
    intent: BuyIntentHandle | null;
    err: unknown;
    poolType: 'v2' | 'v3';
    feeTier: number | null;
    token: string;
    symbol: string;
    /** The trades row the handler wrote, or null when it wrote none. */
    tradeId: number | null;
    /** The hash the strategy returned, or null when it threw. */
    realHash: string | null;
    /** Whether any attempt's send started (BroadcastHandle.sendStarted); false: nothing reached the network. */
    sendStarted: boolean;
}

/**
 * Plan 24-25 Task 4 (AUD-BUY-057, IN-08): the attempts a buy's escalation signed, read from its buy
 * intent's recorded hashes (each attempt records its hash before anything is sent; a nonce taken over
 * by an anti-rug transaction is not an attempt). 0 with no intent row, or when the row cannot be read.
 */
function signedAttempts(intent: BuyIntentHandle | null): number {
    if (!intent || intent.id === null) return 0;
    try {
        const row = getBuyIntent.get(intent.id);
        return row ? ownIntentHashes(row).length : 0;
    } catch {
        return 0;
    }
}

/**
 * The snipe handlers' outcome routine (AUD-BUY-002, D-12): see the section header. Contained: a
 * failure inside it is escalated, never thrown into the listener.
 */
async function settleSnipeAfterError(ctx: ChainContext, o: SnipeErrorContext): Promise<void> {
    const failText = o.poolType === 'v3' ? `*V3 TX failed* for \`${o.symbol}\`` : `*TX failed* for \`${o.symbol}\``;
    const zeroSpend = async (): Promise<void> => {
        // AUD-TX-003 (OD-17, D-02): a snipe that yielded the wallet to an anti-rug exit is reported as
        // such (it is not a fail-clean of private inclusion) and is not retried.
        if (isBuyPreempted(o.err)) {
            await reportBuyPreempted(ctx, o.token, 'snipe', o.err);
            return;
        }
        emitSnipeFailClean(ctx, o.token, o.poolType, o.feeTier, o.err, signedAttempts(o.intent));
        await sendCtxAlert(ctx, failText);
    };
    // Plan 24-10 Task 6 (AUD-BUY-004, OD-28, D-13): refused inside the nonce lock because the chain
    // already holds the token (its trades row, or an unresolved intent): a skip, nothing was written or
    // signed, not a failure.
    // Plan 24-18 Task 2 (AUD-BUY-011, D-46): or because the chain was stopped, or the bot paused, while
    // the buy waited for the wallet lock.
    // Plan 24-25 Task 2 (AUD-BUY-047, WR-02; AUD-BUY-045, CR-04): the same refusals end a later escalation
    // attempt's build, after an earlier attempt was signed and sent. Only a refusal that signed nothing is
    // a skip; one with a signed attempt goes on below, so that attempt is decided from chain truth (a
    // broadcast transaction is never abandoned).
    if (o.err instanceof BuySkipError) {
        const skipRow = o.intent?.id != null ? getBuyIntent.get(o.intent.id) : undefined;
        const signedBefore = skipRow !== undefined && parseIntentHashes(skipRow).length > 0;
        const why = signedBefore
            ? 'No further buy attempt signed (the chain was stopped, the bot paused or a shutdown began); the attempt already signed is decided from chain truth'
            : o.err.op === 'buy.skip.chain-stopped-at-sign'
              ? 'Buy dropped inside the wallet lock: the chain was stopped from the dashboard while it waited'
              : o.err.op === 'buy.skip.paused-at-sign'
                ? 'Buy dropped inside the wallet lock: the bot was paused while it waited'
                : o.err.op === 'buy.skip.shutting-down'
                  ? 'Buy dropped inside the wallet lock: a shutdown began while it waited'
                  : 'Buy skipped inside the wallet lock: the token is already held on this chain';
        ctx.log.info({ op: o.err.op, token: o.token, chain: ctx.chain.name, intentId: o.err.intentId, signedBefore, reason: o.err.message }, why);
        if (!signedBefore) return;
    }
    // AUD-TX-027 (OD-72, D-18): skipped before signing because its gas estimate exceeds the chain
    // maxGasLimit; capBuyGasLimit already logged buy.skip.gas-above-max and alerted. Not a failure.
    if (o.err instanceof BuyGasAboveMaxError) return;
    try {
        const row = o.intent?.id != null ? getBuyIntent.get(o.intent.id) : undefined;
        // Nothing was signed (no intent, or one resolved refused-before-sign): zero spend, truthfully.
        if (!row || row.state === 'claimed' || (row.state === 'not-landed' && parseIntentHashes(row).length === 0)) {
            await zeroSpend();
            return;
        }
        const reason = errText(o.err);
        if (row.state === 'signed' && !o.sendStarted && o.tradeId === null) {
            // Signed but never sent (the strategy failed before its first send, e.g. a simulation that
            // reverted or timed out): the signed bytes never left this process, so nothing can land.
            resolveBuyIntent.run({ id: row.id, state: 'not-landed', reason: `never-sent: ${reason}` });
            await zeroSpend();
            return;
        }
        // The log lines carry the whole error (the fail-clean line did); the alerts carry its first 300 characters.
        const fullReason = o.err instanceof Error ? o.err.message : String(o.err);
        if (o.tradeId !== null) {
            // Landed and recorded: a bookkeeping step after the row failed. The row stays open (never
            // 'failed') and the position is armed, retried each block until it holds.
            ctx.log.error(
                { op: 'buy.outcome.bookkeeping-error', intentId: row.id, tradeId: o.tradeId, token: o.token, reason: fullReason },
                'The buy landed and is recorded; a bookkeeping step after it failed: the position is kept open and armed',
            );
            alertOnce(
                ctx,
                row.id,
                'bookkeeping',
                `*[BUY LANDED — BOOKKEEPING ERROR]* \`${o.token}\` on ${ctx.chain.name}: the buy landed (trade ${o.tradeId}); bookkeeping error: ${reason}. The position is kept open and armed (retried each block until armed).`,
            );
            await ensureArmedWithRetry(ctx, row, o.tradeId, o.realHash);
            return;
        }
        ctx.log.warn(
            { op: 'buy.outcome.deciding', intentId: row.id, token: o.token, reason: fullReason },
            'A signed buy threw: deciding its outcome from chain truth',
        );
        const d = await decideIntent(ctx, row, true);
        if (d.kind === 'resolved') {
            if (d.state === 'not-landed') await zeroSpend();
            return;
        }
        if (d.kind === 'open') {
            watchIntent(ctx, row.id);
            alertOnce(
                ctx,
                row.id,
                'outcome-open',
                `*[BUY OUTCOME PENDING]* \`${o.token}\` on ${ctx.chain.name}: the buy threw (${reason}) after it was signed, and the chain does not show yet whether it landed (${d.why}); it is re-checked each block and tracked if it lands.`,
            );
            return;
        }
        // Landed: recorded and armed, or armed under its intent identity (re-checked each block).
        if (d.kind === 'intent' || d.kind === 'held') watchIntent(ctx, row.id);
        alertOnce(
            ctx,
            row.id,
            'bookkeeping',
            `*[BUY LANDED — BOOKKEEPING ERROR]* \`${o.token}\` on ${ctx.chain.name}: the buy landed; bookkeeping error: ${reason}. It is recorded from chain truth and armed.`,
        );
    } catch (err) {
        escalate(
            ctx,
            'buy.outcome.failed',
            err,
            `BUY OUTCOME NOT DECIDED for ${o.token}: the boot reconciliation of the next start re-checks it from its intent`,
            { token: o.token },
        );
    }
}

// ---------------------------------------------------------------------------
// Resume monitoring for pending trades across all chains
// ---------------------------------------------------------------------------

/**
 * Phase 24 plan 24-06 (D-01, D-ALERTS): escalate a failure of a boot step or of an un-awaited
 * entry point. Logs `{ op, err, ...fields }` at error level with a dotted op and sends one operator
 * alert naming the chain (sendCtxAlert prefixes it) and what stopped. The alert is not awaited
 * (D-33: never await an alert before a money action); a failed send is logged.
 */
function escalate(ctx: ChainContext, op: string, err: unknown, what: string, fields: Record<string, unknown> = {}): void {
    // Plan 24-25 Task 4 (AUD-DB-027, CR-02): the error text is escaped for the alert's legacy Markdown;
    // plan 24-31 (AUD-DB-042, CR-20): redacted and bounded first (alertErrorText).
    const reason = alertErrorText(err);
    ctx.log.error({ ...fields, err, op }, what);
    sendCtxAlert(ctx, `*${what}* -- ${reason} (log op ${op})`).catch((e: unknown) => {
        ctx.log.warn({ err: e, op: `${op}.alert-failed` }, 'The alert for an escalated failure could not be sent');
    });
}

/**
 * Phase 24 plan 24-06 (AUD-BUY-005, OD-6, D-01): contain an un-awaited promise at its own call site.
 * A rejection is escalated (escalate: error log with the dotted op, one alert) and never reaches the
 * process: one failed handler, poller, reconnect loop or timer callback no longer ends the bot and
 * every exit monitor and anti-rug subscription with it. Every un-awaited async entry point in this
 * file goes through here (WS and HTTP listener dispatches, the HTTP poller start, the WebSocket
 * close handlers); the timer callbacks that loop over chains contain each chain's step instead.
 */
function contain(p: Promise<unknown>, ctx: ChainContext, op: string, what: string, fields: Record<string, unknown> = {}): void {
    p.catch((err: unknown) => {
        try {
            escalate(ctx, op, err, what, fields);
        } catch (e) {
            // The logger itself failed: say so where it cannot fail again, and keep the process up.
            process.stderr.write(
                `[${op}] ${what}: ${err instanceof Error ? err.message : String(err)} (escalation failed: ${e instanceof Error ? e.message : String(e)})\n`,
            );
        }
    });
}

/**
 * Re-arm the exit monitor of every pending position after a restart.
 *
 * Phase 24 plan 24-06 (AUD-BUY-038, D-52): returns a promise that settles only when every
 * position's resume step (its balance read, then its exit-monitor start or its zero-balance close)
 * has finished, so startMultiChainBot can await it before the anti-rug resume. A position whose step
 * fails is escalated with its token and chain named (op exit.resume.failed) and never stops the
 * other positions' steps; the promise itself never rejects for a position's failure.
 */
export async function resumeMultiChainMonitoring(contexts: ChainContext[]): Promise<void> {
    // Phase 21.2-11 / STOP-THE-LINE-04-D / S-1: the restart-resume set is the UNION
    // of (a) healthy open buys (status='pending' AND action='buy') and (b) every
    // position whose exit_state row is stamped 'exit_failed_held' — REGARDLESS of
    // its trades.status (the balance-truth catch stamps a still-held failed exit
    // 'failed' for operator visibility, exitEngine.ts:1054). Before this fix the
    // scan filtered 'pending' only, so a catch-path exit_failed_held row was
    // SILENTLY DROPPED on reboot (no exit monitor) — the LADYS-class harm surviving
    // a restart (T-21.2-DROPRUG). getResumeExitMonitorTrades carries an
    // `is_failed_held` discriminator so each resumed failed-held position is logged
    // (D-ALERTS). The balanceOf guard below stays the SOURCE OF TRUTH: a genuinely-
    // closed position (balance ~0) is left closed, never resurrected (T-21.2-RESURRECT).
    const pendingTrades = getResumeExitMonitorTrades.all() as {
        token: string;
        chain: string;
        pool_type: string;
        fee_tier: number | null;
        id: number;
        dex_name: string | null;
        is_failed_held: number;
    }[];

    // One entry per position whose resume step started; awaited together below.
    const steps: Array<{ ctx: ChainContext; token: string; tradeId: number; step: Promise<void> }> = [];

    for (const trade of pendingTrades) {
        const { token, chain: chainName } = trade;
        const ctx = contexts.find((c) => c.chain.name === chainName);
        if (!ctx) {
            log.warn({ token, chain: chainName }, 'No active context for chain, skipping resume');
            continue;
        }

        if (trade.is_failed_held) {
            // D-ALERTS (Phase 21.2-11 / S-1): a failed-still-held position is being
            // re-entered into monitoring across a reboot. This is the crown-jewel
            // restart-resume — surface it on a distinct dotted op so the operator
            // sees that rug-exposed, exit-failed positions survived the restart.
            ctx.log.info(
                { token, poolType: trade.pool_type, tradeId: trade.id, op: 'exit.failed-held.resumed' },
                'Resuming exit monitor for an exit_failed_held position (still-held failed exit re-armed across restart)',
            );
        }

        ctx.log.info({ token, poolType: trade.pool_type, tradeId: trade.id }, 'Resuming exit monitor for pending token');
        const tokenContract = new Contract(token, ERC20_ABI, ctx.wallet);
        const step = tokenContract.balanceOf(ctx.wallet.address).then(async (balance: bigint) => {
            if (balance === 0n && hasUnresolvedExitAttempt({ kind: 'trade', tradeId: trade.id })) {
                // Plan 24-17 Task 10 (AUD-EXIT-017, OD-42, D-36): a sell of this position is still unresolved (its
                // receipt not visible yet): the position is not closed with a zero-proceeds placeholder; the
                // attempt's per-block re-check records the landed sale from chain truth when its receipt appears.
                ctx.log.warn(
                    { token, tradeId: trade.id, op: 'resume.zero-balance.exit-attempt-unresolved' },
                    'Zero balance at resume while a sell of this position is unresolved: its record waits for chain truth',
                );
                return;
            }
            if (balance === 0n) {
                // Phase 24 plan 24-09 Task 6 (AUD-DB-003, OD-64, OD-58, D-23): a landed position the
                // wallet no longer holds (sold or drained outside the bot) is recorded CLOSED, never
                // 'failed' ('failed' means a buy that never landed): in one transaction its buy row is
                // set 'sold' by id and one synthetic sell row (close_kind 'zero-balance', zero
                // proceeds) is written, with or without an exit_state row (closeZeroBalancePosition).
                // Intent (D-21): the bot cannot see the proceeds of a sale made outside it, so the
                // close counts as a realized loss of the position's full cost basis on the day it is
                // recorded, which can pause new buys for the rest of that day (the fail-closed
                // direction: a drained position is a real loss); the alert says why.
                const closed = closeZeroBalancePosition(trade.id);
                ctx.log.warn(
                    {
                        token,
                        tradeId: trade.id,
                        sellRowId: closed.sellRowId,
                        unsoldTokenUnits: closed.unsoldTokenUnits,
                        hadExitState: closed.hadExitState,
                        op: 'resume.closed-zero-balance',
                    },
                    'Zero balance at resume for a held position: recorded closed with zero proceeds (sold or drained outside the bot)',
                );
                await sendCtxAlert(
                    ctx,
                    `\`${token}\` on ${chainName} has zero balance at resume (sold or drained outside the bot); recorded closed with zero proceeds; it counts as a loss of its full cost toward today's daily-loss limit.`,
                );
                return;
            }

            // Plan 24-17 Task 8 (AUD-EXIT-013, OD-44, D-37): the DEX the position was bought on, from its
            // stored dex_name (and its stored fee tier for V3), never the chain's first DEX of the type. A
            // missing or unconfigured DEX is alerted loudly and the position left failed-held for a manual
            // decision; nothing quotes or sells it through another DEX.
            const dex = storedPositionDex(ctx, trade);
            if (!dex) {
                positionDexUnresolved(ctx, { tradeId: trade.id, token, dexName: trade.dex_name, poolType: trade.pool_type, where: 'resume (exit monitor)' });
                return;
            }
            await resumeExitMonitor(ctx, dex, token, dex.dexType === 'v3' ? trade.fee_tier : null, ctx.chain.snipeAmount, tradeRef(trade.id));
        });
        steps.push({ ctx, token, tradeId: trade.id, step });
    }

    const outcomes = await Promise.allSettled(steps.map((s) => s.step));
    outcomes.forEach((outcome, i) => {
        if (outcome.status !== 'rejected') return;
        const { ctx, token, tradeId } = steps[i];
        escalate(
            ctx,
            'exit.resume.failed',
            outcome.reason,
            `EXIT MONITOR NOT RESUMED for ${token} (trade ${tradeId}); the position is held with no exit monitor`,
            {
                token,
                chain: ctx.chain.name,
                tradeId,
            },
        );
    });
}

// ---------------------------------------------------------------------------
// Phase 19 / Plan 19-05 — resume anti-rug monitoring across all chains
// ---------------------------------------------------------------------------

/**
 * Restart-time anti-rug resume. For every enabled chain:
 *   1. verifyAllowlistAtStartup — D-LIST-VERIFY getCode() check on every
 *      hardcoded + env-overlay allowlist address. process.exit(1) inside
 *      verify on any EOA; if we reach the catch the call itself failed
 *      (e.g. RPC unavailable) — log + continue (chain runs UNMONITORED).
 *   2. SELECT t.id, t.token, t.chain, t.pool_type, t.fee_tier,
 *      b.pair_or_pool_address FROM trades t INNER JOIN lp_baseline b ON
 *      b.trade_id = t.id WHERE t.status = 'pending' AND t.action = 'buy'.
 *      The INNER JOIN naturally excludes pre-Phase-19 trades that lack a
 *      baseline row (CONTEXT.md "Real capital context" — bot has zero open
 *      positions at ship time so this only matters defensively).
 *   3. For each open trade, locate the matching DexConfig by `pool_type`
 *      and call registerAntiRugPosition. Detector's restart-resume path
 *      (Plan 19-04c) carries the WS lifecycle from here.
 *   4. Per-chain startChainAntiRugListener — arms heartbeat + reconnect +
 *      backfill via the lifecycle layer.
 *
 * Called from startMultiChainBot once at boot, AFTER resumeMultiChainMonitoring
 * so the exit-engine timers are armed first before anti-rug events start
 * dispatching (Phase 24 plan 24-06, AUD-BUY-038: startMultiChainBot awaits the
 * exit-monitor resume to completion before it calls this).
 */
/** D-44: the background allowlist re-check after a boot-time RPC failure: 30 s, doubling to 10 min. */
const ALLOWLIST_RECHECK_FIRST_MS = 30_000;
const ALLOWLIST_RECHECK_MAX_MS = 600_000;
const allowlistRechecks = new Map<string, NodeJS.Timeout>();

/** Re-run the allowlist code check for `ctx`'s chain in `delayMs` (one pending re-check per chain). */
function scheduleAllowlistRecheck(ctx: ChainContext, delayMs: number): void {
    const chain = ctx.chain.name;
    const pending = allowlistRechecks.get(chain);
    if (pending) clearTimeout(pending);
    const timer = setTimeout(() => {
        allowlistRechecks.delete(chain);
        void recheckAllowlist(ctx, delayMs);
    }, delayMs);
    timer.unref?.();
    allowlistRechecks.set(chain, timer);
}

async function recheckAllowlist(ctx: ChainContext, lastDelayMs: number): Promise<void> {
    const chain = ctx.chain.name;
    let noCode: Awaited<ReturnType<typeof findAllowlistEntriesWithoutCode>>;
    try {
        noCode = await findAllowlistEntriesWithoutCode(ctx, ctx.chain.antiRug.allowlistV2, ctx.chain.antiRug.allowlistV3);
    } catch (err) {
        const nextMs = Math.min(lastDelayMs * 2, ALLOWLIST_RECHECK_MAX_MS);
        ctx.log.warn({ err, chain, nextMs, op: 'antirug.allowlist-recheck-failed' }, 'Background allowlist re-check failed on the RPC; retrying');
        scheduleAllowlistRecheck(ctx, nextMs);
        return;
    }
    if (noCode.length === 0) {
        ctx.log.info({ chain, op: 'antirug.allowlist-recheck-passed' }, 'Background allowlist re-check passed');
        void Promise.resolve()
            .then(() => sendCtxAlert(ctx, `*[ANTI-RUG ALLOWLIST CHECK PASSED]* ${chain} — the background allowlist check completed; every entry has code.`))
            .catch((alertErr: unknown) => ctx.log.error({ err: alertErr, op: 'antirug.alert.failed' }, 'Anti-rug alert could not be sent'));
        return;
    }
    // An entry with no code must never suppress an exit: drop it from the in-memory allowlist.
    for (const list of [ctx.chain.antiRug.allowlistV2, ctx.chain.antiRug.allowlistV3]) {
        for (let i = list.length - 1; i >= 0; i--) {
            if (noCode.some((e) => e.address.toLowerCase() === list[i].address.toLowerCase())) list.splice(i, 1);
        }
    }
    const addresses = noCode.map((e) => e.address).join(', ');
    ctx.log.fatal(
        { chain, addresses, op: 'antirug.allowlist-recheck-no-code' },
        'Background allowlist re-check found entries with no code; they were removed from the anti-rug allowlist',
    );
    void Promise.resolve()
        .then(() =>
            sendCtxAlert(
                ctx,
                `*[ANTI-RUG ALLOWLIST ENTRY WITHOUT CODE]* ${chain} — ${addresses} has no contract code; it was removed from the anti-rug allowlist (an LP transfer to it is now treated as unsafe). Fix the entry before the next start, which refuses it.`,
            ),
        )
        .catch((alertErr: unknown) => ctx.log.error({ err: alertErr, op: 'antirug.alert.failed' }, 'Anti-rug alert could not be sent'));
}

/** Restart re-baseline alerts already sent, per trade id and kind (one each per process). */
const rebaselineAlerted = new Map<number, Set<string>>();

function alertRebaselineOnce(ctx: ChainContext, tradeId: number, key: string, message: string): void {
    let keys = rebaselineAlerted.get(tradeId);
    if (!keys) rebaselineAlerted.set(tradeId, (keys = new Set()));
    if (keys.has(key)) return;
    keys.add(key);
    sendCtxAlert(ctx, message).catch((err: unknown) => ctx.log.warn({ err, op: 'antirug.alert.failed', tradeId }, 'Anti-rug alert could not be sent'));
}

/**
 * The pair or pool of an open position with no stored LP baseline: the one its buy intent recorded,
 * else the DEX factory's (V2 getPair, V3 getPool with the trade's fee tier). Throws when neither gives
 * an address.
 */
async function poolForTrade(ctx: ChainContext, dex: DexConfig, tradeId: number, token: string, feeTier: number | null): Promise<string> {
    const fromIntent = (getIntentPoolForTrade.get(tradeId) as { pair_or_pool: string | null } | undefined)?.pair_or_pool;
    if (fromIntent) return fromIntent;
    return factoryPool(ctx, dex, token, feeTier);
}

/** The DEX factory's pool of `token` with WETH (V2 getPair, V3 getPool with the fee tier); throws when it has none. */
async function factoryPool(ctx: ChainContext, dex: DexConfig, token: string, feeTier: number | null): Promise<string> {
    let pool: string;
    if (dex.dexType === 'v3') {
        if (feeTier === null) throw new Error('the V3 trade has no fee tier recorded');
        pool = await new Contract(dex.factoryAddress, V3_FACTORY_ABI, ctx.httpProvider).getPool(ctx.chain.wethAddress, token, feeTier);
    } else {
        pool = await new Contract(dex.factoryAddress, FACTORY_ABI, ctx.httpProvider).getPair(ctx.chain.wethAddress, token);
    }
    if (!pool || /^0x0{40}$/i.test(pool)) throw new Error(`the ${dex.name} factory has no pool for the token`);
    return pool;
}

/**
 * Phase 24 plan 24-10 Task 5 (AUD-ANTIRUG-027, OD-27, D-12, D-66): the anti-rug resume's backstop for
 * an open position with no lp_baseline row. Takes a fresh baseline from the chain now, stores it, and
 * registers the position with anti-rug, with one alert naming it (the baseline is today's, so a
 * liquidity pull before this start is not visible against it). When the baseline cannot be taken, one
 * loud alert says the position has no anti-rug protection, and the attempt is repeated each block
 * while the position stays open and no shutdown began (its exit monitor runs either way). Contained:
 * never throws (D-01). The first attempt is awaited, so the boot's anti-rug resume ends with it done.
 */
function rebaselineAtRestart(ctx: ChainContext, trade: { id: number; token: string }): Promise<void> {
    const ref = tradeRef(trade.id);
    let failed = false;
    // Plan 24-24 Task 1 (AUD-ANTIRUG-028, CR-10): the first attempt runs inside the resume, which arms
    // the chain once after every position is registered (armResumedChain); a retry runs after that arm
    // and arms its own registration.
    let duringResume = true;
    const attempt = async (): Promise<void> => {
        const row = getTradeById.get(trade.id) as
            { status: string; action: string; dex_name: string | null; pool_type: string | null; fee_tier: number | null } | undefined;
        if (!row || row.action !== 'buy' || row.status !== 'pending') return;
        if (getRegisteredPositions(ctx.chain.name).some((p) => positionKey(p.ref) === positionKey(ref))) return;
        const poolType: 'v2' | 'v3' = row.pool_type === 'v3' ? 'v3' : 'v2';
        // Plan 24-17 Task 8 (AUD-EXIT-013, OD-44, D-37): the stored DEX only, never the first of its type.
        const dex = storedPositionDex(ctx, { dex_name: row.dex_name, pool_type: poolType });
        if (!dex) {
            positionDexUnresolved(ctx, { tradeId: trade.id, token: trade.token, dexName: row.dex_name, poolType, where: 'resume (anti-rug re-baseline)' });
            return;
        }
        const feeTier = poolType === 'v3' ? row.fee_tier : null;
        const stored = getLpBaseline.get(trade.id) as { pair_or_pool_address: string; snapshot_block: number } | undefined;
        let pool: string;
        let block: number;
        if (stored) {
            // A baseline stored by an earlier attempt of this start (its register failed): kept as taken.
            pool = stored.pair_or_pool_address;
            block = stored.snapshot_block;
        } else {
            pool = await poolForTrade(ctx, dex, trade.id, trade.token, feeTier);
            const reading = await readLpBaseline(ctx, dex, pool, feeTier);
            persistLpBaseline(trade.id, reading);
            block = reading.snapshotBlock;
        }
        await registerAntiRugPosition(ctx, dex, trade.token, pool, ref, feeTier, undefined, { deferArm: duringResume });
        ctx.log.warn(
            { op: 'antirug.resume.rebaselined', tradeId: trade.id, token: trade.token, pool, snapshotBlock: block },
            'An open position had no LP baseline at this start: a fresh baseline was taken and the position registered with anti-rug',
        );
        alertRebaselineOnce(
            ctx,
            trade.id,
            'rebaselined',
            `*[ANTI-RUG RE-BASELINED]* ${ctx.chain.name} — token ${trade.token.toLowerCase()} (trade ${trade.id}) had no LP baseline at this start; a fresh baseline was taken now (block ${block}) and anti-rug is armed on it. A liquidity pull before this start is not visible against this baseline: check the position.`,
        );
    };
    const run = (): Promise<void> =>
        attempt().catch((err: unknown) => {
            ctx.log.error(
                { err, op: 'antirug.resume.rebaseline-failed', tradeId: trade.id, token: trade.token },
                'An open position has no LP baseline and a fresh one could not be taken: no anti-rug protection; retried at the next block',
            );
            if (!failed) {
                failed = true;
                alertRebaselineOnce(
                    ctx,
                    trade.id,
                    'not-armed',
                    `*[ANTI-RUG NOT ARMED]* ${ctx.chain.name} — token ${trade.token.toLowerCase()} (trade ${trade.id}) has NO anti-rug protection: it had no LP baseline at this start and a fresh one could not be taken (${errText(err)}). The exit monitor still runs; the baseline is retried each block. Check the position.`,
                );
            }
            if (isShuttingDown()) return;
            const t = setTimeout(() => void run(), ctx.chain.blockTimeMs ?? 12_000);
            if (t.unref) t.unref();
        });
    return run().finally(() => {
        duringResume = false;
    });
}

/** One open position (from getResumeAntiRugTrades) of the anti-rug resume's Step 3. */
interface ResumeAntiRugTrade {
    id: number;
    token: string;
    chain: string;
    pool_type: 'v2' | 'v3';
    fee_tier: number | null;
    dex_name: string | null;
    pair_or_pool_address: string;
    is_failed_held: number;
}

/**
 * Phase 24 plan 24-24 Task 1 (AUD-ANTIRUG-028, OD-48, CR-10): the anti-rug resume's Step 3 for one open
 * position with its stored LP baseline: resolve its stored DEX and register it with anti-rug WITHOUT
 * arming the chain (deferArm). armResumedChain arms each chain once, after every position is
 * registered, so the one restart backfill reads the whole downtime with every resumed address.
 * Before, each registration armed the chain and ran its own backfill: the first moved the checkpoint
 * past the downtime, so a liquidity pull on any other position while the bot was stopped was never read.
 */
async function resumeAntiRugPosition(ctx: ChainContext, trade: ResumeAntiRugTrade, opts: { deferArm: boolean } = { deferArm: true }): Promise<void> {
    // Plan 24-17 Task 8 (AUD-EXIT-013, OD-44, D-37): the DEX the position was bought on (its stored
    // dex_name), never the chain's first DEX of the type; a missing or unconfigured one is alerted
    // loudly (exit.dex.unresolved) and the position is not registered through another DEX.
    const dex = storedPositionDex(ctx, trade);
    if (!dex) {
        positionDexUnresolved(ctx, { tradeId: trade.id, token: trade.token, dexName: trade.dex_name, poolType: trade.pool_type, where: 'resume (anti-rug)' });
        ctx.log.error(
            {
                tradeId: trade.id,
                poolType: trade.pool_type,
                op: 'antirug.resume.no-dex',
            },
            'Cannot resume anti-rug — no matching DEX for trade pool_type',
        );
        return;
    }
    if (trade.is_failed_held) {
        // D-ALERTS (Phase 21.2-11 / S-1): re-registering anti-rug for a
        // failed-still-held position across a reboot — the crown-jewel
        // invariant (a still-held exit-failed position never loses rug
        // protection just because the process died).
        ctx.log.info(
            { tradeId: trade.id, token: trade.token, op: 'exit.failed-held.resumed' },
            'Re-registering anti-rug for an exit_failed_held position across restart',
        );
    }
    await registerAntiRugPosition(ctx, dex, trade.token, trade.pair_or_pool_address, tradeRef(trade.id), trade.fee_tier, undefined, {
        deferArm: opts.deferArm,
    });
}

/**
 * Phase 24 plan 24-24 Task 1 (AUD-ANTIRUG-028, CR-10): the anti-rug resume's Step 4 for one chain: arm
 * its anti-rug listener once, as a restart resume, so its backfill (or HTTP poller) reads from the
 * checkpoint this process found at its start with every resumed position's address.
 */
async function armResumedChain(ctx: ChainContext): Promise<void> {
    const chain = ctx.chain.name;
    // Plan 24-31 Task 9 (AUD-BUY-061, CR-21): the arm in progress is kept, so a retried registration that
    // lands while it runs (after it took its address snapshot, during the downtime backfill) can wait for
    // it and then refresh the live subscription.
    const arming = startChainAntiRugListener(ctx, { resume: true }).then(() => {
        resumeArmedChains.add(chain);
    });
    resumeArming.set(chain, arming);
    try {
        await arming;
    } finally {
        if (resumeArming.get(chain) === arming) resumeArming.delete(chain);
    }
}

/** Chains whose restart-resume arm (armResumedChain) completed in this boot. */
const resumeArmedChains = new Set<string>();

/** Plan 24-31 Task 9 (AUD-BUY-061): each chain's restart-resume arm while it runs (it subscribes, then backfills the downtime). */
const resumeArming = new Map<string, Promise<void>>();

/** Run `fn` once after the chain's block time (the retry interval of the resume's contained steps). */
function retryEveryBlock(ctx: ChainContext, fn: () => void): void {
    const t = setTimeout(fn, ctx.chain.blockTimeMs ?? 12_000);
    if (t.unref) t.unref();
}

/**
 * Plan 24-25 Task 3 (AUD-BUY-043, CR-01, D-01): one position's anti-rug registration failed at the
 * resume. It was alerted (alertAntiRugNotArmed); its registration is retried each block while the
 * position is still one the resume arms (getResumeAntiRugTrades) and no shutdown began. A retry before
 * the chain's resume arm began registers deferred (the arm then subscribes it, with the downtime
 * backfill); a retry after it completed registers and refreshes the subscription itself, and one alert
 * says the position is armed late (a liquidity pull while it was unarmed, the downtime included, was
 * not read).
 * Plan 24-31 Task 9 (AUD-BUY-061, CR-21): a deferred retry that lands while the arm is running (the arm
 * took its address snapshot before it, then backfills the downtime without it) waits for that arm; if
 * the chain is armed then, it refreshes the live subscription (startChainAntiRugListener) and is armed
 * late, with the same alert. A refresh that fails is retried each block until it succeeds. If the arm
 * failed instead, the chain's arm retry (alertAndRetryResumedChainArm) subscribes every registered
 * position, this one included.
 * Never throws.
 */
function retryResumedRegistration(ctx: ChainContext, tradeId: number): void {
    const chain = ctx.chain.name;
    // Set once this position is registered and the chain's arm subscribed without it.
    let refreshOwed = false;
    const armedLate = (trade: ResumeAntiRugTrade): void => {
        ctx.log.warn(
            { op: 'antirug.resume.register-retried', tradeId, token: trade.token, armedLate: true },
            'Anti-rug registration of a resumed position succeeded on a retry',
        );
        void Promise.resolve()
            .then(() =>
                sendCtxAlert(
                    ctx,
                    `*[ANTI-RUG ARMED LATE]* ${chain} — token ${trade.token.toLowerCase()} (trade ${tradeId}) is now protected by anti-rug, after its registration failed at this start. A liquidity pull while it was unprotected (the downtime before this start included) was not read: check the position.`,
                ),
            )
            .catch((alertErr: unknown) => ctx.log.error({ err: alertErr, op: 'antirug.alert.failed' }, 'Anti-rug alert could not be sent'));
    };
    const attempt = async (): Promise<void> => {
        if (isShuttingDown()) return;
        try {
            const trade = (getResumeAntiRugTrades.all() as ResumeAntiRugTrade[]).find((t) => t.id === tradeId && t.chain === chain);
            if (!trade) return;
            if (!refreshOwed) {
                if (getRegisteredPositions(chain).some((p) => positionKey(p.ref) === positionKey(tradeRef(tradeId)))) return;
                const armed = resumeArmedChains.has(chain);
                await resumeAntiRugPosition(ctx, trade, { deferArm: !armed });
                if (armed) {
                    armedLate(trade);
                    return;
                }
                // Registered deferred. An arm that began before this registration took its address snapshot
                // without it: wait for that arm (its failure is alerted and retried by the arm's own path).
                const arming = resumeArming.get(chain);
                if (arming) await arming.catch(() => undefined);
                if (!resumeArmedChains.has(chain)) {
                    ctx.log.warn(
                        { op: 'antirug.resume.register-retried', tradeId, token: trade.token, armedLate: false },
                        'Anti-rug registration of a resumed position succeeded on a retry',
                    );
                    return;
                }
                refreshOwed = true;
            }
            if (isShuttingDown()) return;
            // The chain was armed without this position: put it in the live rug-log subscription.
            await startChainAntiRugListener(ctx);
            refreshOwed = false;
            armedLate(trade);
        } catch (err) {
            ctx.log.error(
                { err, op: 'antirug.resume.register-retry-failed', tradeId },
                'Anti-rug registration of a resumed position failed again; retried at the next block',
            );
            retryEveryBlock(ctx, () => void attempt());
        }
    };
    retryEveryBlock(ctx, () => void attempt());
}

/**
 * Plan 24-25 Task 3 (AUD-BUY-043, CR-01, D-01): a chain's anti-rug arm failed at the resume. One alert
 * names the chain and its registered positions (none has live anti-rug protection; their exit monitors
 * run), and the arm is retried each block, as a restart resume (its backfill reads from the boot
 * checkpoint, so the downtime is still read), until it completes or a shutdown began; one alert says
 * when it is armed. Never throws.
 */
function alertAndRetryResumedChainArm(ctx: ChainContext, firstErr: unknown): void {
    const chain = ctx.chain.name;
    const positions = getRegisteredPositions(chain).length;
    ctx.log.error(
        { err: firstErr, op: 'antirug.resume.arm-failed', positions },
        'Anti-rug could not be armed on this chain at the resume: no live anti-rug protection; retried at the next block',
    );
    void Promise.resolve()
        .then(() =>
            sendCtxAlert(
                ctx,
                `*[ANTI-RUG NOT ARMED]* ${chain} — anti-rug could not be armed on this chain at this start (${alertErrorText(firstErr)}): its ${positions} open position(s) have NO live anti-rug protection. The exit monitors still run; the arm is retried each block.`,
            ),
        )
        .catch((alertErr: unknown) => ctx.log.error({ err: alertErr, op: 'antirug.alert.failed' }, 'Anti-rug alert could not be sent'));
    const attempt = async (): Promise<void> => {
        if (isShuttingDown()) return;
        try {
            await armResumedChain(ctx);
            ctx.log.warn({ op: 'antirug.resume.arm-retried' }, 'Anti-rug armed on this chain on a retry of the resume arm');
            void Promise.resolve()
                .then(() =>
                    sendCtxAlert(
                        ctx,
                        `*[ANTI-RUG ARMED]* ${chain} — anti-rug is now armed on this chain after its start-up arm failed; the restart backfill reads the downtime.`,
                    ),
                )
                .catch((alertErr: unknown) => ctx.log.error({ err: alertErr, op: 'antirug.alert.failed' }, 'Anti-rug alert could not be sent'));
        } catch (err) {
            ctx.log.error({ err, op: 'antirug.resume.arm-retry-failed' }, 'Anti-rug arm of this chain failed again; retried at the next block');
            retryEveryBlock(ctx, () => void attempt());
        }
    };
    retryEveryBlock(ctx, () => void attempt());
}

export async function resumeAntiRugMonitoring(contexts: ChainContext[]): Promise<void> {
    // Step 0 — plan 24-19 Task 9 (AUD-ANTIRUG-010, OD-50, D-43): restore the persisted circuit breaker
    // trips before any position is re-registered, with one alert per chain that starts tripped. (The
    // breaker module also reads them on its first gate read, so no dispatch can run ahead of them.)
    await restoreCircuitBreakers(contexts);
    resumeArmedChains.clear();
    resumeArming.clear();

    // Step 1 — per-chain allowlist verification per D-LIST-VERIFY. Serial
    // (one chain at a time) keeps the startup log readable + the fail-loud
    // process.exit semantics intact: an entry with no code still refuses the
    // start (src/anti-rug/allowlist.ts).
    //
    // Phase 24 plan 24-07 (AUD-ANTIRUG-008, OD-52, D-44 monitor-all-alert): when the check cannot
    // complete because of an RPC failure, the chain is NOT skipped. Every resumed and new position
    // on it is monitored with the merged allowlist, the operator is alerted once, and the check is
    // retried in the background (30 s, doubling to 10 min) until it completes; a later pass is
    // alerted too, and an entry the retry finds without code is dropped from the in-memory
    // allowlist (so it can never suppress an exit) and alerted. (Was, CR-04: a failed check skipped
    // Steps 3 and 4 for the chain with a log line only — no alert, no retry — so the resumed
    // positions ran without anti-rug while a later buy on the same chain still armed it, and the
    // comment claimed the chain "truly runs without anti-rug monitoring".)
    const verifiedChains = new Set<string>();
    for (const ctx of contexts) {
        try {
            await verifyAllowlistAtStartup(ctx, ctx.chain.antiRug.allowlistV2, ctx.chain.antiRug.allowlistV3);
        } catch (err) {
            ctx.log.error(
                {
                    err,
                    chain: ctx.chain.name,
                    op: 'antirug.allowlist-verify-rpc-failed',
                },
                'Allowlist verify RPC failed; the chain is monitored with the merged allowlist and the check is retried in the background',
            );
            const reason = err instanceof Error ? err.message : String(err);
            void Promise.resolve()
                .then(() =>
                    sendCtxAlert(
                        ctx,
                        `*[ANTI-RUG ALLOWLIST CHECK FAILED]* ${ctx.chain.name} — the startup allowlist check could not reach the RPC (${reason}). Anti-rug monitors every position on this chain with the merged allowlist; the check is retried in the background.`,
                    ),
                )
                .catch((alertErr: unknown) => ctx.log.error({ err: alertErr, op: 'antirug.alert.failed' }, 'Anti-rug alert could not be sent'));
            scheduleAllowlistRecheck(ctx, ALLOWLIST_RECHECK_FIRST_MS);
        }
        verifiedChains.add(ctx.chain.name);
    }

    // Step 2 — scan trades INNER JOIN lp_baseline for the restart-resume set.
    //
    // Phase 21.2-11 / STOP-THE-LINE-04-D / S-1: the set is the UNION of healthy
    // open buys (status='pending') AND every exit_failed_held position — regardless
    // of its trades.status='failed' (the balance-truth catch stamp, exitEngine.ts:
    // 1054). Before this fix the scan filtered 'pending' only, so a still-held
    // failed exit LOST its anti-rug re-registration on reboot — the exact LADYS-
    // class harm (T-21.2-DROPRUG) surviving a restart. getResumeAntiRugTrades still
    // INNER JOINs lp_baseline (the registerAntiRugPosition precondition), so an
    // exit_failed_held position that lacks a baseline row is naturally excluded —
    // that is the pre-Phase-19 gap, which we LOG below (not silently drop).
    const openTrades = getResumeAntiRugTrades.all() as ResumeAntiRugTrade[];

    // The exit_failed_held trade_ids that DID survive the lp_baseline INNER JOIN
    // (so we can log which failed-held positions are re-registered, and detect
    // which were EXCLUDED for lacking a baseline — the pre-Phase-19 gap).
    const resumedFailedHeldIds = new Set(openTrades.filter((t) => t.is_failed_held).map((t) => t.id));
    // Any exit_failed_held row absent from the lp_baseline-joined set lacks a
    // baseline → registerAntiRugPosition's loadLpBaseline precondition is unmet.
    // Log it (operator-visible) rather than letting the INNER JOIN drop it silently.
    const failedHeldIdsNeedingResume = (getResumeExitMonitorTrades.all() as Array<{ id: number; is_failed_held: number }>)
        .filter((t) => t.is_failed_held)
        .map((t) => t.id);
    for (const fhId of failedHeldIdsNeedingResume) {
        if (!resumedFailedHeldIds.has(fhId)) {
            log.warn(
                { tradeId: fhId, op: 'antirug.resume.failed-held-no-baseline' },
                'exit_failed_held position has no lp_baseline row — cannot re-register anti-rug on restart (pre-Phase-19 gap); left unmonitored',
            );
        }
    }

    // Step 3 — re-register each open position into the per-chain anti-rug
    // dispatch table. CR-04: skip positions on chains that failed verify.
    for (const trade of openTrades) {
        if (!verifiedChains.has(trade.chain)) {
            log.warn(
                {
                    tradeId: trade.id,
                    chain: trade.chain,
                    op: 'antirug.resume.skip-unverified-chain',
                },
                'Skipping anti-rug position register — chain failed allowlist verify at startup',
            );
            continue;
        }
        const ctx = contexts.find((c) => c.chain.name === trade.chain);
        if (!ctx) {
            log.warn({ tradeId: trade.id, chain: trade.chain, op: 'antirug.resume.no-context' }, 'Cannot resume anti-rug — no active context for chain');
            continue;
        }
        // Plan 24-25 Task 3 (AUD-BUY-043, CR-01): contained per position, so one failed registration never
        // skips the later positions, the re-baselines or the chain's arm; alerted and retried each block.
        try {
            await resumeAntiRugPosition(ctx, trade);
        } catch (err) {
            ctx.log.error(
                { err, op: 'antirug.resume.register-failed', tradeId: trade.id, token: trade.token },
                'Anti-rug registration of a resumed position failed: no anti-rug protection; retried at the next block',
            );
            alertAntiRugNotArmed(ctx, trade.token, trade.id, err);
            retryResumedRegistration(ctx, trade.id);
        }
    }

    // Step 3b — Phase 24 plan 24-10 Task 5 (AUD-ANTIRUG-027, OD-27, D-12, D-66): an open position
    // with NO lp_baseline row (a hard kill between an older build's trades row and its snapshot, a
    // deliberate buy's arming cut short, a row whose baseline read failed twice) was missing from the
    // INNER JOIN above and skipped silently: exit monitor resumed, no rug protection, no alert. Now
    // each one is re-baselined from the chain at this start (the fresh baseline stored and the position
    // registered, with one alert naming it), or, when the fresh baseline cannot be read, alerted
    // loudly and retried each block while it stays open (its exit monitor runs either way).
    const baselined = new Set(openTrades.map((t) => t.id));
    const unbaselined = (
        getResumeExitMonitorTrades.all() as Array<{ id: number; token: string; chain: string; pool_type: 'v2' | 'v3' | null; fee_tier: number | null }>
    ).filter((t) => !baselined.has(t.id));
    for (const trade of unbaselined) {
        const ctx = contexts.find((c) => c.chain.name === trade.chain);
        if (!ctx) {
            log.warn({ tradeId: trade.id, chain: trade.chain, op: 'antirug.resume.no-context' }, 'Cannot re-baseline anti-rug — no active context for chain');
            continue;
        }
        await rebaselineAtRestart(ctx, trade);
    }

    // Step 4 — arm per-chain WS lifecycle (heartbeat + reconnect + backfill).
    // The listener naturally fires backfill via Plan 19-04c's first-call hook.
    // Plan 24-24 Task 1 (AUD-ANTIRUG-028): once per chain, after every position of Steps 3 and 3b is
    // registered (deferred), as a restart resume (the backfill reads from the boot checkpoint).
    // CR-04: skip the WS listener for chains that failed verify.
    for (const ctx of contexts) {
        if (!verifiedChains.has(ctx.chain.name)) {
            ctx.log.warn(
                {
                    chain: ctx.chain.name,
                    op: 'antirug.resume.skip-ws-listener-unverified',
                },
                'Skipping anti-rug WS listener — chain failed allowlist verify at startup',
            );
            continue;
        }
        // Plan 24-25 Task 3 (AUD-BUY-043, CR-01): contained per chain; alerted and retried each block.
        try {
            await armResumedChain(ctx);
        } catch (err) {
            alertAndRetryResumedChainArm(ctx, err);
        }
    }
}

// ---------------------------------------------------------------------------
// Exit-worker watchdog (Phase 21.2-09, Finding B layer 1)
// D-WATCHDOG-ABORT + RESEARCH Pitfall 6 + threats T-21.2-HANGSUBMIT /
// T-21.2-ABORT-NOOP.
// ---------------------------------------------------------------------------
//
// WHY: even with the serial worker (21.2-05) moving the long `bundle.wait()` OFF
// the poll tick, ONE submit can still hang for minutes (the verified 5-min
// block-event-driven Flashbots wait). The watchdog bounds EACH submit by a
// wall-clock budget. ethers v6 has NO reliable per-call abort (#4122), so an
// AbortSignal the watchdog "relies on" is a no-op (T-21.2-ABORT-NOOP). The lever
// that actually works is `Promise.race([op, rejectAfter(budget)])` (Pitfall 6):
// it frees the AWAITING code path (the drain loop) deterministically — it does
// NOT cancel the underlying socket, but freeing the loop is what we need. On
// overrun the watchdog logs a dotted `op` + Telegram-alerts (D-ALERTS) with a
// remediation pointer and resolves to `false` so the drain loop KEEPS the bot
// alive moving to the next queued exit. The stuck position stays held + monitored
// (21.2-07 D-FAILED-EXIT-KEEP-MONITORING) and is retried on a later poll tick.
//
// Each work item carries its own ctx, so the per-chain alert is correct without
// the watchdog holding any global state. The factory itself lives in
// src/utils/exitWatchdog.ts (re-exported above); bot.ts owns the budget knob +
// the install call below.

/**
 * Install the exit-worker watchdog from the WATCHDOG_BUDGET_MS env knob (21.2-02;
 * default 60000ms, RESEARCH A3 — must exceed one 45s confirm-window + margin).
 * Phase 24 plan 24-09 Task 3 (AUD-ANTIRUG-017, OD-53, D-19, D-22): read through the one
 * strict parser (the boot read it first, assertEnvNumbers), so `60s` refuses the boot
 * instead of installing a 60 ms watchdog.
 * Exported (plan 24-27, AUD-EXIT-032) so the real-path triage installs the bot's own watchdog.
 */
export function installExitWatchdog(): void {
    const WATCHDOG_BUDGET_MS = readEnvNumber('WATCHDOG_BUDGET_MS');
    // Plan 24-27 Task 1 (AUD-EXIT-032, 24-REVIEW.md CR-07): each exit gives up at its own ladder bound;
    // WATCHDOG_BUDGET_MS is the floor under it.
    setExitWorkerWatchdog(makeExitWatchdog({ budgetMs: WATCHDOG_BUDGET_MS, budgetFor: (item) => exitGiveUpMs(item.ctx, item.reason) }));
    log.info(
        { op: 'watchdog.installed', budgetMs: WATCHDOG_BUDGET_MS, floorOnly: true },
        'Exit-worker watchdog armed (each exit gives up at its own ladder bound, never below budgetMs)',
    );
}

// ---------------------------------------------------------------------------
// Two-stage SIGINT / SIGTERM shutdown (Phase 21.2-09, Finding B layer 2)
// D-SIGINT-TWO-STAGE + RESEARCH Candidate Escalation #3.
// ---------------------------------------------------------------------------
//
// WHY (the Finding B symptom): the OLD single-stage `gracefulShutdown` armed a
// single 5s `.unref()` force-exit timer and ran cleanup + `process.exit(0)`
// inline. On a PARKED event loop (a synchronous `bundle.wait()` await chain that
// blocked the loop for ~222s) the listener is QUEUED but never executes, and the
// 5s timer competes with the SAME parked loop — so Ctrl+C does nothing until
// `taskkill`. That single competing timer IS the symptom (T-21.2-DOUBLE-TIMER).
//
// THE FIX (REPLACE, not augment — never two competing force-exit timers):
//   * FIRST signal  → begin graceful shutdown (set `shuttingDown`, run the
//     injected cleanup body — exit_state is already persisted each cycle so the
//     flush is a no-op; in-flight submits are abandoned best-effort, which is
//     SAFE because D-PERSIST-FAILED-HELD restart-resumes them and
//     D-NONCE-AUTHORITY-ALL makes the nonce recoverable) AND arm a SINGLE
//     force-exit `setTimeout(...).unref()` over SIGINT_GRACE_MS. The `.unref()`
//     means the grace timer can never itself keep the process alive.
//   * SECOND signal OR the grace timeout → `process.exit()` immediately.
//
// The state machine below is a PURE factory (no module-level side effects, no
// provider/DB access) so it is unit-testable with a mocked `process.exit` and
// fake timers (test/unit/bot/twoStageSigint.test.ts). The real cleanup body is
// injected by `initMultiChainShutdownHandler`.

/** Minimal logger surface the two-stage handler needs (matches pino child). */
interface ShutdownLog {
    info: (obj: Record<string, unknown>, msg?: string) => void;
    warn: (obj: Record<string, unknown>, msg?: string) => void;
    error: (obj: Record<string, unknown> | string, msg?: string) => void;
}

/**
 * How one shutdown began, passed to the cleanup body (Phase 24 plan 24-06, D-01, AC-20).
 *   kind      'signal' (the first SIGINT/SIGTERM) or 'controlled' (beginControlledShutdown, for
 *             example after an unhandled rejection).
 *   reason    the signal name, or the controlled shutdown's reason.
 *   exitCode  what the cleanup exits with when it completes: 0 after a signal (today's exit), 1
 *             after a controlled shutdown, so a supervisor sees the bot stopped on a failure.
 *   pending   work the cleanup waits for (bounded, inside the grace window) before the database
 *             closes, besides the registered drains: the controlled shutdown's own alert.
 */
export interface ShutdownBegin {
    kind: 'signal' | 'controlled';
    reason: string;
    exitCode: number;
    pending: Promise<unknown>[];
}

export interface TwoStageShutdownOptions {
    log: ShutdownLog;
    /** Force-exit grace budget (ms) before the armed `.unref()`'d timer fires. */
    graceMs: number;
    /**
     * Graceful cleanup body — invoked exactly once, by whichever starts the shutdown first (the
     * first signal or beginControlledShutdown). It owns stopping timers, tearing down providers,
     * closing the DB, and (on a clean completion) calling `process.exit` itself. It may return a
     * promise (it waits for drains); a throw or a rejection is logged. If it parks/hangs, the armed
     * grace timer forces the exit instead.
     */
    cleanup: (begin: ShutdownBegin) => void | Promise<void>;
}

export interface TwoStageShutdown {
    /** Process one delivered signal through the two-stage state machine. */
    stage: (signal: string) => void;
    /** Register the handler on SIGINT + SIGTERM (one path, both signals). */
    install: () => void;
    /** The ONE shutdown state: set by the first signal and by beginControlledShutdown alike. */
    isShuttingDown: () => boolean;
    /**
     * Start the controlled shutdown (the same cleanup body as a signal) unless a shutdown already
     * began, in which case it returns false at once and runs nothing (AC-20: a second rejection
     * starts no second shutdown and skips no stage of the first). A signal after it still forces
     * exit 130 (two-stage), as a second Ctrl+C does today.
     */
    beginControlledShutdown: (reason: string, pending?: Promise<unknown>[]) => boolean;
}

/**
 * Build the two-stage SIGINT/SIGTERM state machine. The FIRST signal arms ONE
 * `.unref()`'d grace force-exit timer and runs the injected cleanup; a SECOND
 * signal OR the grace timeout forces an immediate `process.exit()`. There is
 * exactly ONE force-exit path — the old competing 5s timer is gone.
 *
 * Phase 24 plan 24-06 (D-01, AC-20): beginControlledShutdown shares the same `shuttingDown` flag
 * (read through isShuttingDown), arms the same single grace timer and runs the same cleanup, so a
 * signal and a controlled shutdown can never both run it.
 */
export function createTwoStageShutdown(opts: TwoStageShutdownOptions): TwoStageShutdown {
    const { log: shutdownLog, graceMs, cleanup } = opts;
    let shuttingDown = false;

    function begin(b: ShutdownBegin): void {
        shuttingDown = true;
        // Arm the SINGLE force-exit timer FIRST, BEFORE running cleanup, so even
        // if the cleanup body itself parks the loop the grace timer is already
        // scheduled. `.unref()` so it never keeps the process alive on its own
        // (mirrors withTimeout.ts and the prior force-exit posture).
        const graceTimer = setTimeout(() => {
            shutdownLog.error({ graceMs }, 'Grace timeout elapsed — forcing exit');
            process.exit(1);
        }, graceMs);
        if (graceTimer.unref) graceTimer.unref();

        // Run the graceful cleanup body. It may call process.exit itself on a clean
        // completion; if it throws, rejects or parks, the armed grace timer above is the
        // safety net (and a second signal forces exit immediately).
        const failed = (e: unknown): void => {
            shutdownLog.error({ err: e instanceof Error ? e.message : String(e) }, 'Error during graceful shutdown cleanup — grace timer will force exit');
        };
        try {
            const done = cleanup(b);
            if (done && typeof (done as Promise<void>).then === 'function') (done as Promise<void>).then(undefined, failed);
        } catch (e) {
            failed(e);
        }
    }

    function stage(signal: string): void {
        // SECOND signal (or any signal after the first): hard stop, no waiting.
        // 130 = 128 + SIGINT(2), the conventional exit code for Ctrl+C.
        if (shuttingDown) {
            shutdownLog.error({ signal }, 'Second signal — forcing immediate exit');
            process.exit(130);
            return;
        }

        shutdownLog.info({ signal, graceMs }, 'Graceful shutdown begun (two-stage SIGINT) — send the signal again to force-exit now');
        begin({ kind: 'signal', reason: signal, exitCode: 0, pending: [] });
    }

    function beginControlledShutdown(reason: string, pending: Promise<unknown>[] = []): boolean {
        if (shuttingDown) return false;
        shutdownLog.info({ reason, graceMs, op: 'shutdown.controlled.begun' }, 'Controlled shutdown begun — send SIGINT to force-exit now');
        begin({ kind: 'controlled', reason, exitCode: 1, pending });
        return true;
    }

    function install(): void {
        process.on('SIGINT', () => stage('SIGINT'));
        process.on('SIGTERM', () => stage('SIGTERM'));
    }

    return { stage, install, isShuttingDown: () => shuttingDown, beginControlledShutdown };
}

// ---------------------------------------------------------------------------
// Phase 24 plan 24-06 (D-01, OD-6; AC-19 second half, AC-20): the process-level backstop and the
// boot's ONE shutdown object.
// ---------------------------------------------------------------------------
//
// startMultiChainBot creates the shutdown object at its very start (createBootShutdown), before
// preflight, the chain contexts, the resume and the API server exist, and installs the
// unhandledRejection handler with it. The cleanup reads a resource registry each boot step fills as
// it creates something (the chain contexts and their providers, then the API server, then the
// Telegram listener), so a rejection at any point of the boot (resume and arming included) gets the
// alert and the controlled shutdown, and a stage whose resource does not exist yet is logged
// skipped (op shutdown.stage.skipped-not-started) instead of run. initMultiChainShutdownHandler, at
// the end of the boot, registers the API server and the Telegram handle on the same object. Plan 24-25
// Task 3 (AUD-BUY-050, WR-06): the SIGINT/SIGTERM listeners are installed with the object at the start
// of the boot (their two-stage behavior is unchanged).
//
// Boot steps and what the cleanup can stop at each (the SUMMARY lists them): before the first chain
// context only the exit timers (none yet) and the database; after a chain context also its
// WebSocket provider; after the API server also the server; after the Telegram listener also its
// client. The DEX listeners' sockets go with their chain's WebSocket provider.

/** What the boot has created so far, read by the cleanup (one stage each). */
interface ShutdownResources {
    /** The boot's chain contexts, registered (the same array) as soon as the first is built. */
    contexts?: ChainContext[];
    apiServer?: { close: () => void };
    telegramHandle?: TelegramListenerHandle;
    /** Plan 24-19 Task 10 (AUD-DASH-003): the dry-run outcome job's interval. */
    dryRunOutcomeTimer?: ReturnType<typeof setInterval>;
}

interface BootShutdown {
    machine: TwoStageShutdown;
    resources: ShutdownResources;
    graceMs: number;
}

/** The current boot's shutdown object (the last startMultiChainBot of this process). */
let bootShutdown: BootShutdown | null = null;

/**
 * Work the cleanup waits for before the database closes (registerShutdownDrain). A drain returns the
 * promise of its work, or null when it has nothing in flight (the cleanup then does not wait for it).
 * Its optional onDeadline runs once if the drains are still running at their deadline.
 */
interface ShutdownDrain {
    fn: () => Promise<unknown> | null;
    onDeadline?: () => void;
}
const shutdownDrains = new Map<string, ShutdownDrain>();

/**
 * Register work the shutdown cleanup must wait for before it closes the database, for example an
 * in-flight buy writing its row (D-12, plan 24-10). Each drain is called once by the cleanup and
 * its promise is awaited, all of them together, with a deadline inside the grace window
 * (SHUTDOWN_DRAIN_SHARE of graceMs); a drain that rejects or overruns is logged and the shutdown
 * goes on. Returns the function that unregisters it. A drain that returns null has nothing in flight,
 * so a shutdown with no drain work runs exactly as before (synchronously, no wait). Plan 24-10 (D-12,
 * AUD-DB-004) registers 'in-flight-buys' at boot; its onDeadline names the buys left to the boot
 * reconciliation of the next start.
 */
export function registerShutdownDrain(name: string, fn: () => Promise<unknown> | null, onDeadline?: () => void): () => void {
    const entry: ShutdownDrain = { fn, onDeadline };
    shutdownDrains.set(name, entry);
    return () => {
        if (shutdownDrains.get(name) === entry) shutdownDrains.delete(name);
    };
}

/** The share of the grace window the cleanup waits for drains, leaving the rest to close and exit. */
const SHUTDOWN_DRAIN_SHARE = 0.75;

/** True once this boot's shutdown began, by a signal or by beginControlledShutdown (one state). */
export function isShuttingDown(): boolean {
    return bootShutdown?.machine.isShuttingDown() ?? false;
}

/**
 * Start the controlled shutdown: the signal path's cleanup stages, run once. Returns false (and
 * runs nothing) when a shutdown already began, or when no boot created the shutdown object.
 */
export function beginControlledShutdown(reason: string, pending: Promise<unknown>[] = []): boolean {
    if (!bootShutdown) return false;
    return bootShutdown.machine.beginControlledShutdown(reason, pending);
}

/**
 * SIGINT_GRACE_MS (21.2-02 env knob), read when the boot creates its shutdown object: the two-stage
 * SIGINT grace before the single armed force-exit timer fires. Plan 24-09 Task 1 (AUD-DB-001, OD-25,
 * D-19, D-20): through the one strict parser with the range the bot enforced (1..2147483647 ms,
 * default 8000); a malformed value (`8s`, `abc`) refuses the boot instead of falling back.
 */
function readSigintGraceMs(): number {
    return readEnvNumber('SIGINT_GRACE_MS');
}

function skippedStage(stage: string): void {
    log.info({ op: 'shutdown.stage.skipped-not-started', stage }, `Shutdown stage skipped: the ${stage} was not started yet`);
}

/** The cleanup body, over the boot's resource registry. */
function runShutdownCleanup(resources: ShutdownResources, graceMs: number, b: ShutdownBegin): void | Promise<void> {
    log.info({ op: 'shutdown.cleanup', kind: b.kind, reason: b.reason }, 'Shutdown begun, cleaning up all chains');

    // Close API server first (stop accepting requests before providers go down)
    if (resources.apiServer) {
        log.info({ op: 'shutdown.api' }, 'Closing API server...');
        resources.apiServer.close();
    } else {
        skippedStage('API server');
    }

    // Disconnect Telegram client (D-20)
    if (resources.telegramHandle) {
        if (resources.telegramHandle.client) {
            resources.telegramHandle.client.disconnect().catch((e) => {
                log.warn({ err: e }, 'Error disconnecting Telegram client');
            });
        }
    } else {
        skippedStage('Telegram listener');
    }

    // Clear all timers across all chains (the started exit monitors with them)
    clearAllTimers();
    // Plan 24-19 Task 10 (AUD-DASH-003): the dry-run outcome job.
    if (resources.dryRunOutcomeTimer) clearInterval(resources.dryRunOutcomeTimer);
    // Plan 24-25 Task 2 (AUD-BUY-045, CR-04, D-63): every HTTP DEX poller (their own intervals) and every
    // anti-rug HTTP poller stops before the cleanup waits on drains, so no launch is seen from here on; a
    // handler already past its claim is refused at its signature (isShuttingDown, refuseIfStoppedOrPaused).
    stopAllChainPollers();
    stopAntiRugHttpPollers();

    // Remove all factory listeners and destroy WebSocket providers. Phase 24 plan 24-07 (D-38): the
    // chain's WebSocket owner is destroyed, so its current provider is destroyed and no reconnect
    // starts from the closing socket (a context with no owner destroys its provider directly).
    if (resources.contexts) {
        for (const ctx of resources.contexts) {
            if (ctx.wsProvider) {
                try {
                    ctx.wsProvider.removeAllListeners();
                    if (ctx.wsOwner) {
                        ctx.wsOwner.destroy().catch((e) => ctx.log.warn({ err: e }, 'Error destroying the WebSocket owner during shutdown'));
                    } else {
                        ctx.wsProvider.destroy();
                    }
                } catch (e) {
                    ctx.log.warn({ err: e }, 'Error destroying WebSocket provider during shutdown');
                }
            }
        }
    } else {
        skippedStage('chain providers');
    }

    const closeAndExit = (): void => {
        // Close database
        const { closeDb } = require('./utils/db');
        log.info({ op: 'shutdown.db' }, 'Closing database');
        closeDb();

        log.info({ op: 'shutdown.complete', exitCode: b.exitCode }, 'Multi-chain shutdown cleanup complete, exiting');
        process.exit(b.exitCode);
    };

    // Registered drains and this shutdown's own pending work (its alert) finish first, bounded.
    const waits: Promise<unknown>[] = [...b.pending];
    const waiting: ShutdownDrain[] = [];
    for (const [name, drain] of shutdownDrains) {
        try {
            const work = drain.fn();
            if (work === null) continue;
            waiting.push(drain);
            waits.push(Promise.resolve(work).catch((err: unknown) => log.warn({ err, drain: name, op: 'shutdown.drain.failed' }, 'A shutdown drain failed')));
        } catch (err) {
            log.warn({ err, drain: name, op: 'shutdown.drain.failed' }, 'A shutdown drain failed');
        }
    }
    if (waits.length === 0) return closeAndExit();
    const deadlineMs = Math.floor(graceMs * SHUTDOWN_DRAIN_SHARE);
    log.info({ op: 'shutdown.drains', count: waits.length, deadlineMs }, 'Waiting for in-flight work before closing the database');
    return new Promise<void>((resolve, reject) => {
        let finished = false;
        const proceed = (timedOut: boolean): void => {
            if (finished) return;
            finished = true;
            if (timedOut) {
                log.warn({ op: 'shutdown.drains.deadline', deadlineMs }, 'Shutdown drains still running at their deadline; closing anyway');
                for (const d of waiting) {
                    try {
                        d.onDeadline?.();
                    } catch (err) {
                        log.warn({ err, op: 'shutdown.drain.on-deadline-failed' }, 'A shutdown drain could not report its deadline');
                    }
                }
            }
            try {
                closeAndExit();
                resolve();
            } catch (e) {
                reject(e);
            }
        };
        const deadline = setTimeout(() => proceed(true), deadlineMs);
        if (deadline.unref) deadline.unref();
        Promise.allSettled(waits).then(() => {
            clearTimeout(deadline);
            proceed(false);
        });
    });
}

/**
 * The process-level backstop (D-01): one module-level function, so an install is an identity check
 * (installed again only when it is not in the listener list, for example after a test teardown
 * removed it). An escaped rejection is logged (op process.unhandled-rejection), alerted once (the
 * positions on the enabled chains are now UNMONITORED; restart with npm start) and starts the
 * controlled shutdown, which waits for that alert before it closes the database. During a shutdown
 * (a signal's or a controlled one) a rejection is only logged
 * (op process.unhandled-rejection.during-shutdown). An uncaughtException has its own listener,
 * onUncaughtException, on the same shutdown state (D-63, which amends D-01).
 */
function onUnhandledRejection(reason: unknown): void {
    if (isShuttingDown()) {
        log.error(
            { op: 'process.unhandled-rejection.during-shutdown', err: reason },
            'Unhandled rejection during the shutdown: logged only, the shutdown already running goes on',
        );
        return;
    }
    const chains = (bootShutdown?.resources.contexts ?? []).map((c) => c.chain.name);
    const chainList = chains.length > 0 ? chains.join(', ') : 'every enabled chain';
    // Plan 24-25 Task 4 (AUD-DB-027, CR-02): the error text is escaped for the alert's legacy Markdown;
    // plan 24-31 (AUD-DB-042, CR-20): redacted and bounded first (alertErrorText).
    const what = alertErrorText(reason);
    log.error({ op: 'process.unhandled-rejection', err: reason, chains }, 'Unhandled rejection: alerting and starting the controlled shutdown');
    const alert = sendTelegramAlert(
        `*BOT STOPPED* after an unhandled error (${what}). Positions on ${chainList} are now UNMONITORED: no exit monitor and no anti-rug until you restart the bot with npm start.`,
    ).catch((e: unknown) => log.warn({ err: e, op: 'process.unhandled-rejection.alert-failed' }, 'The shutdown alert could not be sent'));
    beginControlledShutdown('unhandled-rejection', [alert]);
}

/**
 * Phase 24 plan 24-07 (D-63, amends D-01; OD-6): the same backstop for an uncaught exception, a
 * throw out of a timer or event-handler callback (AUD-ANTIRUG-026 was one). Node says it is not safe
 * to resume normal operation after one, so the bot never does: it logs (op process.uncaught-exception,
 * with the origin Node reports), sends the same alert once (the positions on the enabled chains are
 * now UNMONITORED; restart with npm start) and starts the same one-time controlled shutdown, which
 * waits for that alert (bounded inside the grace window) before it closes the database and exits 1;
 * the shutdown's own grace timer still force-exits if the cleanup cannot finish. It shares the one
 * shutdown state with the signals and the rejection handler: during any shutdown an uncaught
 * exception is only logged (op process.uncaught-exception.during-shutdown) and the running shutdown
 * goes on. Installed at the same point as the rejection handler (the start of startMultiChainBot),
 * so it covers the same window, the boot's resume included. If no shutdown can be started at all
 * (no boot created the shutdown object, which the install order rules out), the process exits 1
 * at once, as Node itself would, rather than run on. Each crash source is still fixed where it is
 * (AC-19): this listener is the backstop, never the fix.
 */
function onUncaughtException(err: unknown, origin: string): void {
    if (isShuttingDown()) {
        log.error(
            { op: 'process.uncaught-exception.during-shutdown', err, origin },
            'Uncaught exception during the shutdown: logged only, the shutdown already running goes on',
        );
        return;
    }
    const chains = (bootShutdown?.resources.contexts ?? []).map((c) => c.chain.name);
    const chainList = chains.length > 0 ? chains.join(', ') : 'every enabled chain';
    // Plan 24-25 Task 4 (AUD-DB-027, CR-02): the error text is escaped for the alert's legacy Markdown;
    // plan 24-31 (AUD-DB-042, CR-20): redacted and bounded first (alertErrorText).
    const what = alertErrorText(err);
    log.error({ op: 'process.uncaught-exception', err, origin, chains }, 'Uncaught exception: alerting and starting the controlled shutdown');
    const alert = sendTelegramAlert(
        `*BOT STOPPED* after an uncaught exception (${what}). Positions on ${chainList} are now UNMONITORED: no exit monitor and no anti-rug until you restart the bot with npm start.`,
    ).catch((e: unknown) => log.warn({ err: e, op: 'process.uncaught-exception.alert-failed' }, 'The shutdown alert could not be sent'));
    if (!beginControlledShutdown('uncaught-exception', [alert])) {
        log.fatal({ op: 'process.uncaught-exception.no-shutdown' }, 'Uncaught exception with no shutdown object: exiting now');
        process.exit(1);
    }
}

function installUnhandledRejectionHandler(): void {
    if (!process.listeners('unhandledRejection').includes(onUnhandledRejection)) process.on('unhandledRejection', onUnhandledRejection);
    // D-63: the uncaught-exception backstop goes in with it, by the same identity check.
    if (!process.listeners('uncaughtException').includes(onUncaughtException)) process.on('uncaughtException', onUncaughtException);
}

/**
 * Create this boot's shutdown object and install the rejection and uncaught-exception handlers (the
 * first step of startMultiChainBot). Plan 24-25 Task 3 (AUD-BUY-050, WR-06): the two-stage
 * SIGINT/SIGTERM handlers are installed here too, on this same object, so a Ctrl+C at any point of the
 * boot runs the graceful shutdown (in-flight-buy drain, closeDb) instead of Node's default kill (was:
 * installed by initMultiChainShutdownHandler at the very end of the boot). A stage whose resource
 * does not exist yet is skipped (shutdown.stage.skipped-not-started), and the boot stops at its next step.
 */
function createBootShutdown(): BootShutdown {
    const graceMs = readSigintGraceMs();
    const resources: ShutdownResources = {};
    const machine = createTwoStageShutdown({
        log,
        graceMs,
        cleanup: (b) => runShutdownCleanup(resources, graceMs, b),
    });
    bootShutdown = { machine, resources, graceMs };
    installUnhandledRejectionHandler();
    machine.install();
    return bootShutdown;
}

function initMultiChainShutdownHandler(shutdown: BootShutdown, apiServer?: { close: () => void }, telegramHandle?: TelegramListenerHandle): void {
    // The late resources join the registry the cleanup reads. The signals (Finding B layer 2,
    // D-SIGINT-TWO-STAGE) are on the same object since its creation (createBootShutdown, AUD-BUY-050).
    shutdown.resources.apiServer = apiServer;
    shutdown.resources.telegramHandle = telegramHandle;
}

// ---------------------------------------------------------------------------
// Entry point -- use multi-chain bot
// ---------------------------------------------------------------------------

if (require.main === module) {
    process.stderr.write(
        'Refusing to start: start the bot via src/main.ts (npx ts-node src/main.ts or npm start), which takes the single-instance process lock first (SAFE-04).\n',
    );
    process.exit(1);
}
