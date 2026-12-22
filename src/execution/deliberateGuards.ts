import { sendCtxAlert } from '../infra/notifier.ts';
import { selectOpenBuyOfToken, getPauseState, selectUnresolvedIntents } from '../infra/db/index.ts';
import { isChainStopped } from '../chain/chainStop.ts';
import type { ChainContext } from '../chain/index.ts';
import { evaluateDeliberateBuyGuards, type RiskReservation } from '../risk/riskManager.ts';
import { isCircuitBreakerTripped } from '../anti-rug/circuitBreaker.ts';
import { isShuttingDown } from '../infra/shutdownState.ts';

/** A buy refused inside the nonce lock because the chain already holds the token (D-13). Not a failure. */
/**
 * Plan 24-11 Task 4 (AUD-BUY-003, OD-15, D-27): the deliberate buy refused before sending anything,
 * because its private-leg quote gives no floor. The message ends "no buy was sent".
 */
export class DeliberateBuyRefused extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'DeliberateBuyRefused';
    }
}

/**
 * Plan 24-13 Task 1 (AUD-BUY-001, OD-26, D-24, D-12): what one deliberate buy has recorded so far, read
 * by executeDeliberateBuy's outcome step: its intent row (null until it is inserted inside the private
 * leg's nonce lock), the trades row its own insert returned, and the hash that row records.
 */
export interface DeliberateRun {
    intentId: number | null;
    tradeId: number | null;
    landedHash: string | null;
}

/**
 * Plan 24-13 (operator ruling D-70, OD-26, OD-69; D-12, D-13): why the chain still holds the token for a
 * deliberate buy, or null. It holds it while it has an OPEN position in it (a buy row with status
 * 'pending', D-23: a held position after a failed exit included), because a full exit sells the wallet's
 * whole balance of the token, so two positions in one token cannot be exited apart; and while a buy of it
 * is still in flight (an unresolved buy intent, from this process or an earlier one), so one chain:token
 * never has two buys in flight. Lowercase compare. A token whose earlier buys are all closed ('sold') or
 * never landed ('failed') is not held. The ONE check both deliberate refusals use: before the typed
 * confirmation (checkDeliberateBuyGuards, so the operator is never asked to confirm a buy that will be
 * refused) and inside the nonce lock right before the intent row (refuseDeliberateIfHeld, for a snipe that
 * landed while the operator typed). Not one of D-26's guards: it cannot be overridden.
 */
export function deliberateHeldReason(
    ctx: ChainContext,
    token: string,
): { reason: 'open-position' | 'intent-unresolved'; detail: string; tradeId: number | null; intentId: number | null } | null {
    const t = token.toLowerCase();
    const open = selectOpenBuyOfToken.get(t, ctx.chain.name) as { id: number; status: string } | undefined;
    if (open) {
        return {
            reason: 'open-position',
            detail: `the chain ${ctx.chain.name} still holds an open position in the token ${t} (trade ${open.id}); a deliberate buy cannot add to an open position`,
            tradeId: open.id,
            intentId: null,
        };
    }
    const intent = selectUnresolvedIntents.all().find((r) => r.chain === ctx.chain.name && r.token.toLowerCase() === t);
    if (intent) {
        return {
            reason: 'intent-unresolved',
            detail: `the token ${t} has an unresolved buy intent (${intent.id}, ${intent.state}) on ${ctx.chain.name}`,
            tradeId: null,
            intentId: intent.id,
        };
    }
    return null;
}

