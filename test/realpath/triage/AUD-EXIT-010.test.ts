// test/realpath/triage/AUD-EXIT-010.test.ts
// Phase 24 plan 24-12 Task 10 (card OD-42, rulings D-36 and D-04): AUD-EXIT-010, wait() errors on exit
// paths are not classified. The public fallback sell (src/exitEngine.ts executePublicFallbackSell)
// awaits stx.wait() inside withNonceLock and inspects no error: ethers 6.16.0 throws
// TRANSACTION_REPLACED (reason "repriced") when our own repriced copy of the sell took the nonce, and
// CALL_EXCEPTION when the sell mined with status 0. Both land in fullSellLocked's generic catch,
// which re-reads the balance: a repriced sell that landed is torn down as "sell reported failure but
// position closed" with no sell row, and a reverted sell is kept held with the generic "sell failed"
// text. Capital-safe through the balance check, but the outcome is recorded and alerted wrong.
//
// Both claims run one real ETH V2 position, bought and armed by the running bot (heldPosition), then
// the real executeFullSell (reason stop-loss): its private attempts miss their blocks, so the exit
// reaches the public fallback; the test stops when the fallback sell is in the public pool, unmined.
//   - exit-repriced-replacement-unclassified: the same sell (to, data, value, nonce, gas limit)
//     signed by the bot's wallet with both fee fields 20 percent higher replaces it in the pool and
//     mines. Correct: the exit reports our sell landed under the replacement's hash (its sell row
//     carries that hash) within the window. Today it is worse than the finding's text (the generic
//     catch): ethers 6.16.0 returns a contract-method send as a new ContractTransactionResponse
//     (node_modules/ethers/lib.commonjs/contract/contract.js:232), whose constructor resets the
//     replacement-scan start block to -1 (providers/provider.js:963), so stx.wait() never reads the
//     nonce and polls the replaced hash's receipt forever: no sell row, and the exit never ends in
//     the window (the unbounded wait is AUD-EXIT-009's; the unclassified replacement is this claim).
//   - exit-status0-receipt-unclassified: the router reverts the sell when it is mined (status 0, gas
//     paid, nonce consumed). Correct: the exit records a reverted sell naming the mined hash; today
//     the generic catch logs exit.full.failed and nothing names the reverted transaction.
// Each is read within a bounded fake-clock window (a block every 12 s, at most 4 minutes).
//
// The wallet balance read here counts only sells that executed (receipt status 1), so a reverted
// sell leaves the position held, as on a real chain.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it, vi } from 'vitest';
import { getAddress, type Transaction } from 'ethers';
import { encodeResult, revertReason, type Submitted } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { v2Dex } from '../harness/v2Dex.ts';
import { createScenario, type Scenario } from '../harness/world.ts';
import { heldPosition, type HeldPosition } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { decodeSellRaw, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { opEntries, opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';
import { readNow } from '../../../src/infra/guardReads.ts';

const FOT_SELL_SIG = 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)';
const WINDOW_MS = 4 * 60_000;

/** The wallet's balance counts only sells that executed (status 1), so a reverted sell leaves it held. */
function installExecutedBalance(sc: Scenario, pos: HeldPosition): void {
    const router = sellRouterOf(sc);
    const wallet = sc.wallet.address.toLowerCase();
    sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => {
        const who = String(args[0]).toLowerCase();
        if (who === sc.pair.toLowerCase()) return encodeResult(['uint256'], [sc.reserves.token]);
        if (who !== wallet) return encodeResult(['uint256'], [0n]);
        let sold = 0n;
        for (const s of sc.node.submitted) {
            if ((s.tx.from ?? '').toLowerCase() !== wallet || !sc.node.succeeded(s.hash)) continue;
            const d = decodeSellRaw(s.raw, router, sc.token);
            if (d) sold += d.amountIn;
        }
        const left = pos.bought - sold;
        return encodeResult(['uint256'], [left > 0n ? left : 0n]);
    });
}

function isFallbackSell(sc: Scenario, s: Submitted): boolean {
    return (
        s.route === 'public' &&
        s.tx.to !== null &&
        getAddress(s.tx.to) === getAddress(v2Dex(sc.dex).routerAddress) &&
        decodeSellRaw(s.raw, sellRouterOf(sc), sc.token) !== null
    );
}

interface ToFallback {
    exit: Promise<boolean>;
    settled: () => boolean;
    sell: Submitted;
    fromLog: number;
}

