# Phase 26 code-review scope

`review-files.txt` is the file list for `/gsd-code-review 26 --files=...` (270 files, measured 2026-12-15 at 4e796cab).

How it was built: `node .planning/phases/26-toolchain-esm/review/classify-review-scope.cjs 9bc382f3 <out>` lists the code files changed since the phase start (9bc382f3) under src, test, scripts, dashboard/src, contracts/scripts, .planning/audit/tools, .github and the root configs: 739 files. A file is mechanical-only when it equals its phase-start text after removing the `.ts` ending of relative specifiers, the `telegram/{sessions,events}/index.js` subpaths, the `__dirname`/`__filename`/`require.main === module` ⇄ `import.meta.*` forms and all whitespace. 469 files are mechanical-only and excluded (26-07 also proved its codemod text-only, and its `src/` emit was compared by the orchestrator); 252 changed files plus 18 new files are in the list.

Pass it as one comma-separated argument: `26 --files=$(paste -sd, .planning/phases/26-toolchain-esm/review/review-files.txt)`.