/** Log (op deliberate.skip.held) and alert a deliberate buy refused because the chain still holds the token (D-70); not awaited. */
export function logDeliberateHeld(
    ctx: ChainContext,
    token: string,
    held: NonNullable<ReturnType<typeof deliberateHeldReason>>,
    where: 'before-confirmation' | 'in-lock',
): void {
    ctx.log.warn(
        {
            op: 'deliberate.skip.held',
            token,
            chain: ctx.chain.name,
            reason: held.reason,
            where,
            tradeId: held.tradeId,
            intentId: held.intentId,
            detail: held.detail,
        },
        `Deliberate buy REFUSED (${where}): ${held.detail}; nothing was sent. The bot keeps running.`,
    );
    sendCtxAlert(ctx, `*[DELIBERATE BUY REFUSED]* \`${token}\` on ${ctx.chain.name}: ${held.detail}; nothing was sent.`).catch((e: unknown) => {
        ctx.log.warn({ err: e, op: 'deliberate.alert-failed' }, 'The deliberate-buy alert could not be sent');
    });
}

/**
 * Plan 24-13 Task 2 (AUD-SCRIPTS-004, OD-69, D-26; review L313@0b6e6a0, L318): the operator's typed
 * confirmation of ONE deliberate buy, produced only by confirmDeliberateBuy: the exact instruction (chain,
 * token, amount), the guards the operator overrode for it by typing OVERRIDE <guard>, and when. Checked
 * against the instruction at signing time (a mismatch refuses), so an override never applies to another
 * buy. `reservation` is the startup flow's forced risk reservation (left out of the signing-time guards,
 * which count the buy by its amount, and handed to the intent row). Never stored; never a standing switch.
 */
export interface DeliberateBuyAuthorization {
    chain: string;
    token: string;
    amountWei: bigint;
    overriddenGuards: readonly string[];
    confirmedAt: number;
    reservation?: RiskReservation | null;
}

/** The live pause flag and the chain's anti-rug circuit breaker, read now (the state the snipes read). */
export function deliberateGuardState(ctx: ChainContext): { paused: boolean; breakerTripped: boolean } {
    return { paused: (getPauseState.get() as { paused: number }).paused === 1, breakerTripped: isCircuitBreakerTripped(ctx.chain.name) };
}

/**
 * Plan 24-13 Task 2 (D-26; review L312@0b6e6a0, L317, L318): inside the nonce lock, before the intent row
 * and the first signature. No authorization (a direct caller) means nothing overridden. An authorization
 * for another chain, token or amount refuses; any refusing guard not in overriddenGuards refuses with
 * DeliberateBuyRefused('<guard> refused at signing time; no buy was sent'), logged
 * deliberate.refused.at-sign and alerted; nothing is sent.
 *
 * Plan 24-25 Task 1 (AUD-BUY-048, WR-03, D-46): a chain stopped from the dashboard refuses first, with
 * guard 'chain-stopped', which no override covers. Plan 24-25 Task 1 (AUD-BUY-044, CR-03, D-26): the
 * public leg runs this check too, inside its own nonce lock right before it signs; `ownIntentId` is then
 * the buy's own intent row, left out of the in-flight buys (its amount is counted by itself), so the
 * buy does not refuse itself on the cooldown or the caps.
 */
export function refuseDeliberateAtSign(
    ctx: ChainContext,
    token: string,
    amountWei: bigint,
    authorization: DeliberateBuyAuthorization | undefined,
    ownIntentId: number | null = null,
): void {
    const refuse = (guards: string[], why: string): never => refuseDeliberateSignature(ctx, token, amountWei, guards, why, 'no buy was sent');
    // Plan 24-25 Task 2 (AUD-BUY-045, CR-04, D-63): a shutdown that began refuses first (no override).
    if (isShuttingDown()) refuse(['shutting-down'], 'a shutdown of the bot began');
    if (isChainStopped(ctx.chain.name)) refuse(['chain-stopped'], `the chain ${ctx.chain.name} was stopped from the dashboard`);
    if (authorization) {
        const same =
            authorization.chain === ctx.chain.name && authorization.token.toLowerCase() === token.toLowerCase() && authorization.amountWei === amountWei;
        if (!same) {
            refuse(
                ['authorization'],
                `the authorization (${authorization.chain} ${authorization.token} ${authorization.amountWei}) does not match this buy (${ctx.chain.name} ${token} ${amountWei})`,
            );
        }
    }
    const overridden = new Set(authorization?.overriddenGuards ?? []);
    const refusing = evaluateDeliberateBuyGuards(
        ctx,
        { amountWei },
        { excludeReservation: authorization?.reservation ?? null, excludeIntentId: ownIntentId, state: deliberateGuardState(ctx) },
    ).filter((g) => !overridden.has(g));
    if (refusing.length > 0) refuse(refusing, `${refusing.join(', ')} refused at signing time`);
}

