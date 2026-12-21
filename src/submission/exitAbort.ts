// src/utils/exitAbort.ts
// Phase 24 plan 24-18 Task 6 (AUD-API-004, D-48): the error an exit's locked body throws to end without signing
// (see src/utils/exitBudget.ts). A module of its own, with no imports, so the transaction manager can recognise
// it without an import cycle.

/** Why a dashboard sell's exit ended without signing further (an enumerated no-signature outcome, 24-17 Task 5). */
export type ExitAbortWhy = 'budget-expired' | 'no-sell-quote';

/**
 * Thrown inside an exit's locked body to end it without signing. The private-sell escalation and the
 * public-fallback paths re-throw it unchanged (it is not a not-landed attempt), so executeFullSell's catch
 * sees it and records the outcome by name.
 */
export class ExitAbort extends Error {
    readonly why: ExitAbortWhy;
    readonly exitAbort = true;
    constructor(why: ExitAbortWhy, message: string) {
        super(message);
        this.why = why;
        this.name = 'ExitAbort';
    }
}

export function isExitAbort(e: unknown): e is ExitAbort {
    return e instanceof ExitAbort || (typeof e === 'object' && e !== null && (e as { exitAbort?: unknown }).exitAbort === true);
}
