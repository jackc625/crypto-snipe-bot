import { sendCtxAlert } from '../infra/notifier.ts';
import { getTradeById, getLpBaseline, getResumeExitMonitorTrades, closeZeroBalancePosition, hasUnresolvedExitAttempt } from '../infra/db/index.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import { resumeExitMonitor } from '../exit/exitEngine.ts';
import { positionDexUnresolved, storedPositionDex } from '../chain/positionDex.ts';
import { positionKey, tradeRef } from '../chain/positionRef.ts';
import type { ChainContext } from '../chain/index.ts';
// Phase 19 / Plan 19-05 — anti-rug wiring imports. snapshotLpBaseline writes
// the V2/V3 LP baseline at buy success; registerAntiRugPosition hooks the
// position into the per-chain WS dispatch; verifyAllowlistAtStartup is the
// D-LIST-VERIFY startup-time getCode() audit per chain;
// startChainAntiRugListener arms the WS lifecycle.
import { readLpBaseline, persistLpBaseline } from '../anti-rug/lpBaseline.ts';
import { registerAntiRugPosition } from '../anti-rug/detector.ts';
import { getRegisteredPositions } from '../anti-rug/registry.ts';
import { log } from '../infra/botLog.ts';
import { errText, escalate } from '../infra/escalate.ts';
import { isShuttingDown } from '../infra/shutdownState.ts';
import { once } from '../infra/timers.ts';
import { poolForTrade } from '../execution/intentCommon.ts';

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
        const step = readContract(ctx, {
            address: token,
            abi: ERC20_ABI,
            fn: 'balanceOf',
            args: [ctx.wallet.address],
            runner: ctx.wallet,
            role: 'held',
        }).then(async (balance) => {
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
    // Promise.allSettled keeps the order and length of steps, so outcomes[i] is step i's outcome.
    steps.forEach(({ ctx, token, tradeId }, i) => {
        const outcome = outcomes[i];
        if (outcome?.status !== 'rejected') return;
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

/** Restart re-baseline alerts already sent, per trade id and kind (one each per process). */
const rebaselineAlerted = new Map<number, Set<string>>();

function alertRebaselineOnce(ctx: ChainContext, tradeId: number, key: string, message: string): void {
    let keys = rebaselineAlerted.get(tradeId);
    if (!keys) rebaselineAlerted.set(tradeId, (keys = new Set()));
    if (keys.has(key)) return;
    keys.add(key);
    sendCtxAlert(ctx, message).catch((err: unknown) => {
        ctx.log.warn({ err, op: 'antirug.alert.failed', tradeId }, 'Anti-rug alert could not be sent');
    });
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
export function rebaselineAtRestart(ctx: ChainContext, trade: { id: number; token: string }): Promise<void> {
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
            once('antirug.rebaseline-retry', ctx.chain.blockTimeMs ?? 12_000, () => void run(), { unref: true });
        });
    return run().finally(() => {
        duringResume = false;
    });
}
