import { sendCtxAlert } from '../infra/notifier.ts';
import { isTokenSniped, getPauseState, selectUnresolvedIntents, ownIntentHashes } from '../infra/db/index.ts';
import type { BuyIntentRow } from '../infra/db/index.ts';
import { NonceLockError } from '../infra/concurrency/nonceAuthority.ts';
import { isChainStopped } from '../chain/chainStop.ts';
import type { ChainContext } from '../chain/index.ts';
import type { RiskReservation } from '../risk/riskManager.ts';
import { log } from '../infra/botLog.ts';
import { errText } from '../infra/escalate.ts';
import { isShuttingDown } from '../infra/shutdownState.ts';
import { delay } from '../infra/timers.ts';

// ---------------------------------------------------------------------------
// In-flight buys and their shutdown drain (D-12, plan 24-10 Task 3(c), AUD-DB-004)
//
// A buy is in flight from its first signed hash (onSigned) until its handler wrote the trades row and
// armed the position (exit_state, lp_baseline), or gave up. The first shutdown signal waits for the in-flight buys (registerShutdownDrain
// 'in-flight-buys', within SIGINT_GRACE_MS); a buy still in flight at the deadline is logged as left
// to the boot reconciliation of the next start (its intent row holds every signed hash). A second
// signal still forces the exit.
// ---------------------------------------------------------------------------

export const inFlightBuys = new Set<number>();
const inFlightWaiters: Array<() => void> = [];

export function endInFlightBuy(id: number | null): void {
    if (id === null || !inFlightBuys.delete(id)) return;
    if (inFlightBuys.size === 0) for (const w of inFlightWaiters.splice(0)) w();
}

/** The drain: null when no buy is in flight, else a promise that settles when the last one ends. */
export function drainInFlightBuys(): Promise<void> | null {
    if (inFlightBuys.size === 0) return null;
    log.info(
        { op: 'shutdown.drain.in-flight-buys', intents: [...inFlightBuys] },
        'Waiting for in-flight buys to write their trades row and arm the position before closing the database',
    );
    return new Promise<void>((resolve) => inFlightWaiters.push(resolve));
}

export function reportInFlightBuysLeft(): void {
    if (inFlightBuys.size === 0) return;
    log.warn(
        { op: 'shutdown.drain.in-flight-buys-left', intents: [...inFlightBuys] },
        'Buys still in flight at the shutdown deadline: left to the boot reconciliation of the next start (their intent rows hold every signed hash)',
    );
}

// ---------------------------------------------------------------------------
// One submission per chain:token (plan 24-10 Task 6, AUD-BUY-004, OD-28, D-13, AC-29)
//
// Each buy handler claims `<chain>:<token lowercase>` synchronously, before its first await, and
// releases the claim when it returns (a checksummed and a lowercase address are the same token; the
// same token on two chains is two claims). While a claim is held, a second detection of the token on
// that chain (the WebSocket listener and the HTTP poller, a V2 pair and a V3 pool, a Telegram alpha
// drop and a factory event) is skipped with op buy.skip.claimed. Inside the nonce lock, right before
// the intent row, the handler re-checks the token's trades row and any unresolved buy intent of the
// same chain and token (refuseIfTokenHeld): after a recorded buy the row holds the token, and after a
// buy whose outcome is still open its intent row does, so the in-memory claim is never kept past its
// handler (a claim leaked by a crash path would block the token until a restart).
// ---------------------------------------------------------------------------

export const buyClaims = new Set<string>();

export function buyClaimKey(chain: string, token: string): string {
    return `${chain}:${token.toLowerCase()}`;
}

/**
 * Claim chain:token for this handler; null (logged) when another handler holds it, when the chain is
 * stopped from the dashboard, or when a shutdown began. Synchronous.
 */
export function claimBuy(ctx: ChainContext, token: string, source: string): string | null {
    // Plan 24-25 Task 2 (AUD-BUY-045, CR-04, D-63): once a shutdown began (a signal, or the controlled
    // shutdown after an unhandled rejection or uncaught exception) no new buy starts.
    if (isShuttingDown()) {
        ctx.log.info({ op: 'buy.skip.shutting-down', token, chain: ctx.chain.name, source }, 'The bot is shutting down, skipping this detection');
        return null;
    }
    // Plan 24-18 Task 2 (AUD-BUY-011, OD-29, D-46): every buy entry point (the WebSocket factory
    // handlers, the HTTP pollers' dispatches, the Telegram alpha drops) reaches a buy handler here, its
    // first step: a chain stopped from the dashboard buys nothing.
    if (isChainStopped(ctx.chain.name)) {
        ctx.log.info({ op: 'buy.skip.chain-stopped', token, chain: ctx.chain.name, source }, 'Chain stopped from the dashboard, skipping this detection');
        return null;
    }
    const key = buyClaimKey(ctx.chain.name, token);
    if (buyClaims.has(key)) {
        ctx.log.info(
            { op: 'buy.skip.claimed', token, chain: ctx.chain.name, source },
            'Token already claimed by a buy in progress on this chain, skipping this detection',
        );
        return null;
    }
    buyClaims.add(key);
    return key;
}

