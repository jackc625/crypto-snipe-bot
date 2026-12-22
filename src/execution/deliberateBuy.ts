import { Contract } from 'ethers';
import { BuyGasAboveMaxError } from '../submission/mev/types.ts';
import { ROUTER_ABI } from '../infra/abis.ts';
import { escalatePrivateBuy } from '../submission/txManager.ts';
import { withNonceLock } from '../infra/concurrency/nonceAuthority.ts';
import type { DexConfigV2, ChainContext } from '../chain/index.ts';
import { readEnvNumber } from '../config/envNumber.ts';
import { enforceEntryExitAffordability } from './affordabilityGate.ts';
import { isBuyPreempted, reportBuyPreempted } from './buyState.ts';
import { DeliberateBuyRefused, type DeliberateRun, type DeliberateBuyAuthorization, refuseDeliberateAttempt } from './deliberateGuards.ts';
import { cappedBuyBuilder } from './submitBuy.ts';
import { buyFinalityWatch, freshSnipeDeadline } from './buyFinality.ts';
import { resolveDeliberatePair, recordAndArmDeliberateBuy } from './deliberateRecord.ts';
import {
    type DeliberateBuyCall,
    deliberateBaseline,
    privateLegFloor,
    deliberateIntentHook,
    privateLegUnderLock,
    reconcilePrivateLeg,
    privateLegChainTruth,
} from './deliberateBuy.steps.ts';
import { deliberatePublicLeg } from './deliberateBuy.steps.publicleg.ts';

export async function deliberateBuyBody(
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

    const heldBalanceBefore = await deliberateBaseline(ctx, targetToken);

    const privMinOut = await privateLegFloor(ctx, dex.routerAddress, path, targetToken, amountInWei, deliberateSlippagePct);
    // AUD-BUY-018 (OD-32, D-16): each private attempt is rebuilt with its own fresh deadline.
    const privDeadline = freshSnipeDeadline();
    // Plan 24-13 Task 1 (D-12): the validity window an appended hash carries (each private attempt's own
    // swap deadline, then the public leg's), and the pair the intent records for a chain-truth recovery.
    const pairAddress = await resolveDeliberatePair(ctx, dex, targetToken, null);
    const call: DeliberateBuyCall = {
        targetToken,
        amountInWei,
        dex,
        run,
        authorization,
        path,
        deliberateSlippagePct,
        heldBalanceBefore,
        privDeadline,
        pairAddress,
        hookDeadline: privDeadline,
    };
    const intentHook = deliberateIntentHook(ctx, call);
    // AUD-TX-027 (OD-72, D-18): the private leg's gas limit is capped at the chain maxGasLimit; above it
    // the deliberate buy is refused before anything is signed (no public leg).
    const privBuyTxBuilder = cappedBuyBuilder(
        ctx,
        () => {
            const attemptDeadline = freshSnipeDeadline();
            privWatch.setDeadline(attemptDeadline);
            call.hookDeadline = attemptDeadline;
            return ctx.wallet.populateTransaction({
                to: dex.routerAddress,
                data: router.interface.encodeFunctionData('swapExactETHForTokens', [privMinOut, path, ctx.wallet.address, attemptDeadline]),
                value: amountInWei,
            });
        },
        targetToken,
        'deliberate-private',
        () => {
            refuseDeliberateAttempt(ctx, targetToken, amountInWei, authorization);
        },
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
            (held) => privateLegUnderLock(held, ctx, call, privBuyTxBuilder, attempts, privWatch, intentHook),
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
        const decided = await reconcilePrivateLeg(ctx, call, { lastSignedHash: priv.lastSignedHash, lastNonce: priv.lastNonce }, attempts);
        if (decided !== undefined) return decided;
    }

    if (!(await privateLegChainTruth(ctx, call, priv))) {
        return null;
    }

    return deliberatePublicLeg(ctx, call, router, intentHook, priv);
}
