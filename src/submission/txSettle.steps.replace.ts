import { type Wallet, formatUnits, keccak256 } from 'ethers';
import {
    buildReconcileConfig,
    capFeeToCeiling,
    feeMarketBaseWei,
    gasPriceCeiling,
    latestFeeMarket,
    replacementBid,
    type BidCeilings,
    type FeeBid,
    type FeeMarket,
    type ReconcileLogger,
} from './mev/reconciliation.ts';
import { clearWalletStuck, type NonceLockHeld, type NonceLockScope } from '../infra/concurrency/nonceAuthority.ts';
import { rpcTimeoutMs } from '../infra/boundedRequest.ts';
import { withTimeout } from '../infra/withTimeout.ts';
import { settingsEnv } from '../config/envNumber.ts';
import { isTakeoverEligibleOp, lentPayloads, type SettleContext, type SettleOutcome, type TakeoverPayload } from './settleTakeover.ts';
import { bounded, eligibleWaiter, markStuck, settleAlert, signedList, type SettleState } from './txSettle.steps.ts';

function gwei(x: bigint): string {
    return formatUnits(x, 'gwei');
}

function bidText(b: FeeBid): string {
    return 'gasPrice' in b ? `gasPrice ${gwei(b.gasPrice)} gwei` : `maxFee ${gwei(b.maxFeePerGas)} gwei, tip ${gwei(b.maxPriorityFeePerGas)} gwei`;
}

/** AUD-TX-041: each fee field the higher of the two bids (one fee market; a mixed pair keeps `b`). */
function higherBid(a: FeeBid, b: FeeBid): FeeBid {
    if ('gasPrice' in a && 'gasPrice' in b) return { gasPrice: a.gasPrice > b.gasPrice ? a.gasPrice : b.gasPrice };
    if (!('gasPrice' in a) && !('gasPrice' in b)) {
        return {
            maxFeePerGas: a.maxFeePerGas > b.maxFeePerGas ? a.maxFeePerGas : b.maxFeePerGas,
            maxPriorityFeePerGas: a.maxPriorityFeePerGas > b.maxPriorityFeePerGas ? a.maxPriorityFeePerGas : b.maxPriorityFeePerGas,
        };
    }
    return b;
}

/** The node's own error text of a failed RPC call (ethers keeps it under info.error), else the error's message. */
function nodeErrorText(err: unknown): string {
    const e = err as { info?: { error?: { message?: unknown } }; error?: { message?: unknown }; shortMessage?: unknown; message?: unknown } | null;
    const text = e?.info?.error?.message ?? e?.error?.message ?? e?.shortMessage ?? e?.message;
    return typeof text === 'string' && text !== '' ? text : String(err);
}

/** The bid this settle would sign now with no previous one, capped by the leg's total ceiling. */
async function marketBid(ctx: SettleContext, sink: ReconcileLogger, market: FeeMarket, ceilingWei: bigint): Promise<FeeBid | undefined> {
    if (market.kind === 'legacy') return capFeeToCeiling({ gasPrice: market.gasPriceWei }, ceilingWei);
    const feeData = await bounded(sink, 'fee data', () => ctx.httpProvider.getFeeData());
    if (feeData === undefined) return undefined;
    const tip = feeData.maxPriorityFeePerGas ?? 0n;
    return capFeeToCeiling({ maxFeePerGas: 2n * market.baseFeeWei + tip, maxPriorityFeePerGas: tip }, ceilingWei);
}

export type TakeoverBlockedNow = (needed: { field: string; neededWei: bigint; capWei: bigint }, knob: string) => Promise<void>;

