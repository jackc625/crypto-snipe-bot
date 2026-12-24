// test/realpath/modules/submission/settleGaps.test.ts
// Phase 28 plan 28-53 (TEST-10): a public transaction settled under the wallet lock (src/submission/txSettle*.ts), the
// approval that is settled that way on a public-only chain (privateApproval.ts), and the wallet's nonce looked up on
// chain (walletNonceScan.ts), when another transaction used the nonce, a replacement's broadcast is not answered, the
// node's fee data changes between two reads, or a block is missing at the node.
//
// Every transaction is signed by the bot or with the scenario wallet's key and mined by the simulated node, inside the
// wallet's real lock. The settle's normal outcomes are test/realpath/txSettle.test.ts.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { parseEther, type Transaction, type TransactionResponse } from 'ethers';
import { REVERT_EMPTY, encodeResult, labelAddress } from '../../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { must } from '../../../helpers/must.ts';
import { intentRow, reconcileAtBoot, seedIntent } from '../buy/buyWorld.ts';
import { alertsSince, walletElsewhere } from '../exit/exitWorld.ts';
import { drive, graphModules, ops, publicSends, track, underLock, type Run } from './sendRun.ts';

const TIMEOUT_MS = 60_000;
const GWEI = 1_000_000_000n;
const TARGET = labelAddress('28-53.settle.target');
const SPENDER = labelAddress('28-53.settle.spender');
/** PUBLIC_TX_WAIT_MS in test/.env.test is reached within this. */
const WAIT_MS = 120_000;

type Settled = { kind: string; nonce?: number; hash?: string | null };

/** One public transaction of the bot's wallet, sent and settled inside its real wallet lock; a builder never takes it. */
async function stuckSend(sc: Scenario): Promise<{ run: Run<Settled>; sent: Transaction }> {
    const { settleUnderLock } = await import('../../../../src/submission/txSettle.ts');
    sc.node.setBalance(sc.wallet.address, parseEther('10'));
    let response: TransactionResponse | undefined;
    const run = await underLock<Settled>(
        sc,
        async () => {
            response = await sc.ctx.wallet.sendTransaction({
                to: TARGET,
                value: 1n,
                gasLimit: 21_000n,
                type: 2,
                maxFeePerGas: 30n * GWEI,
                maxPriorityFeePerGas: 2n * GWEI,
            });
            return settleUnderLock(response, sc.ctx.wallet, sc.ctx, 'buy', {});
        },
        'buy.snipe',
    );
    await stepUntilTrue(() => response !== undefined, { what: 'the send' });
    const sent = must(sc.node.submitted.at(-1), 'the sent transaction');
    sc.node.neverMine(sent.hash);
    return { run, sent: sent.tx };
}

/** The message of the error the run ended with ('' when it did not end with one). */
function errorText(run: Run<unknown>): string {
    const v = run.value();
    return v instanceof Error ? v.message : '';
}

/** The transactions of the wallet in the public pool, in order. */
function sends(sc: Scenario): Transaction[] {
    return publicSends(sc).map(
        (h) =>
            must(
                sc.node.submitted.find((s) => s.hash === h),
                'the send',
            ).tx,
    );
}

/**
 * From `active()` on, the node's second answer about its latest block carries no base fee (a node behind the same URL
 * that has none); the first answer takes longer than ethers' 250 ms cache, so the second question reaches the node.
 */
function baseFeeDropped(sc: Scenario, active: () => boolean): void {
    const real = sc.node.handle.bind(sc.node);
    let asked = 0;
    sc.node.handle = async (body, connection, via) => {
        const text = typeof body === 'string' ? body : JSON.stringify(body);
        if (!active() || !text.includes('"eth_getBlockByNumber"') || !text.includes('"latest"')) return real(body, connection, via);
        asked += 1;
        if (asked === 1) await new Promise((resolve) => setTimeout(resolve, 300));
        const reply = await real(body, connection, via);
        if (asked === 1) return reply;
        const strip = (r: { result?: { baseFeePerGas?: string } | null }): unknown => {
            if (r.result?.baseFeePerGas === undefined) return r;
            return { ...r, result: Object.fromEntries(Object.entries(r.result).filter(([k]) => k !== 'baseFeePerGas')) };
        };
        type Reply = Parameters<typeof strip>[0];
        return Array.isArray(reply) ? (reply as Reply[]).map(strip) : strip(reply as Reply);
    };
}

