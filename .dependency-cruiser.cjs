// The dependency rules for src/ and scripts/, run by `npm run check:deps` (scripts/check-deps.ts, which
// also refuses a cruise below its module floor) and blocking in CI (.github/workflows/test.yml,
// "Dependency rules gate (STRUCT-05)").
//
// Phase 25 (CLEAN-03, D-09) started this file with no-circular. Phase 27 plan 27-14 (STRUCT-05; SPEC
// AC-44, AC-45, NAC-4) adds the rules the operator approved at the D-10 checkpoint (27-CONTEXT.md
// D-27; 27-PLACEMENT.md section 6):
//   - matrix-<domain>: one rule per row of the 6.1 dependency-direction matrix, forbidding every cell
//     of that row the matrix does not allow; a cell that names modules allows only those modules.
//   - matrix-...-types-only: the "(t)" cells (infra -> chain, chain -> safety, chain -> anti-rug)
//     allow `import type` only, so a runtime import across them fails (dependencyTypesNot).
//   - matrix-anti-rug-exit-callers: anti-rug reaches the exit surface only from exitTrigger.ts and
//     dryRunOutcomes.ts (M2).
//   - fragment-<file>: R-FRAGMENT (section 2.0 rule 5, 6.3): a piece split out of an original file is
//     imported only by that file's surface (5.1), its other pieces and the .steps modules of the
//     surface and each piece (D-41: a split file's own .steps modules count as part of the split).
//   - steps-fence: the D-03 fence (D-36): <name>.steps.ts and <name>.steps.<part>.ts are imported only
//     by <name>.ts in the same folder and by the other <name>.steps* modules.
//   - r-sign-signer-internals: R-SIGN's import half (D-23): only the signer set
//     (scripts/signing-census-signers.json, the same list the signing census checks signing calls
//     against) imports the signer modules' private pieces (their fragments and .steps modules).
//   - snipe-no-public-buy-leg, snipe-no-passthrough: R-PRIVATE-SNIPE (D-19, M7).
//   - api-only-from-app: R-API-LEAF. nobody-imports-main: R-MAIN (M8).
// R-ENV (process.env only under src/config/) is not here: dependency-cruiser cannot see a property
// read; the D-12 AST unit test enforces it. No rule carries a path exception beyond the matrix's own
// named cells (NAC-4); every rule is at severity error, and the wrapper fails on any violation of
// any severity.
//
// tsPreCompilationDeps counts type-only imports as edges and a dynamic import() is an edge like a
// static one, so every rule sees both.

const signers = require('./scripts/signing-census-signers.json').files;