const signReplacement = async (st: SettleState, held: NonceLockHeld, signer: Wallet, bid: FeeBid): Promise<boolean> => {
    const { ctx, sink, sent, wallet, nonce, what, opts, leg, boundMs, hashes } = st;
    const raw = await signer.signTransaction({
        type: 'gasPrice' in bid ? 0 : 2,
        chainId: sent.chainId,
        nonce,
        to: sent.to,
        data: sent.data,
        value: sent.value,
        gasLimit: sent.gasLimit,
        ...bid,
    });
    const hash = keccak256(raw);
    // AUD-TX-041 (WR-26): a hash already signed at this nonce (the same bid signed again) is not recorded
    // or pushed a second time; only a new hash reaches the caller's write-ahead record.
    const known = hashes.some((h) => h.toLowerCase() === hash.toLowerCase());
    if (!known) {
        try {
            opts.onSigned?.(hash, nonce, { deadlineTs: opts.deadlineTs });
        } catch (err) {
            const msg = `*[TX NOT REPLACED]* ${ctx.chain.name}: the ${what} at nonce ${nonce} (${String(hashes[hashes.length - 1])}) is still unmined, and its replacement could not be recorded before broadcast (${err instanceof Error ? err.message : String(err)}); nothing was sent. The wallet lock is kept; the next check tries again.`;
            sink.error({ op: 'tx.replace.record-failed', chain: ctx.chain.name, wallet, nonce, hash, err }, msg);
            settleAlert(st, msg);
            return false;
        }
        hashes.push(hash);
    }
    try {
        await withTimeout(() => ctx.httpProvider.broadcastTransaction(raw), rpcTimeoutMs(), 'broadcast replacement');
    } catch (err) {
        // AUD-TX-041 (WR-26, D-05): the broadcast failed (refused, or timed out and maybe accepted). The bid
        // is treated as possibly live: the last bid rises to it field by field, so the next replacement
        // clears it by the bump; the settle re-tries every check (blocked), the wallet is marked stuck, and
        // the operator is alerted with the node's text at most once per 10 x the bound.
        st.lastBid = higherBid(st.lastBid, bid);
        st.blocked = true;
        const nodeText = nodeErrorText(err);
        markStuck(st, `replacement ${hash} at ${bidText(bid)} could not be broadcast: ${nodeText}`, false);
        const now = Date.now();
        const msg =
            `*[TX REPLACEMENT NOT BROADCAST]* ${ctx.chain.name}: the ${what} at nonce ${nonce} of wallet \`${wallet}\` is unmined after ${Math.round((now - st.waitStart) / 1000)} s; ` +
            `its replacement ${hash} at ${bidText(bid)} could not be broadcast: ${nodeText}. The wallet lock is KEPT (D-05) and the wallet is marked stuck; ` +
            `the bot re-checks every block and sends a higher replacement while one fits under the ceiling, and recovers by itself when the nonce settles.`;
        sink.error({ op: 'tx.replace.broadcast-failed', chain: ctx.chain.name, wallet, nonce, hash, bid: bidText(bid), nodeError: nodeText, leg, err }, msg);
        if (st.lastBroadcastAlertAt === null || now - st.lastBroadcastAlertAt >= 10 * boundMs) {
            st.lastBroadcastAlertAt = now;
            settleAlert(st, msg);
        }
        return false;
    }
    const prev = st.lastBid;
    st.lastBid = bid;
    const msg =
        `*[TX REPLACED]* ${ctx.chain.name}: the ${what} at nonce ${nonce} was unmined after ${Math.round((Date.now() - st.waitStart) / 1000)} s; ` +
        `resent on the same nonce as ${hash} at ${bidText(bid)} (was ${bidText(prev)}). The wallet lock is kept until the nonce settles.`;
    st.blocked = false;
    // Plan check round 3: once a valid replacement is signed the wallet is no longer takeover-blocked.
    if (st.stuckSince !== null) markStuck(st, `replaced at ${bidText(bid)}; waiting for it to mine`, false);
    sink.warn(
        {
            op: 'tx.replaced.stuck',
            chain: ctx.chain.name,
            wallet,
            nonce,
            hash,
            prevSignedTxHash: hashes[hashes.length - 2],
            bid: bidText(bid),
            previousBid: bidText(prev),
            leg,
        },
        msg,
    );
    settleAlert(st, msg);
    st.waitStart = Date.now();
    return true;
};