describe('a stuck public transaction', () => {
    it(
        "the wallet's nonce is used by a transaction that creates a contract: found on chain, not ours, and the lock is released",
        { timeout: TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { run, sent } = await stuckSend(sc);
            const raw = await sc.wallet.signTransaction({
                type: 2,
                chainId: 1n,
                nonce: sent.nonce,
                to: null,
                data: '0x600160005260206000f3',
                value: 0n,
                gasLimit: 100_000n,
                maxFeePerGas: 60n * GWEI,
                maxPriorityFeePerGas: 5n * GWEI,
            });
            const created = sc.node.addForeignTransaction(raw);
            sc.node.mine({ include: [created] });
            await drive(sc, () => run.done(), 'the settle ending');
            expect(run.value()).toMatchObject({ kind: 'nonce-consumed', nonce: sent.nonce, hash: created });
            const { lock } = await graphModules();
            expect(lock.nonceLockHolderOp('eth', sc.wallet.address)).toBeNull();
        },
    );

    it(
        "a replacement's broadcast is not answered in time: the wallet is marked stuck and alerted with the reason, the next replacement bids over the unanswered one, and its mining recovers the wallet",
        { timeout: TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { run, sent } = await stuckSend(sc);
            const { lock } = await graphModules();
            const from = recordedAlerts().length;
            const silent = sc.node.hold('eth_sendRawTransaction');
            await drive(sc, () => ops('tx.replace.broadcast-failed').length > 0, 'the unanswered replacement', WAIT_MS);
            const failed = must(ops('tx.replace.broadcast-failed')[0], 'the failed broadcast');
            expect(failed.nodeError).toBe('RPC timeout after 15000ms: broadcast replacement');
            expect(alertsSince(from).filter((m) => m.includes('could not be broadcast: RPC timeout after 15000ms'))).toHaveLength(1);
            expect(lock.getStuckWallets()).toMatchObject([{ nonce: sent.nonce, takeoverBlocked: false }]);
            silent.release();
            await drive(sc, () => ops('tx.replaced.stuck').length > 0, 'the next replacement', WAIT_MS);
            const last = must(sends(sc).at(-1), 'the last replacement');
            const unanswered = must(
                sends(sc).find((t) => t.hash === failed.hash),
                'the unanswered replacement',
            );
            expect(last.nonce).toBe(sent.nonce);
            expect((last.maxPriorityFeePerGas ?? 0n) * 1000n).toBeGreaterThanOrEqual((unanswered.maxPriorityFeePerGas ?? 0n) * 1125n);
            sc.node.mine({ include: [must(last.hash, 'its hash')] });
            await drive(sc, () => run.done(), 'the settle ending');
            expect(run.value()).toMatchObject({ kind: 'mined', hash: last.hash });
            expect(lock.getStuckWallets()).toEqual([]);
        },
    );

    it(
        "the node's base fee disappears between the two fee reads of a replacement: the tip still rises by the bump over the last bid",
        { timeout: TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { run } = await stuckSend(sc);
            baseFeeDropped(sc, () => true);
            await drive(sc, () => ops('tx.replaced.stuck').length > 0, 'the replacement', WAIT_MS);
            const replacement = must(sends(sc).at(-1), 'the replacement');
            expect([replacement.maxPriorityFeePerGas, replacement.maxFeePerGas]).toEqual([(2n * GWEI * 1125n) / 1000n, (30n * GWEI * 1125n) / 1000n]);
            sc.node.mine({ include: [must(replacement.hash, 'its hash')] });
            await drive(sc, () => run.done(), 'the settle ending');
            expect(run.value()).toMatchObject({ kind: 'mined', hash: replacement.hash });
        },
    );
});

