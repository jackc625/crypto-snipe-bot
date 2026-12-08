// src/utils/amounts.ts
// Phase 24 plan 24-09 Task 8 (AUD-DB-002, OD-58, D-21): the ONE reader of stored trade amounts.
//
// Units, by action and column (schema version 10 and later):
//   - a buy row's amount_in            NATIVE wei (integer string; parseEther of the snipe amount)
//   - a sell-side row's amount_out     NATIVE wei (the WETH the sale paid, from the receipt decoder)
//   - a sell-side row's gas_cost       NATIVE wei (gasUsed x effectiveGasPrice)
//   - a sell-side row's amount_in      TOKEN base units (the raw token quantity sold)
//   - a buy row's buy_gas_wei          NATIVE wei (gasUsed x effectiveGasPrice; schema version 11)
//   - a buy row's position_token_units TOKEN base units (the position's total; schema version 11)
// The sell-side rows are action 'sell' and action 'partial_sell' (SELL_SIDE_ACTIONS); the resume's
// zero-balance close (plan 24-09 Task 6) is an action 'sell' row with close_kind 'zero-balance',
// zero proceeds and zero gas, whose amount_in is the unsold token amount or NULL when unknown.
// Native wei and token base units are different units, so each reader is action- and
// column-specific and throws on a row of the wrong kind; no reader converts a sell-side amount_in
// with parseEther or formatEther. Every amount is an integer string: a value that is not one (for
// example a decimal ETH text left by a build before version 10) throws, naming the row, so a wrong
// unit is never read as a number. Sums are BigInt in TypeScript, never SQL SUM over wei text
// (SQLite integers overflow above 2^63).

import { ethers } from 'ethers';

/** The sell-side row kinds (the same set the risk queries read). */
export const SELL_SIDE_ACTIONS = ['sell', 'partial_sell'] as const;

/** The columns an amount reader needs (a trades row or any projection that carries them). */
export interface AmountRow {
    id?: number;
    action: string;
    amount_in: string | null;
    amount_out?: string | null;
    gas_cost?: string | null;
    close_kind?: string | null;
    /** A buy row's own gas in wei (schema version 11). */
    buy_gas_wei?: string | null;
    /** A buy row's position total in token base units (schema version 11). */
    position_token_units?: string | null;
}

const INTEGER_RE = /^(0|[1-9][0-9]*)$/;

function rowName(row: AmountRow): string {
    return row.id !== undefined ? `trades row ${row.id} (${row.action})` : `a ${row.action} row`;
}

function parseUnits(row: AmountRow, column: string, text: string): bigint {
    if (!INTEGER_RE.test(text)) throw new Error(`${rowName(row)}: ${column} ${JSON.stringify(text)} is not an integer amount`);
    return BigInt(text);
}

export function isSellSide(row: Pick<AmountRow, 'action'>): boolean {
    return (SELL_SIDE_ACTIONS as readonly string[]).includes(row.action);
}

function requireSellSide(row: AmountRow, reader: string): void {
    if (!isSellSide(row)) throw new Error(`${reader}: ${rowName(row)} is not a sell-side row (${SELL_SIDE_ACTIONS.join(', ')})`);
}

/**
 * A buy's cost in native wei: its amount_in. Accepts a 'buy' row, and a 'fail' row that has an
 * amount_in (same unit); throws on any other action, a missing amount or a non-integer amount.
 */
export function buyCostWei(row: AmountRow): bigint {
    if (row.action !== 'buy' && !(row.action === 'fail' && row.amount_in !== null)) {
        throw new Error(`buyCostWei: ${rowName(row)} is not a buy row`);
    }
    if (row.amount_in === null || row.amount_in === undefined) throw new Error(`buyCostWei: ${rowName(row)} has no amount_in`);
    return parseUnits(row, 'amount_in', row.amount_in);
}

/** A sell-side row's proceeds in native wei (amount_out), or null when the receipt was not decoded. */
export function sellProceedsWei(row: AmountRow): bigint | null {
    requireSellSide(row, 'sellProceedsWei');
    if (row.amount_out === null || row.amount_out === undefined) return null;
    return parseUnits(row, 'amount_out', row.amount_out);
}

/** A sell-side row's sold token quantity in token base units (amount_in), or null when unknown. */
export function soldTokenUnits(row: AmountRow): bigint | null {
    requireSellSide(row, 'soldTokenUnits');
    if (row.amount_in === null || row.amount_in === undefined) return null;
    return parseUnits(row, 'amount_in', row.amount_in);
}

/** A sell-side row's gas in native wei (gas_cost); 0 when not recorded. */
export function gasWei(row: AmountRow): bigint {
    requireSellSide(row, 'gasWei');
    if (row.gas_cost === null || row.gas_cost === undefined) return 0n;
    return parseUnits(row, 'gas_cost', row.gas_cost);
}

/**
 * Plan 24-09 Task 9 (AUD-DB-013, D-21; schema version 11): what a buy paid for gas in native wei,
 * gasUsed x effectiveGasPrice of its receipt, stored in buy_gas_wei by every landed-buy writer; 0 when
 * not recorded (a row from before version 11, or a receipt the writer could not read). A buy row's
 * gas_cost column stays NULL. Throws on a row that is not a buy.
 */
export function buyGasWei(row: AmountRow): bigint {
    if (row.action !== 'buy') throw new Error(`buyGasWei: ${rowName(row)} is not a buy row`);
    if (row.buy_gas_wei === null || row.buy_gas_wei === undefined) return 0n;
    return parseUnits(row, 'buy_gas_wei', row.buy_gas_wei);
}

/**
 * Plan 24-09 Task 9 (AUD-DB-013, D-21; schema version 11): a buy row's position total in TOKEN base
 * units (position_token_units: the amount the exit monitor seeds as exit_state.original_token_amount,
 * written with that seed and kept after the position closes), or null when unknown. Throws on a row
 * that is not a buy.
 */
export function positionTokenUnits(row: AmountRow): bigint | null {
    if (row.action !== 'buy') throw new Error(`positionTokenUnits: ${rowName(row)} is not a buy row`);
    if (row.position_token_units === null || row.position_token_units === undefined) return null;
    return parseUnits(row, 'position_token_units', row.position_token_units);
}

/** Native wei as a number of ETH/BNB, for the API's ETH-number contract (exact up to float precision). */
export function weiToEth(wei: bigint): number {
    return Number(ethers.formatEther(wei));
}

/** Native wei as decimal ETH/BNB text (the API's buyCost string contract). */
export function weiToEthText(wei: bigint): string {
    return ethers.formatEther(wei);
}

/**
 * A native amount given as an ETH/BNB number (a configured limit) in wei. Uses the number's shortest
 * decimal text so 0.1 is 100000000000000000, never 100000000000000006; exponent forms use 18 fixed
 * decimals. Throws on a negative or non-finite number.
 */
export function ethNumberToWei(n: number): bigint {
    if (!Number.isFinite(n) || n < 0) throw new Error(`ethNumberToWei: ${n} is not a non-negative finite amount`);
    let text = String(n);
    if (/e/i.test(text)) text = n.toFixed(18);
    const [whole, frac = ''] = text.split('.');
    return ethers.parseEther(`${whole}.${frac.slice(0, 18) || '0'}`);
}