export async function replaceStuck(st: SettleState, signer: Wallet, takeoverBlockedNow: TakeoverBlockedNow): Promise<void> {
    const { ctx, sink, wallet, nonce, what, leg, boundMs, feeMarket, hashes } = st;
    /** Sign and send one same-nonce replacement at `bid`; true once it was broadcast. */
    const sendReplacement = async (bid: FeeBid): Promise<boolean> => {
        const scope = st.scope;
        if (scope === null || !scope.isActive()) {
            throw new Error(
                `settleUnderLock: the wallet lock of ${wallet} is not held by this settle; a replacement at nonce ${nonce} is never signed outside it`,
            );
        }
        // D-58 (b): an eligible op queued on the same tick as the wait bound takes the nonce; no further
        // replacement of ours is signed once one is queued.
        if (eligibleWaiter(st) !== undefined) return false;
        return signReplacement(st, scope.held, signer, bid);
    };
    let ceiling: { wei: bigint; knob: string };
    let tipCeilingWei: bigint;
    try {
        ceiling = gasPriceCeiling(ctx.chain, leg);
        tipCeilingWei = buildReconcileConfig(settingsEnv(), ctx.chain.gas.maxGasLimit, 1, leg, ctx.chain).maxPriorityFeeCeilingWei;
    } catch (err) {
        sink.error(
            { op: 'tx.replace.config-failed', chain: ctx.chain.name, wallet, nonce, err },
            'The replacement ceilings could not be read; waiting with the lock held',
        );
        return;
    }
    let market: FeeMarket;
    try {
        market = await latestFeeMarket(ctx, { logSink: sink });
    } catch {
        return; // logged by latestFeeMarket; the next check tries again with the lock held
    }
    const bidNow = await marketBid(ctx, sink, market, ceiling.wei);
    if (bidNow === undefined) return;
    const r =
        feeMarketBaseWei(market) > ceiling.wei
            ? ({
                  kind: 'below-bump',
                  field: feeMarket === 'legacy' ? 'gasPrice' : 'maxFeePerGas',
                  neededWei: feeMarketBaseWei(market),
                  capWei: ceiling.wei,
              } as const)
            : replacementBid(st.lastBid, bidNow, { tipWei: tipCeilingWei, totalWei: ceiling.wei }, feeMarket);
    if (r.kind === 'bid') {
        await sendReplacement(r.bid);
        return;
    }
    // D-05: the ceiling blocks a valid replacement. Keep the lock; the wallet is quarantined, visibly.
    const knob = r.field === 'maxPriorityFeePerGas' ? (leg === 'buy' ? 'MEV_BUY_MAX_PRIORITY_FEE_GWEI' : 'MEV_SELL_MAX_PRIORITY_FEE_GWEI') : ceiling.knob;
    const now = Date.now();
    st.blocked = true;
    const reason = `a valid replacement needs ${r.field} at least ${gwei(r.neededWei)} gwei, above ${knob} (${gwei(r.capWei)} gwei)`;
    // D-57: an anti-rug settle stuck at its own (the anti-rug) ceiling cannot be taken over by anyone
    // (takeoverBlocked); a buy, approval or routine sell stuck at its routine ceiling still can.
    if (leg === 'antirug-sell') await takeoverBlockedNow(r, knob);
    else markStuck(st, reason, false);
    if (st.lastStuckAlertAt === null || now - st.lastStuckAlertAt >= 10 * boundMs) {
        st.lastStuckAlertAt = now;
        const msg =
            `*[WALLET STUCK]* ${ctx.chain.name}: the ${what} at nonce ${nonce} (${String(hashes[hashes.length - 1])}) of wallet \`${wallet}\` is unmined after ` +
            `${Math.round((now - st.waitStart) / 1000)} s and cannot be replaced: ${reason}. The wallet lock is KEPT (D-05): no other buy or sell ` +
            `signs on this wallet until the nonce settles; their lock waits fail with an alert naming this nonce. The bot re-checks every block and ` +
            `replaces it as soon as a valid bump fits, and recovers by itself when it mines. Options: wait, or stop the bot, raise ${knob} and restart.`;
        sink.error(
            {
                op: 'tx.stuck.ceiling',
                chain: ctx.chain.name,
                wallet,
                nonce,
                hash: hashes[hashes.length - 1],
                knob,
                field: r.field,
                neededWei: r.neededWei.toString(),
                capWei: r.capWei.toString(),
                leg,
            },
            msg,
        );
        settleAlert(st, msg);
    }
}

