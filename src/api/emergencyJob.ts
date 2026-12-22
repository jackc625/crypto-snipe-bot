// src/api/emergencyJob.ts
// Phase 24 plan 24-18 Task 6 (AUD-API-004, OD-65, D-48, D-17, D-58): Emergency Sell All as one bounded,
// idempotent background job with progress.
//
// POST /api/controls/emergency-sell starts the job and answers its id at once; a press while a job runs answers
// that job's id (one job, one sell per position). The job sells the selected positions one after another through
// executeFullSell with reason operator-emergency (anti-rug speed: one private attempt, the anti-rug gas
// multiplier, the 15% floor from the net sell quote, the anti-rug leg and ceiling, the priority lane, and the D-58
// takeover of a settling public transaction). The job takes NO lock of its own: executeFullSell's two acquisitions
// take the wallet lock themselves (an outer lock would make them re-entrant).
//
// Each position has a wall-clock budget (src/utils/exitBudget.ts, from existing keys). What a position reads:
//   queued                 not started yet;
//   waiting-for-wallet     its first acquisition waits for the wallet lock (reason: the op holding it); bounded by
//                          the priority lock wait (NONCE_LOCK_PRIORITY_WAIT_MS), which ends it failed-held with
//                          reason `wallet-busy (<holder op>)`;
//   blocked                its wallet's stuck mark reads takeoverBlocked (24-12: not even the anti-rug ceiling fits a
//                          valid replacement of the stuck transaction): reason `wallet-stuck on nonce <n> (held by
//                          <owner op>)`; it spends no budget and is attempted again automatically once the mark clears;
//   selling                its exit runs (its budget may be running);
//   settling               its budget expired after its sell was broadcast: the D-04 settle goes on and its outcome is
//                          written in when it arrives (`late` true);
//   sold                   closed (txHash, `late` when it closed after its budget expired);
//   failed-held            still held, with the reason (budget-expired, no-sell-quote, wallet-busy (...), the sell
//                          lock held by another exit, an exit error, ...); not an exit_failed_held write;
//   skipped                not attempted (its chain is not running in this process).
// The job's status is finished only when no position is queued, waiting-for-wallet, blocked, selling or settling.

import type { ChainContext } from '../chain/index.ts';
import { readNow } from '../infra/guardReads.ts';
import { executeFullSell, type FullSellReport } from '../exit/exitEngine.ts';
import { createExitBudget, dashboardSellBudgetMs, type ExitBudget } from '../exit/exitBudget.ts';
import { clearAllTimersForToken } from '../infra/concurrency/exitManager.ts';
import { getStuckWallets, nonceLockHolderOp, ticketLockWait } from '../infra/concurrency/nonceAuthority.ts';
import { logger } from '../infra/logger.ts';
import { delay } from '../infra/timers.ts';
import { positionDexUnresolved, storedPositionDex } from '../chain/positionDex.ts';
import { tradeRef } from '../chain/positionRef.ts';

const log = logger.child({ module: 'api:emergency-job' });

type JobPositionState = 'queued' | 'waiting-for-wallet' | 'blocked' | 'selling' | 'settling' | 'sold' | 'failed-held' | 'skipped';
const ACTIVE: ReadonlySet<JobPositionState> = new Set(['queued', 'waiting-for-wallet', 'blocked', 'selling', 'settling']);

/** A pending buy row the job sells (the controls route selects them: every pending trade, D-23). */
export interface JobTradeRow {
    id: number;
    token: string;
    chain: string;
    pool_type: string;
    fee_tier: number | null;
    dex_name: string | null;
}

interface JobPositionView {
    tradeId: number;
    chain: string;
    token: string;
    state: JobPositionState;
    reason: string | null;
    late: boolean;
    txHash: string | null;
    /** Which acquisition started the position's budget (null while not started). */
    budgetStartedAt: 'approval-acquisition' | 'sell-acquisition' | null;
}

export interface JobView {
    jobId: string;
    startedAt: number;
    status: 'running' | 'finished';
    positions: JobPositionView[];
}

interface JobPosition {
    trade: JobTradeRow;
    state: JobPositionState;
    reason: string | null;
    late: boolean;
    txHash: string | null;
    budget: ExitBudget | null;
    wallet: string | null;
}