/**
 * Start the real stop-loss exit and drive the chain (200 ms steps) until its public fallback sell is
 * in the pool: each private attempt misses its 12 s slot, a public approval is mined in the next
 * step, the fallback sell is left unmined.
 */
async function toPublicFallback(sc: Scenario, pos: HeldPosition): Promise<ToFallback> {
    const { node } = sc;
    const wallet = sc.wallet.address.toLowerCase();
    const fromLog = recordedLogs().length;
    const fromSubmit = node.submitted.length;
    let settled = false;
    const exit = sc.graph.exitEngine.executeFullSell(
        sc.ctx,
        sc.dex,
        sc.token,
        null,
        'stop-loss',
        { kind: 'trade', tradeId: pos.tradeId },
        'triage AUD-EXIT-010',
    );
    exit.then(
        () => (settled = true),
        () => (settled = true),
    );
    const seenAt = new Map<string, number>();
    const end = Date.now() + 400_000;
    for (;;) {
        if (Date.now() >= end) throw new Error('toPublicFallback: the fallback sell was not sent within 400 s of fake time');
        if (readNow(() => settled)) throw new Error('toPublicFallback: the exit ended before its public fallback sell');
        await vi.advanceTimersByTimeAsync(200);
        for (const s of node.submitted.slice(fromSubmit)) {
            if (s.status !== 'accepted' || (s.tx.from ?? '').toLowerCase() !== wallet) continue;
            if (isFallbackSell(sc, s)) return { exit, settled: () => settled, sell: s, fromLog };
            if (s.route === 'bundle') {
                if (!seenAt.has(s.hash)) seenAt.set(s.hash, Date.now());
                if (Date.now() - must(seenAt.get(s.hash), 'seenAt.get(s.hash)') >= 12_000) {
                    node.mine({ include: [] });
                    seenAt.set(s.hash, Date.now());
                }
                continue;
            }
            node.mine({ include: [s.hash] });
        }
    }
}

/** Mine an empty block every 12 s of fake time until `done()` holds or the window ends. */
async function blocksUntil(sc: Scenario, done: () => boolean, windowMs = WINDOW_MS): Promise<void> {
    const end = Date.now() + windowMs;
    let nextBlock = Date.now() + 12_000;
    while (!done() && Date.now() < end) {
        await vi.advanceTimersByTimeAsync(200);
        if (Date.now() >= nextBlock) {
            sc.node.mine({ include: [] });
            nextBlock = Date.now() + 12_000;
        }
    }
}

// The latest sell-side row's hash. From plan 24-17 Task 10 (AUD-EXIT-017) a full sell's row is written after the
// post-sell balance check, as action 'partial_sell' when the read balance is still above dust (this file's
// balance model reads the position as still held after the repriced copy mined), so both sell-side actions count.
function sellRowHash(sc: Scenario): string | null {
    const r = sc.graph.db
        .prepare("SELECT tx_hash FROM trades WHERE token = ? AND chain = ? AND action IN ('sell', 'partial_sell') ORDER BY id DESC LIMIT 1")
        .get(sc.token.toLowerCase(), sc.chain) as { tx_hash: string | null } | undefined;
    return r?.tx_hash ?? null;
}

