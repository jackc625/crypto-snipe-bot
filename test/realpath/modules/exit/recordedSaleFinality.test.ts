// test/realpath/modules/exit/recordedSaleFinality.test.ts
// Phase 28 plan 28-52 (TEST-10): a full sell that landed while the bot was down is recorded at the next start from chain
// truth (reconcileExitAttempts) and closes its position; until the confirmation depth that close is provisional
// (src/exit/attemptRecord.steps.ts closeRecordedSale). These cases reach what its finality re-check does at the depth.
//
// Each case holds a real ETH V2 position bought by the bot on a database file; the bot signs a full sell, whose exit
// attempt it recorded before the send, and is restarted before it reads the receipt; the sell mines. A sale that lands
// and stays final is characterization/recordAttemptFromChain.test.ts. The two outcomes in which the code misreports the
// sale (reorged out while it can still land; final while the wallet holds the token) are test/realpath/triage/AUD-EXIT-055.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../../harness/capture.ts';
import { stepFor } from '../../harness/world.ts';
import { buyRow, exitStateRow, opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { attemptRows, emptyBlocksUntil, sellRows, walletBalance } from './exitWorld.ts';
import { saleRecordedAtRestart } from '../../triage/fixtures/AUD-EXIT-055-recorded-sale.ts';

const TIMEOUT_MS = 180_000;

describe('a full sell recorded from chain truth at the restart, before it is final (closeRecordedSale)', () => {
    it(
        'reorged out and mined again in a later block: its sale row moves to the new block, and the position stays closed until the sale is final there',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, pos, sale } = await saleRecordedAtRestart();
            expect(sellRows(sc)).toMatchObject([{ action: 'sell', tx_hash: sale.hash, block: sale.block }]);
            expect(buyRow(sc)?.status).toBe('sold');
            expect(exitStateRow(sc, pos.tradeId)).toBeDefined();
            sc.node.reorg({ fromBlock: sale.block, drop: [sale.hash] });
            await stepFor(1_000, 50);
            const again = sc.node.mine({ include: [sale.hash] });
            await emptyBlocksUntil(sc, () => sellRows(sc)[0]?.block === again, "the relanded sale's row moving");
            expect(again).toBeGreaterThan(sale.block);
            expect(buyRow(sc)?.status).toBe('sold');
            expect(exitStateRow(sc, pos.tradeId)).toBeDefined();
            await emptyBlocksUntil(sc, () => exitStateRow(sc, pos.tradeId) === undefined, 'the close at the depth of the new block');
            expect(attemptRows(sc)).toMatchObject([{ kind: 'fallback', state: 'landed' }]);
        },
    );

    it(
        "the node no longer returns the sale's transaction: the nonce the exit attempt recorded is used, so a reorged-out sale whose nonce is still free is not read as replaced; with the wallet empty nothing is restored",
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, sale } = await saleRecordedAtRestart({
                beforeBoot: (s, hash) => {
                    s.node.hideTransaction(hash, 1_000);
                },
            });
            const fromLog = recordedLogs().length;
            sc.node.reorg({ fromBlock: sale.block, drop: [sale.hash] });
            // The tokens left the wallet some other way, so the reorged-out sale has nothing to restore.
            walletBalance(sc, () => 0n);
            await emptyBlocksUntil(sc, () => opLogged('mev.inclusion.reorged', fromLog), 'the re-check finding the sale reorged out');
            expect(opEntries('mev.inclusion.reorged', fromLog)).toMatchObject([{ outcome: 'reorged-out', hash: sale.hash, nonceConsumedByOther: false }]);
            expect(opLogged('exit.sell.reorged-restored', fromLog)).toBe(false);
            expect(sellRows(sc)).toMatchObject([{ tx_hash: sale.hash }]);
            expect(buyRow(sc)?.status).toBe('sold');
        },
    );
});
