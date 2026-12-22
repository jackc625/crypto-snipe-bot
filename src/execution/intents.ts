import { resolveBuyIntent, selectUnresolvedIntents, getBuyIntent, parseIntentHashes, ownIntentHashes, UNRESOLVED_INTENT_STATES } from '../infra/db/index.ts';
import type { BuyIntentRow, IntentSignedHash } from '../infra/db/index.ts';
import { scanForWalletNonce } from '../submission/walletNonceScan.ts';
import { ERC20_ABI } from '../infra/abis.ts';
import { readContract } from '../infra/contractRead.ts';
import type { ChainContext } from '../chain/index.ts';
import { log } from '../infra/botLog.ts';
import { escalate } from '../infra/escalate.ts';
import { isShuttingDown } from '../infra/shutdownState.ts';
import { type IntentDecision, alertOnce, aboveDust } from './intentCommon.ts';
import { reconcileClosedBeforeRowIntents } from './closedRecords.ts';
import { recordLandedIntent } from './intentArm.ts';
import { once } from '../infra/timers.ts';
import { receiptDecision, windowDecision } from './intents.steps.ts';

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
        const decided = await receiptDecision(ctx, row, live, wallet, { hashes, takeovers, cancels });
        if (decided !== null) return decided;
        if (row.state === 'held-receipt-pending') return { kind: 'open', why: 'held, receipt not yet visible' };
        const intentNonce = row.nonce;
        if (intentNonce === null) return { kind: 'open', why: 'no nonce recorded' };
        const latest = await ctx.httpProvider.getTransactionCount(ctx.wallet.address, 'latest');
        const head = await ctx.httpProvider.getBlockNumber();
        if (latest > intentNonce) {
            const balance = await readContract(ctx, {
                address: row.token,
                abi: ERC20_ABI,
                fn: 'balanceOf',
                args: [ctx.wallet.address],
                runner: ctx.httpProvider,
                role: 'held',
            });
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
        return await windowDecision(ctx, row, head);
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
