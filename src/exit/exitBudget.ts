// src/utils/exitBudget.ts
// Phase 24 plan 24-18 Task 6 (AUD-API-004, OD-65, D-48): the per-position wall-clock budget of a dashboard
// sell (Emergency Sell All, force-sell), passed to executeFullSell as a function parameter.
//
// The clock starts when the FIRST lock acquisition executeFullSell makes for the position begins its body: the
// exit-time approval wrap when the allowance is short (started right before the approval would be signed), else
// the swap's acquisition (started at its body's first statement). Time spent waiting for the wallet lock before
// that never counts. Every locked body of the exit checks the budget at its start (withNonceLock's atBody hook)
// and again right before each signature (the approval, the private sell's build); once it has expired the body
// returns without signing ({@link ExitAbort} 'budget-expired'), so a step not yet broadcast never runs later. A
// takeover body counts like any other: an expired budget leaves its grant unsettled (24-05 passes the nonce on).

import type { ChainContext } from '../chain/index.ts';
import { readEnvNumber, settingsEnv } from '../config/envNumber.ts';
import { bundleTargetBlocks } from '../submission/mev/flashbots.ts';
import { buildReconcileConfig, reconcileInclusionBoundMs } from '../submission/mev/reconciliation.ts';
import type { NonceLockTicket } from '../infra/concurrency/nonceAuthority.ts';
import { publicTxWaitMs } from '../submission/txSettle.ts';

import { ExitAbort } from '../submission/exitAbort.ts';

export { ExitAbort, isExitAbort, type ExitAbortWhy } from '../submission/exitAbort.ts';

export interface ExitBudget {
    /** The budget's length in ms. */
    readonly ms: number;
    /** Epoch ms the clock started, or null while no body has started it. */
    readonly startedAt: number | null;
    /** Which acquisition started the clock. */
    readonly startedBy: 'approval-acquisition' | 'sell-acquisition' | null;
    /** True once any locked body of the exit ran (the position is no longer waiting for the wallet). */
    readonly bodyEntered: boolean;
    /** True once a sell (private or public) of the exit was signed: from then on an expiry means settling. */
    readonly sellSigned: boolean;
    /**
     * Plan 24-28 Task 1 (AUD-API-030, IN-41): the exit run's nonce-lock ticket once the exit made it (every
     * acquisition of the run carries it), else null. The job reads from it whether the exit waits for the wallet.
     */
    readonly ticket: NonceLockTicket | null;
    /** True once the clock started and `ms` has passed. */
    expired(): boolean;
    /** Start the clock (a repeat call changes nothing). */
    begin(by: 'approval-acquisition' | 'sell-acquisition'): void;
    /** Throw ExitAbort('budget-expired') when expired. */
    check(): void;
    /** Mark a locked body entered. */
    enter(): void;
    /** Mark a sell signed. */
    markSellSigned(): void;
    /** Attach the exit run's ticket (a repeat call changes nothing). */
    attachTicket(ticket: NonceLockTicket): void;
}

export function createExitBudget(ms: number): ExitBudget {
    let startedAt: number | null = null;
    let startedBy: ExitBudget['startedBy'] = null;
    let bodyEntered = false;
    let sellSigned = false;
    let ticket: NonceLockTicket | null = null;
    const budget: ExitBudget = {
        ms,
        get startedAt() {
            return startedAt;
        },
        get startedBy() {
            return startedBy;
        },
        get bodyEntered() {
            return bodyEntered;
        },
        get sellSigned() {
            return sellSigned;
        },
        get ticket() {
            return ticket;
        },
        expired: () => startedAt !== null && Date.now() - startedAt >= ms,
        begin: (by) => {
            if (startedAt !== null) return;
            startedAt = Date.now();
            startedBy = by;
        },
        check: () => {
            if (budget.expired()) throw new ExitAbort('budget-expired', `the position's ${ms} ms budget expired before this step was signed`);
        },
        enter: () => {
            bodyEntered = true;
        },
        markSellSigned: () => {
            sellSigned = true;
        },
        attachTicket: (t) => {
            if (ticket === null) ticket = t;
        },
    };
    return budget;
}

