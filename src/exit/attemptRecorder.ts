import type { ChainContext } from '../chain/index.ts';
import type { ExitBudget } from './exitBudget.ts';
import { insertExitAttempt, appendExitAttemptHash, resolveExitAttempt, getExitAttempt } from '../infra/db/index.ts';
import type { ExitAttemptHash, ExitAttemptKind, ExitAttemptState } from '../infra/db/index.ts';
import { positionLabel, positionLogFields, type PositionRef } from '../chain/positionRef.ts';
import { alertNoWait } from './log.ts';

// ---------------------------------------------------------------------------
// Exit attempts: a durable identity for every exit transaction before it is broadcast (Phase 24 plan 24-17
// Task 10, AUD-EXIT-017; OD-42, D-36, the buy side's D-12 pattern applied to exits; D-57, OD-17, OD-54)
//
// Every exit sell attempt (a private sell, a public fallback sell, a partial take-profit sell, an anti-rug
// sell) owns an ExitAttemptRecorder. Its exit_attempts row is inserted synchronously when the attempt's first
// transaction is signed, BEFORE any send (the strategies' BroadcastHandle.onSigned, the settle helper's
// onSigned for each replacement, the public fallback's own sign-then-broadcast), so an attempt that signs
// nothing writes no row, and a crash after the broadcast always leaves the hash. Every later signed hash is
// appended before its own send; an anti-rug transaction that takes the attempt's settling nonce over reaches
// the row through the settle's lender hook, tagged takeover, before it is broadcast; a taker's row records the
// stuck hashes it races, tagged contested. The landed record (the sell-side trades row, a partial sell's tier
// completion) is written in ONE transaction with the attempt's resolution, keyed by the transaction hash
// (recordLandedExitSell), so the live path, the per-block re-check and a restart can never write it twice.
// An attempt whose outcome the live path did not settle is decided from chain truth only, live and at boot
// (decideExitAttempt), with the buy intents' rules: a status-1 receipt of its own hash is recorded once from
// chain truth; status 0 is resolved reverted; a receipt of a takeover hash (none of its own) is resolved
// preempted-by-antirug, unless that receipt sold this position's token (an upgraded exit's own takeover of its
// stuck sell, recorded as its landed sale); a receipt of the bloXroute nonce cancel's own transfer (tagged cancel,
// plan 24-30, D-600) resolves it not-landed (cancelled); a receipt of a contested hash resolves a taker's attempt not-landed
// (lost race); the nonce consumed by another of our attempts' transactions resolves it not-landed, and so does
// the nonce consumed by a wallet transaction found on chain at that nonce that is none of the attempt's hashes
// (plan 24-30, D-599); the nonce consumed with no receipt of any hash and no such transaction found leaves it
// unresolved, re-checked each block (never resolved from the missing receipt alone); the nonce unconsumed with every recorded window passed resolves it not-landed.
// ---------------------------------------------------------------------------

/** A signed transaction reported to an attempt (the strategies' SignedAttempt shape). */
export interface AttemptSigned {
    hash: string;
    nonce: number;
    lastTargetBlock?: number;
    takeover?: { by: string };
    /** Plan 24-30 (AUD-TX-052, D-600): the bloXroute nonce cancel's 0-value transfer (never this attempt's sale). */
    cancel?: true;
}

/**
 * Plan 24-31 Task 1 (T-24-11213, the D-635 backstop; D-48, D-57, D-600): the full private sell's onSigned hook
 * (the strategy calls it after signing and before any send, inside the sell's wallet lock). A transaction of this
 * sell is budget-checked first (a dashboard sell whose budget ended signs nothing that reaches the network), then
 * recorded on the attempt, and the sell marked signed. Two transactions reported here are not this sell and are
 * only recorded: the bloXroute nonce cancel's transfer (tagged cancel, D-600) and a D-57 taker's transaction on
 * this sell's lent nonce (tagged takeover; only the lender's settle tags one, src/utils/txSettle.ts payloadFor):
 * an expired budget of this sell never refuses another op's anti-rug transaction, and it does not mark this sell
 * signed. No route reaches this hook with a takeover-tagged record while a budget is set (a budgeted exit's
 * settles are on the never-lent anti-rug leg); this is the backstop, proven by test/realpath/exitTakeoverBackstop.test.ts.
 */
export function privateSellSignedHook(o: { onSigned: (a: AttemptSigned) => void; markSigned: () => void; budget?: ExitBudget }): (a: AttemptSigned) => void {
    return (a) => {
        if (a.cancel === true || a.takeover !== undefined) {
            o.onSigned(a);
            return;
        }
        o.budget?.check();
        o.onSigned(a);
        o.markSigned();
        o.budget?.markSellSigned();
    };
}

