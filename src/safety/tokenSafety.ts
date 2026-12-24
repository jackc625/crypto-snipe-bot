import { ethers } from 'ethers';
import { asUnknown } from '../infra/guardReads.ts';
import { ERC20_ABI, ROUTER_ABI, PAIR_ABI, TOKEN_LIMITS_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import type { ChainContext } from '../chain/index.ts';
import { goplusLocks } from './providers/goplus.ts';
import { unicryptLocks } from './providers/unicrypt.ts';
import { mudraLocks } from './providers/mudra.ts';
import { computeLockedShare, LP_BURN_ADDRESSES, type LockRecord } from './providers/lockShare.ts';
import { readEnvNumber } from '../config/envNumber.ts';

// DELETED: checkHoneypot (Phase 24 plan 24-11, AUD-BUY-032, OD-30, D-14). The legacy single-chain
// honeypot.is reader returned data.isHoneypot as is, so an answer with no verdict read as safe; no
// code called it. The on-chain HoneypotChecker round trip (src/utils/honeypot) is the honeypot gate.

// Phase 24 plan 24-11 (AUD-BUY-013, OD-30, D-14): the legacy anti-bot selector scan isBlacklistedToken
// is deleted with its chain-aware twin (it could never match); the alerts say "Antibot: not checked".

// DELETED: the legacy single-chain safety functions isLiquidityLocked (with its private
// fallbackCheckBurned), checkTokenMetadata, simulateSwap, isLiquiditySufficient, isKnownBadToken and
// hasMaxWalletOrTxLimits (Phase 25 plan 25-14, AUD-BUY-026, CLEAN-02). They read the legacy
// single-chain CONFIG and no code called them (bot.ts imported them and never did). The chain
// banks use the ...ForChain functions below.

// DELETED: hasHighTransferTax (Phase 21.1 review-fix, WR-01). The single-chain
// twin of the already-removed hasHighTransferTaxForChain — and the MORE dangerous
// of the two. Its comment "static by default in ethers v6" was FALSE: it built a
// Wallet-SIGNER-connected router and called swapExactETHForTokens(0n, …, {value})
// WITHOUT .staticCall, i.e. a REAL on-chain buy at amountOutMin=0 inside a "safety
// check", then misread the TransactionResponse as a bigint[] so taxPercent=NaN and
// the gate never fired (broken math). Verified ZERO live callers in src/ (the
// chain banks use the *ForChain variants; this function was only imported, never
// invoked). Deleted entirely (function + the src/bot.ts import + the dead unit
// test) per D-DELETE-LEGACY / D-ROLLBACK — no re-introduction hazard. The
// authoritative buy+sell tax/honeypot gate is the on-chain simulateHoneypotRoundtrip
// (bot.ts:253 V2 / :566 V3, HONEY-07/09, fail-closed), unchanged.

// ---------------------------------------------------------------------------
// Chain-aware versions (dispatch based on ChainConfig.safetyApis)
// ---------------------------------------------------------------------------

// DELETED: checkHoneypotForChain (Phase 24 plan 24-11, AUD-BUY-032, OD-30, D-14), with the adapters it
// dispatched to (safetyProviders/honeypotIs.ts honeypotIsCheck, goplus.ts goplusHoneypotCheck): no
// buy path called it since plan 18-CR-01b, and both adapters read an answer with no verdict as
// "not a honeypot". The on-chain HoneypotChecker round trip is the honeypot gate.

/** The lock providers the V2 lock gate asks on this chain: its lock provider, plus GoPlus when GoPlus is its token-security provider. */
export function lockProvidersForChain(ctx: ChainContext): Array<'unicrypt' | 'mudra' | 'goplus'> {
    const providers: Array<'unicrypt' | 'mudra' | 'goplus'> = [ctx.chain.safetyApis.liquidityLock];
    if (asUnknown(ctx.chain.safetyApis.tokenSecurity) === 'goplus' && !providers.includes('goplus')) providers.push('goplus');
    return providers;
}

/**
 * Chain-aware V2 liquidity-lock gate: true only when at least LP_LOCK_MIN_PCT of the pair's LP supply
 * is held in active locks or burned.
 *
 * Phase 24 plan 24-11 (AUD-BUY-016, OD-30, D-14): the token is passed with the pair, because GoPlus
 * answers lock data for a token, not for an LP pair. Unicrypt and Mudra are asked about the pair, as
 * their APIs are keyed.
 *
 * Phase 24 plan 24-11 Task 10 (AUD-BUY-028, OD-30, D-14, D-15): the gate used to pass on ANY active
 * lock, whatever share of the LP it covered. Now:
 *   - every lock provider of the chain is asked (lockProvidersForChain: the chain's lock provider,
 *     and GoPlus where it is the token-security provider, so the share is summed across providers,
 *     D-15) and each returns normalized per-lock records; a provider that fails returns none;
 *   - in our own code, through the bounded HTTP provider, the gate reads the LP token's totalSupply,
 *     the LP balanceOf of every distinct locker the records name, and the burn addresses' balances;
 *   - computeLockedShare (src/utils/safetyProviders/lockShare.ts) counts only active locks with a
 *     reported amount, the maximum across providers per locker, capped at the locker's on-chain
 *     balance, plus burns once; the gate passes only if shareBps >= LP_LOCK_MIN_PCT x 100.
 * A totalSupply that cannot be read refuses (fail closed); a locker or burn balance that cannot be
 * read counts 0. A refusal logs op safety.lock.share-low with the measured share, the minimum and
 * every ignored lock.
 */
export async function isLiquidityLockedForChain(ctx: ChainContext, tokenAddress: string, pairAddress: string): Promise<boolean> {
    const providers = lockProvidersForChain(ctx);
    const reports = await Promise.all(
        providers.map((provider): Promise<LockRecord[]> => {
            if (provider === 'unicrypt') return unicryptLocks(ctx, pairAddress);
            if (provider === 'mudra') return mudraLocks(ctx, pairAddress);
            if (asUnknown(provider) === 'goplus') return goplusLocks(ctx, tokenAddress, pairAddress);
            throw new Error(`Unknown liquidity lock provider: ${String(asUnknown(provider))}`);
        }),
    );
    const locks = reports.flat();

    // Plan 28-07 (QUAL-03): the LP reads through readContract, role candidate (the pair of a token being evaluated).
    const pair = { address: pairAddress, abi: PAIR_ABI, runner: ctx.httpProvider, role: 'candidate' } as const;
    const lockers = [
        ...new Set(
            locks
                .map((l) => l.locker)
                .filter((l): l is string => l !== null && !LP_BURN_ADDRESSES.includes(l.toLowerCase()))
                .map((l) => l.toLowerCase()),
        ),
    ];
    const balanceOf = async (who: string): Promise<bigint | null> => {
        try {
            return await readContract(ctx, { ...pair, fn: 'balanceOf', args: [who] });
        } catch (err) {
            ctx.log.warn({ err, pair: pairAddress, holder: who, op: 'safety.lock.balance-unread' }, 'LP balance read failed; that holder counts 0');
            return null;
        }
    };
    let totalSupply: bigint;
    try {
        totalSupply = await readContract(ctx, { ...pair, fn: 'totalSupply', args: [] });
    } catch (err) {
        ctx.log.warn({ err, pair: pairAddress, op: 'safety.lock.supply-unread' }, 'LP totalSupply read failed; the lock gate refuses');
        return false;
    }
    const [custodyReads, burnReads] = await Promise.all([Promise.all(lockers.map(balanceOf)), Promise.all(LP_BURN_ADDRESSES.map(balanceOf))]);
    const custodyByLocker: Record<string, bigint> = {};
    lockers.forEach((locker, i) => {
        // Plan 28-12 (AC-13): a read missing from the list counts as a failed read (the locker is not counted).
        const b = custodyReads[i];
        if (b !== null && b !== undefined) custodyByLocker[locker] = b;
    });
    const burnBalances: Record<string, bigint> = {};
    LP_BURN_ADDRESSES.forEach((address, i) => {
        burnBalances[address] = burnReads[i] ?? 0n;
    });

    const share = computeLockedShare({ locks, custodyByLocker, burnBalances, totalSupply, now: Math.floor(Date.now() / 1000) });
    const minBps = readEnvNumber('LP_LOCK_MIN_PCT') * 100;
    const detail = {
        pair: pairAddress,
        token: tokenAddress,
        providers,
        shareBps: share.shareBps,
        minBps,
        lockedByLocker: Object.fromEntries(Object.entries(share.activeLockedByLocker).map(([k, v]) => [k, v.toString()])),
        burned: share.burned.toString(),
        totalSupply: totalSupply.toString(),
        ignored: share.ignored,
    };
    if (share.shareBps >= minBps) {
        ctx.log.info(detail, 'Liquidity lock share meets the minimum');
        return true;
    }
    ctx.log.info(
        { ...detail, op: 'safety.lock.share-low' },
        `Liquidity lock share ${share.shareBps} bps is below the minimum ${minBps} bps; the lock gate refuses`,
    );
    return false;
}

// DELETED: isBlacklistedTokenForChain (Phase 24 plan 24-11, AUD-BUY-013, OD-30, D-14). The anti-bot
// selector scan tested bytecode.includes("0xdd62ed3e") and two more "0x"-prefixed selectors; a
// bytecode string holds one "0x", at its start, so it could never match (true only on an RPC error),
// and 0xdd62ed3e is allowance(address,address), in every ERC-20, so stripping the prefix would block
// every token. Removed with its result in the alerts, which say "Antibot: not checked".

/**
 * Chain-aware token metadata check using ctx.httpProvider.
 */
export async function checkTokenMetadataForChain(ctx: ChainContext, tokenAddress: string): Promise<boolean> {
    // Plan 28-07 (QUAL-03): metadata through readContract, role candidate; tradingEnabled is a method
    // some tokens lack, role optional (D-06), and a failed read still counts as enabled.
    const token = { address: tokenAddress, abi: ERC20_ABI, args: [], runner: ctx.httpProvider, role: 'candidate' } as const;

    try {
        const [symbol, name, decimals, tradingEnabled] = await Promise.all([
            readContract(ctx, { ...token, fn: 'symbol' }),
            readContract(ctx, { ...token, fn: 'name' }),
            readContract(ctx, { ...token, fn: 'decimals' }),
            readContract(ctx, { ...token, fn: 'tradingEnabled', role: 'optional' }).catch(() => true),
        ]);

        if (!symbol || symbol.length < 2 || symbol.length > 10) return false;
        if (!name || name.length < 2) return false;
        // decimals is the uint8 as a bigint (ethers returns every integer as a bigint).
        if (decimals < 6n || decimals > 18n) return false;
        if (!tradingEnabled) return false;

        return true;
    } catch (e) {
        ctx.log.warn({ err: e, token: tokenAddress, check: 'metadata' }, 'Metadata check failed');
        return false;
    }
}

/**
 * Chain-aware swap simulation using chain-specific router and WETH.
 */
export async function simulateSwapForChain(ctx: ChainContext, dexRouter: string, tokenAddress: string): Promise<boolean> {
    const path = [ctx.chain.wethAddress, tokenAddress];
    const amountIn = ethers.parseEther(ctx.chain.snipeAmount);
    const amountOutMin = 0;
    const deadline = Math.floor(Date.now() / 1000) + 60;

    try {
        // Plan 28-07 (QUAL-03): the same staticCall through readContract, role shared (a router read).
        await readContract(ctx, {
            address: dexRouter,
            abi: ROUTER_ABI,
            fn: 'swapExactETHForTokens',
            args: [amountOutMin, path, ctx.wallet.address, deadline],
            runner: ctx.httpProvider,
            role: 'shared',
            overrides: { value: amountIn },
        });
        return true;
    } catch (e: unknown) {
        ctx.log.warn({ err: e, token: tokenAddress, check: 'swapSimulation' }, 'Swap simulation failed');
        return false;
    }
}

/**
 * Chain-aware liquidity sufficiency check using chain-specific WETH.
 */
export async function isLiquiditySufficientForChain(ctx: ChainContext, pairAddress: string): Promise<boolean> {
    // Plan 28-07 (QUAL-03): the pair reads through readContract, role candidate.
    const pair = { address: pairAddress, abi: PAIR_ABI, args: [], runner: ctx.httpProvider, role: 'candidate' } as const;

    try {
        // Plan 18-WR-02 fix-along: dropped the dead `pair.token1()` RPC call
        // (Promise.all awaited both but token1 was destructured-out and never
        // used). Saves one RPC round-trip per liquidity check.
        const token0 = await readContract(ctx, { ...pair, fn: 'token0' });

        // reserves[0] and reserves[1] are the Result's reserve0 and reserve1.
        const reserves = await readContract(ctx, { ...pair, fn: 'getReserves' });

        const wethReserve = token0.toLowerCase() === ctx.chain.wethAddress.toLowerCase() ? reserves[0] : reserves[1];

        const minRequired = ethers.parseEther('1');
        if (wethReserve < minRequired) {
            ctx.log.warn({ pair: pairAddress, wethReserve: wethReserve.toString(), check: 'liquidity' }, 'Insufficient liquidity');
            return false;
        }

        return true;
    } catch (e) {
        ctx.log.warn({ err: e, pair: pairAddress, check: 'liquidity' }, 'Error checking liquidity');
        return false;
    }
}

/**
 * Chain-aware known bad token check using ctx.httpProvider: true (refuse) when the address holds no
 * contract code. Phase 24 plan 24-25 Task 5 (AUD-BUY-055, 24-REVIEW.md IN-06): a getCode read that
 * fails also refuses (fail closed, as every other gate of the bank); it used to answer "not bad".
 */
export async function isKnownBadTokenForChain(ctx: ChainContext, tokenAddress: string): Promise<boolean> {
    try {
        const code = await ctx.httpProvider.getCode(tokenAddress);
        if (!code || code === '0x') {
            ctx.log.warn({ token: tokenAddress, check: 'knownBad' }, 'No contract found at token address');
            return true;
        }

        // The always-empty blocklist check was removed (plan 24-11, AUD-BUY-013, OD-30, D-14).
        return false;
    } catch (e) {
        ctx.log.warn({ err: e, token: tokenAddress, check: 'knownBad' }, 'Known-bad token check failed');
        return true;
    }
}

// ---------------------------------------------------------------------------
// DELETED: hasHighTransferTaxForChain (STOP-THE-LINE-01 + STOP-THE-LINE-03,
// plan 21.1-03, D-V3-TAX-REMOVE / D-V2-TAX-REMOVE / D-ROLLBACK).
//
// This chain-aware "transfer tax" check was removed from BOTH safety banks and
// then deleted entirely (zero callers). It was redundant AND harmful:
//   - REDUNDANT: simulateHoneypotRoundtrip runs on BOTH paths BEFORE the bank
//     (bot.ts:253 V2 / bot.ts:566 V3) and already enforces buy+sell tax
//     fail-closed via the on-chain HoneypotChecker (maxBuyTaxBps/maxSellTaxBps,
//     HONEY-07/09) — the authoritative tax/honeypot gate.
//   - HARMFUL (V2): it built a SIGNER-connected router and called
//     swapExactETHForTokens(0n, ..., {value: snipeAmount}) with NO .staticCall
//     — a REAL on-chain buy at amountOutMin=0 (uncapped slippage) on every V2
//     snipe — then misread the returned TransactionResponse as a bigint[] so
//     taxPercent=NaN -> `> 0.25` is false -> the gate NEVER fired (a silent
//     false-negative on top of the unwanted real buy / double-spend).
//   - BROKEN (V3): the V3 SwapRouter has no getAmountsOut, so the call reverted
//     -> catch returned true -> EVERY V3 buy aborted.
//
// The clean read-only sibling simulateSwapForChain (above) — which DOES use
// .staticCall — is intentionally KEPT (audited clean). Do NOT reintroduce a
// transfer-tax helper here: the on-chain roundtrip is the correct mechanism.
// ---------------------------------------------------------------------------

/**
 * Chain-aware max wallet/tx limits check using ctx.httpProvider.
 */
export async function hasMaxWalletOrTxLimitsForChain(ctx: ChainContext, tokenAddress: string): Promise<boolean> {
    // Plan 28-07 (QUAL-03): totalSupply through readContract, role candidate; the four limit probes
    // are methods some tokens lack, role optional (D-06), and a failed probe is still skipped.
    const token = { address: tokenAddress, abi: TOKEN_LIMITS_ABI, args: [], runner: ctx.httpProvider } as const;

    try {
        const totalSupply = await readContract(ctx, { ...token, fn: 'totalSupply', role: 'candidate' });

        const limits = ['maxWalletAmount', 'maxWallet', 'maxTxAmount', 'maxTransactionAmount'] as const;

        for (const fn of limits) {
            try {
                const limit = await readContract(ctx, { ...token, fn, role: 'optional' });
                const percent = Number(limit) / Number(totalSupply);

                ctx.log.debug({ token: tokenAddress, limitName: fn, percent: (percent * 100).toFixed(2), check: 'maxLimits' }, 'Token limit check');

                if (percent < 0.01) {
                    ctx.log.warn({ token: tokenAddress, limitName: fn, percent: (percent * 100).toFixed(2), check: 'maxLimits' }, 'Anti-bot limit detected');
                    return true;
                }
            } catch {
                // Method not found -- silently continue
            }
        }

        return false;
    } catch (e) {
        ctx.log.warn({ err: e, token: tokenAddress, check: 'maxLimits' }, 'Max wallet/tx check failed');
        return true;
    }
}

// ---------------------------------------------------------------------------
// REMOVED per Phase 18 plan 18-09 D-ROLLBACK (2026-05-22):
//   simulateSellForChain    — V2 sell-sim (balance=0 hard-block at every snipe)
//   simulateSellV3ForChain  — V3 sell-sim (vacuous-pass via early-return on zero balance)
// Both functions are gone entirely; no legacy fallback flag retained
// (D-ROLLBACK forbids any opt-in env switch or compatibility shim).
// Replacement is simulateHoneypotRoundtrip in src/utils/honeypot/index.ts,
// wired into bot.ts by plan 18-10.
// ---------------------------------------------------------------------------
