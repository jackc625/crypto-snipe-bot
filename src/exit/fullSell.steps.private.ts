import type { Contract, TransactionRequest } from 'ethers';
import { ERC20_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import { readEnvNumber, settingsEnv } from '../config/envNumber.ts';
import type { ChainContext } from '../chain/index.ts';
import { ExitAbort } from './exitBudget.ts';
import { markAntiRugAttempt, type SellLockHeld } from '../infra/concurrency/exitManager.ts';
import type { FinalityHandler } from '../submission/mev/types.ts';
import type { PrivateSellResult } from '../submission/txManager.ts';
import { reconcileInclusion, buildReconcileConfig, type ReconcileOutcome } from '../submission/mev/reconciliation.ts';
import { bundleTargetBlocks, waitPastTargetBlock } from '../submission/mev/flashbots.ts';
import { positionLogFields } from '../chain/positionRef.ts';
import { nonceLockOptsForExit, privateAttemptBudget, SELL_TX_DEADLINE_SEC } from './sellPolicy.ts';
import { privateSellSignedHook, attemptCreatedBlock, ExitAttemptRecorder } from './attemptRecorder.ts';
import { exitLegForReason, submitPrivateSell, type PrivateSellUpgrade } from './sellTx.ts';
import { emergencySellFloor } from './sellFloor.ts';
import { privateMissAlert } from './positionMemory.ts';
import type { FullSellRun } from './fullSell.steps.ts';

export async function sellPrivately(
    ctx: ChainContext,
    run: FullSellRun,
    sellLock: SellLockHeld,
    token: Contract,
    balance: bigint,
    txBuilder: () => Promise<TransactionRequest>,
    gasMultiplier: number | undefined,
    onSellFinality: FinalityHandler,
): Promise<{ priv: PrivateSellResult; guard: { recon: ReconcileOutcome | null; held: bigint } | null; createdBlock: number }> {
    const { dex, tokenAddress, feeTier, ref, lockOpts, budget, ticket, markSigned, adoptUpgrade } = run;
    // (1) PRIVATE escalation with the INDEPENDENT sell-leg ceiling, reason-aware
    // attempt budget (anti-rug → 1 quick attempt; routine → MEV_SELL_FALLBACK_
    // ATTEMPTS). escalatePrivateSell normalizes not-landed into a structured
    // result (it does NOT throw) so the ladder can fall through to the public
    // fallback — the GUARANTEED inclusion lever (D-EXIT-INCLUSION).
    const attempts = privateAttemptBudget(run.reason);
    // INT-NONCE-SELL fix (v6.17 milestone audit): submit the private sell
    // through the per-wallet nonce lock (submitPrivateSell), mirroring the buy
    // seam. Previously this called escalatePrivateSell directly — the ONE
    // signing site executeFullSell left outside withNonceLock after the CR-01
    // worker fix removed the outer lock (D-NONCE-AUTHORITY-ALL).
    if (run.reason === 'anti-rug') markAntiRugAttempt(ctx.chain.name, tokenAddress);
    const upgrade: PrivateSellUpgrade | undefined =
        ticket && run.reason !== 'anti-rug'
            ? {
                  ticket,
                  antiRug: () => ({ attempts: privateAttemptBudget('anti-rug'), gasMultiplier: ctx.chain.antiRug.gasMultiplier }),
                  onAntiRugAttempt: () => {
                      markAntiRugAttempt(ctx.chain.name, tokenAddress);
                  },
              }
            : undefined;
    // AUD-TX-010 (OD-55, D-17): the sell is priced on its leg (the anti-rug leg for an anti-rug exit).
    // Plan 24-17 Task 10 (AUD-EXIT-017, D-36): the private sell's exit attempt, recorded synchronously with its
    // first signed hash before any send (the strategy's onSigned).
    const createdBlock = await attemptCreatedBlock(ctx);
    const pRec = new ExitAttemptRecorder(ctx, tokenAddress, ref, run.reason === 'anti-rug' ? 'antirug' : 'full', balance, createdBlock, SELL_TX_DEADLINE_SEC);
    run.privRec = pRec;
    // Plan 24-18 Task 6 (AUD-API-004, D-48): right before the private sell is signed (its build, inside the
    // swap's locked body) a dashboard sell checks its budget, and Emergency Sell All takes its 15% floor
    // again from a fresh quote (the quote before the lock may be blocks old); with no usable quote nothing is
    // signed (no-sell-quote). The budget is checked again after that quote returns.
    const baseBuilder = txBuilder;
    const sellBuilder =
        budget === undefined && run.reason !== 'operator-emergency'
            ? baseBuilder
            : async (): Promise<TransactionRequest> => {
                  budget?.check();
                  if (run.reason === 'operator-emergency' && ticket?.promoted !== true) {
                      const g = await emergencySellFloor(ctx, { dex, tokenAddress, feeTier, ref }, balance);
                      if (!g.ok) throw new ExitAbort('no-sell-quote', g.cause);
                      run.routineFloor = g.floor;
                      ctx.log.info(
                          {
                              token: tokenAddress,
                              reason: run.reason,
                              ...positionLogFields(ref),
                              amountIn: balance.toString(),
                              quote: g.quote.toString(),
                              floor: g.floor.toString(),
                              slippageBps: g.slippageBps,
                              op: 'exit.sell.floor-requoted',
                          },
                          'Emergency sell floor taken again from a fresh quote right before the sell is signed',
                      );
                  }
                  budget?.check();
                  return baseBuilder();
              };
    // Plan 24-27 Task 4 (AUD-EXIT-034, CR-09): the no-double-sell guard's reconcile (2a) and balance re-read
    // (2b) run inside the private sell's lock hold (submitPrivateSell's afterMiss): a buy or any other op of
    // the wallet that would sign at the nonce the missed attempt left free waits until the guard decided.
    let guard: { recon: ReconcileOutcome | null; held: bigint } | null = null;
    // Plan 24-28 Task 2 (AUD-API-022, 24-REVIEW.md WR-39, D-06): a dashboard sell's budget is checked again right
    // after the strategy signed the attempt and before anything of it is sent (the strategy's onSigned hook, inside
    // this sell's wallet lock): the strategy's own reads after the build (nonce, fees) can outlast the budget, and a
    // budget that ended there signs nothing that reaches the network (the throw stops the attempt before its send;
    // the exit ends budget-expired). Plan 24-30 (AUD-TX-052, D-600): a bloXroute nonce cancel's transfer is recorded
    // on the attempt, tagged; it is not this sell, so no budget check and the sell is not marked signed by it. Plan
    // 24-31 (T-24-11213, D-635): the same for a D-57 taker's transaction tagged takeover (privateSellSignedHook).
    const priv = await submitPrivateSell(
        ctx,
        sellBuilder,
        attempts,
        gasMultiplier,
        onSellFinality,
        { ...nonceLockOptsForExit(run.reason, 'sell', ticket), ...lockOpts },
        upgrade,
        exitLegForReason(run.reason),
        privateSellSignedHook({ onSigned: pRec.onSigned, markSigned, budget }),
        (prior) => {
            pRec.contest(prior);
        },
        async (missed) => {
            let recon: ReconcileOutcome | null = null;
            if (missed.lastSignedHash && missed.lastNonce != null) {
                const rcfg = buildReconcileConfig(settingsEnv(), ctx.chain.gas.maxGasLimit, attempts, 'sell', ctx.chain);
                // Plan 24-31 (AUD-EXIT-050, 24-REVIEW.md CR-22, D-625; replaces D-466): no second confirm window
                // under the lock. The escalation already ran the window on this attempt. When the last attempt is
                // a Flashbots bundle, wait only until the head is past its last target block (after it the bundle
                // cannot land), then reconcile once with window 0 and release. The wait's bound is elapsed time from
                // existing settings: the head is past lastTargetBlock (that head + MEV_BUY_TARGET_BLOCKS) about
                // MEV_BUY_TARGET_BLOCKS + 1 block times after the read that planned it, and RPC_TIMEOUT_MS covers
                // that read and propagation. waitForHead fixes its end when it starts, logs a failed read and polls
                // on within the bound, and never sleeps past the end, so a failed or non-advancing head read cannot
                // extend it (the wait ends at the bound plus at most the one head read in flight). A release at the
                // bound while the last bundle could still land in a late block is safe: under the lock the public
                // fallback signs at the same nonce, so a late private landing and the fallback cannot both mine.
                if (missed.lastTargetBlock !== undefined) {
                    const plannedAt = missed.lastTargetPlannedAt ?? Date.now();
                    const boundMs = Math.max(0, plannedAt + (bundleTargetBlocks() + 1) * ctx.chain.blockTimeMs + readEnvNumber('RPC_TIMEOUT_MS') - Date.now());
                    const end = await waitPastTargetBlock(ctx.httpProvider, missed.lastTargetBlock, boundMs, rcfg.pollMs);
                    ctx.log.info(
                        {
                            token: tokenAddress,
                            reason: run.reason,
                            end,
                            lastTargetBlock: missed.lastTargetBlock,
                            boundMs,
                            signedTxHash: missed.lastSignedHash,
                            submittedNonce: missed.lastNonce,
                            op: 'exit.guard.target-wait',
                        },
                        end === 'passed'
                            ? "No-double-sell guard: the last private attempt's last target block has passed; reconciling it once"
                            : "No-double-sell guard: the bound for the last private attempt's last target block passed; reconciling it once (the public fallback signs at the same nonce)",
                    );
                }
                // AUD-TX-051 (CR-14, D-57): a last attempt that is a takeover left unsettled is reconciled
                // against its lender's receipts too (one nonce, one transaction).
                recon = await reconcileInclusion(
                    missed.lastSignedHash,
                    missed.lastNonce,
                    ctx.wallet,
                    ctx.httpProvider,
                    0,
                    rcfg.pollMs,
                    missed.lastLenderHashes !== undefined && missed.lastLenderHashes.length > 0 ? { lenderHashes: missed.lastLenderHashes } : {},
                );
            }
            const held: bigint =
                recon?.outcome === 'included'
                    ? -1n
                    : await readContract(ctx, {
                          address: tokenAddress,
                          abi: ERC20_ABI,
                          fn: 'balanceOf',
                          args: [ctx.wallet.address],
                          runner: ctx.wallet,
                          role: 'held',
                      });
            guard = { recon, held };
        },
    );
    adoptUpgrade();
    // Plan 24-27 slice 6 (AUD-EXIT-047): a private escalation that ended missed is alerted here, once per failure
    // streak, naming what the exit does next (the helper no longer alerts it on every poll).
    if (!priv.landed && priv.missed) privateMissAlert(ctx, tokenAddress, ref, run.reason, priv.missed);
    return { priv, guard, createdBlock };
}
