// test/helpers/must.ts
// Phase 28 plan 28-14 (28-EXECUTION-RULES.md section 6, NAC-3): the replacement for a non-null assertion in tests.
// `value!` tells the type checker a value is there without checking; must() checks, and a missing value fails the
// test with a message naming what was missing instead of a TypeError further on.

/** Return `value` when it is neither null nor undefined; otherwise throw an Error naming `what` was missing. */
export function must<T>(value: T | null | undefined, what: string): T {
    if (value === null || value === undefined) throw new Error(`must: ${what} is missing (got ${value === null ? 'null' : 'undefined'})`);
    return value;
}

/**
 * `xs` typed by its length: none, one, or more elements (plan 28-41). After a check of `length === 1` the code reads
 * `[0]` as the element, with no unchecked index and nothing thrown, so a check written as `xs.length === 1 && xs[0]...`
 * keeps its meaning for every length, an empty list included. Elements are objects, so a missing one is undefined.
 */
export function byLength<T extends object>(xs: readonly T[]): [] | [T] | [T, T, ...T[]] {
    const [first, second, ...rest] = xs;
    if (first === undefined) return [];
    if (second === undefined) return [first];
    return [first, second, ...rest];
}
