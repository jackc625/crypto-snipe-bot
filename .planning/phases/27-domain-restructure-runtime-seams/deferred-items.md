# Phase 27 deferred items

Out-of-scope discoveries logged during execution (executor scope boundary). Each names its owner.

## From 27-10 (exit engine dissolved)

- **red-proof row `partial-unsubscribes` (scripts/red-proof-conversions.ts, group `reason`).** Non-capital, test tooling. Commit `52d598ba` points the row at `src/exit/partialSell.ts`, the module that now holds its find text (`// D-10: Record each partial sell as separate trade row`), so `--check-manifest` is back to the 17 pre-existing failing rows. The row's replace text inserts a call to `unsubscribeAntiRug(...)`. Before the split that name was in scope (the exit engine imported it from `src/anti-rug/registry.ts`). `src/exit/partialSell.ts` does not import it, so a run of this mutant would fail with a ReferenceError instead of the expected Test 7 message (`expected [ [ 'eth', 70 ] ] to deeply equal []`). `--check-manifest` does not run mutants and no 27-10 gate runs them (27-CONTEXT D-02: no mutation checks in move/split commits). The fix is a second edit on the row that adds the registry import to `partialSell.ts`, proven by one run of the `reason` group. Owner: Phase 29 HYG-03, which owns the red-proof manifest rows.

## From 27-15 (typed config schema on zod 4.6.7)

- **npm audit: 1 critical, cross-spawn 7.0.6 (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f).** Reported by the `npm install --save-exact zod@4.6.7` run. It predates this plan: the advisory is on `cross-spawn@7.0.6` under `eslint@10.17.0` (devDependencies, `npm ls cross-spawn`), which HEAD's package-lock.json already held; the zod install changed only the zod entry (added to dependencies, its `"dev": true` flag dropped). Dev tooling only, not on the bot's runtime path. Not fixed here (scope boundary; `npm audit fix` would move dev dependencies outside the D-07 approval). Owner: the Phase 28 toolchain/dependency work, or a quick task on the operator's say.
