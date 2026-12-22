// eslint.config.mjs
//
// Phase 26 plan 26-15 (TOOL-02, SPEC R2; D-03, D-05 and its correction, D-09, D-10). ESLint 10 with
// typescript-eslint's strictTypeChecked preset over src/, test/, scripts/ and dashboard/src, on the
// TypeScript 6 alias (the `typescript` package; typescript-eslint does not support TypeScript 7 yet,
// TOOL-F1). `npm run lint` (scripts/lint-report.ts) reports the counts; lint does not block the build
// on violations until Phase 31, and Phase 28 burns the count down to zero.
//
// typescript-eslint is pinned to an exact version: its strict presets may change their rules outside
// a major version (D-03), and the Phase 26 baseline is measured against this one.
//
// NAC-05: the only differences from the preset are the written exceptions below, each with its reason:
//   - OD-4: inline config is off in src/; elsewhere an inline disable needs a written reason (D-09);
//   - OD-5: @typescript-eslint/require-await is off;
//   - D-10: the plain-JS files get only the untyped rules;
//   - 28-05 (D-04): no-deprecated is off for src/infra/contractRead.ts (abitype 1.3.0's ParseAbi);
//   - 28-09 (QUAL-01): restrict-template-expressions allows a number or bigint in a template;
//   - 28-10 (QUAL-01): no-unsafe-assignment is off for src/exit/strategyMath.ts (VolatilityTracker.fromJSON);
//   - 28-11 (QUAL-01): no-unused-vars ignores the `_next` parameter in src/api/middleware/errorHandler.ts (errorMiddleware).
// The D-07 restrict-plus-operands entry is not an exception: it writes out the preset's own options.

import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import comments from '@eslint-community/eslint-plugin-eslint-comments';

