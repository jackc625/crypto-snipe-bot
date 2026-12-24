// test/realpath/triage/AUD-EXIT-052.test.ts
// Phase 24 plan 24-31 Task 4 (AUD-EXIT-052, 24-REVIEW.md WR-68; ruling D-599, card OD-54, ruling D-04): an exit
// attempt recorded with created_block 0 scans for its nonce's transaction from genesis and never finishes.
//
// The sites: src/exitEngine.ts attemptCreatedBlock answers 0 when the head read at recording fails; decideExitAttempt
// then calls scanForWalletNonce from row.created_block (src/utils/walletNonceScan.ts), 64 blocks per re-check, from
// block 0 (and from 0 again after a restart: the cursor is in memory). On a chain tens of millions of blocks long it
// never reaches the transaction that used the nonce, so the attempt stays open for good: it blocks every partial
// take-profit of the position and raises a by-hand alert for an attempt the chain already decided.
//
// The world (BSC, the bloXroute route; a temp-file database): a V3 position T bought and armed by the running bot,
// its router allowance in place. T's routine stop-loss exit runs; every head read fails from just before it starts
// until its private attempt is recorded (failNext on eth_blockNumber; the bloXroute route itself reads no head), so
// the attempt row is written with created_block 0. Its relayed private sell is kept out of blocks, and the operator
// sends a transaction of their own from the wallet at the same nonce (a 1-wei transfer, as from another wallet app),
// which mines: the attempt's nonce is used by a transaction that is none of the attempt's hashes. A block every 3 s.
//   - claim scan-from-genesis-never-resolves: the live per-block re-checks run for three minutes. Correct (D-599):
//     the attempt resolves not-landed from the operator's transaction, found on chain at its nonce.
//   - claim historical-refused-scan-from-genesis: the bot is replaced (restartGraph) as soon as the exit returns,
//     before its first re-check, on a node that refuses state reads at a block number (failNext
//     eth_getTransactionCount with blockTag 'numbered', as a non-archive RPC answers "missing trie node"), and 300
//     empty blocks pass, so the operator's transaction is older than the last 256 blocks. The boot pass and the
//     per-block re-checks run for two minutes. Correct (D-599, WR-68's fallback): the scan reads no block below
//     head - 256 (MAX_SCAN_BLOCKS), the attempt stays open (never not-landed from a missing receipt) and the
//     [EXIT UNRESOLVED] by-hand alert is sent once.
//
// Converted to fixedBug with the fix (D-599): with created_block 0 the scan's start is located by binary search on the
// wallet's nonce at a block (exitAttemptScanStart); when the node refuses that historical read, the scan starts
// MAX_SCAN_BLOCKS (txSettle's exported 256) back from the head and the search is not tried again for that attempt.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { MaxUint256, Transaction } from 'ethers';
import { encodeResult, labelAddress, type Submitted } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, createTempDbFile, restartGraph, stepFor, stepUntil, stepUntilTrue, v3AmountOut, type Scenario } from '../harness/world.ts';
import { decodeSellRaw, installSellPath, sellRouterOf } from './fixtures/AUD-EXIT-001-sell-path.ts';
import { buyAndMine, buyRow, listen, opLogged, refuseApproveAtBuy, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { driveWallet, seenAt } from './fixtures/AUD-TX-036-takeover.ts';
import { must } from '../../helpers/must.ts';

/** Where the operator's own transaction sends its 1 wei. */
const OPERATOR_DEST = labelAddress('aud-exit-052.operator-destination');

interface AttemptRow {
    id: number;
    nonce: number;
    state: string;
    created_block: number;
    resolved_at: number | null;
    outcome_json: string | null;
}

interface World {
    sc: Scenario<'v3'>;
    row(): AttemptRow;
    /** The operator's transaction, mined at the attempt's nonce. */
    operatorTx: Submitted;
    held: Set<string>;
    isRelayedSell: (s: Submitted) => boolean;
}

/** The world in the header, stepped (no block mined) until the exit returns. */
async function consumedByOperator(): Promise<World> {
    seenAt.clear();
    const sc = await createScenario({
        chain: 'bsc',
        dexType: 'v3',
        db: { file: createTempDbFile() },
        overrides: { BSC_ANTIRUG_LIVE_EXECUTE: 'true' },
    });
    const { node } = sc;
    expect(sc.ctx.chain.mevStrategy).toBe('bloxroute');
    refuseApproveAtBuy(sc);
    await listen(sc);
    const { buy } = await buyAndMine(sc);
    node.mine({ include: [] });
    node.mine({ include: [] });
    await waitAntiRugArmed(sc);
    const pos = buyRow(sc);
    if (!pos || pos.status !== 'pending') throw new Error(`consumedByOperator: no pending buy row for T (${JSON.stringify(pos)})`);
    installSellPath(sc, { bought: v3AmountOut(buy.tx.value, sc.reserves.weth, sc.reserves.token, must(sc.feeTier, 'sc.feeTier')) });
    node.setRead(sc.token, 'allowance(address,address)', encodeResult(['uint256'], [MaxUint256]));

    const router = sellRouterOf(sc);
    const isRelayedSell = (s: Submitted): boolean => s.route === 'bloxroute' && decodeSellRaw(s.raw, router, sc.token) !== null;
    const fromLog = recordedLogs().length;
    // Every head read fails from 300 ms before the exit starts until its private attempt is recorded: ethers answers
    // an identical read within 250 ms from its request cache, so the exit's own read fails whether it reaches the
    // node or not.
    const headFault = node.failNext('eth_blockNumber', { times: 1_000, after: () => !opLogged('exit.attempt.recorded', fromLog) });
    await stepFor(300, 50);
    let result: boolean | 'threw' | undefined;
    sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, sc.feeTier, 'stop-loss', { kind: 'trade', tradeId: pos.id }, 'triage AUD-EXIT-052').then(
        (v) => (result = v),
        () => (result = 'threw'),
    );
    const held = new Set<string>();
    await driveWallet(sc, { forMs: 120_000, held, holdIf: isRelayedSell, until: () => node.submitted.some(isRelayedSell) });
    expect(headFault.fired).toBeGreaterThanOrEqual(1);
    const relayed = must(node.submitted.find(isRelayedSell), 'node.submitted.find(isRelayedSell)');
    held.add(relayed.hash);
    const row = (): AttemptRow =>
        sc.graph.db
            .prepare(
                "SELECT id, nonce, state, created_block, resolved_at, outcome_json FROM exit_attempts WHERE trade_id = ? AND kind = 'full' ORDER BY id LIMIT 1",
            )
            .get(pos.id) as AttemptRow;
    // Precondition: the attempt row was written with created_block 0, at the relayed sell's nonce.
    expect(row().created_block).toBe(0);
    expect(row().nonce).toBe(relayed.tx.nonce);

    // The operator's own transaction from the wallet at that nonce, well above the relayed sell's gas price.
    const gasPrice = (Transaction.from(relayed.raw).gasPrice ?? 1_000_000_000n) * 3n;
    const raw = await sc.wallet.signTransaction({ type: 0, chainId: 56, nonce: relayed.tx.nonce, to: OPERATOR_DEST, value: 1n, gasLimit: 21_000n, gasPrice });
    const opHash = await stepUntil(sc.ctx.httpProvider.broadcastTransaction(raw).then((r) => r.hash));
    node.mine({ include: [opHash] });
    const operatorTx = must(
        node.submitted.find((s) => s.hash === opHash),
        'node.submitted.find((s) => s.hash === opHash)',
    );
    expect(node.statusOf(opHash)).toBe('mined');
    // The exit returns (its relayed sell can no longer land); no block is mined meanwhile.
    await stepUntilTrue(() => result !== undefined, { what: 'the exit returning', stepMs: 10, maxSteps: 20_000 });
    return { sc, row, operatorTx, held, isRelayedSell };
}