/**
 * The budget of one dashboard sell on `ctx`'s chain (D-48), from existing keys only (no new key). It must cover
 * everything an exit waits before its last signature, so the job's own public fallback is never cut off:
 *   - each private attempt: the bundle's target blocks x the chain's block time + RPC_TIMEOUT_MS (its slots and
 *     its send), then the attempt's own not-landed decision, a reconcileInclusion over the sell leg's confirm
 *     window (submitWithReconciliation);
 *   - the miss confirmation: the no-double-sell guard (exitEngine executeFullSell, guard 2a, inside the private
 *     sell's lock hold). Plan 24-31 (AUD-EXIT-050, CR-22, D-625): it no longer runs a second confirm window. It
 *     waits only for the residual time to the last attempt's last target block, which ends by
 *     lastTargetPlannedAt + (MEV_BUY_TARGET_BLOCKS + 1) x block time + RPC_TIMEOUT_MS plus one head read. That
 *     wait lies inside the last attempt's own term: its target blocks x block time and RPC_TIMEOUT_MS for the slots
 *     and the send, then a confirm bound of the window plus four RPC bounds, which covers the extra block time and
 *     head read because the window is at least one block time (the default 45000 ms, D-626's 12000 ms floor, and
 *     no chain's block time above 12000 ms). Then one window-0 reconcile (reconcileInclusionBoundMs(0)) and the
 *     balance re-read (one RPC call), inside this term, which keeps its earlier value (a full confirm bound and
 *     one RPC bound) unchanged;
 *   - one public settle (PUBLIC_TX_WAIT_MS): a fallback approval that must settle before the fallback sell.
 * The confirm window is read exactly as the guard reads it (buildReconcileConfig, the sell leg, MEV_CONFIRM_WINDOW_MS)
 * and a reconcile's longest run is reconcileInclusionBoundMs. Emergency Sell All passes 1 (its anti-rug speed: one
 * private attempt). Once a sell is signed an expiry only marks the position settling (src/api/emergencyJob.ts).
 */
export function dashboardSellBudgetMs(ctx: ChainContext, attempts = 1): number {
    const rpc = readEnvNumber('RPC_TIMEOUT_MS');
    const confirm = reconcileInclusionBoundMs(buildReconcileConfig(settingsEnv(), ctx.chain.gas.maxGasLimit, attempts, 'sell', ctx.chain).confirmWindowMs);
    const attempt = bundleTargetBlocks() * ctx.chain.blockTimeMs + rpc + confirm;
    const missConfirmation = confirm + rpc;
    return attempts * attempt + missConfirmation + publicTxWaitMs();
}

/**
 * Plan 24-27 Task 1 (AUD-EXIT-032, 24-REVIEW.md CR-07): the longest an exit with `attempts` private attempts can
 * take on `ctx`'s chain before its public fallback's last lock acquisition. Each exit watchdog gives up at this
 * bound, never below WATCHDOG_BUDGET_MS (src/exitEngine.ts exitGiveUpMs). It adds three things to
 * {@link dashboardSellBudgetMs} (the attempts, the miss confirmation and one public settle):
 *   - a takeover (D-57). The first attempt may be signed on a nonce lent by a settling transaction. The taker's
 *     own confirm window runs before the helper's reconcile window. A lost race re-signs once on the next nonce,
 *     outside the attempt budget (D-409). That is one more confirm bound and one more attempt;
 *   - on a bloXroute chain (BSC), a cancel per attempt, the re-signed one included. An attempt whose relayed
 *     transaction is still open is cancelled by a public 0-value transfer, settled inside the wallet lock (D-426)
 *     before the next attempt or the fallback. That is one public settle and one replacement (the D-05 ladder). A
 *     cancel whose replacement the gas ceiling blocks keeps the lock with the wallet marked stuck and alerted
 *     (D-05); no bound covers that;
 *   - a margin of four RPC bounds for the fallback's own reads before it signs (balance, allowance, quote, fees).
 */
export function exitLadderBudgetMs(ctx: ChainContext, attempts: number): number {
    const rpc = readEnvNumber('RPC_TIMEOUT_MS');
    const confirm = reconcileInclusionBoundMs(buildReconcileConfig(settingsEnv(), ctx.chain.gas.maxGasLimit, attempts, 'sell', ctx.chain).confirmWindowMs);
    const attempt = bundleTargetBlocks() * ctx.chain.blockTimeMs + rpc + confirm;
    const takeover = confirm + attempt;
    const cancels = ctx.chain.mevStrategy === 'bloxroute' ? (attempts + 1) * 2 * publicTxWaitMs() : 0;
    return dashboardSellBudgetMs(ctx, attempts) + takeover + cancels + 4 * rpc;
}