/** The anti-rug ceilings (total and sell tip) a takeover of this nonce is held under, or undefined (logged). */
const antirugCeilings = (st: SettleState): (BidCeilings & { knob: string }) | undefined => {
    const { ctx, sink, wallet, nonce } = st;
    try {
        const c = gasPriceCeiling(ctx.chain, 'antirug-sell');
        return {
            totalWei: c.wei,
            tipWei: buildReconcileConfig(settingsEnv(), ctx.chain.gas.maxGasLimit, 1, 'antirug-sell', ctx.chain).maxPriorityFeeCeilingWei,
            knob: c.knob,
        };
    } catch (err) {
        sink.error(
            { op: 'tx.takeover.config-failed', chain: ctx.chain.name, wallet, nonce, err },
            'The anti-rug ceilings could not be read; no takeover this check (the lock is kept)',
        );
        return undefined;
    }
};

/** D-57: the takeover bid over the settling transaction, under the anti-rug ceilings (undefined: a read failed). */
export const quoteTakeover = async (st: SettleState): Promise<{ r: ReturnType<typeof replacementBid>; ceilings: BidCeilings; knob: string } | undefined> => {
    const { ctx, sink, feeMarket } = st;
    const c = antirugCeilings(st);
    if (c === undefined) return undefined;
    let market: FeeMarket;
    try {
        market = await latestFeeMarket(ctx, { logSink: sink });
    } catch {
        return undefined;
    }
    const bidNow = await marketBid(ctx, sink, market, c.totalWei);
    if (bidNow === undefined) return undefined;
    const r =
        feeMarketBaseWei(market) > c.totalWei
            ? ({
                  kind: 'below-bump',
                  field: feeMarket === 'legacy' ? 'gasPrice' : 'maxFeePerGas',
                  neededWei: feeMarketBaseWei(market),
                  capWei: c.totalWei,
              } as const)
            : replacementBid(st.lastBid, bidNow, { tipWei: c.tipWei, totalWei: c.totalWei }, feeMarket, { takeover: true });
    return { r, ceilings: { tipWei: c.tipWei, totalWei: c.totalWei }, knob: c.knob };
};

const takeoverRecordFailed = (st: SettleState, takerOp: string, hash: string, n: number, err: unknown): void => {
    const { ctx, sink, wallet, what, opts, leg, ownerOp } = st;
    sink.error(
        { op: 'tx.takeover.record-failed', where: 'settle', chain: ctx.chain.name, wallet, nonce: n, hash, takerOp, lenderOp: ownerOp, leg, err },
        `The ${what} at nonce ${n} (op ${ownerOp}) could not record the takeover transaction ${hash} of ${takerOp} in its write-ahead record; the takeover is sent anyway`,
    );
    if (st.takeoverRecordAlerted) return;
    st.takeoverRecordAlerted = true;
    settleAlert(
        st,
        `*[TAKEOVER NOT RECORDED]* ${ctx.chain.name}: the ${what}${opts.token ? ` of \`${opts.token}\`` : ''} at nonce ${n} (op ${ownerOp}) of wallet \`${wallet}\` could not record ` +
            `the anti-rug transaction ${hash} (${takerOp}) that takes its nonce over (${err instanceof Error ? err.message : String(err)}). The anti-rug transaction is sent anyway. ` +
            `If the bot restarts before this nonce settles, check the wallet's transaction at nonce ${n} by hand.`,
    );
};