/**
 * Plan 24-31 Task 1 (T-24-11213, the D-635 backstop; AUD-API-032, D-600): the public fallback sell's signed hook
 * (its own signature, and its strategy's onSigned when it is itself a taker). `beforeSend` (a dashboard sell's
 * budget check) runs for this sell's own transaction before anything of it is sent; a throw there sends nothing.
 * A transaction that is not this sell is recorded with no beforeSend: the bloXroute nonce cancel (tagged cancel)
 * and a D-57 taker's transaction tagged takeover (reached only through the fallback as a lender, whose settle
 * reports through the attempt's onSettleSigned at HEAD; the backstop, proven by test/realpath/exitTakeoverBackstop.test.ts).
 */
export function fallbackSellSignedHook(beforeSend: (() => void) | undefined, onSigned: ((a: AttemptSigned) => void) | undefined): (a: AttemptSigned) => void {
    return (a) => {
        if (a.cancel !== true && a.takeover === undefined) beforeSend?.();
        onSigned?.(a);
    };
}

/** Seconds added to an attempt's own deadline bound for the window check (clock skew between the bot and the chain). */
const EXIT_ATTEMPT_DEADLINE_MARGIN_SEC = 60;

/** The chain head as a lower bound for an attempt's nonce checks; 0 when it cannot be read (never blocks a sell). */
export async function attemptCreatedBlock(ctx: ChainContext): Promise<number> {
    try {
        return await ctx.httpProvider.getBlockNumber();
    } catch {
        return 0;
    }
}

export class ExitAttemptRecorder {
    private readonly ctx: ChainContext;
    private readonly tokenAddress: string;
    private readonly ref: PositionRef;
    readonly kind: ExitAttemptKind;
    private readonly amountRaw: bigint;
    private readonly createdBlock: number;
    private readonly deadlineSec: number;
    private readonly opts: { tierTarget?: string | null; failClosed?: boolean };
    id: number | null = null;
    private rowNonce: number | null = null;
    private rowContested = false;
    private contested: string[] = [];
    private readonly own = new Set<string>();
    private alerted = false;

    constructor(
        ctx: ChainContext,
        tokenAddress: string,
        ref: PositionRef,
        kind: ExitAttemptKind,
        amountRaw: bigint,
        createdBlock: number,
        deadlineSec: number,
        opts: { tierTarget?: string | null; failClosed?: boolean } = {},
    ) {
        this.ctx = ctx;
        this.tokenAddress = tokenAddress;
        this.ref = ref;
        this.kind = kind;
        this.amountRaw = amountRaw;
        this.createdBlock = createdBlock;
        this.deadlineSec = deadlineSec;
        this.opts = opts;
    }

    /** D-57: the stuck hashes this taker attempt races at the lent nonce (recorded with its first hash, tagged contested). */
    contest(hashes: readonly string[]): void {
        this.contested = [...hashes];
    }

    clearContest(): void {
        this.contested = [];
    }

    /** BroadcastHandle.onSigned: called synchronously after signing and before any send. */
    readonly onSigned = (a: AttemptSigned): void => {
        this.record(a);
    };

    /** The settle helper's onSigned (each replacement, and a takeover of the nonce tagged takeover). */
    readonly onSettleSigned = (hash: string, nonce: number, validity: { deadlineTs?: number; takeover?: { by: string } }): void => {
        this.record(validity.takeover ? { hash, nonce, takeover: validity.takeover } : { hash, nonce }, validity.deadlineTs);
    };

    /** True when `hash` is one of this attempt's own signed hashes (not a takeover or contested one). */
    owns(hash: string | null): boolean {
        return hash !== null && this.own.has(hash.toLowerCase());
    }

    /** True when the row exists and is not resolved yet. */
    unresolved(): boolean {
        if (this.id === null) return false;
        return getExitAttempt(this.id)?.resolved_at === null;
    }

    resolve(state: Exclude<ExitAttemptState, 'signed'>, outcome: Record<string, unknown>): boolean {
        if (this.id === null) return false;
        try {
            const done = resolveExitAttempt(this.id, state, outcome);
            if (done)
                this.ctx.log.info(
                    {
                        token: this.tokenAddress,
                        ...positionLogFields(this.ref),
                        attemptId: this.id,
                        kind: this.kind,
                        state,
                        outcome,
                        op: 'exit.attempt.resolved',
                    },
                    `Exit attempt resolved ${state}`,
                );
            return done;
        } catch (err) {
            this.ctx.log.error(
                { err, token: this.tokenAddress, ...positionLogFields(this.ref), attemptId: this.id, state, op: 'exit.attempt.write-failed' },
                'Exit attempt resolution could not be written; chain truth decides it at the next re-check',
            );
            return false;
        }
    }

