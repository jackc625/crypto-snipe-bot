// Phase 25 (CLEAN-03, D-09): the import-cycle gate. One rule, no-circular, over src/ and scripts/;
// tsPreCompilationDeps counts type-only imports and dynamic imports count as edges, so every cycle
// TypeScript or Node could follow is reported. Phase 27 extends this same file with its layer rules.
module.exports = {
    forbidden: [
        {
            name: 'no-circular',
            severity: 'error',
            comment: 'CLEAN-03: no import cycle in src/ or scripts/, type-only and dynamic imports included',
            from: {},
            to: { circular: true },
        },
    ],
    options: {
        doNotFollow: { path: 'node_modules' },
        includeOnly: '^(src|scripts)/',
        tsPreCompilationDeps: true,
        tsConfig: { fileName: 'tsconfig.json' },
        exclude: { path: '\\.d\\.ts$' },
    },
};
