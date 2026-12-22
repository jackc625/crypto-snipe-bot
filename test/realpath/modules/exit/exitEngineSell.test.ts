// test/realpath/modules/exit/exitEngineSell.test.ts
// Phase 28 plan 28-15 (TEST-06, D-07, D-08): what a sell's trades row records from its receipt, for executeFullSell
// (src/exit/fullSell.ts with src/exit/fullSell.steps.record.ts) and executePartialSell (src/exit/partialSell.ts), on
// the real path. Rewritten from test/unit/exitEngineSell.test.ts, which faked ethers, the database, the exit
// manager, the nonce authority, the reconciliation, the receipt decoder and the tx manager.
//
// Covered elsewhere (D-09; listed in 28-PRUNE-LIST.md): the old "reason='stop-loss' submits a sell and inserts a
// sell row" case by test/realpath/scenarios/flashbots-v2.test.ts "flashbots-v2-stop-loss", and the old duplicate
// partial-sell row case ("Phase 10 partial-sell") by the partial-sell case below.
//
// Only the harness mocks are in use (harness/setup.ts). Every receipt is the node's own; the expected amount out,
// gas cost and block are read back from that receipt, never assumed.

import { describe, expect, it } from 'vitest';
import { id } from 'ethers';
import { encodeResult } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, type Scenario } from '../../harness/world.ts';
import { driveChain, heldPosition, type HeldPosition } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { sellsSubmitted } from '../../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { buyRow, opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';

interface SellRow {
    action: string;
    tx_hash: string | null;
    amount_out: string | null;
    gas_cost: string | null;
    block: number | null;
}

/** The scenario token's sell-side trades rows (sell and partial_sell), in id order. */
function sellRows(sc: Scenario): SellRow[] {
    return sc.graph.db
        .prepare("SELECT action, tx_hash, amount_out, gas_cost, block FROM trades WHERE token = ? AND chain = ? AND action != 'buy' ORDER BY id")
        .all(sc.token.toLowerCase(), sc.chain) as SellRow[];
}

interface ReceiptFacts {
    wethOut: string;
    gasCost: string;
    block: number;
}

const WITHDRAWAL_TOPIC = id('Withdrawal(address,uint256)');

/** The node's receipt of `hash`: the WETH the router paid out (its Withdrawal log), gasUsed times the gas price, the block. */
async function receiptFacts(sc: Scenario, hash: string): Promise<ReceiptFacts> {
    const reply = (await sc.node.handle({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [hash] })) as {
        result?: {
            status: string;
            blockNumber: string;
            gasUsed: string;
            effectiveGasPrice: string;
            logs: Array<{ address: string; topics: string[]; data: string }>;
        } | null;
    };
    const r = must(reply.result, `the node's receipt of ${hash}`);
    expect(r.status).toBe('0x1');
    const withdrawal = must(
        r.logs.find((l) => l.address.toLowerCase() === sc.weth.toLowerCase() && l.topics[0] === WITHDRAWAL_TOPIC),
        `the WETH Withdrawal log of ${hash}`,
    );
    return {
        wethOut: BigInt(withdrawal.data).toString(),
        gasCost: (BigInt(r.gasUsed) * BigInt(r.effectiveGasPrice)).toString(),
        block: Number(BigInt(r.blockNumber)),
    };
}

/** A real ETH V2 snipe, bought and armed, its sell side installed; its exit poll stopped so only the test sells. */
async function armed(overrides?: Record<string, string>): Promise<{ sc: Scenario<'v2'>; pos: HeldPosition }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides });
    const pos = await heldPosition(sc);
    sc.graph.exitManager.clearAllTimersForToken(sc.chain, sc.token);
    return { sc, pos };
}

/** Track `p` so a driven chain can wait for it to settle and read its value. */
function track<T>(p: Promise<T>): { done: () => boolean; value: () => T | 'threw' | undefined } {
    let settled = false;
    let value: T | 'threw' | undefined;
    p.then(
        (v) => {
            settled = true;
            value = v;
        },
        () => {
            settled = true;
            value = 'threw';
        },
    );
    return { done: () => settled, value: () => value };
}