interface Job {
    jobId: string;
    startedAt: number;
    positions: JobPosition[];
}

/** How often the job looks at a running position's budget, and at a stuck mark of a blocked one (ms). */
const BUDGET_TICK_MS = 250;
const BLOCKED_TICK_MS = 1_000;
/** Finished jobs kept readable (the newest ones). */
const KEEP_FINISHED = 20;

const jobs = new Map<string, Job>();
let running: Job | null = null;
let seq = 0;

function sleep(ms: number): Promise<void> {
    return delay('api.emergency-sell-tick', ms, { unref: true });
}

function isRunning(job: Job): boolean {
    return job.positions.some((p) => ACTIVE.has(p.state));
}

/**
 * The position's state as read now: a selling position whose exit is queued on the wallet lock waits for the wallet
 * (reason: the op holding it). Plan 24-28 Task 1 (AUD-API-030, 24-REVIEW.md IN-41): read from the exit run's ticket,
 * so a sell acquisition queued after the exit-time approval's body ran reads waiting too; before the exit made its
 * ticket, a selling row whose exit entered no locked body reads waiting while another op holds the wallet.
 */
function viewOf(p: JobPosition): JobPositionView {
    let state = p.state;
    let reason = p.reason;
    if (state === 'selling' && p.budget !== null) {
        const ticket = p.budget.ticket;
        if (ticket !== null) {
            const wait = ticketLockWait(ticket);
            if (wait !== null) {
                state = 'waiting-for-wallet';
                reason = wait.holderOp;
            }
        } else if (!p.budget.bodyEntered && p.wallet !== null) {
            const holder = nonceLockHolderOp(p.trade.chain, p.wallet);
            if (holder !== null) {
                state = 'waiting-for-wallet';
                reason = holder;
            }
        }
    }
    return {
        tradeId: p.trade.id,
        chain: p.trade.chain,
        token: p.trade.token,
        state,
        reason,
        late: p.late,
        txHash: p.txHash,
        budgetStartedAt: p.budget?.startedBy ?? null,
    };
}

function jobView(job: Job): JobView {
    return { jobId: job.jobId, startedAt: job.startedAt, status: isRunning(job) ? 'running' : 'finished', positions: job.positions.map(viewOf) };
}

/**
 * Plan 24-28 Task 6 (AUD-DASH-019, 24-REVIEW.md WR-41): the job running now, or null, so a reloaded dashboard
 * re-attaches its panel without a new press (GET /api/controls/jobs/current).
 */
export function getRunningEmergencyJob(): JobView | null {
    return running !== null && isRunning(running) ? jobView(running) : null;
}

/** The job with this id (running or one of the newest finished), or null. */
export function getEmergencyJob(jobId: string): JobView | null {
    const job = jobs.get(jobId);
    return job ? jobView(job) : null;
}

/** The wallet's stuck mark on `chain` when it blocks every takeover (24-12 takeoverBlocked), else null (AUD-TX-037, D-257: marks are per chain). */
function blockingMark(chain: string, wallet: string): { nonce: number; ownerOp: string } | null {
    const m = getStuckWallets().find((w) => w.chain.toLowerCase() === chain.toLowerCase() && w.wallet === wallet.toLowerCase() && w.takeoverBlocked);
    return m ? { nonce: m.nonce, ownerOp: m.ownerOp } : null;
}

/** The job reason of an exit that left the position held, from executeFullSell's report. */
function heldReason(report: FullSellReport): string {
    if (report.why === 'lock-wait-ended') return `wallet-busy (${report.heldBy ?? 'unknown op'})`;
    if (report.why === 'budget-expired' || report.why === 'no-sell-quote') return report.why;
    if (report.why === 'still-held-after-sell') return 'settled-not-sold';
    return report.reason ?? 'not sold (see the log)';
}

function finish(p: JobPosition, sold: boolean, report: FullSellReport, late: boolean): void {
    p.late = late;
    if (sold || report.sold === true) {
        p.state = 'sold';
        p.reason = null;
        p.txHash = report.txHash ?? null;
    } else {
        p.state = 'failed-held';
        p.reason = heldReason(report);
    }
}

/**
 * Sell one position within its budget. Returns once the position is final, settling, blocked or given up at its
 * budget; an exit still running after that (a settle, or a body that will find its budget expired and sign
 * nothing) writes its outcome into the position when it ends.
 */