describe('AUD-EXIT-010: wait() errors on exit paths are not classified', () => {
    // Limit 120 s: one bought position, then an exit through two missed private attempts to its public
    // fallback, in 200 ms fake-clock steps (measured times in the plan's SUMMARY).
    it(
        "exit-repriced-replacement-unclassified: an exit's public fallback sell repriced at the same nonce and mined is reported as a failure instead of our sell under the replacement hash",
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const pos = await heldPosition(sc);
            installExecutedBalance(sc, pos);
            const { exit, settled, sell, fromLog } = await toPublicFallback(sc, pos);
            const o: Transaction = sell.tx;
            // The speed-up: the same sell signed by the bot's wallet with both fee fields 20 percent higher.
            const raw = await sc.wallet.signTransaction({
                type: 2,
                chainId: o.chainId,
                nonce: o.nonce,
                to: must(o.to, 'o.to'),
                data: o.data,
                value: o.value,
                gasLimit: o.gasLimit,
                maxFeePerGas: (must(o.maxFeePerGas, 'o.maxFeePerGas') * 12n) / 10n,
                maxPriorityFeePerGas: (must(o.maxPriorityFeePerGas, 'o.maxPriorityFeePerGas') * 12n) / 10n,
            });
            const replacementHash = sc.node.addForeignTransaction(raw);
            // Setup facts, true under the bug and every fix: the replacement took the pool slot and mined.
            expect(sc.node.statusOf(sell.hash)).toBe('replaced');
            sc.node.mine({ include: [replacementHash] });
            expect(sc.node.succeeded(replacementHash)).toBe(true);
            const callFrom = sc.node.callLog.length;
            await blocksUntil(sc, settled);
            if (settled()) await exit;

            // closes-finding: AUD-EXIT-010
            fixedBug(ctx, 'AUD-EXIT-010', {
                claim: 'exit-repriced-replacement-unclassified',
                correct: { sellRecordedUnderHash: replacementHash, reportedAsFailure: false, exitEndedInWindow: true },
                // prettier-ignore
                actual: { sellRecordedUnderHash: sellRowHash(sc), reportedAsFailure: opLogged('exit.failed.but-closed', fromLog), exitEndedInWindow: settled() },
            });
            // After the claim (each line replaces a pin of the buggy shape): the settle read the wallet nonce
            // (was: never read), found it consumed by our own repriced copy (same target, calldata and value)
            // and reported the sell mined under the replacement's hash (was: only the replaced hash polled).
            const calls = sc.node.callLog.slice(callFrom);
            expect(calls.some((c) => c.method === 'eth_getTransactionCount')).toBe(true);
            expect(opEntries('tx.settle.repriced-landed', fromLog).map((o) => o.hash)).toEqual([replacementHash]);
            expect(opEntries('exit.fallback.public.mined', fromLog).map((o) => o.txHash)).toEqual([replacementHash]);
            // Plan 24-17 Task 10 (AUD-EXIT-017): the fallback's exit attempt is resolved landed under the hash the settle
            // reported (the repriced copy), and the private attempt at the same nonce resolves not-landed from that at its
            // next re-check; neither is left open.
            type Att = { kind: string; state: string; outcome_json: string | null };
            const atts = (): Att[] => sc.graph.db.prepare('SELECT kind, state, outcome_json FROM exit_attempts ORDER BY id').all() as Att[];
            const fallbackAtt = atts().find((a) => a.kind === 'fallback');
            expect(fallbackAtt?.state).toBe('landed');
            expect(JSON.parse(fallbackAtt?.outcome_json ?? '{}')).toMatchObject({ hash: replacementHash, action: 'partial_sell' });
            await blocksUntil(sc, () => atts().every((a) => a.state !== 'signed'), 60_000);
            expect(atts().map((a) => [a.kind, a.state])).toEqual([
                ['full', 'not-landed'],
                ['fallback', 'landed'],
            ]);
            expect(JSON.parse(must(atts()[0], 'atts()[0]').outcome_json ?? '{}')).toMatchObject({ reason: 'nonce-used-by-attempt' });
        },
    );

    it(
        "exit-status0-receipt-unclassified: an exit's public fallback sell that mines with status 0 falls into the generic catch with nothing naming the reverted transaction",
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const pos = await heldPosition(sc);
            installExecutedBalance(sc, pos);
            const { exit, settled, sell, fromLog } = await toPublicFallback(sc, pos);
            // The router reverts the sell when it executes (gas paid, nonce consumed, status 0).
            sc.node.setRead(sc.dex.routerAddress, FOT_SELL_SIG, revertReason('UniswapV2: K'));
            sc.node.mine({ include: [sell.hash] });
            // Setup facts, true under the bug and every fix: the sell mined and reverted.
            expect(sc.node.statusOf(sell.hash)).toBe('mined');
            expect(sc.node.succeeded(sell.hash)).toBe(false);
            await blocksUntil(sc, settled);
            expect(settled()).toBe(true);
            expect(await exit).toBe(false);
            const reverted = opEntries('exit.fallback.public.reverted', fromLog);

            // closes-finding: AUD-EXIT-010
            fixedBug(ctx, 'AUD-EXIT-010', {
                claim: 'exit-status0-receipt-unclassified',
                correct: { revertRecorded: true, revertedHash: sell.hash },
                actual: { revertRecorded: reverted.length === 1, revertedHash: (reverted[0]?.txHash as string | undefined) ?? null },
            });
            // After the claim: the reverted sell is then a failed exit on a still-held position, kept held and
            // monitored (balance-is-truth), as the expected behavior states.
            expect(
                recordedLogs()
                    .slice(fromLog)
                    .some((l) => l.obj?.op === 'exit.full.failed'),
            ).toBe(true);
            expect(opLogged('exit.failed.held', fromLog)).toBe(true);
        },
    );
});
