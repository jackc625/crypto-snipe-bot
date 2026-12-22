import { sendCtxAlert } from '../infra/notifier.ts';
import { getResumeExitMonitorTrades, getResumeAntiRugTrades } from '../infra/db/index.ts';
import { positionDexUnresolved, storedPositionDex } from '../chain/positionDex.ts';
import { positionKey, tradeRef } from '../chain/positionRef.ts';
import type { ChainContext } from '../chain/index.ts';
import { registerAntiRugPosition, startChainAntiRugListener } from '../anti-rug/detector.ts';
// Plan 25-17 (CLEAN-03): the registry reads and the rebind live in the anti-rug registry state leaf.
import { getRegisteredPositions } from '../anti-rug/registry.ts';
import { findAllowlistEntriesWithoutCode, verifyAllowlistAtStartup } from '../anti-rug/allowlist.ts';
import { restoreCircuitBreakers } from '../anti-rug/circuitBreaker.ts';
import { log } from '../infra/botLog.ts';
import { alertErrorText } from '../infra/escalate.ts';
import { isShuttingDown } from '../infra/shutdownState.ts';
import { clear, once } from '../infra/timers.ts';
import { alertAntiRugNotArmed } from '../execution/armPosition.ts';
import { rebaselineAtRestart } from './resumeExit.ts';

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
    if (pending) clear(pending);
    const timer = once(
        'antirug.allowlist-recheck',
        delayMs,
        () => {
            allowlistRechecks.delete(chain);
            void recheckAllowlist(ctx, delayMs);
        },
        { unref: true },
    );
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
            .catch((alertErr: unknown) => {
                ctx.log.error({ err: alertErr, op: 'antirug.alert.failed' }, 'Anti-rug alert could not be sent');
            });
        return;
    }
    // An entry with no code must never suppress an exit: drop it from the in-memory allowlist.
    for (const list of [ctx.chain.antiRug.allowlistV2, ctx.chain.antiRug.allowlistV3]) {
        for (let i = list.length - 1; i >= 0; i--) {
            const entry = list[i];
            if (entry !== undefined && noCode.some((e) => e.address.toLowerCase() === entry.address.toLowerCase())) list.splice(i, 1);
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
        .catch((alertErr: unknown) => {
            ctx.log.error({ err: alertErr, op: 'antirug.alert.failed' }, 'Anti-rug alert could not be sent');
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
    once('antirug.resume-retry', ctx.chain.blockTimeMs ?? 12_000, fn, { unref: true });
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
            .catch((alertErr: unknown) => {
                ctx.log.error({ err: alertErr, op: 'antirug.alert.failed' }, 'Anti-rug alert could not be sent');
            });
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
        .catch((alertErr: unknown) => {
            ctx.log.error({ err: alertErr, op: 'antirug.alert.failed' }, 'Anti-rug alert could not be sent');
        });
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
                .catch((alertErr: unknown) => {
                    ctx.log.error({ err: alertErr, op: 'antirug.alert.failed' }, 'Anti-rug alert could not be sent');
                });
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
                .catch((alertErr: unknown) => {
                    ctx.log.error({ err: alertErr, op: 'antirug.alert.failed' }, 'Anti-rug alert could not be sent');
                });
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