/** A file path as an anchored regular expression. */
const exact = (p) => `^${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;

/** A rule at severity error. */
const rule = (name, comment, from, to) => ({ name, severity: 'error', comment, from, to });

/** A matrix row: modules under `from` may import only `allowed` (regular expressions) inside src/. */
const row = (domain, from, allowed, why) =>
    rule(`matrix-${domain}`, `AC-44, 27-PLACEMENT.md 6.1 row ${domain}: ${why}`, { path: from }, { path: '^src/', pathNot: allowed });

const ANTI_RUG_PUBLIC = '^src/anti-rug/(allowlist|circuitBreaker|detector|dryRunOutcomes|events|exitTrigger|health|lpBaseline|registry|types)\\.ts$';

const MATRIX = [
    row('infra', '^src/infra/', ['^src/(infra|config|chain)/'], 'infra imports infra and config, and chain types only (M1, M13)'),
    row('config', '^src/config/', ['^src/config/'], 'config imports only config (M1; the transitional infra/logger.ts edge is gone since 27-19)'),
    row(
        'chain',
        '^src/chain/',
        ['^src/(infra|config|chain|safety|anti-rug)/'],
        'chain imports infra, config and chain, and safety and anti-rug types only (M3)',
    ),
    row('safety', '^src/safety/', ['^src/(infra|config|chain|safety)/'], 'safety imports infra, config, chain and safety'),
    row(
        'risk',
        '^src/risk/',
        ['^src/(infra|config|chain|risk)/', '^src/submission/mev/(gasMath|types)\\.ts$'],
        'risk imports infra, config, chain and risk, and of submission only mev/gasMath.ts and mev/types.ts (5.1)',
    ),
    row('submission', '^src/submission/', ['^src/(infra|config|chain|submission)/'], 'submission imports infra, config, chain and submission'),
    row(
        'exit',
        '^src/exit/',
        ['^src/(infra|config|chain|submission|exit)/', '^src/anti-rug/registry\\.ts$'],
        'exit imports infra, config, chain, submission and exit, and of anti-rug only registry.ts',
    ),
    row(
        'anti-rug',
        '^src/anti-rug/',
        ['^src/(infra|config|chain|submission|anti-rug)/', '^src/exit/exitEngine\\.ts$'],
        'anti-rug imports infra, config, chain, submission and anti-rug, and of exit only the surface exit/exitEngine.ts (M2)',
    ),
    row(
        'execution',
        '^src/execution/',
        ['^src/(infra|config|chain|safety|risk|submission|execution)/', '^src/exit/exitEngine\\.ts$', ANTI_RUG_PUBLIC],
        "execution imports infra, config, chain, safety, risk, submission and execution, the exit surface exit/exitEngine.ts and anti-rug's public modules (M9)",
    ),
    row(
        'detection',
        '^src/detection/',
        ['^src/(infra|config|chain|detection)/', '^src/execution/snipeV[23]\\.ts$'],
        'detection imports infra, config, chain and detection, and of execution only snipeV2.ts and snipeV3.ts (M10)',
    ),
    row('ops', '^src/ops/', ['^src/(infra|config|chain|safety|risk|submission|ops)/'], 'ops imports infra, config, chain, safety, risk, submission and ops'),
    row(
        'api',
        '^src/api/',
        ['^src/(infra|config|chain|risk|api)/', '^src/safety/honeypot/sanitize\\.ts$', '^src/exit/(exitEngine|exitBudget)\\.ts$', ANTI_RUG_PUBLIC],
        "api imports infra, config, chain, risk and api, safety's honeypot/sanitize.ts, exit/exitEngine.ts and exit/exitBudget.ts (M11) and anti-rug's public modules (M9)",
    ),
    // app may import every domain (row app); only app/main.ts is closed, by nobody-imports-main.
    rule(
        'matrix-scripts',
        'AC-44, 27-PLACEMENT.md 6.1 row scripts/: scripts import neither detection nor api (and never app/main.ts, nobody-imports-main)',
        { path: '^scripts/' },
        { path: '^src/(detection|api)/' },
    ),
];

const TYPES_ONLY = [
    rule(
        'matrix-infra-chain-types-only',
        'AC-44, 6.1 row infra: infra -> chain is types only (the ChainContext type, M13)',
        { path: '^src/infra/' },
        { path: '^src/chain/', dependencyTypesNot: ['type-only'] },
    ),
    rule(
        'matrix-chain-types-only',
        'AC-44, 6.1 row chain: chain -> safety (HoneypotCheckerConfig) and chain -> anti-rug (AllowlistEntry, AntiRugConfig) are types only',
        { path: '^src/chain/' },
        { path: '^src/(safety|anti-rug)/', dependencyTypesNot: ['type-only'] },
    ),
    rule(
        'matrix-anti-rug-exit-callers',
        'AC-44, 6.1 row anti-rug (M2): only anti-rug/exitTrigger.ts and anti-rug/dryRunOutcomes.ts import exit',
        { path: '^src/anti-rug/', pathNot: '^src/anti-rug/(exitTrigger|dryRunOutcomes)\\.ts$' },
        { path: '^src/exit/' },
    ),
];

// dependency-cruiser refuses a pattern with a repeated group that holds a repetition (safe-regex star
// height; `?` counts), so the .steps patterns are written as flat alternations.
// Any .steps module: <name>.steps.ts, <name>.steps.<part>.ts, or a malformed variant (which the fence
// then lets nobody import).
const STEPS_MODULE = '\\.steps\\.[^/]*$';
// The .steps modules of one file: <name>.steps.ts and <name>.steps.<part>.ts next to <name>.ts (used by
// R-FRAGMENT, D-41, and by R-SIGN's import half).
const stepsOf = (file) => `^${file.replace(/\.ts$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${STEPS_MODULE}`;

// R-FRAGMENT: each split file's surface (27-PLACEMENT.md 5.1) and its pieces (section 2).
const FRAGMENTS = {
    'exit-engine': [
        'src/exit/exitEngine.ts',
        [
            'log',
            'config',
            'strategyMath',
            'pricing',
            'sellPolicy',
            'attemptRecorder',
            'sellTx',
            'liveState',
            'sellFloor',
            'positionMemory',
            'publicFallbackV2',
            'publicFallbackV3',
            'reorg',
            'nonClosing',
            'fullSell',
            'attemptRecord',
            'attempts',
            'partialSell',
            'pollStrategy',
            'monitor',
            'worker',
        ].map((n) => `src/exit/${n}.ts`),
    ],
    detector: [
        'src/anti-rug/detector.ts',
        [
            'detectorLog',
            'chainState',
            'eventState',
            'escape',
            'checkpoints',
            'signals/rules',
            'signals/confirmGate',
            'signals/evaluate',
            'rugEvents',
            'dispatch',
            'subscription',
            'backfill',
            'lifecycle',
            'httpPoll',
        ].map((n) => `src/anti-rug/${n}.ts`),
    ],
    reconciliation: ['src/submission/mev/reconciliation.ts', ['reconcileConfig', 'gasMath', 'bids', 'inclusion'].map((n) => `src/submission/mev/${n}.ts`)],
    db: [
        'src/infra/db/index.ts',
        ['connection', 'trades', 'pnl', 'exitState', 'buyIntents', 'exitAttempts', 'antiRug', 'controlState'].map((n) => `src/infra/db/${n}.ts`),
    ],
    'env-number': [
        'src/config/envNumber.ts',
        ['envSpecs', 'chainEnvSpecs', 'envRules', 'envParse', 'crossKeyRules', 'envRead'].map((n) => `src/config/${n}.ts`),
    ],
    'tx-settle': ['src/submission/txSettle.ts', ['src/submission/settleTakeover.ts']],
    provider: ['src/infra/providers/index.ts', ['wsOwner', 'wsCommon', 'wsSubscribers', 'wsBackfill', 'wsHealth'].map((n) => `src/infra/providers/${n}.ts`)],
    'chain-registry': ['src/chain/index.ts', ['types', 'templates', 'allowlists', 'context', 'registry'].map((n) => `src/chain/${n}.ts`)],
    preflight: [
        'src/ops/preflight/index.ts',
        ['common', 'checks/rpc', 'checks/mev', 'checks/checker', 'checks/antiRugGate', 'checks/crossEnv', 'checks/staleData', 'runner'].map(
            (n) => `src/ops/preflight/${n}.ts`,
        ),
    ],
    'nonce-authority': ['src/infra/concurrency/nonceAuthority.ts', ['src/infra/concurrency/nonceLockTypes.ts', 'src/infra/concurrency/nonceLockQueue.ts']],
    'db-schema': ['src/infra/db/dbSchema.ts', ['src/infra/db/legacyDataUpgrade.ts']],
    bloxroute: ['src/submission/mev/bloxroute.ts', ['src/submission/mev/bloxrouteCancel.ts']],
    flashbots: ['src/submission/mev/flashbots.ts', ['src/submission/mev/flashbotsBundle.ts']],
    'bytecode-scan': ['src/safety/honeypot/bytecodeScan.ts', ['src/safety/honeypot/proxyProof.ts']],
};

// risk/ imports mev/gasMath.ts directly, the one cross-domain import of a piece the approved matrix
// names (6.1 row risk; 5.1 "two narrow exceptions"); the matrix-risk row admits nothing else of
// submission, so risk is left to that row here.
const FRAGMENT_EXTRA_IMPORTERS = { reconciliation: ['^src/risk/'] };

const FRAGMENT_RULES = Object.entries(FRAGMENTS).map(([name, [surface, pieces]]) =>
    rule(
        `fragment-${name}`,
        `R-FRAGMENT (27-PLACEMENT.md 2.0 rule 5, 6.3; D-41): a piece of ${surface}'s split is imported only by ${surface}, its other pieces and the .steps modules of the surface and pieces`,
        { pathNot: [exact(surface), ...pieces.map(exact), ...[surface, ...pieces].map(stepsOf), ...(FRAGMENT_EXTRA_IMPORTERS[name] ?? [])] },
        { path: pieces.map(exact) },
    ),
);

