// test/realpath/triage/fixtures/AUD-API-042-broadcast.ts
// Phase 28 plan 28-24: the dashboard broadcast with one quote the node never answers (AUD-API-012's bound, AC-37), for
// test/realpath/modules/api/broadcastQuotes.test.ts and test/realpath/triage/AUD-API-042.test.ts.
//
// A real snipe of the scenario token on uniswap-v2, held, whose exit monitor keeps a fresh probe price; and two more
// open positions in the token written by the bot's own statements (insertTrade, then the exit monitor's seed
// upsertExitState, which stores the position's token total so its held amount is known), bought a second and two
// seconds before the snipe so getPnL lists them after it: one on sushiswap-v2, whose router's quote the node parks and
// never answers, and one on uniswap-v2, whose router answers.

import { stepUntilTrue, type Scenario } from '../../harness/world.ts';
import type { HoldHandle } from '../../harness/chain.ts';
import { v2Dex } from '../../harness/v2Dex.ts';
import { heldPosition } from './AUD-API-001-dashboard-sell.ts';
import { must } from '../../../helpers/must.ts';

export const GET_AMOUNTS_OUT = 'getAmountsOut(uint256,address[])';

/**
 * An open buy row of the scenario token on `dexName`, written by the bot's own statements with the exit monitor's seed
 * of its token total, bought at `timestamp`. Returns the row id.
 */
export function openRow(sc: Scenario, row: { dexName: string; units: bigint; timestamp: number; hash: string }): number {
    const db = sc.graph.dbModule;
    const tradeId = Number(
        db.insertTrade.run({
            token: sc.token.toLowerCase(),
            chain: 'eth',
            action: 'buy',
            txHash: row.hash,
            block: null,
            timestamp: row.timestamp,
            amountIn: '10000000000000000',
            amountOut: null,
            gasCost: null,
            priceAtAction: null,
            status: 'pending',
            poolType: 'v2',
            feeTier: null,
            dexName: row.dexName,
        }).lastInsertRowid,
    );
    db.upsertExitState.run({
        tradeId,
        entryPrice: 1,
        highWaterMark: 1,
        trailingActivated: 0,
        partialTiersCompleted: '[]',
        originalTokenAmount: row.units.toString(),
        urgencyStartTs: Date.now(),
        volatilitySamples: '[]',
    });
    return tradeId;
}

export interface HungQuoteBroadcast {
    /** The snipe: its buy row id and the token units bought. */
    pos: { tradeId: number; bought: bigint };
    /** The sushiswap-v2 position, whose quote the node never answers. */
    hanging: number;
    /** The uniswap-v2 position, whose router answers. */
    quoted: number;
    /** Each written position's token total. */
    units: bigint;
    /** The hold parking the sushiswap-v2 router's quotes. */
    parked: HoldHandle;
}

/** The snipe held with a fresh probe price, the two written positions, and the sushiswap-v2 quote parked. */
export async function hungQuoteBroadcast(sc: Scenario): Promise<HungQuoteBroadcast> {
    const pos = await heldPosition(sc);
    await stepUntilTrue(() => sc.graph.exitEngine.lastExitQuote(pos.tradeId) !== null, { what: "the exit monitor's first probe price" });
    const boughtAt = must(sc.graph.dbModule.getTradeById.get(pos.tradeId) as { timestamp: number } | undefined, 'the buy row').timestamp;
    const sushi = v2Dex(
        must(
            sc.ctx.chain.dexes.find((d) => d.name === 'sushiswap-v2'),
            'the sushiswap-v2 DEX of the ETH template',
        ),
    );
    const units = pos.bought / 4n;
    const hanging = openRow(sc, { dexName: 'sushiswap-v2', units, timestamp: boughtAt - 1, hash: `0x${'a1'.repeat(32)}` });
    const quoted = openRow(sc, { dexName: sc.dex.name, units, timestamp: boughtAt - 2, hash: `0x${'a2'.repeat(32)}` });
    const parked = sc.node.hold('eth_call', { to: sushi.routerAddress, selector: GET_AMOUNTS_OUT });
    return { pos, hanging, quoted, units, parked };
}
