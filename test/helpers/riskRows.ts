// test/helpers/riskRows.ts
//
// Phase 28 plan 28-29 (AUD-TESTU-017): positions written into a test's database by the bot's own write paths,
// amounts in wei as the bot stores them: the landed buy's row and its receipt gas (insertTradeInTransaction with
// setBuyGasWei), the exit monitor's seed of the position's token total (upsertExitState, which also stores the buy
// row's position_token_units), each landed sell's row linked to its buy (recordLandedExitSell) and the close of the
// buy row (updateTradeStatusById). The same sequence test/integration/api/risk.test.ts writes.
//
// Each writer takes the database module it writes through, so a file that re-imports the module graph
// (vi.resetModules) writes into the database its fresh modules read.

type DbModule = typeof import('../../src/infra/db/index.ts');

/** `n` thousandths of a whole ETH or BNB, in wei. */
export const milli = (n: number): bigint => (BigInt(n) * 10n ** 18n) / 1000n;

/** A token address numbered n. */
export const tokenAddress = (n: number): string => `0x${n.toString(16).padStart(40, '0')}`;

let nextHash = 1;
/** A fresh transaction hash. */
function txHash(): string {
    return `0x${(nextHash++).toString(16).padStart(64, '0')}`;
}

export interface BuySpec {
    token: string;
    chain: string;
    costWei: bigint;
    /** The buy receipt's gas; omitted: not recorded. */
    gasWei?: bigint;
    /** The position's token total, seeded by the exit monitor; omitted: not seeded (unknown). */
    units?: bigint;
    timestamp: number;
}

/** A landed buy's row and its receipt gas, written as the buy writer writes them, and the monitor's seed; returns its id. */
export function writeBuy(db: DbModule, spec: BuySpec): number {
    const id = db.insertTradeInTransaction(
        {
            token: spec.token,
            chain: spec.chain,
            action: 'buy',
            txHash: txHash(),
            block: 100,
            timestamp: spec.timestamp,
            amountIn: spec.costWei.toString(),
            amountOut: null,
            gasCost: null,
            priceAtAction: null,
            status: 'pending',
            poolType: 'v2',
            feeTier: null,
            dexName: 'uniswap-v2',
        },
        (tradeId) => {
            if (spec.gasWei !== undefined) db.setBuyGasWei.run(spec.gasWei.toString(), tradeId);
        },
    );
    if (spec.units !== undefined) {
        db.upsertExitState.run({
            tradeId: id,
            entryPrice: 1,
            highWaterMark: 1,
            trailingActivated: 0,
            partialTiersCompleted: '[]',
            originalTokenAmount: spec.units.toString(),
            urgencyStartTs: spec.timestamp * 1000,
            volatilitySamples: '[]',
        });
    }
    return id;
}

export interface SellSpec {
    buyId: number;
    token: string;
    chain: string;
    action: 'sell' | 'partial_sell';
    units: bigint;
    proceedsWei: bigint;
    gasWei: bigint;
    timestamp: number;
}

/** A landed sell's row, linked to its buy row, as the exit writes it; a full sell also closes the buy row. Returns the sell row's id. */
export function writeSell(db: DbModule, spec: SellSpec): number {
    const { rowId } = db.recordLandedExitSell(null, {
        token: spec.token,
        chain: spec.chain,
        action: spec.action,
        txHash: txHash(),
        block: 200,
        timestamp: spec.timestamp,
        amountIn: spec.units.toString(),
        amountOut: spec.proceedsWei.toString(),
        gasCost: spec.gasWei.toString(),
        priceAtAction: null,
        status: 'sold',
        poolType: 'v2',
        feeTier: null,
        dexName: 'uniswap-v2',
        buyTradeId: spec.buyId,
    });
    if (spec.action === 'sell') db.updateTradeStatusById.run('sold', spec.buyId);
    return rowId;
}

/** Delete every position row (exit_state first: it references trades), so a case starts from no position. */
export function clearPositions(dbModule: DbModule): void {
    // The connection is bound as `db`: the spawn-site rail accepts `.exec()` only on a known receiver.
    const db = dbModule.requireDb();
    db.exec('DELETE FROM exit_state; DELETE FROM trades;');
}