const payloadFor = (st: SettleState, takerOp: string, ceilings: BidCeilings): TakeoverPayload => {
    const { ctx, sink, wallet, nonce, opts, leg, ownerOp, feeMarket, hashes, prior, takeoverHashes } = st;
    const p: TakeoverPayload = {
        chain: ctx.chain.name,
        nonce,
        previousBid: st.lastBid,
        feeMarket,
        ceilings,
        // AUD-TX-048 (IN-24): read live, not a snapshot at lend time. A taker that signed on this nonce and
        // left the grant unsettled recorded its hash (takeoverHashes); the next taker of the nonce, whether
        // the grant passes to it straight or is lent again, races that hash too, so its mining is a lost race.
        get hashes(): readonly string[] {
            return [...hashes, ...prior, ...takeoverHashes.map((t) => t.hash)];
        },
        kind: opts.kind,
        token: opts.token,
        spender: opts.spender,
        ownerOp: ownerOp,
        recordSigned: (hash: string, n: number, info?: { token?: string; lastTargetBlock?: number }) => {
            // D-57: the lender's write-ahead record gets the tagged hash before the taker's send. Plan 24-31 Task 1
            // (AUD-EXIT-049, 24-REVIEW.md WR-66, WR-75, D-57): a lender that cannot record it (a busy or failing
            // database) never stops the taker: an anti-rug sell must still go. The failure is logged and alerted
            // (once per settle, never awaited) and the taker sends; its own exit attempt holds its hash.
            try {
                opts.onSigned?.(hash, n, { takeover: { by: takerOp } });
            } catch (err) {
                takeoverRecordFailed(st, takerOp, hash, n, err);
            }
            takeoverHashes.push({
                hash,
                by: takerOp,
                token: info?.token,
                ...(info?.lastTargetBlock !== undefined ? { lastTargetBlock: info.lastTargetBlock } : {}),
            });
        },
        withdrawSigned: (hash: string) => {
            const i = takeoverHashes.findIndex((t) => t.hash.toLowerCase() === hash.toLowerCase());
            if (i < 0) return;
            const [gone] = takeoverHashes.splice(i, 1);
            if (gone === undefined) return;
            sink.warn(
                { op: 'tx.takeover.withdrawn', chain: ctx.chain.name, wallet, nonce, hash: gone.hash, takerOp: gone.by, lenderOp: ownerOp, leg },
                `The takeover transaction ${gone.hash} of ${gone.by} never reached the network (refused before any send): it no longer holds back this settle's own replacements`,
            );
        },
    };
    lentPayloads.add(p);
    return p;
};

/**
 * D-57 case (ii), and an anti-rug settle at its ceiling: the bound elapsed with no valid replacement
 * and no takeover possible. Marks the wallet takeoverBlocked and, while an eligible op waits, alerts
 * tx.stuck.antirug-blocked (at most once per 10 x the bound per waiting op).
 */
export const markTakeoverBlocked = async (st: SettleState, needed: { field: string; neededWei: bigint; capWei: bigint }, knob: string): Promise<void> => {
    const { ctx, sink, wallet, nonce, what, opts, leg, ownerOp, boundMs, hashes, scope } = st;
    const reason = `no valid replacement fits: ${needed.field} needs at least ${gwei(needed.neededWei)} gwei, above ${knob} (${gwei(needed.capWei)} gwei)`;
    markStuck(st, reason, true);
    const waiter = scope?.priorityWaiterOps().find(isTakeoverEligibleOp);
    if (waiter === undefined) return;
    const now = Date.now();
    const last = st.blockedAlertAt.get(waiter);
    if (last !== undefined && now - last < 10 * boundMs) return;
    st.blockedAlertAt.set(waiter, now);
    const msg =
        `*[ANTI-RUG BLOCKED BY STUCK NONCE]* ${ctx.chain.name}: the ${what}${opts.token ? ` of \`${opts.token}\`` : ''} at nonce ${nonce} (${String(hashes[hashes.length - 1])}; op ${ownerOp}) of wallet \`${wallet}\` ` +
        `is unmined after ${Math.round((now - st.waitStart) / 1000)} s and cannot be taken over: ${reason}. The waiting ${waiter} cannot sign until this nonce settles; ` +
        `its own watchdog alert names its token. Options: wait, or stop the bot, raise ${knob} and restart.`;
    sink.error(
        {
            op: 'tx.stuck.antirug-blocked',
            chain: ctx.chain.name,
            wallet,
            nonce,
            hash: hashes[hashes.length - 1],
            ownerOp: ownerOp,
            waiting: waiter,
            token: opts.token ?? null,
            field: needed.field,
            neededWei: needed.neededWei.toString(),
            capWei: needed.capWei.toString(),
            knob,
            leg,
        },
        msg,
    );
    settleAlert(st, msg);
};