export default defineConfig(
    {
        // contracts/ is its own Hardhat package (plan 25-10, R11) with its own tsconfig; .planning/ holds
        // the orchestrator tools, not bot code. The rest is generated output or data.
        ignores: ['**/node_modules/', 'dist/', 'artifacts/', 'cache/', 'typechain-types/', 'contracts/', 'coverage/', 'data/', 'dashboard/dist/', '.planning/'],
    },
    {
        files: ['src/**/*.ts', 'test/**/*.{ts,cjs,mjs,js}', 'scripts/**/*.{ts,cjs,mjs,js}', 'dashboard/src/**/*.{ts,tsx}'],
        extends: [tseslint.configs.strictTypeChecked],
        languageOptions: {
            parserOptions: {
                projectService: true,
                tsconfigRootDir: import.meta.dirname,
            },
        },
        // AC-10: a disable comment that silences nothing is reported, so a stale one cannot hide.
        linterOptions: { reportUnusedDisableDirectives: 'error' },
        rules: {
            // D-07: flag BigInt/Number and string/number mixing at lint time. All the preset's options are
            // written out, because a rule entry here replaces the preset's options instead of merging with
            // them: an entry naming only some of them would turn the others back to the rule's defaults,
            // which allow any, boolean, nullish and RegExp operands (the correction to D-05).
            // skipCompoundAssignments: false is the rule's default; it is written for the same reason.
            '@typescript-eslint/restrict-plus-operands': [
                'error',
                {
                    allowAny: false,
                    allowBoolean: false,
                    allowNullish: false,
                    allowNumberAndString: false,
                    allowRegExp: false,
                    skipCompoundAssignments: false,
                },
            ],
            // QUAL-01 number exception (28-09, AC-2..AC-4): a number or bigint inside a template is allowed
            // (allowNumber covers both). A number or bigint in a log or alert text is the intended form;
            // it was 1,609 of the errors. Every other allow option is written out as false, and `allow` with
            // the rule's own default list, because a rule entry here replaces the preset's options instead
            // of merging with them: undefined, null, a boolean, an object, an array, a RegExp, never and any
            // are each still reported.
            '@typescript-eslint/restrict-template-expressions': [
                'error',
                {
                    allow: [{ name: ['Error', 'URL', 'URLSearchParams'], from: 'lib' }],
                    allowAny: false,
                    allowArray: false,
                    allowBoolean: false,
                    allowNever: false,
                    allowNullish: false,
                    allowNumber: true,
                    allowRegExp: false,
                },
            ],
            // OD-5: off. An async function with no await is how this code marks a rejection channel: a
            // throw inside it becomes a rejected promise the caller handles, never a synchronous throw.
            '@typescript-eslint/require-await': 'off',
        },
    },
    {
        // OD-4: no inline config in src/. A disable comment there has no effect and is reported, so a
        // rule can only be turned off here, in the config, with a written reason.
        files: ['src/**/*.ts'],
        linterOptions: { noInlineConfig: true },
    },
    {
        // OD-4 with D-09: in test/, scripts/ and dashboard/src an inline disable is allowed only with a
        // written reason: `// eslint-disable-next-line <rule> -- <reason>`. AC-3: a disable comment names
        // its rule; a bare `eslint-disable` that turns off every rule is reported.
        files: ['test/**/*.{ts,cjs,mjs,js}', 'scripts/**/*.{ts,cjs,mjs,js}', 'dashboard/src/**/*.{ts,tsx}'],
        plugins: { '@eslint-community/eslint-comments': comments },
        rules: {
            '@eslint-community/eslint-comments/require-description': 'error',
            '@eslint-community/eslint-comments/no-unlimited-disable': 'error',
        },
    },
    {
        // D-10: the plain-JS files get only the untyped rules. On 2026-12-21 (28-03) they are eight: seven
        // SAFE-02 rail files under test/rails/ and test/realpath/triage/fixtures/launcherForwardSeam.cjs.
        // The typed rules need type information for JavaScript
        // (allowJs), which the SPEC leaves to Phase 28.
        files: ['**/*.{cjs,mjs,js}'],
        extends: [tseslint.configs.disableTypeChecked],
    },
    {
        // Plan 28-05 (QUAL-03, D-04): @typescript-eslint/no-deprecated is off for src/infra/contractRead.ts
        // only. Its one `ParseAbi` reference is abitype's human-readable ABI parser, which abitype 1.3.0
        // (pinned exactly by D-04) marks deprecated in favour of ox, a package the project does not use
        // (a new dependency needs operator approval, D-13). It is the only way abitype types the
        // human-readable ABI text in src/infra/abis.ts. No guard is involved; the read itself is unchanged.
        files: ['src/infra/contractRead.ts'],
        rules: { '@typescript-eslint/no-deprecated': 'off' },
    },
    {
        // Plan 28-10 (QUAL-01, D-11, AC-2): @typescript-eslint/no-unsafe-assignment is off for
        // src/exit/strategyMath.ts only. VolatilityTracker.fromJSON restores the stored volatility samples
        // with its guard `Array.isArray(parsed)` and keeps every element as stored. Typing the elements
        // as numbers needs either a cast, which NAC-3 forbids, or a per-element check, which would change
        // which stored rows restore (a lint commit changes no behavior, NAC-5). The bot writes only finite
        // numbers there (pollStrategy.ts keeps only a finite quote as a sample).
        files: ['src/exit/strategyMath.ts'],
        rules: { '@typescript-eslint/no-unsafe-assignment': 'off' },
    },
    {
        // Plan 28-11 (QUAL-01, D-11, AC-2): @typescript-eslint/no-unused-vars ignores the parameter `_next` in
        // src/api/middleware/errorHandler.ts only; every other unused name there is still reported. The guard is
        // errorMiddleware, the API's last handler: Express treats a handler as error-handling only when it
        // declares four parameters (err, req, res, next), so dropping the unused `_next` would turn it into a
        // plain middleware and leave every API error (a 403 CORS refusal, a 500) to Express's default handler.
        files: ['src/api/middleware/errorHandler.ts'],
        rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_next$' }] },
    },
);
