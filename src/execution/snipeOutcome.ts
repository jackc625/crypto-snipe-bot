import { sendCtxAlert } from '../infra/notifier.ts';
import { resolveBuyIntent, getBuyIntent, parseIntentHashes, ownIntentHashes } from '../infra/db/index.ts';
import { BuyGasAboveMaxError } from '../submission/mev/types.ts';
import type { ChainContext } from '../chain/index.ts';
import { errText, escalate } from '../infra/escalate.ts';
import { BuySkipError, isBuyPreempted, reportBuyPreempted } from './buyState.ts';
import type { BuyIntentHandle } from './submitBuy.ts';
import { emitSnipeFailClean } from './buyFinality.ts';
import { alertOnce } from './intentCommon.ts';
import { ensureArmedWithRetry } from './intentArm.ts';
import { decideIntent, watchIntent } from './intents.ts';

/** What a snipe handler's catch hands to the outcome routine. */
interface SnipeErrorContext {
    intent: BuyIntentHandle | null;
    err: unknown;
    poolType: 'v2' | 'v3';
    feeTier: number | null;
    token: string;
    symbol: string;
    /** The trades row the handler wrote, or null when it wrote none. */
    tradeId: number | null;
    /** The hash the strategy returned, or null when it threw. */
    realHash: string | null;
    /** Whether any attempt's send started (BroadcastHandle.sendStarted); false: nothing reached the network. */
    sendStarted: boolean;
}

/**
 * Plan 24-25 Task 4 (AUD-BUY-057, IN-08): the attempts a buy's escalation signed, read from its buy
 * intent's recorded hashes (each attempt records its hash before anything is sent; a nonce taken over
 * by an anti-rug transaction is not an attempt). 0 with no intent row, or when the row cannot be read.
 */
function signedAttempts(intent: BuyIntentHandle | null): number {
    if (!intent || intent.id === null) return 0;
    try {
        const row = getBuyIntent.get(intent.id);
        return row ? ownIntentHashes(row).length : 0;
    } catch {
        return 0;
    }
}

/**
 * The snipe handlers' outcome routine (AUD-BUY-002, D-12): see the section header. Contained: a
 * failure inside it is escalated, never thrown into the listener.
 */
