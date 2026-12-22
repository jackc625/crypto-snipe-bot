// dashboard/src/lib/withoutKey.ts
// Plan 28-12 (QUAL-01): a record without one key, as a new object (no dynamic delete). Pure.

/** `record` without `key`'s entry; every other entry kept, in the same order. */
export function withoutKey<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
}
