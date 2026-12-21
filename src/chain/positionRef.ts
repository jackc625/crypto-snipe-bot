// src/utils/positionRef.ts
// Phase 24 plan 24-10 Task 4 (AUD-BUY-002, OD-27, OD-6, D-12): the identity of a monitored position.
//
// A landed buy is normally monitored under its trades row (`{ kind: 'trade', tradeId }`). When the
// trades row cannot be written (a persistent SQLite write fault after the buy landed), the position
// is still armed, under its write-ahead buy intent (`{ kind: 'intent', intentId }`): the exit monitor
// keeps its state in memory (exit_state references trades(id)) and anti-rug uses an LP baseline held
// in memory (lp_baseline references trades(id)). Once the trades insert succeeds the position is
// rebound to its new trade id in one step. Every exit link (the monitor, the exit worker, both
// sells, the anti-rug dispatch and the detector's registry) carries this reference instead of a
// bare trade id, so an intent-identity position reaches every sell path.
//
// The type lives in this leaf module so the exit engine and the anti-rug detector, which import each
// other's modules, can both use it without a load-order cycle; src/exitEngine.ts re-exports it.

export type PositionRef = { kind: 'trade'; tradeId: number } | { kind: 'intent'; intentId: number };

/** The registry key of a position: 'trade:<id>' or 'intent:<id>'. */
export function positionKey(ref: PositionRef): string {
    return ref.kind === 'trade' ? `trade:${ref.tradeId}` : `intent:${ref.intentId}`;
}

/** The trade id of a trade reference, null for an intent reference. */
export function asTradeId(ref: PositionRef): number | null {
    return ref.kind === 'trade' ? ref.tradeId : null;
}

/** A trade reference. */
export function tradeRef(tradeId: number): PositionRef {
    return { kind: 'trade', tradeId };
}

/** An intent reference. */
export function intentRef(intentId: number): PositionRef {
    return { kind: 'intent', intentId };
}

/** True when both references name the same position. */
export function samePosition(a: PositionRef, b: PositionRef): boolean {
    return positionKey(a) === positionKey(b);
}

/**
 * The log fields that name a position. A trade reference logs `tradeId` exactly as before; an intent
 * reference logs `tradeId: null`, its `intentId` and `position` ('intent:<id>'), so a reader can tell
 * the two apart without every trade-identity log line changing.
 */
export function positionLogFields(ref: PositionRef): { tradeId: number | null; intentId?: number; position?: string } {
    return ref.kind === 'trade' ? { tradeId: ref.tradeId } : { tradeId: null, intentId: ref.intentId, position: positionKey(ref) };
}

/** How a position is named in an operator alert: 'trade 12' or 'buy intent 7 (no trade row yet)'. */
export function positionLabel(ref: PositionRef): string {
    return ref.kind === 'trade' ? `trade ${ref.tradeId}` : `buy intent ${ref.intentId} (no trade row yet)`;
}
