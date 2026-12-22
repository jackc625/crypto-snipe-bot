import { sendCtxAlert } from '../infra/notifier.ts';
import { updateTradeStatusById } from '../infra/db/index.ts';
import type { BroadcastHandle, FinalityHandler } from '../submission/mev/types.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import { stopMonitoringReorgedBuy } from '../exit/exitEngine.ts';
import type { ChainContext } from '../chain/index.ts';
import { FloorRefused } from '../submission/minOut.ts';
import { sleepMs } from './buyState.ts';
import { once } from '../infra/timers.ts';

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
export function skipIfNotWrappedNative(ctx: ChainContext, token0: string, token1: string, where: Record<string, unknown>): boolean {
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

export async function skipBuyNoFloor(ctx: ChainContext, token: string, route: 'v2' | 'v3', err: unknown): Promise<void> {
    const reason = err instanceof FloorRefused ? err.code : 'quote-failed';
    ctx.log.warn(
        { op: 'buy.skip.no-floor', token, route, reason, err: err instanceof Error ? err.message : String(err) },
        'Buy skipped: no real minimum output (the quote failed, quoted 0, or the floor rounds to 0); no retry',
    );
    await sendCtxAlert(ctx, `*Buy skipped: no price floor* (${route}, ${reason}) \`${token}\` -- nothing was sent`);
}

export function buyFinalityWatch(ctx: ChainContext, tokenAddress: string, deadlineSec: number, baselineBalance: bigint = 0n): BuyFinalityWatch {
    let settle!: (tradeId: number | null) => void;
    const bound = new Promise<number | null>((resolve) => (settle = resolve));
    const onFinality: FinalityHandler = async (outcome, info) => {
        if (outcome.kind === 'final') return;
        const tradeId = await Promise.race([
            bound,
            new Promise<null>((resolve) => {
                once(
                    'buy.finality-row-wait',
                    120_000,
                    () => {
                        resolve(null);
                    },
                    { unref: true },
                );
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
            const balance = await readContract(ctx, {
                address: tokenAddress,
                abi: ERC20_ABI,
                fn: 'balanceOf',
                args: [ctx.wallet.address],
                runner: ctx.wallet,
                role: 'held',
            });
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
        bind: (tradeId: number) => {
            settle(tradeId);
        },
        unbind: () => {
            settle(null);
        },
    };
}

/** AUD-BUY-018 (OD-32, D-16): a snipe's swap deadline window (s); every build takes now + this. */
const SNIPE_DEADLINE_SEC = 60;
export function freshSnipeDeadline(): number {
    return Math.floor(Date.now() / 1000) + SNIPE_DEADLINE_SEC;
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
export function emitSnipeFailClean(ctx: ChainContext, token: string, poolType: 'v2' | 'v3', feeTier: number | null, err: unknown, attempts: number): void {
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
