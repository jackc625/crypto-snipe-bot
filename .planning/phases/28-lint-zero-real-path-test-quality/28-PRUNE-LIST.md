# Phase 28: prune list and per-suite case counts (AC-26, AC-27)

Started by 28-03. Every plan that deletes, merges or adds test cases updates the tables below in the same commit (28-EXECUTION-RULES.md section 7).

## Start counts

Copied from `28-CASE-COUNTS.json` (measured at `f71004cc`, 2026-12-21; method in that file).

| Suite | Cases | Files |
|-------|------:|------:|
| unit | 1335 | 152 |
| integration | 280 | 37 |
| realpath | 1263 | 339 |
| fork | 63 | 19 |

## Deleted cases

One row per deleted case: suite, old file › case, and the covering test file › case (D-09) or the reason.

| Suite | Old file › case | Covering test or reason | Plan |
|-------|-----------------|-------------------------|------|

## Added / deleted tally

| Suite | Start | Added | Deleted | Now |
|-------|------:|------:|--------:|----:|
| unit | 1335 | 0 | 0 | 1335 |
| integration | 280 | 0 | 0 | 280 |
| realpath | 1263 | 0 | 0 | 1263 |
| fork | 63 | 0 | 0 | 63 |

## Notes

- 28-03 (operator answer to the old-scripts list, AC-40): the eight deleted scripts had no test that only tested them, so no case was deleted. `test/unit/env/entryEnvFirst.test.ts` lost list entries (data), not cases.