export async function settleSnipeAfterError(ctx: ChainContext, o: SnipeErrorContext): Promise<void> {
    const failText = o.poolType === 'v3' ? `*V3 TX failed* for \`${o.symbol}\`` : `*TX failed* for \`${o.symbol}\``;
    const zeroSpend = async (): Promise<void> => {
        // AUD-TX-003 (OD-17, D-02): a snipe that yielded the wallet to an anti-rug exit is reported as
        // such (it is not a fail-clean of private inclusion) and is not retried.
        if (isBuyPreempted(o.err)) {
            await reportBuyPreempted(ctx, o.token, 'snipe', o.err);
            return;
        }
        emitSnipeFailClean(ctx, o.token, o.poolType, o.feeTier, o.err, signedAttempts(o.intent));
        await sendCtxAlert(ctx, failText);
    };
    // Plan 24-10 Task 6 (AUD-BUY-004, OD-28, D-13): refused inside the nonce lock because the chain
    // already holds the token (its trades row, or an unresolved intent): a skip, nothing was written or
    // signed, not a failure.
    // Plan 24-18 Task 2 (AUD-BUY-011, D-46): or because the chain was stopped, or the bot paused, while
    // the buy waited for the wallet lock.
    // Plan 24-25 Task 2 (AUD-BUY-047, WR-02; AUD-BUY-045, CR-04): the same refusals end a later escalation
    // attempt's build, after an earlier attempt was signed and sent. Only a refusal that signed nothing is
    // a skip; one with a signed attempt goes on below, so that attempt is decided from chain truth (a
    // broadcast transaction is never abandoned).
    if (o.err instanceof BuySkipError) {
        const skipRow = o.intent?.id != null ? getBuyIntent.get(o.intent.id) : undefined;
        const signedBefore = skipRow !== undefined && parseIntentHashes(skipRow).length > 0;
        const why = signedBefore
            ? 'No further buy attempt signed (the chain was stopped, the bot paused or a shutdown began); the attempt already signed is decided from chain truth'
            : o.err.op === 'buy.skip.chain-stopped-at-sign'
              ? 'Buy dropped inside the wallet lock: the chain was stopped from the dashboard while it waited'
              : o.err.op === 'buy.skip.paused-at-sign'
                ? 'Buy dropped inside the wallet lock: the bot was paused while it waited'
                : o.err.op === 'buy.skip.shutting-down'
                  ? 'Buy dropped inside the wallet lock: a shutdown began while it waited'
                  : 'Buy skipped inside the wallet lock: the token is already held on this chain';
        ctx.log.info({ op: o.err.op, token: o.token, chain: ctx.chain.name, intentId: o.err.intentId, signedBefore, reason: o.err.message }, why);
        if (!signedBefore) return;
    }
    // AUD-TX-027 (OD-72, D-18): skipped before signing because its gas estimate exceeds the chain
    // maxGasLimit; capBuyGasLimit already logged buy.skip.gas-above-max and alerted. Not a failure.
    if (o.err instanceof BuyGasAboveMaxError) return;
    try {
        const row = o.intent?.id != null ? getBuyIntent.get(o.intent.id) : undefined;
        // Nothing was signed (no intent, or one resolved refused-before-sign): zero spend, truthfully.
        if (!row || row.state === 'claimed' || (row.state === 'not-landed' && parseIntentHashes(row).length === 0)) {
            await zeroSpend();
            return;
        }
        const reason = errText(o.err);
        if (row.state === 'signed' && !o.sendStarted && o.tradeId === null) {
            // Signed but never sent (the strategy failed before its first send, e.g. a simulation that
            // reverted or timed out): the signed bytes never left this process, so nothing can land.
            resolveBuyIntent.run({ id: row.id, state: 'not-landed', reason: `never-sent: ${reason}` });
            await zeroSpend();
            return;
        }
        // The log lines carry the whole error (the fail-clean line did); the alerts carry its first 300 characters.
        const fullReason = o.err instanceof Error ? o.err.message : String(o.err);
        if (o.tradeId !== null) {
            // Landed and recorded: a bookkeeping step after the row failed. The row stays open (never
            // 'failed') and the position is armed, retried each block until it holds.
            ctx.log.error(
                { op: 'buy.outcome.bookkeeping-error', intentId: row.id, tradeId: o.tradeId, token: o.token, reason: fullReason },
                'The buy landed and is recorded; a bookkeeping step after it failed: the position is kept open and armed',
            );
            alertOnce(
                ctx,
                row.id,
                'bookkeeping',
                `*[BUY LANDED — BOOKKEEPING ERROR]* \`${o.token}\` on ${ctx.chain.name}: the buy landed (trade ${o.tradeId}); bookkeeping error: ${reason}. The position is kept open and armed (retried each block until armed).`,
            );
            await ensureArmedWithRetry(ctx, row, o.tradeId, o.realHash);
            return;
        }
        ctx.log.warn(
            { op: 'buy.outcome.deciding', intentId: row.id, token: o.token, reason: fullReason },
            'A signed buy threw: deciding its outcome from chain truth',
        );
        const d = await decideIntent(ctx, row, true);
        if (d.kind === 'resolved') {
            if (d.state === 'not-landed') await zeroSpend();
            return;
        }
        if (d.kind === 'open') {
            watchIntent(ctx, row.id);
            alertOnce(
                ctx,
                row.id,
                'outcome-open',
                `*[BUY OUTCOME PENDING]* \`${o.token}\` on ${ctx.chain.name}: the buy threw (${reason}) after it was signed, and the chain does not show yet whether it landed (${d.why}); it is re-checked each block and tracked if it lands.`,
            );
            return;
        }
        // Landed: recorded and armed, or armed under its intent identity (re-checked each block).
        if (d.kind === 'intent' || d.kind === 'held') watchIntent(ctx, row.id);
        alertOnce(
            ctx,
            row.id,
            'bookkeeping',
            `*[BUY LANDED — BOOKKEEPING ERROR]* \`${o.token}\` on ${ctx.chain.name}: the buy landed; bookkeeping error: ${reason}. It is recorded from chain truth and armed.`,
        );
    } catch (err) {
        escalate(
            ctx,
            'buy.outcome.failed',
            err,
            `BUY OUTCOME NOT DECIDED for ${o.token}: the boot reconciliation of the next start re-checks it from its intent`,
            { token: o.token },
        );
    }
}
