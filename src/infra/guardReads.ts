// src/infra/guardReads.ts
// Plan 28-42 (D-11, QUAL-01): the reads a safety check makes, typed as what can really arrive at run time.
//
// @typescript-eslint/no-unnecessary-condition reports a check whose value, by its declared type, can never
// fail it. Some of those checks guard real cases the types do not show: data from an RPC node, a library
// response or a database row that is missing despite its type, a value outside a literal type (config text,
// a stored column), or a value another task changes while this one waits. Every such check stays and does
// exactly what it did; its read goes through one of these functions instead, so the type the check sees is
// the truth. No parameter type is widened, and each function returns its argument unchanged.

/** The value as a check must treat it: possibly null or undefined, whatever its declared type says. */
export function mayBeMissing<T>(value: T): T | null | undefined {
    return value;
}

/** The value as a check must treat it: anything, for a comparison that guards a value outside its literal type. */
export function asUnknown(value: unknown): unknown {
    return value;
}

/** The value as it is now: a read through a call, for a value that can change while the code waits. */
export function readNow<T>(read: () => T): T {
    return read();
}