async function runPosition(contexts: ChainContext[], job: Job, p: JobPosition): Promise<void> {
    const t = p.trade;
    const ctx = contexts.find((c) => c.chain.name === t.chain);
    if (!ctx) {
        Object.assign(p, { state: 'skipped', reason: 'chain not available' });
        return;
    }
    p.wallet = ctx.wallet.address;
    const dex = storedPositionDex(ctx, t);
    if (!dex) {
        positionDexUnresolved(ctx, { tradeId: t.id, token: t.token, dexName: t.dex_name, poolType: t.pool_type, where: 'dashboard emergency-sell job' });
        Object.assign(p, { state: 'failed-held', reason: 'dex-unresolved: the stored DEX is missing or not configured on this chain' });
        return;
    }
    const stuck = blockingMark(ctx.chain.name, ctx.wallet.address);
    if (stuck) {
        Object.assign(p, { state: 'blocked', reason: `wallet-stuck on nonce ${stuck.nonce} (held by ${stuck.ownerOp})` });
        return;
    }
    // Pitfall 3: the exit monitor's timers are cleared first, so no routine exit of the token races this sell.
    clearAllTimersForToken(t.chain, t.token);
    const budget = createExitBudget(dashboardSellBudgetMs(ctx, 1));
    const report: FullSellReport = { sold: null, reason: null };
    Object.assign(p, { state: 'selling', reason: null, budget });
    let settled = false;
    let result = false;
    const exit = executeFullSell(ctx, dex, t.token, t.fee_tier, 'operator-emergency', tradeRef(t.id), 'Emergency sell-all triggered via dashboard', {
        report,
        budget,
    }).then(
        (v) => {
            settled = true;
            result = v;
        },
        (err: unknown) => {
            settled = true;
            report.reason = `exit error: ${err instanceof Error ? err.message : String(err)}`;
            log.error({ err, jobId: job.jobId, tradeId: t.id, op: 'operator.emergency.exit-threw' }, 'Emergency sell of a position threw');
        },
    );
    while (!readNow(() => settled) && !budget.expired()) await Promise.race([exit, sleep(BUDGET_TICK_MS)]);
    if (readNow(() => settled)) {
        finish(p, result, report, false);
        return;
    }
    // The budget expired. A sell already broadcast settles on (D-04); its outcome arrives late. Otherwise nothing of
    // this position signs any more (each locked body checks the expired budget first) and it is given up.
    if (budget.sellSigned) {
        Object.assign(p, { state: 'settling', reason: 'budget expired after the sell was broadcast; settling' });
        log.warn({ jobId: job.jobId, tradeId: t.id, op: 'operator.emergency.settling' }, 'Emergency sell budget expired with the sell broadcast: settling');
        void exit.then(() => {
            finish(p, result, report, true);
        });
        return;
    }
    Object.assign(p, { state: 'failed-held', reason: 'budget-expired' });
    log.warn(
        { jobId: job.jobId, tradeId: t.id, op: 'operator.emergency.budget-expired' },
        'Emergency sell budget expired before the sell was signed: the position is given up by this job',
    );
    // Plan 24-28 Task 2 (AUD-API-022, WR-39): the exit's own final outcome is always written in when it ends (late):
    // held with its reason, or sold should a sell still have gone out, so the row never keeps a reason the exit
    // did not end with.
    void exit.then(() => {
        finish(p, result, report, true);
    });
}

/**
 * Plan 24-28 Task 1 (AUD-API-019, 24-REVIEW.md WR-36): one position's throw is contained to that position. A throw
 * out of runPosition (its sell setup: the budget's config reads fail closed on a malformed key or a missing tip
 * schedule) leaves the position failed-held with the error and the job goes on to the next one; a settling position
 * keeps settling (its outcome is written in when it arrives).
 */
async function runPositionSafe(contexts: ChainContext[], job: Job, p: JobPosition): Promise<void> {
    try {
        await runPosition(contexts, job, p);
    } catch (err) {
        if (ACTIVE.has(p.state) && p.state !== 'settling')
            Object.assign(p, { state: 'failed-held', reason: `position error: ${err instanceof Error ? err.message : String(err)}` });
        log.error(
            { err, jobId: job.jobId, tradeId: p.trade.id, op: 'operator.emergency.position-threw' },
            'Emergency sell of a position threw: it is left held and the job goes on',
        );
    }
}