/**
 * Refuse a deliberate buy's signature: logged deliberate.refused.at-sign (guards, reason), alerted (not
 * awaited, D-33), and thrown as DeliberateBuyRefused('<why>; <outcome>').
 */
function refuseDeliberateSignature(ctx: ChainContext, token: string, amountWei: bigint, guards: string[], why: string, outcome: string): never {
    ctx.log.warn(
        { op: 'deliberate.refused.at-sign', token, chain: ctx.chain.name, guards, amountWei: amountWei.toString(), reason: why },
        `Deliberate buy REFUSED at signing time (${why}); ${outcome}`,
    );
    sendCtxAlert(ctx, `*[DELIBERATE BUY REFUSED AT SIGNING]* \`${token}\` on ${ctx.chain.name}: ${why}; ${outcome}.`).catch((e: unknown) => {
        ctx.log.warn({ err: e, op: 'deliberate.alert-failed' }, 'The deliberate-buy alert could not be sent');
    });
    throw new DeliberateBuyRefused(`${why}; ${outcome}`);
}

/**
 * Plan 24-25 Task 2 (AUD-BUY-047, WR-02, D-26, D-46; AUD-BUY-045, CR-04, D-63): the end of every build of
 * a deliberate private attempt (cappedBuyBuilder), so no further private attempt is signed once a shutdown
 * began, the chain was stopped from the dashboard, or the live pause or circuit breaker refuses (each of
 * those two only when this buy's authorization did not override it; the risk guards were checked at the
 * first signature). Refuses through refuseDeliberateSignature; an attempt already sent is decided from
 * chain truth by executeDeliberateBuy.
 */
export function refuseDeliberateAttempt(ctx: ChainContext, token: string, amountWei: bigint, authorization: DeliberateBuyAuthorization | undefined): void {
    const outcome = 'no further private attempt was signed (an attempt already sent settles from chain truth), and no public buy is sent';
    if (isShuttingDown()) refuseDeliberateSignature(ctx, token, amountWei, ['shutting-down'], 'a shutdown of the bot began', outcome);
    if (isChainStopped(ctx.chain.name))
        refuseDeliberateSignature(ctx, token, amountWei, ['chain-stopped'], `the chain ${ctx.chain.name} was stopped from the dashboard`, outcome);
    const overridden = new Set(authorization?.overriddenGuards ?? []);
    const state = deliberateGuardState(ctx);
    const refusing = [state.breakerTripped ? 'circuit-breaker' : null, state.paused ? 'pause' : null].filter(
        (g): g is string => g !== null && !overridden.has(g),
    );
    if (refusing.length > 0) refuseDeliberateSignature(ctx, token, amountWei, refusing, `${refusing.join(', ')} refused a further private attempt`, outcome);
}

/**
 * Inside the nonce lock, in the same synchronous step as the deliberate buy's intent insert (D-12, D-13,
 * D-70): the chain still holds the token (deliberateHeldReason) refuses with DeliberateBuyRefused, logged
 * deliberate.skip.held and alerted; nothing is sent.
 */
export function refuseDeliberateIfHeld(ctx: ChainContext, token: string): void {
    const held = deliberateHeldReason(ctx, token);
    if (!held) return;
    logDeliberateHeld(ctx, token, held, 'in-lock');
    throw new DeliberateBuyRefused(`${held.detail}; no buy was sent`);
}
