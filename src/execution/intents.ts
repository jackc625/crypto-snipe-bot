import { Contract } from 'ethers';
import {
    resolveBuyIntent,
    selectUnresolvedIntents,
    getBuyIntent,
    parseIntentHashes,
    ownIntentHashes,
    resolveHeldIntentLanded,
    UNRESOLVED_INTENT_STATES,
} from '../infra/db/index.ts';
import type { BuyIntentRow, IntentSignedHash } from '../infra/db/index.ts';
import { scanForWalletNonce } from '../submission/walletNonceScan.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import type { ChainContext } from '../chain/index.ts';
import { log } from '../infra/botLog.ts';
import { escalate } from '../infra/escalate.ts';
import { isShuttingDown } from '../infra/shutdownState.ts';
import { type IntentDecision, alertOnce, receivedInReceipt, aboveDust } from './intentCommon.ts';
import { reconcileClosedBeforeRowIntents } from './closedRecords.ts';
import { recordLandedIntent } from './intentArm.ts';
import { once } from '../infra/timers.ts';

/** Intents left open by the boot pass, re-checked by startBuyIntentWatchers. */
const intentsToWatch: Array<{ ctx: ChainContext; id: number }> = [];
/** Intents whose re-check loop is running (one per intent). */
const watchedIntents = new Set<number>();
/** Per intent: the next block its nonce-identity scan reads, and the head when its nonce was first seen used with no conclusion. */
const scanCursor = new Map<number, number>();
const unresolvedSince = new Map<number, number>();

/**
 * One chain-truth decision for one unresolved intent (no throw: a failed read is 'open'). `live`
 * means the boot's resume already ran, so a position recovered now is armed here.
 */