describe('executeFullSell: the sell row records the decoded receipt', () => {
    it('a private sell that lands records the receipt amount out, gas cost and block on its sell row', { timeout: 120_000 }, async () => {
        const { sc, pos } = await armed();
        const fromLog = recordedLogs().length;
        const fromSubmit = sc.node.submitted.length;
        const sell = track(
            sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, null, 'trailing-stop', { kind: 'trade', tradeId: pos.tradeId }, 'test reason'),
        );
        await driveChain(sc, { mode: 'land', until: sell.done, what: 'the trailing-stop exit ending' });

        expect(sell.value()).toBe(true);
        const mined = sellsSubmitted(sc).filter((s) => sc.node.submitted.findIndex((x) => x.hash === s.hash) >= fromSubmit && sc.node.isMined(s.hash));
        expect(mined.map((s) => s.route)).toEqual(['bundle']);
        const hash = must(mined[0], 'the mined private sell').hash;
        const facts = await receiptFacts(sc, hash);
        // The receipt decoder ran on the landed sell's own hash.
        expect(opEntries('exit.receipt.decoded', fromLog).map((e) => e.txHash)).toEqual([hash]);
        expect(sellRows(sc)).toEqual([{ action: 'sell', tx_hash: hash, amount_out: facts.wethOut, gas_cost: facts.gasCost, block: facts.block }]);
        expect(buyRow(sc)?.status).toBe('sold');
    });

    it(
        'a close with no new transaction (the guard re-reads 0 after the private sell missed, so no fallback) decodes nothing and records nulls',
        { timeout: 120_000 },
        async () => {
            const { sc, pos } = await armed();
            const fromLog = recordedLogs().length;
            const fromSubmit = sc.node.submitted.length;
            // Held while the private sell runs; 0 from the guard's re-read on (the private bundle already sold).
            const wallet = sc.wallet.address.toLowerCase();
            sc.node.setRead(sc.token, 'balanceOf(address)', ({ args }) => {
                const who = String(args[0]).toLowerCase();
                if (who === sc.pair.toLowerCase()) return encodeResult(['uint256'], [sc.reserves.token]);
                return encodeResult(['uint256'], [who === wallet && !opLogged('exit.private.not-landed', fromLog) ? pos.bought : 0n]);
            });
            const sell = track(
                sc.graph.exitEngine.executeFullSell(sc.ctx, sc.dex, sc.token, null, 'trailing-stop', { kind: 'trade', tradeId: pos.tradeId }, 'test reason'),
            );
            await driveChain(sc, { mode: 'miss', until: sell.done, what: 'the trailing-stop exit ending' });

            expect(sell.value()).toBe(true);
            expect(opLogged('exit.fallback.aborted.zero-held', fromLog)).toBe(true);
            expect(sellsSubmitted(sc).filter((s) => sc.node.submitted.findIndex((x) => x.hash === s.hash) >= fromSubmit && sc.node.isMined(s.hash))).toEqual(
                [],
            );
            expect(opLogged('exit.receipt.decoded', fromLog)).toBe(false);
            expect(sellRows(sc)).toEqual([{ action: 'sell', tx_hash: null, amount_out: null, gas_cost: null, block: null }]);
        },
    );
});

describe('executePartialSell: the partial_sell row records the decoded receipt', () => {
    it('a landed partial sell records the receipt amount out, gas cost and block, and returns true', { timeout: 120_000 }, async () => {
        const { sc, pos } = await armed({ PARTIAL_SELL_TARGETS: '2x:50' });
        const state = must(sc.graph.exitEngine.liveExitState({ kind: 'trade', tradeId: pos.tradeId }), 'the live exit state of the position');
        const tier = must(sc.graph.exitEngine.exitConfig.partialSellTiers[0], 'the 2x:50 tier');
        const fromSubmit = sc.node.submitted.length;
        const partial = track(sc.graph.exitEngine.executePartialSell(sc.ctx, sc.dex, sc.token, null, pos.bought / 2n, [{ tier, index: 0 }], state, 2.0));
        await driveChain(sc, { mode: 'land', until: partial.done, what: 'the partial sell ending' });

        expect(partial.value()).toBe(true);
        const mined = sellsSubmitted(sc).filter((s) => sc.node.submitted.findIndex((x) => x.hash === s.hash) >= fromSubmit && sc.node.isMined(s.hash));
        const hash = must(mined[0], 'the mined partial sell').hash;
        expect(mined).toHaveLength(1);
        // The row carries what the node's receipt of that hash says (the partial sell logs no decode op of its own).
        const facts = await receiptFacts(sc, hash);
        expect(sellRows(sc)).toEqual([{ action: 'partial_sell', tx_hash: hash, amount_out: facts.wethOut, gas_cost: facts.gasCost, block: facts.block }]);
        // The settled partial leaves the position held.
        expect(buyRow(sc)?.status).toBe('pending');
    });
});
