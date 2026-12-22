# Phase 28 branch coverage per money-path area (TEST-10, AC-35 to AC-37)

Measured once by plan 28-50 on the rewritten unit, integration and real-path suites.

- **Source measured:** HEAD `446fa51c`. No file under `src/` changed since; the global 70% floor was already out of `vitest.config.ts`.
- **Run:** 547 test files, 3151 tests, 12.6 minutes (unit 110 s, integration 41 s, realpath 603 s). 3149 passed and 2 failed: `domainLayout.test.ts` "AC-3" and `dotenvSrcSkip.test.ts` "in src/, only the env loader names dotenv" passed the unit project's 5 s limit. Both only parse source text, 2.4 s and 4 s in the W3 gate and more with coverage on. They run no `src/` code, so the measurement is complete. Both now carry a 30 s limit.
- **Judged by:** `node scripts/check-coverage-floors.ts <report>`; covered over total branch arms, unrounded, each area alone.

## Per area

| Area | Folder | Files | Arms | Covered | Uncovered | Percent |
|---|---|---:|---:|---:|---:|---:|
| buy | `src/execution/` | 24 | 895 | 724 | 171 | 80.8939% |
| exit | `src/exit/` | 37 | 1447 | 1285 | 162 | 88.8044% |
| anti-rug | `src/anti-rug/` | 26 | 950 | 715 | 235 | 75.2632% |
| nonce | `src/infra/concurrency/` | 4 | 322 | 264 | 58 | 81.9876% |
| submission | `src/submission/` | 27 | 1366 | 1221 | 145 | 89.3851% |

On Windows `test/unit/guards/singleton.test.ts` imports six modules under another letter case, and the report then lists those files twice. The gate counts a file once, under its name on disk, with the arms either copy covered.

## Adding new tests to this measurement (28-52, 28-53)

The blobs are in `C:/Users/jackc/AppData/Local/Temp/csb-28-coverage/blobs/` (`unit.json`, `integration.json`, `realpath.json`) and the merged report is in `C:/Users/jackc/AppData/Local/Temp/csb-28-coverage/merged/coverage-final.json`. Run only the new test files, each run with its own blob name:

```bash
node node_modules/vitest/vitest.mjs run --project realpath <files> --coverage --coverage.reporter=json --coverage.reportsDirectory=C:/Users/jackc/AppData/Local/Temp/csb-28-coverage/single-28-52 --reporter=default --reporter=blob --outputFile.blob=C:/Users/jackc/AppData/Local/Temp/csb-28-coverage/blobs/28-52.json
```

Then merge (no test runs again) and judge:

```bash
node node_modules/vitest/vitest.mjs --merge-reports=C:/Users/jackc/AppData/Local/Temp/csb-28-coverage/blobs --coverage --coverage.reporter=json --coverage.reportOnFailure --coverage.reportsDirectory=C:/Users/jackc/AppData/Local/Temp/csb-28-coverage/merged
node scripts/check-coverage-floors.ts C:/Users/jackc/AppData/Local/Temp/csb-28-coverage/merged/coverage-final.json
```

The merge exits 1 while `unit.json` holds the two timed-out cases; `--coverage.reportOnFailure` makes it write the report anyway. The blobs hold only while `src/` stays at the source measured above.
