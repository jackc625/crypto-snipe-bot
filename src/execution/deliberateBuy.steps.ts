import { sanitizeReason } from '../safety/honeypot/sanitize.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { insertBuyIntent, appendIntentHash } from '../infra/db/index.ts';
import type { SignedAttempt } from '../submission/mev/types.ts';
import { ERC20_ABI, ROUTER_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import { escalatePrivateBuy, type PrivateBuyResult } from '../submission/txManager.ts';
// Phase 21.3 / Plan 21.3-03 (STOP-THE-LINE-05-B/C): the deliberate buy's
// no-double-buy guard reconciles the REAL broadcast hash via reconcileInclusion +
// buildReconcileConfig('buy') (the independent higher buy ceiling + confirm window
// from plan 01). Plan 24-11 Task 4 (AUD-BUY-003, D-09): both deliberate legs take their floor from
// the one helper floorFromQuote (src/utils/minOut.ts), not from the exit ladder's computePublicMinOut.
import { reconcileInclusion, buildReconcileConfig, startInclusionRecheck } from '../submission/mev/reconciliation.ts';
import type { NonceLockHeld } from '../infra/concurrency/nonceAuthority.ts';
import type { DexConfigV2, ChainContext } from '../chain/index.ts';
import { releaseRiskBudget } from '../risk/riskManager.ts';
import { settingsEnv } from '../config/envNumber.ts';
import { FloorRefused, floorFromQuote, pctToBps, v2QuoteOut } from '../submission/minOut.ts';
import { inFlightBuys } from './buyState.ts';
import {
    DeliberateBuyRefused,
    type DeliberateRun,
    type DeliberateBuyAuthorization,
    refuseDeliberateAtSign,
    refuseDeliberateIfHeld,
} from './deliberateGuards.ts';
import { takeoverAppendFailed } from './submitBuy.ts';
import { buyFinalityWatch } from './buyFinality.ts';
import { deliberateFinality, recordAndArmDeliberateBuy } from './deliberateRecord.ts';

export interface DeliberateBuyCall {
    readonly targetToken: string;
    readonly amountInWei: bigint;
    readonly dex: DexConfigV2;
    readonly run: DeliberateRun;
    readonly authorization: DeliberateBuyAuthorization | undefined;
    readonly path: string[];
    readonly deliberateSlippagePct: number;
    readonly heldBalanceBefore: bigint;
    readonly privDeadline: number;
    readonly pairAddress: string;
    hookDeadline: number;
}

export async function deliberateBaseline(ctx: ChainContext, targetToken: string): Promise<bigint> {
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
        heldBalanceBefore = await readContract(ctx, {
            address: targetToken,
            abi: ERC20_ABI,
            fn: 'balanceOf',
            args: [ctx.wallet.address],
            runner: ctx.httpProvider,
            role: 'buying',
        });
    } catch (err) {
        ctx.log.warn(
            { err, token: targetToken, op: 'buy.deliberate.baseline-balance-failed' },
            'Deliberate buy: pre-buy balanceOf snapshot failed — chain-truth will compare against an assumed-0 baseline (conservative / fail-closed)',
        );
    }
    return heldBalanceBefore;
}

export async function privateLegFloor(
    ctx: ChainContext,
    routerAddress: string,
    path: string[],
    targetToken: string,
    amountInWei: bigint,
    deliberateSlippagePct: number,
): Promise<bigint> {
    // (1) Build the PRIVATE buy tx (swapExactETHForTokens — the standard private
    // snipe buy shape). Quote → slippage-adjusted minOut through the one floor helper
    // (floorFromQuote, integer basis points), so the private and public legs agree.
    // Plan 24-11 Task 4 (AUD-BUY-003, OD-15, D-27, D-09): a private-quote failure, a quote of 0
    // or a floor that rounds to 0 REFUSES the buy (DeliberateBuyRefused, nothing is sent). Was
    // (IN-03): the private leg went out with minOut 0, accepting any output.
    let privMinOut: bigint;
    try {
        // Plan 28-06 (QUAL-03): through readContract (role shared), from the wallet as the router Contract did.
        const amounts = await readContract(ctx, {
            address: routerAddress,
            abi: ROUTER_ABI,
            fn: 'getAmountsOut',
            args: [amountInWei, path],
            runner: ctx.wallet,
            role: 'shared',
        });
        privMinOut = floorFromQuote(v2QuoteOut(amounts), pctToBps(deliberateSlippagePct));
    } catch (err) {
        const reason = err instanceof FloorRefused ? err.code : sanitizeReason(err instanceof Error ? err.message : String(err));
        ctx.log.error(
            { token: targetToken, op: 'buy.deliberate.quote-failed', reason },
            'Deliberate buy REFUSED: the private-leg quote gives no floor (failed, 0, or rounds to 0); nothing was sent',
        );
        throw new DeliberateBuyRefused(`quote failed: ${reason}; no buy was sent`);
    }
    return privMinOut;
}

export function deliberateIntentHook(ctx: ChainContext, call: DeliberateBuyCall): (a: SignedAttempt) => void {
    const { run, targetToken } = call;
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
                    : { hash: a.hash, nonce: a.nonce, deadlineTs: call.hookDeadline };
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
    return intentHook;
}

export async function privateLegUnderLock(
    held: NonceLockHeld,
    ctx: ChainContext,
    call: DeliberateBuyCall,
    privBuyTxBuilder: Parameters<typeof escalatePrivateBuy>[0],
    attempts: number,
    privWatch: ReturnType<typeof buyFinalityWatch>,
    intentHook: (a: SignedAttempt) => void,
): Promise<PrivateBuyResult> {
    const { targetToken, amountInWei, dex, run, authorization, pairAddress } = call;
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
}

export async function reconcilePrivateLeg(
    ctx: ChainContext,
    call: DeliberateBuyCall,
    priv: { lastSignedHash: string; lastNonce: number },
    attempts: number,
): Promise<string | null | undefined> {
    const { targetToken, amountInWei, dex, run, heldBalanceBefore, privDeadline, pairAddress } = call;
    const rcfg = buildReconcileConfig(settingsEnv(), ctx.chain.gas.maxGasLimit, attempts, 'buy', ctx.chain);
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
    return undefined;
}

export async function privateLegChainTruth(ctx: ChainContext, call: DeliberateBuyCall, priv: PrivateBuyResult): Promise<boolean> {
    const { targetToken, heldBalanceBefore } = call;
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
    const heldBalanceNow = await readContract(ctx, {
        address: targetToken,
        abi: ERC20_ABI,
        fn: 'balanceOf',
        args: [ctx.wallet.address],
        runner: ctx.httpProvider,
        role: 'buying',
    });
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
        return false;
    }
    return true;
}