export function takeoverDue(st: SettleState, ceilings: BidCeilings): SettleOutcome {
    const { ctx, sink, wallet, nonce, what, opts, ownerOp } = st;
    const grant = payloadFor(st, ownerOp, ceilings);
    if (st.stuckSince !== null) {
        clearWalletStuck(ctx.chain.name, wallet);
        st.stuckSince = null;
    }
    sink.warn(
        {
            op: 'tx.settle.antirug-takeover-due',
            chain: ctx.chain.name,
            wallet,
            nonce,
            signed: signedList(st),
            ownerOp: ownerOp,
            token: opts.token ?? null,
        },
        `The ${what} at nonce ${nonce} is still settling and its exit was upgraded to anti-rug: the exit takes the nonce over itself`,
    );
    return { kind: 'antirug-takeover-due', nonce, grant };
}

export async function lendToTaker(
    st: SettleState,
    held: NonceLockHeld,
    scope: NonceLockScope,
    takerOp: string,
    bid: FeeBid,
    ceilings: BidCeilings,
): Promise<void> {
    const { ctx, sink, wallet, nonce, what, ownerOp, takeoverHashes } = st;
    if (st.stuckSince !== null) markStuck(st, `lent to ${takerOp} for a takeover`, false);
    sink.info(
        {
            op: 'tx.takeover.lend',
            chain: ctx.chain.name,
            wallet,
            nonce,
            signed: signedList(st),
            ownerOp: ownerOp,
            takenBy: takerOp,
            bid: bidText(bid),
        },
        `Lending nonce ${nonce} (the settling ${what}) to ${takerOp} for a takeover`,
    );
    const result = await scope.lendToPriority({ nonce, payload: payloadFor(st, takerOp, ceilings) }, isTakeoverEligibleOp);
    // AUD-TX-045: the lend dropped this holder's yield listener (its promise stays pending).
    st.yieldWait = null;
    if (result.status === 'taken' && !takeoverHashes.some((x) => x.hash.toLowerCase() === result.hash.toLowerCase()))
        takeoverHashes.push({ hash: result.hash, by: takerOp });
    sink.info(
        { op: 'tx.takeover.returned', chain: ctx.chain.name, wallet, nonce, status: result.status },
        `Nonce ${nonce} came back from ${takerOp}: ${result.status}`,
    );
}

export function armWaits(st: SettleState, held: NonceLockHeld, scope: NonceLockScope): void {
    const { opts } = st;
    if (st.upgradeWait === null && opts.antiRugUpgraded) {
        const u = opts.antiRugUpgraded.whenRequested();
        st.upgradeWait = u;
        // Resolved: the upgrade arrived (and left its waiter list); a later wait takes a fresh one.
        void u.promise.then(() => {
            if (st.upgradeWait === u) st.upgradeWait = null;
        });
    }
    if (st.yieldWait === null) {
        const w = scope.whenYieldRequested(isTakeoverEligibleOp);
        st.yieldWait = w;
        // Resolved: an eligible op queued; the next wait after it takes a fresh listener.
        void w.then(() => {
            if (st.yieldWait === w) st.yieldWait = null;
        });
    }
}