// An importer the fence can place: <name>.ts, <name>.steps.ts or <name>.steps.<part>.ts (lower-case
// <part>); $1 is its folder and $2 its <name>.
const FENCE_IMPORTER = '^(.*)/([^/.]+)\\.(ts|steps\\.ts|steps\\.[a-z]+\\.ts)$';

// R-SIGN's import half: the signer set's private pieces are its fragments and its .steps modules.
const signerPieces = signers.flatMap((s) => Object.values(FRAGMENTS).flatMap(([surface, pieces]) => (surface === s ? pieces : [])));
const SIGNER_INTERNALS = [...signerPieces.map(exact), ...signers.map(stepsOf)];

// The snipe code: the two new-pair handlers, their outcome module and the buy submitter (6.3).
const SNIPE = '^src/execution/(snipe[^/]*|submitBuy)\\.ts$';

module.exports = {
    forbidden: [
        rule('no-circular', 'CLEAN-03, AC-44: no import cycle in src/ or scripts/, type-only and dynamic imports included', {}, { circular: true }),
        ...MATRIX,
        ...TYPES_ONLY,
        ...FRAGMENT_RULES,
        rule(
            'steps-fence',
            'D-03, D-36 (27-PLACEMENT.md 6.3, M4): <name>.steps.ts and <name>.steps.<part>.ts are imported only by <name>.ts in the same folder and by the other <name>.steps modules',
            { path: FENCE_IMPORTER },
            { path: STEPS_MODULE, pathNot: ['^$1/$2\\.steps\\.ts$', '^$1/$2\\.steps\\.[a-z]+\\.ts$'] },
        ),
        rule(
            'steps-fence-other-importers',
            'D-03, D-36 (6.3, M4): a module of any other name shape (a dotted name, another extension) imports no .steps module, so the fence has no gap',
            { pathNot: FENCE_IMPORTER },
            { path: STEPS_MODULE },
        ),
        rule(
            'r-sign-signer-internals',
            'R-SIGN (D-23, M5, AC-44): only the signer set (scripts/signing-census-signers.json) imports its private pieces; the signing census checks the signing calls themselves',
            { pathNot: [...signers.map(exact), ...SIGNER_INTERNALS] },
            { path: SIGNER_INTERNALS },
        ),
        rule(
            'snipe-no-public-buy-leg',
            'R-PRIVATE-SNIPE (D-19, M7, AC-44): the snipe code reaches no module of the deliberate buy, which holds the public buy leg until 27-32 moves it to deliberateBuy.steps.publicLeg.ts',
            { path: SNIPE },
            { path: ['^src/execution/deliberateBuy\\.ts$', `^src/execution/deliberateBuy${STEPS_MODULE}`], reachable: true },
        ),
        rule(
            'snipe-no-passthrough',
            'R-PRIVATE-SNIPE (D-19, AC-44): the snipe code does not import the public passthrough strategy',
            { path: SNIPE },
            { path: '^src/submission/mev/passthrough\\.ts$' },
        ),
        rule('api-only-from-app', 'R-API-LEAF (AC-44): nothing outside src/app/ imports src/api/', { pathNot: '^src/(app|api)/' }, { path: '^src/api/' }),
        rule('nobody-imports-main', 'R-MAIN (M8, AC-44): nothing in src/ or scripts/ imports the entry src/app/main.ts', {}, { path: '^src/app/main\\.ts$' }),
    ],
    options: {
        doNotFollow: { path: 'node_modules' },
        includeOnly: '^(src|scripts)/',
        tsPreCompilationDeps: true,
        tsConfig: { fileName: 'tsconfig.json' },
        exclude: { path: '\\.d\\.ts$' },
    },
};
