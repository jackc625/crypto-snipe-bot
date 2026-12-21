import type { Contract } from 'ethers';
import { ERC20_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import type { ChainContext, DexConfigV3 } from '../chain/index.ts';
import type { SellLockHeld } from '../infra/concurrency/exitManager.ts';
import type { PrivateSellResult } from '../submission/txManager.ts';
import type { ReconcileOutcome } from '../submission/mev/reconciliation.ts';
import { alertNoWait } from './log.ts';
import { SELL_TX_DEADLINE_SEC, PUBLIC_SELL_DEADLINE_SEC } from './sellPolicy.ts';
import { ExitAttemptRecorder } from './attemptRecorder.ts';
import { dustThresholdFor, teardownGenuineClose } from './positionMemory.ts';
import { executePublicFallbackSell } from './publicFallbackV2.ts';
import { executePublicFallbackSellV3 } from './publicFallbackV3.ts';
import type { FullSellRun } from './fullSell.steps.ts';

export async function guardOrFallback(
    ctx: ChainContext,
    run: FullSellRun,
    sellLock: SellLockHeld,
    token: Contract,
    balance: bigint,
    priv: PrivateSellResult,
    guard: { recon: ReconcileOutcome | null; held: bigint } | null,
    createdBlock: number,
): Promise<boolean | { txHash: string | null; soldAmountIn: bigint }> {
    const { tokenAddress, ref, position, nonClosing } = run;
    let txHash: string | null = null;
    let soldAmountIn: bigint = balance;

    if (priv.landed && priv.txHash) {
        // The private bundle landed (possibly late-reconciled by 21.1). Done.
        txHash = priv.txHash;
        run.sellDeadlineSec = Math.floor(Date.now() / 1000) + SELL_TX_DEADLINE_SEC;
        ctx.log.info({ token: tokenAddress, reason: run.reason, txHash, op: 'exit.full.private-landed' }, 'Private exit bundle landed');
    } else {
        // (2) NO-DOUBLE-SELL GUARD before going public (D-FALLBACK-NO-DOUBLE-SELL).
        // (2a) Reconcile the last private attempt against chain state. CR-02 fix
        // (21.2-12): priv.lastSignedHash/lastNonce are now the ACTUALLY-BROADCAST
        // tx the strategy sent (surfaced via the BroadcastHandle side-channel) —
        // NOT a throwaway local pre-sign — so reconcileInclusion probes a hash
        // that REALLY hit the chain and can actually detect a late land.
        //   * 'included'        → the private bundle landed late (the LADYS /
        //                         STOP-THE-LINE-02 false-negative class). ABORT the
        //                         public fallback and treat it as a landed sell.
        //   * 'landed-not-ours' → the nonce was consumed but our hash has no
        //                         receipt yet — we CANNOT prove our private sell
        //                         did NOT land. FAIL SAFE toward not-selling-twice
        //                         (CR-02 interim mitigation): do NOT run the public
        //                         fallback on the optimistic balanceOf snapshot;
        //                         keep monitoring (balanceOf truth re-decides
        //                         teardown). A double-sell is the unrecoverable
        //                         harm; a delayed retry is recoverable.
        //   * 'reverted'/'not-landed' → fall through to the balanceOf-truth guard
        //                         (2b): the sell genuinely did not consume the
        //                         tokens, so the re-fetched held balance is the
        //                         authoritative amount to sell.
        // A bounded window/poll from the sell-leg reconcile config.
        let privateInclusionInconclusive = false;
        // The guard's own reads, taken under the private sell's lock hold (above).
        const g: { recon: ReconcileOutcome | null; held: bigint } = guard ?? {
            recon: null,
            held: await readContract(ctx, {
                address: tokenAddress,
                abi: ERC20_ABI,
                fn: 'balanceOf',
                args: [ctx.wallet.address],
                runner: ctx.wallet,
                role: 'held',
            }),
        };
        const recon = g.recon;
        if (recon !== null) {
            if (recon.outcome === 'lost-race') {
                // The lender (the settling transaction the takeover raced) mined at that nonce: our sell
                // there can no longer land, so it did not sell. Not inconclusive: the balanceOf-truth
                // guard (2b) and the public fallback below go on, on the next nonce (the fallback's
                // takeover check settles a grant still open as lost-race).
                ctx.log.warn(
                    {
                        token: tokenAddress,
                        reason: run.reason,
                        signedTxHash: priv.lastSignedHash,
                        submittedNonce: priv.lastNonce,
                        minedPriorHash: recon.hash,
                        op: 'exit.fallback.lost-race',
                    },
                    'No-double-sell guard: the takeover lost the race (the settling transaction mined at its nonce) — our private sell did not land; going on to the public fallback',
                );
            } else if (recon.outcome === 'included') {
                txHash = recon.hash ?? priv.lastSignedHash ?? null;
                run.sellDeadlineSec = Math.floor(Date.now() / 1000) + SELL_TX_DEADLINE_SEC;
                ctx.log.info(
                    { token: tokenAddress, reason: run.reason, txHash, op: 'exit.fallback.aborted.late-land' },
                    'No-double-sell guard: the private bundle landed late — aborting the public fallback',
                );
                alertNoWait(
                    ctx,
                    `*[EXIT GUARD]* ${run.reason}: private bundle landed late (reconciled) — public fallback ABORTED ` + `to prevent a double-sell.`,
                );
            } else if (recon.outcome === 'landed-not-ours') {
                // The submitted nonce was consumed but our broadcast hash has no
                // receipt. We cannot prove the private sell did NOT land →
                // FAIL SAFE: do NOT run the public fallback (a double-sell is the
                // unrecoverable harm). Keep the position held + monitored; the
                // next poll (or anti-rug) re-evaluates against balanceOf truth.
                privateInclusionInconclusive = true;
                ctx.log.warn(
                    {
                        token: tokenAddress,
                        reason: run.reason,
                        signedTxHash: priv.lastSignedHash,
                        submittedNonce: priv.lastNonce,
                        op: 'exit.fallback.failsafe.inconclusive',
                    },
                    'No-double-sell guard: private inclusion INCONCLUSIVE (landed-not-ours) — failing SAFE, NOT running the public fallback (avoid double-sell)',
                );
                alertNoWait(
                    ctx,
                    `*[EXIT GUARD]* ${run.reason}: private inclusion is INCONCLUSIVE (nonce consumed, our receipt not visible) — ` +
                        `public fallback DEFERRED to avoid a double-sell. Position stays held + monitored; it will retry on the next ` +
                        `poll cycle (anti-rug always still fires). Remediation: inspect whether the private sell landed.`,
                );
            }
        }

        // CR-02 fail-safe (NF-01): an inconclusive private inclusion must NOT
        // proceed to the public fallback (a double-sell is the unrecoverable harm).
        // But do NOT bare-return — for an anti-rug exit the poll timer was cleared
        // BEFORE the sell (exitTrigger) and is never re-armed by a bare return, and
        // exit_failed_held is never persisted, so the still-held position would be
        // stranded at runtime AND dropped on restart (regressing S-1 / T-21.2-DROPRUG).
        // Apply the SAME balanceOf-truth teardown as the still-held/catch paths:
        // genuine close → tear down; still held → keep anti-rug + RE-ARM the poll
        // timer + persist exit_failed_held. The public fallback stays skipped either way.
        if (privateInclusionInconclusive) {
            const heldNow: bigint = g.held;
            const dustNow = await dustThresholdFor(ctx, tokenAddress, ref);
            if (heldNow <= dustNow) {
                // The nonce-consuming tx actually closed the position (our private
                // sell landed after all) — tear down as a genuine close.
                teardownGenuineClose(ctx, tokenAddress, ref);
                return true;
            }
            // Still held → KEEP anti-rug + re-arm the poll timer + persist
            // exit_failed_held (restart-resumable), exactly like the still-held path.
            await nonClosing(position, run.reason, 'private-inconclusive', { heldBalance: heldNow, heldAboveDust: true });
            return false;
        }

        // (2b) If still not resolved, balanceOf is the authoritative truth.
        // Re-fetch the on-chain held balance and sell ONLY what is still held.
        if (txHash === null) {
            const sold = await sellHeldBalance(ctx, run, sellLock, token, balance, g, createdBlock);
            if (sold === false) return false;
            ({ txHash, soldAmountIn } = sold);
        }
    }
    return { txHash, soldAmountIn };
}

async function sellHeldBalance(
    ctx: ChainContext,
    run: FullSellRun,
    sellLock: SellLockHeld,
    token: Contract,
    balance: bigint,
    g: { recon: ReconcileOutcome | null; held: bigint },
    createdBlock: number,
): Promise<false | { txHash: string | null; soldAmountIn: bigint }> {
    const { dex, tokenAddress, feeTier, ref, lockOpts, budget, position, attempt, nonClosing, markSellSigned, fallbackBeforeSend, adoptUpgrade } = run;
    let txHash: string | null = null;
    let soldAmountIn: bigint = balance;
    const held: bigint = g.held;
    if (held === 0n) {
        // Already sold (private landed, or a manual/competing sell). Abort
        // the public fallback — nothing to sell (T-21.2-SELLNOTHING).
        ctx.log.info(
            { token: tokenAddress, reason: run.reason, op: 'exit.fallback.aborted.zero-held' },
            'No-double-sell guard: re-fetched balance is 0 — aborting the public fallback (already sold)',
        );
        alertNoWait(ctx, `*[EXIT GUARD]* ${run.reason}: re-fetched balance is 0 — public fallback ABORTED (position already closed).`);
        // txHash stays null; the success teardown below treats it as a close.
        soldAmountIn = 0n;
    } else if (dex.dexType === 'v2') {
        // (3) PUBLIC-MEMPOOL FALLBACK (the GUARANTEED exit). Sell ONLY the
        // re-fetched held balance via the fee-on-transfer-safe router call,
        // reason-aware slippage, every submit nonce-locked. Plan 24-27 Task 2 (AUD-EXIT-030,
        // AUD-EXIT-031, D-250): floored at the net-of-tax quote and refused (exit.sell.no-floor)
        // when that quote fails or the floor would be 0, for every reason, exactly as the V3
        // fallback below: nothing is sent and the position stays held and armed; the private
        // sends already signed make it count once.
        run.fallbackRec = new ExitAttemptRecorder(ctx, tokenAddress, ref, 'fallback', held, createdBlock, PUBLIC_SELL_DEADLINE_SEC);
        budget?.check();
        // AUD-EXIT-037 (WR-12): a promotion since the private leg is adopted right before the fallback.
        adoptUpgrade();
        const v2 = await executePublicFallbackSell(
            ctx,
            sellLock,
            dex,
            token,
            tokenAddress,
            held,
            run.reason,
            ref,
            lockOpts,
            markSellSigned,
            run.fallbackRec,
            fallbackBeforeSend,
        );
        if (!v2.sent) {
            await nonClosing(position, run.reason, 'v2-fallback-no-floor', { countsAsFailure: attempt.signedAny, detail: v2.cause });
            return false;
        }
        soldAmountIn = held;
        txHash = v2.hash;
        run.sellDeadlineSec = Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC;
    } else {
        // Plan 24-17 Task 5 (AUD-EXIT-007, OD-40, D-35): the V3 public fallback, one
        // SwapRouter02 exactInputSingle whose amountOutMinimum is floorFromQuote of a fresh V3
        // quote of the held amount at the reason's slippage, settled under the leg's ceilings
        // (D-17, D-57/D-58 as the V2 fallback). Refused (exit.sell.no-floor) when that quote
        // fails or the floor would be 0: nothing is sent and the position stays held and
        // armed; the private sends already signed make it count once (case (b)).
        run.fallbackRec = new ExitAttemptRecorder(ctx, tokenAddress, ref, 'fallback', held, createdBlock, PUBLIC_SELL_DEADLINE_SEC);
        budget?.check();
        adoptUpgrade();
        const v3 = await executePublicFallbackSellV3(
            ctx,
            sellLock,
            dex as DexConfigV3,
            token,
            tokenAddress,
            held,
            feeTier as number,
            run.reason,
            ref,
            lockOpts,
            markSellSigned,
            run.fallbackRec,
            fallbackBeforeSend,
        );
        if (!v3.sent) {
            await nonClosing(position, run.reason, 'v3-fallback-no-floor', { countsAsFailure: attempt.signedAny, detail: v3.cause });
            return false;
        }
        soldAmountIn = held;
        txHash = v3.hash;
        run.sellDeadlineSec = Math.floor(Date.now() / 1000) + PUBLIC_SELL_DEADLINE_SEC;
    }
    return { txHash, soldAmountIn };
}