    private record(a: AttemptSigned, deadlineTs?: number): void {
        try {
            if (this.id !== null && this.rowContested && !a.takeover && this.rowNonce !== null && a.nonce !== this.rowNonce) {
                // D-57: the stuck transaction this taker raced mined first (lost race); its re-sign on the next
                // nonce is a fresh attempt.
                this.resolve('not-landed', { reason: 'lost-race', nonce: this.rowNonce });
                this.id = null;
            }
            const el: ExitAttemptHash = a.takeover
                ? { hash: a.hash, nonce: a.nonce, takeover: a.takeover }
                : a.cancel === true
                  ? { hash: a.hash, nonce: a.nonce, cancel: true }
                  : a.lastTargetBlock !== undefined
                    ? { hash: a.hash, nonce: a.nonce, lastTargetBlock: a.lastTargetBlock }
                    : {
                          hash: a.hash,
                          nonce: a.nonce,
                          deadlineTs: deadlineTs ?? Math.floor(Date.now() / 1000) + this.deadlineSec + EXIT_ATTEMPT_DEADLINE_MARGIN_SEC,
                      };
            if (!a.takeover && a.cancel !== true) this.own.add(a.hash.toLowerCase());
            if (this.id === null) {
                const contested: ExitAttemptHash[] = this.contested.map((hash) => ({ hash, nonce: a.nonce, contested: true }));
                this.id = insertExitAttempt({
                    tradeId: this.ref.kind === 'trade' ? this.ref.tradeId : null,
                    intentId: this.ref.kind === 'intent' ? this.ref.intentId : null,
                    kind: this.kind,
                    tierTarget: this.opts.tierTarget ?? null,
                    amountRaw: this.amountRaw.toString(),
                    nonce: a.nonce,
                    hashes: [...contested, el],
                    createdBlock: this.createdBlock,
                });
                this.rowNonce = a.nonce;
                this.rowContested = contested.length > 0;
                this.contested = [];
                this.ctx.log.info(
                    {
                        token: this.tokenAddress,
                        ...positionLogFields(this.ref),
                        attemptId: this.id,
                        kind: this.kind,
                        hash: a.hash,
                        nonce: a.nonce,
                        contested: contested.length,
                        op: 'exit.attempt.recorded',
                    },
                    'Exit attempt recorded before its first send',
                );
            } else {
                appendExitAttemptHash(this.id, el);
            }
        } catch (err) {
            // A partial take-profit sell sends nothing it could not record (a throw here stops the send). A
            // protective sell (stop-loss, trailing, urgency, anti-rug, its fallback) still goes: a sale the bot
            // cannot record is safer than a stop-loss or rug exit that does not run (D-122). A bloXroute nonce
            // cancel (plan 24-30) is not a sale: it always goes, so the wallet's nonce is freed. Plan 24-31 Task 1
            // (AUD-EXIT-049, 24-REVIEW.md WR-66, D-57): neither is a D-57 taker's transaction tagged takeover (another
            // op's sell or approval on this attempt's lent nonce, whose own attempt row holds its hash): a throw here
            // would reach the taker's recordSigned and stop an anti-rug sell, so it is never refused by this record.
            if (this.opts.failClosed && a.cancel !== true && a.takeover === undefined) throw err;
            const whose = a.takeover !== undefined ? `the takeover transaction of ${a.takeover.by}` : a.cancel === true ? 'the nonce cancel' : 'the sell';
            this.ctx.log.error(
                {
                    err,
                    token: this.tokenAddress,
                    ...positionLogFields(this.ref),
                    attemptId: this.id,
                    hash: a.hash,
                    takeover: a.takeover ?? null,
                    op: 'exit.attempt.write-failed',
                },
                `Exit attempt record could not be written; ${whose} is sent anyway`,
            );
            if (!this.alerted) {
                this.alerted = true;
                alertNoWait(
                    this.ctx,
                    `*[EXIT RECORD]* \`${this.tokenAddress}\` (${positionLabel(this.ref)}): the exit attempt record could not be written (${err instanceof Error ? err.message : String(err)}); ${whose} is sent anyway. If the bot restarts before it records the sale, check the wallet by hand.`,
                );
            }
        }
    }
}
