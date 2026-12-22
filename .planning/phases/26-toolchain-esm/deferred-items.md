## Deferred Items

- 20 of the 67 edits in `scripts/red-proof-conversions.ts` no longer find their text
  status: open
  owner: Phase 29 HYG-03 (STATE.md, Phase 25 closing notes; count updated there to 20 of 67 by plan 26-16)
  **What:** Their `find` text does not occur exactly once in the file it names, so the runner would refuse those rows as NOT-APPLIED. At least some hold double-quoted source lines from before the Phase 25 Prettier commit. This was so at 7d9fb10c, before plan 26-07. No test or CI step runs the tool.

- Two D-12 type fixes in tests keep a type escape, recorded for Phase 28 (26-REVIEW IN-01 rest)
  status: closed. Closed by 28-33 (924402f7, a2a08c95): singleton.test.ts loads each alias through `vi.importActual('<alias path>')`, a typed loader whose literal argument the compiler takes as a plain string (no cast, no TS1149) and the spawn-site rail still checks; the alias refusals still pass on Windows (924402f7's first form, a parameter passed to `import()`, failed the rail and was replaced by a2a08c95); harnessCapture.test.ts calls `upsertExitState` with `ExitStateParams` and `Date.now()` as the write path does, and binds the integer above 2^53 through a plain UPDATE, with no `src/` type change.
  owner: Phase 28 (type-coverage ratchet, typed bindings), under D-12 "when the intent is unclear, the fix keeps today's runtime behavior exactly and the test is recorded for Phase 28"
  **What:** `test/unit/guards/singleton.test.ts` loads each casing alias with `import('../../../src/utils/NonceAuthority.ts' as string)` and five more like it, so the type checker does not raise TS1149 (a file name that differs only in casing). `test/realpath/harnessCapture.test.ts` binds `dbModule.upsertExitState` to a type whose `run` takes a bigint `urgencyStartTs`, which `ExitStateParams` leaves out. Neither is in NAC-06's banned list, but each is an escape from the checker that the Phase 28 ratchet will count. Both change nothing at run time.
  **Why not now:** a specifier built at run time would change how Vitest resolves the alias import, which is what the singleton test checks; the harnessCapture binding goes away only when `ExitStateParams` admits a bigint, a `src/` type change. The third IN-01 site (AUD-TX-037) was fixed in 7de338d0.