export function releaseBuyClaim(key: string): void {
    buyClaims.delete(key);
}

/**
 * Plan 24-10 Task 7 (AUD-BUY-010, D-13): what a buy handler holds while it runs, released by its
 * exported wrapper when it returns: the risk reservation taken before its first await (null once it is
 * handed to the buy's intent row, or when none was taken).
 */
export interface BuyAttempt {
    reservation: RiskReservation | null;
}

/**
 * Plan 24-25 Task 6 (AUD-BUY-056, 24-REVIEW.md IN-07): what a buy handler came to, for the Telegram
 * alpha routing, which marks an address processed only on 'evaluated'.
 *   'evaluated'          the token itself was judged: bought, refused by a gate about the token (the
 *                        wrapped-native rule, already sniped, known bad, honeypot, the safety bank,
 *                        liquidity) or stopped after it was judged (a pause, a failed buy);
 *   'skipped-transient'  nothing was decided about the token, because of the bot's own passing state:
 *                        the D-13 claim held by another detection of it, or a risk-gate refusal
 *                        (cooldown, open-position cap, exposure, daily loss and the other limits).
 */
export type BuyHandlerOutcome = 'evaluated' | 'skipped-transient';

export class BuySkipError extends Error {
    readonly op:
        | 'buy.skip.sniped'
        | 'buy.skip.intent-unresolved'
        | 'buy.skip.risk'
        | 'buy.skip.chain-stopped-at-sign'
        | 'buy.skip.paused-at-sign'
        | 'buy.skip.shutting-down';
    readonly intentId: number | null;
    constructor(
        op:
            | 'buy.skip.sniped'
            | 'buy.skip.intent-unresolved'
            | 'buy.skip.risk'
            | 'buy.skip.chain-stopped-at-sign'
            | 'buy.skip.paused-at-sign'
            | 'buy.skip.shutting-down',
        message: string,
        intentId: number | null = null,
    ) {
        super(message);
        this.op = op;
        this.intentId = intentId;
        this.name = 'BuySkipError';
    }
}

/**
 * Plan 24-18 Task 2 (AUD-BUY-011, OD-29, D-46): inside the nonce lock, right before the intent row and
 * the first signature: throw BuySkipError when the chain is stopped from the dashboard
 * (buy.skip.chain-stopped-at-sign) or the bot is paused (buy.skip.paused-at-sign). Nothing was written
 * or signed; the handler's wrapper releases the claim and the reservation.
 *
 * Plan 24-25 Task 2 (AUD-BUY-045, CR-04, D-63): a shutdown that began refuses first
 * (buy.skip.shutting-down). (AUD-BUY-047, WR-02): the same check ends every build of the buy's
 * transaction (`at` 'attempt', cappedBuyBuilder), so no further escalation attempt is signed once the
 * chain is stopped, the bot paused or a shutdown began; an attempt already sent still settles, decided
 * from chain truth (submitBuyTx's catch, settleSnipeAfterError).
 */
export function refuseIfStoppedOrPaused(ctx: ChainContext, at: 'sign' | 'attempt' = 'sign'): void {
    const when =
        at === 'sign'
            ? 'while the buy waited for the wallet; nothing was signed'
            : 'before this buy attempt was signed; no further attempt is signed (an attempt already sent settles from chain truth)';
    if (isShuttingDown()) throw new BuySkipError('buy.skip.shutting-down', `a shutdown of the bot began ${when}`);
    if (isChainStopped(ctx.chain.name))
        throw new BuySkipError('buy.skip.chain-stopped-at-sign', `the chain ${ctx.chain.name} was stopped from the dashboard ${when}`);
    if ((getPauseState.get() as { paused: number }).paused === 1) throw new BuySkipError('buy.skip.paused-at-sign', `the bot was paused ${when}`);
}

