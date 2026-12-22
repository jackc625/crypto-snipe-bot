// scripts/lib/must.ts
// Phase 28 plan 28-35 (28-EXECUTION-RULES.md sections 5 and 6, QUAL-07): the index-read helper for the gate and
// tooling scripts, the scripts/ twin of test/helpers/must.ts. Under noUncheckedIndexedAccess an array element or a
// regex group reads as possibly undefined; must() checks it, and a missing value stops the script with an Error
// naming what was missing instead of a default or a TypeError further on. A gate's verdicts do not change: the
// reads it guards are ones the script already relies on being present.

/** Return `value` when it is neither null nor undefined; otherwise throw an Error naming `what` was missing. */
export function must<T>(value: T | null | undefined, what: string): T {
    if (value === null || value === undefined) throw new Error(`must: ${what} is missing (got ${value === null ? 'null' : 'undefined'})`);
    return value;
}