export async function decideIntent(ctx: ChainContext, row: BuyIntentRow, live: boolean): Promise<IntentDecision> {
    const wallet = ctx.wallet.address.toLowerCase();
    if (row.state === 'claimed') {
        resolveBuyIntent.run({ id: row.id, state: 'not-landed', reason: 'never-signed: the process ended before the buy signed anything' });
        ctx.log.info(
            { op: 'buy.intent.never-signed', intentId: row.id, token: row.token },
            'Buy intent resolved not-landed: nothing was signed before the process ended',
        );
        return { kind: 'resolved', state: 'not-landed' };
    }
    let hashes: IntentSignedHash[];
    let takeovers: IntentSignedHash[];
    let cancels: IntentSignedHash[];
    let all: IntentSignedHash[];
    try {
        all = parseIntentHashes(row);
        hashes = ownIntentHashes(row);
        takeovers = all.filter((h) => h.takeover);
        cancels = all.filter((h) => h.cancel && !h.takeover);
    } catch (err) {
        escalate(
            ctx,
            'buy.intent.unreadable',
            err,
            `BUY INTENT ${row.id} UNREADABLE for ${row.token}: its signed hashes cannot be parsed; check the wallet by hand`,
            { intentId: row.id },
        );
        return { kind: 'open', why: 'unreadable' };
    }
    try {
        for (const h of hashes) {
            const receipt = await ctx.httpProvider.getTransactionReceipt(h.hash);
            if (!receipt) continue;
            if (receipt.status === 1) {
                const received = receivedInReceipt(receipt, row.token, wallet);
                if (row.state === 'held-receipt-pending' && row.trade_id !== null) {
                    resolveHeldIntentLanded.run(row.id, null);
                    ctx.log.info(
                        {
                            op: 'buy.intent.receipt-confirmed',
                            intentId: row.id,
                            tradeId: row.trade_id,
                            hash: h.hash,
                            block: receipt.blockNumber,
                            received: received?.toString() ?? null,
                        },
                        'The held buy now has its receipt: intent resolved landed (the position was already tracked)',
                    );
                    return { kind: 'resolved', state: 'landed' };
                }
                return await recordLandedIntent(ctx, row, { hash: h.hash, block: receipt.blockNumber, held: false, received, balance: null }, live);
            }
            resolveBuyIntent.run({ id: row.id, state: 'reverted', reason: `reverted: ${h.hash}` });
            ctx.log.warn(
                { op: 'buy.intent.reverted', intentId: row.id, token: row.token, hash: h.hash, block: receipt.blockNumber },
                'The buy reverted on-chain: intent resolved reverted',
            );
            alertOnce(
                ctx,
                row.id,
                'reverted',
                `*[BUY REVERTED]* \`${row.token}\` on ${ctx.chain.name}: the buy ${h.hash} was mined with status 0 (reverted); nothing was bought.`,
            );
            return { kind: 'resolved', state: 'reverted' };
        }
        // Plan 24-12 Task 10 (D-57 durability): a receipt (any status) for an anti-rug transaction that
        // took the buy's settling nonce over, with none for the buy's own hashes: nothing of the buy
        // executed. Resolved not-landed (preempted-by-antirug), never a trades row from that receipt and
        // never landed-not-ours. Live and at boot (reconcileBuyIntents) alike.
        for (const t of takeovers) {
            const receipt = await ctx.httpProvider.getTransactionReceipt(t.hash);
            if (!receipt) continue;
            resolveBuyIntent.run({ id: row.id, state: 'not-landed', reason: `preempted-by-antirug: ${t.hash}` });
            ctx.log.info(
                {
                    op: 'buy.intent.preempted-by-antirug',
                    intentId: row.id,
                    token: row.token,
                    nonce: row.nonce,
                    takeoverHash: t.hash,
                    takenBy: t.takeover?.by ?? null,
                    block: receipt.blockNumber,
                },
                "An anti-rug sell took the buy's nonce over: intent resolved not-landed, nothing was bought",
            );
            return { kind: 'resolved', state: 'not-landed' };
        }
        // Plan 24-30 Task 2 (AUD-TX-052, D-600): a receipt (any status) of the bloXroute nonce cancel's own
        // 0-value transfer, with none for the buy's own hashes or a takeover: the buy's nonce was cancelled and
        // nothing was bought. Resolved not-landed (cancelled), never a trades row from that receipt.
        for (const c of cancels) {
            const receipt = await ctx.httpProvider.getTransactionReceipt(c.hash);
            if (!receipt) continue;
            resolveBuyIntent.run({ id: row.id, state: 'not-landed', reason: `cancelled: ${c.hash}` });
            ctx.log.info(
                { op: 'buy.intent.cancelled', intentId: row.id, token: row.token, nonce: row.nonce, cancelHash: c.hash, block: receipt.blockNumber },
                "The buy's nonce was cancelled by the bot's own 0-value transfer: intent resolved not-landed, nothing was bought",
            );
            return { kind: 'resolved', state: 'not-landed' };
        }
        if (row.state === 'held-receipt-pending') return { kind: 'open', why: 'held, receipt not yet visible' };
        const intentNonce = row.nonce;
        if (intentNonce === null) return { kind: 'open', why: 'no nonce recorded' };
        const latest = await ctx.httpProvider.getTransactionCount(ctx.wallet.address, 'latest');
        const head = await ctx.httpProvider.getBlockNumber();
        if (latest > intentNonce) {
            const balance: bigint = await new Contract(row.token, ERC20_ABI, ctx.httpProvider).balanceOf(ctx.wallet.address);
            if (await aboveDust(ctx, row.token, balance)) {
                const lastHash = hashes.length ? hashes[hashes.length - 1].hash : null;
                return await recordLandedIntent(ctx, row, { hash: lastHash ?? 'unconfirmed', block: null, held: true, received: null, balance }, live);
            }
            // Every hash the intent recorded (its own, a takeover, the cancel) is ours: only a transaction that is
            // none of them is another transaction of the wallet (plan 24-30, AUD-TX-052).
            const ours = new Set(all.map((h) => h.hash.toLowerCase()));
            const scan = await scanForWalletNonce(ctx.httpProvider, scanCursor, row.id, wallet, intentNonce, row.created_block, head);
            if (scan.found && !ours.has(scan.hash.toLowerCase()) && balance === 0n) {
                resolveBuyIntent.run({ id: row.id, state: 'landed-not-ours', reason: `landed-not-ours: ${scan.hash}` });
                ctx.log.warn(
                    { op: 'buy.intent.landed-not-ours', intentId: row.id, token: row.token, nonce: intentNonce, foreignHash: scan.hash },
                    'The buy nonce was used by another transaction of the wallet and the token is not held: intent resolved landed-not-ours',
                );
                alertOnce(
                    ctx,
                    row.id,
                    'not-ours',
                    `*[BUY NONCE USED]* \`${row.token}\` on ${ctx.chain.name}: the buy's nonce ${intentNonce} was used by another transaction (${scan.hash}); the token is not held, nothing was bought.`,
                );
                return { kind: 'resolved', state: 'landed-not-ours' };
            }
            const depth = ctx.chain.confirmDepth ?? 3;
            const since = unresolvedSince.get(row.id) ?? head;
            unresolvedSince.set(row.id, since);
            if (head - since >= 2 * depth) {
                alertOnce(
                    ctx,
                    row.id,
                    'by-hand',
                    `*[BUY UNRESOLVED]* \`${row.token}\` on ${ctx.chain.name}: the buy's nonce ${intentNonce} is used but no receipt of its hashes is visible and the token is not held; the bot keeps checking each block. Check the wallet by hand.`,
                );
            }
            return { kind: 'open', why: scan.found ? 'nonce used by our hash without a receipt' : 'nonce used, transaction not identified yet' };
        }
        const latestBlock = await ctx.httpProvider.getBlock('latest');
        const blockPassed = row.valid_until_block === null || head > row.valid_until_block;
        const timePassed = row.valid_until_ts === null || (latestBlock !== null && latestBlock.timestamp > row.valid_until_ts);
        if (blockPassed && timePassed) {
            resolveBuyIntent.run({ id: row.id, state: 'not-landed', reason: 'window-passed' });
            ctx.log.info(
                {
                    op: 'buy.intent.not-landed',
                    intentId: row.id,
                    token: row.token,
                    head,
                    validUntilBlock: row.valid_until_block,
                    validUntilTs: row.valid_until_ts,
                },
                'Buy intent resolved not-landed: every recorded window passed with no receipt and the nonce unused',
            );
            return { kind: 'resolved', state: 'not-landed' };
        }
        ctx.log.warn(
            {
                op: 'buy.intent.may-still-land',
                intentId: row.id,
                token: row.token,
                head,
                validUntilBlock: row.valid_until_block,
                validUntilTs: row.valid_until_ts,
            },
            'A recorded buy could still land: left open and re-checked each block',
        );
        alertOnce(
            ctx,
            row.id,
            'may-still-land',
            `*[BUY MAY STILL LAND]* \`${row.token}\` on ${ctx.chain.name}: a buy signed before the restart could still land (its window ends at ${row.valid_until_block !== null ? `block ${row.valid_until_block}` : `time ${String(row.valid_until_ts)}`}); the bot re-checks each block and tracks it if it lands.`,
        );
        return { kind: 'open', why: 'window open' };
    } catch (err) {
        ctx.log.warn(
            { err, op: 'buy.intent.inconclusive', intentId: row.id, token: row.token },
            'Buy intent re-check inconclusive (a chain read failed): left open, re-checked at the next block',
        );
        return { kind: 'open', why: 'inconclusive' };
    }
}