describe('AUD-EXIT-052: an exit attempt recorded with created_block 0 scans from genesis and never resolves', () => {
    it(
        "scan-from-genesis-never-resolves: the attempt's nonce is used by the operator's own transaction, its row has created_block 0; the live re-checks never resolve it",
        { timeout: 300_000 },
        async (ctx) => {
            const w = await consumedByOperator();
            await driveWallet(w.sc, { forMs: 180_000, held: w.held, holdIf: w.isRelayedSell });
            const row = w.row();
            const outcome = row.outcome_json ? (JSON.parse(row.outcome_json) as { reason?: string; hash?: string }) : {};

            // closes-finding: AUD-EXIT-052
            fixedBug(ctx, 'AUD-EXIT-052', {
                claim: 'scan-from-genesis-never-resolves',
                correct: { resolvedFromOperatorTx: true },
                actual: {
                    resolvedFromOperatorTx:
                        row.state === 'not-landed' &&
                        outcome.reason === 'nonce-used-by-other' &&
                        outcome.hash?.toLowerCase() === w.operatorTx.hash.toLowerCase(),
                },
            });
        },
    );

    it(
        'historical-refused-scan-from-genesis: after a restart, on a node that refuses historical state, with the consumer older than 256 blocks; the scan reads from genesis instead of staying within the last 256 blocks',
        { timeout: 300_000 },
        async (ctx) => {
            const w = await consumedByOperator();
            const { sc } = w;
            const { node } = sc;
            // The bot is replaced before its first re-check.
            await restartGraph(sc);
            expect(w.row().state).toBe('signed');
            // The node refuses state reads at a block number from here on (a non-archive RPC).
            const refuse = node.failNext('eth_getTransactionCount', {
                to: sc.wallet.address,
                blockTag: 'numbered',
                times: 100_000,
                error: { code: -32000, message: 'missing trie node' },
            });
            for (let i = 0; i < 300; i++) node.mine({ include: [] });
            // Setup fact: a historical nonce read of the wallet is refused; a 'latest' one answers.
            await expect(stepUntil(sc.ctx.httpProvider.getTransactionCount(sc.wallet.address, node.head - 300))).rejects.toThrow(/missing trie node/);
            expect(await stepUntil(sc.ctx.httpProvider.getTransactionCount(sc.wallet.address, 'latest'))).toBeGreaterThan(w.row().nonce);
            expect(refuse.fired).toBe(1);
            const head = node.head;
            expect(head - must(w.operatorTx.block, 'w.operatorTx.block')).toBeGreaterThan(256);
            const fromCall = node.callLog.length;
            const fromAlert = recordedAlerts().length;
            await stepUntil(sc.graph.exitEngine.reconcileExitAttempts([sc.ctx]), { maxSteps: 20_000 });
            await driveWallet(sc, { forMs: 120_000, held: w.held, holdIf: w.isRelayedSell });

            const scanned = node.callLog
                .slice(fromCall)
                .filter((c) => c.method === 'eth_getBlockByNumber' && typeof c.blockTag === 'string' && /^0x[0-9a-f]+$/i.test(c.blockTag))
                .map((c) => Number(BigInt(c.blockTag as string)));
            expect(scanned.length).toBeGreaterThan(0);
            const unresolvedAlerts = recordedAlerts()
                .slice(fromAlert)
                .filter((a) => a.message.includes('[EXIT UNRESOLVED]')).length;

            // closes-finding: AUD-EXIT-052
            fixedBug(ctx, 'AUD-EXIT-052', {
                claim: 'historical-refused-scan-from-genesis',
                correct: { scanBelowBound: false, rowOpen: true, unresolvedAlerts: 1 },
                actual: { scanBelowBound: scanned.some((n) => n < head - 256), rowOpen: w.row().resolved_at === null, unresolvedAlerts },
            });
        },
    );
});