async function runJob(contexts: ChainContext[], job: Job): Promise<void> {
    // Queued positions run first, in order; a press while the job runs may add more (AUD-API-020), so the queue is
    // read again after every position. Blocked positions are attempted again once their wallet's stuck mark clears
    // (no budget spent meanwhile); settling positions finish on their own. The job reads finished once none is active.
    for (;;) {
        const next = job.positions.find((p) => p.state === 'queued');
        if (next !== undefined) {
            await runPositionSafe(contexts, job, next);
            continue;
        }
        if (!isRunning(job)) break;
        await sleep(BLOCKED_TICK_MS);
        for (const p of job.positions) {
            if (p.state !== 'blocked') continue;
            if (p.wallet !== null && blockingMark(p.trade.chain, p.wallet) !== null) continue;
            await runPositionSafe(contexts, job, p);
        }
    }
    log.info(
        {
            jobId: job.jobId,
            positions: jobView(job).positions.map((p) => ({ tradeId: p.tradeId, state: p.state, reason: p.reason, late: p.late })),
            op: 'operator.emergency.finished',
        },
        'Emergency Sell All job finished',
    );
}

function queuedPosition(trade: JobTradeRow): JobPosition {
    return { trade, state: 'queued', reason: null, late: false, txHash: null, budget: null, wallet: null };
}

/**
 * Start Emergency Sell All, or answer the job already running (a second press). `select` reads the positions to
 * sell. Plan 24-28 Task 1 (AUD-API-020, 24-REVIEW.md WR-37): a press while a job runs (for example one kept running
 * by a blocked row while its wallet's stuck mark persists) also selects, and adds every selected position the job
 * does not hold (one opened since the job started) as queued, so the job attempts it; `addedCount` says how many
 * (0 for a press that starts a new job: its positions are `positionCount`).
 */
export function startEmergencyJob(contexts: ChainContext[], select: () => JobTradeRow[]): { job: JobView; reused: boolean; addedCount: number } {
    if (running !== null && isRunning(running)) {
        const job = running;
        const known = new Set(job.positions.map((p) => p.trade.id));
        const added = select().filter((t) => !known.has(t.id));
        for (const trade of added) job.positions.push(queuedPosition(trade));
        if (added.length > 0)
            log.warn(
                { jobId: job.jobId, addedCount: added.length, tradeIds: added.map((t) => t.id), op: 'operator.emergency.job-extended' },
                'Emergency Sell All pressed while its job runs: positions opened since are added to it',
            );
        return { job: jobView(job), reused: true, addedCount: added.length };
    }
    const trades = select();
    seq += 1;
    const job: Job = {
        jobId: `emergency-${Date.now()}-${seq}`,
        startedAt: Date.now(),
        positions: trades.map(queuedPosition),
    };
    jobs.set(job.jobId, job);
    running = job;
    // Keep the newest finished jobs readable.
    const finished = [...jobs.values()].filter((j) => j !== running && !isRunning(j));
    for (const old of finished.slice(0, Math.max(0, finished.length - KEEP_FINISHED))) jobs.delete(old.jobId);
    log.warn({ jobId: job.jobId, positionCount: trades.length, op: 'operator.emergency.job-started' }, 'Emergency Sell All job started');
    void runJob(contexts, job).catch((err: unknown) => {
        log.error({ err, jobId: job.jobId, op: 'operator.emergency.job-failed' }, 'Emergency Sell All job failed');
        // AUD-API-019 (WR-36): every row the dead job would still have run is finalized, so the job reads finished and
        // a later press starts a new one (a selling or settling row's own exit writes its outcome in).
        for (const p of job.positions)
            if (p.state === 'queued' || p.state === 'blocked' || p.state === 'waiting-for-wallet')
                Object.assign(p, { state: 'failed-held', reason: `job error: ${err instanceof Error ? err.message : String(err)}` });
    });
    return { job: jobView(job), reused: false, addedCount: 0 };
}

/** Test-only: forget every job. */
export function _resetEmergencyJobsForTesting(): void {
    jobs.clear();
    running = null;
}