/**
 * The boot pass (D-12): every unresolved intent decided once from chain truth, before the exit and
 * anti-rug resumes; the ones left open are re-checked by startBuyIntentWatchers. A failure of one
 * intent never stops the others.
 */
export async function reconcileBuyIntents(contexts: ChainContext[]): Promise<void> {
    const rows = selectUnresolvedIntents.all();
    if (rows.length === 0) {
        reconcileClosedBeforeRowIntents(contexts);
        return;
    }
    log.info({ op: 'buy.intent.reconcile', count: rows.length }, 'Reconciling unresolved buy intents against the chain before the resume');
    for (const row of rows) {
        const ctx = contexts.find((c) => c.chain.name === row.chain);
        if (!ctx) {
            log.warn(
                { op: 'buy.intent.no-chain', intentId: row.id, chain: row.chain, token: row.token },
                'An unresolved buy intent names a chain that is not enabled: left open',
            );
            continue;
        }
        const d = await decideIntent(ctx, row, false);
        if (d.kind === 'open' || d.kind === 'held' || d.kind === 'intent') intentsToWatch.push({ ctx, id: row.id });
    }
    reconcileClosedBeforeRowIntents(contexts);
}

/** Re-check every intent the boot pass left open, once per chain block time, until it is resolved. */
export function startBuyIntentWatchers(): void {
    for (const { ctx, id } of intentsToWatch.splice(0)) watchIntent(ctx, id);
}

export function watchIntent(ctx: ChainContext, id: number): void {
    if (watchedIntents.has(id)) return;
    watchedIntents.add(id);
    const tick = (): void => {
        once(
            'buy.intent-watch',
            ctx.chain.blockTimeMs ?? 12_000,
            () => {
                void (async () => {
                    if (isShuttingDown()) return void watchedIntents.delete(id);
                    const row = getBuyIntent.get(id);
                    if (!row || !(UNRESOLVED_INTENT_STATES as readonly string[]).includes(row.state)) return void watchedIntents.delete(id);
                    const d = await decideIntent(ctx, row, true);
                    if (d.kind === 'resolved' || d.kind === 'recovered') return void watchedIntents.delete(id);
                    tick();
                })().catch((err: unknown) => {
                    escalate(ctx, 'buy.intent.watch-failed', err, `BUY INTENT RE-CHECK FAILED for intent ${id}: retried at the next block`, { intentId: id });
                    tick();
                });
            },
            { unref: true },
        );
    };
    tick();
}
