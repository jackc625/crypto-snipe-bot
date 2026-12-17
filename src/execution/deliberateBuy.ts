import { ethers, Contract } from 'ethers';
import { sanitizeReason } from '../safety/honeypot/sanitize.ts';
import { sendCtxAlert } from '../infra/notifier.ts';
import { insertBuyIntent, appendIntentHash, getBuyIntent, ownIntentHashes } from '../infra/db/index.ts';
import type { SignedAttempt } from '../submission/mev/types.ts';
import { BuyGasAboveMaxError } from '../submission/mev/types.ts';
import { checkEntryExitAffordability } from '../risk/affordability.ts';
import { ROUTER_ABI, ERC20_ABI } from '../infra/abis.ts';
import { escalatePrivateBuy } from '../submission/txManager.ts';
import type { TransactionReceipt } from 'ethers';
// Phase 21.3 / Plan 21.3-03 (STOP-THE-LINE-05-B/C): the deliberate buy's
// no-double-buy guard reconciles the REAL broadcast hash via reconcileInclusion +
// buildReconcileConfig('buy') (the independent higher buy ceiling + confirm window
// from plan 01). Plan 24-11 Task 4 (AUD-BUY-003, D-09): both deliberate legs take their floor from
// the one helper floorFromQuote (src/utils/minOut.ts), not from the exit ladder's computePublicMinOut.
import { reconcileInclusion, buildReconcileConfig, startInclusionRecheck, publicFeeOverrides } from '../submission/mev/reconciliation.ts';
import { NonceLockError, withNonceLock } from '../infra/concurrency/nonceAuthority.ts';
import { settleUnderLock } from '../submission/txSettle.ts';
import type { DexConfigV2, ChainContext } from '../chain/index.ts';
import { releaseRiskBudget } from '../risk/riskManager.ts';
import { readEnvNumber, settingsEnv } from '../config/envNumber.ts';
import { FloorRefused, floorFromQuote, pctToBps } from '../submission/minOut.ts';
import { enforceEntryExitAffordability } from './affordabilityGate.ts';
import { inFlightBuys, isBuyPreempted, reportBuyPreempted } from './buyState.ts';
import {
    DeliberateBuyRefused,
    type DeliberateRun,
    type DeliberateBuyAuthorization,
    refuseDeliberateAtSign,
    refuseDeliberateAttempt,
    refuseDeliberateIfHeld,
} from './deliberateGuards.ts';
import { capBuyGasLimit, cappedBuyBuilder, takeoverAppendFailed } from './submitBuy.ts';
import { buyFinalityWatch, freshSnipeDeadline } from './buyFinality.ts';
import { deliberateFinality, resolveDeliberatePair, recordAndArmDeliberateBuy } from './deliberateRecord.ts';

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
