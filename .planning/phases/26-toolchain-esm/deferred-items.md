## Deferred Items

- 20 of the 67 edits in `scripts/red-proof-conversions.ts` no longer find their text
  status: open
  **What:** Their `find` text does not occur exactly once in the file it names, so the runner would refuse those rows as NOT-APPLIED. At least some hold double-quoted source lines from before the Phase 25 Prettier commit. This was so at 7d9fb10c, before plan 26-07. No test or CI step runs the tool.