/** Inside the nonce lock: throw BuySkipError when the chain holds the token (a trades row or an unresolved intent). */
export function refuseIfTokenHeld(ctx: ChainContext, token: string): void {
    const t = token.toLowerCase();
    if (isTokenSniped.get(t, ctx.chain.name)) throw new BuySkipError('buy.skip.sniped', `the token ${t} already has a trades row on ${ctx.chain.name}`);
    const open = selectUnresolvedIntents.all().find((r) => r.chain === ctx.chain.name && r.token.toLowerCase() === t);
    if (open)
        throw new BuySkipError(
            'buy.skip.intent-unresolved',
            `the token ${t} has an unresolved buy intent (${open.id}, ${open.state}) on ${ctx.chain.name}`,
            open.id,
        );
}

/** True for the error a buy escalation gives up with when it yields to an anti-rug exit (D-02). */
export function isBuyPreempted(e: unknown): e is NonceLockError {
    return e instanceof NonceLockError && e.code === 'NONCE_LOCK_PREEMPTED';
}

/**
 * AUD-TX-003 (OD-17, D-02): a buy whose escalation yielded the wallet to an anti-rug exit. Its
 * attempt could no longer land (head past its last target block, no receipt, nonce not advanced),
 * so nothing was bought and nothing is retried. One log line and one alert; the payload carries only
 * public values. (24-10 releases the D-13 claim and reservation on this error.)
 */
export async function reportBuyPreempted(ctx: ChainContext, token: string, kind: 'snipe' | 'deliberate', err: NonceLockError): Promise<void> {
    // Plan 24-12 Task 10 (D-57; plan check round 2): a buy whose settling nonce an anti-rug sell took over
    // (cause via 'nonce-takeover'). The settle already sent the ONE alert naming both transactions
    // (tx.preempted.antirug), so this sends none of its own.
    const cause = err.cause as { via?: string; takeoverHash?: string } | undefined;
    if (cause?.via === 'nonce-takeover') {
        ctx.log.warn(
            {
                op: 'buy.preempted-by-antirug',
                token,
                chain: ctx.chain.name,
                kind,
                via: 'nonce-takeover',
                takeoverHash: cause.takeoverHash ?? null,
                reason: err.message,
            },
            'Buy gave up for an anti-rug exit that took its settling nonce over: nothing was bought, and it is not retried',
        );
        return;
    }
    ctx.log.warn(
        { op: 'buy.preempted-by-antirug', token, chain: ctx.chain.name, kind, reason: err.message },
        'Buy gave up for an anti-rug exit: its attempt could no longer land, nothing was bought, and it is not retried',
    );
    await sendCtxAlert(
        ctx,
        `*[BUY PREEMPTED]* ${kind} buy of \`${token}\` gave up the wallet to an anti-rug exit: its attempt could no longer land, ` +
            'nothing was bought, and it is not retried.',
    );
}

export function sleepMs(ms: number): Promise<void> {
    return delay('buy.block-wait', ms);
}

/**
 * Inside the nonce lock, after a signed buy threw (submitBuyTx): wait while a recorded window is still
 * open, the nonce unused and no receipt visible, checking once per block. Bounded by the window itself
 * (and a 10-minute backstop); returns at once on any chain-read failure (the handler's outcome routine
 * then re-checks each block without the lock).
 */
export async function holdWhileBuyCanLand(ctx: ChainContext, row: BuyIntentRow, err: unknown): Promise<void> {
    if (row.nonce === null) return;
    const backstop = Date.now() + 10 * 60_000;
    let logged = false;
    for (;;) {
        try {
            const hashes = ownIntentHashes(row);
            for (const h of hashes) if (await ctx.httpProvider.getTransactionReceipt(h.hash)) return;
            if ((await ctx.httpProvider.getTransactionCount(ctx.wallet.address, 'latest')) > row.nonce) return;
            const head = await ctx.httpProvider.getBlockNumber();
            const latest = await ctx.httpProvider.getBlock('latest');
            const blockPassed = row.valid_until_block === null || head > row.valid_until_block;
            const timePassed = row.valid_until_ts === null || (latest !== null && latest.timestamp > row.valid_until_ts);
            if ((blockPassed && timePassed) || Date.now() >= backstop || isShuttingDown()) return;
            if (!logged) {
                logged = true;
                ctx.log.warn(
                    {
                        op: 'buy.outcome.holding-lock',
                        intentId: row.id,
                        token: row.token,
                        head,
                        validUntilBlock: row.valid_until_block,
                        validUntilTs: row.valid_until_ts,
                        reason: errText(err),
                    },
                    'A signed buy threw while it could still land: its nonce lock is kept and the chain re-checked each block until it lands or its window passes',
                );
            }
        } catch {
            return;
        }
        await sleepMs(ctx.chain.blockTimeMs ?? 12_000);
    }
}