describe('an approval on a public-only chain (Base)', () => {
    /** The bot's own approval of the scenario token, sent in public and settled under the wallet lock. */
    async function approving(
        before: (sc: Scenario) => void = () => undefined,
    ): Promise<{ sc: Scenario; run: Run<{ kind: string; hash?: string }>; sent: Transaction }> {
        const sc = await createScenario({ chain: 'base', dexType: 'v2' });
        sc.node.setBalance(sc.wallet.address, parseEther('10'));
        before(sc);
        const { approvePrivately } = await import('../../../../src/submission/privateApproval.ts');
        const run = track(approvePrivately(sc.ctx, sc.token, SPENDER, 5n, 'sell', { currentAllowance: 0n }));
        await stepUntilTrue(() => publicSends(sc).length === 1, { what: 'the approval', maxSteps: 4_000 });
        return { sc, run, sent: must(sends(sc)[0], 'the approval') };
    }

    it('that mines but reverts is an error naming its transaction, never an approval', { timeout: TIMEOUT_MS }, async () => {
        const { sc, run, sent } = await approving();
        sc.node.setRead(sc.token, 'approve(address,uint256)', REVERT_EMPTY);
        sc.node.mine({ include: [must(sent.hash, 'its hash')] });
        await drive(sc, () => run.done(), 'the approval ending');
        expect(errorText(run)).toContain(`the approval ${String(sent.hash)} of ${sc.token} mined but reverted (status 0)`);
        expect(publicSends(sc)).toHaveLength(1);
    });

    it.each([
        ['found on chain', 0],
        ['too far back to be found', 260],
    ])('whose nonce another transaction used, %s: an error that says which, never an approval', { timeout: TIMEOUT_MS }, async (_what, blocksAfter) => {
        const { sc, run, sent } = await approving();
        const other = await walletElsewhere(sc, sent.nonce);
        sc.node.mine({ include: [other] });
        for (let i = 0; i < blocksAfter; i++) sc.node.mine({ include: [] });
        await drive(sc, () => run.done(), 'the approval ending');
        expect(errorText(run)).toContain(
            `the approval of ${sc.token} at nonce ${String(sent.nonce)} did not mine: the nonce was consumed by ${blocksAfter === 0 ? other : 'a transaction the bot could not find'}`,
        );
    });

    it(
        "priced while the node's base fee disappears between its two fee reads: it is sent with no tip under twice the base fee, and settles",
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, run, sent } = await approving((s) => {
                s.node.setRead(s.token, 'approve(address,uint256)', encodeResult(['bool'], [true]));
                baseFeeDropped(s, () => true);
            });
            expect([sent.maxPriorityFeePerGas, sent.maxFeePerGas]).toEqual([0n, 2n * 5_000_000n]);
            sc.node.mine({ include: [must(sent.hash, 'its hash')] });
            await drive(sc, () => run.done(), 'the approval ending');
            expect(run.value()).toEqual({ kind: 'approved', hash: sent.hash });
        },
    );
});

describe("the wallet's transaction at a used nonce", () => {
    it(
        'a block of the scan is missing at the node: the buy intent stays open, and once the node has the block it is decided',
        { timeout: TIMEOUT_MS },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            sc.node.setBalance(sc.wallet.address, parseEther('10'));
            const nonce = sc.node.minedCount(sc.wallet.address);
            const id = seedIntent(sc, [{ hash: '0x' + '2e'.repeat(32), nonce }]);
            const other = await walletElsewhere(sc, nonce);
            const missingBlock = sc.node.mine({ include: [other] });
            sc.node.mine({ include: [] });
            const real = sc.node.handle.bind(sc.node);
            let missing = true;
            const wanted = `"0x${missingBlock.toString(16)}",true`;
            sc.node.handle = async (body, connection, via) => {
                const text = (typeof body === 'string' ? body : JSON.stringify(body)).replaceAll(' ', '');
                const reply = await real(body, connection, via);
                if (!missing || !text.includes(wanted)) return reply;
                const empty = (r: { result?: { number?: string } | null }): unknown =>
                    r.result?.number === `0x${missingBlock.toString(16)}` ? { ...r, result: null } : r;
                type Reply = Parameters<typeof empty>[0];
                return Array.isArray(reply) ? (reply as Reply[]).map(empty) : empty(reply as Reply);
            };
            const from = recordedLogs().length;
            await reconcileAtBoot(sc);
            expect(intentRow(sc, id)).toMatchObject({ trade_id: null, resolution_reason: null });
            const said = recordedLogs()
                .slice(from)
                .map((l) => String((l.obj?.err as Error | undefined)?.message));
            expect(said).toContain(`block ${String(missingBlock)} is not available for the nonce-identity scan`);
            missing = false;
            (await import('../../../../src/execution/intents.ts')).startBuyIntentWatchers();
            await stepFor(15_000, 100);
            expect(intentRow(sc, id)).toEqual({ state: 'landed-not-ours', resolution_reason: `landed-not-ours: ${other}`, trade_id: null });
        },
    );
});
