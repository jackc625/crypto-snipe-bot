// test/unit/chainRegistry/antiRugConfig.test.ts
// Phase 19 plan 19-02 — ChainConfig.antiRug field + env overlay + fail-loud
// validation + hardcoded V2/V3 locker allowlist constants + .env.example
// alignment (per D-ENV-EXAMPLE [USER-BINDING]).
//
// Test plan (25 tests total):
//   Task 1 (chainRegistry.ts shape):
//     1.  ETH antiRug.liveExecute === false default (dry-run per D-LIVE-PER-CHAIN)
//     2.  ETH antiRug.lpRemovalPct === 50 default
//     3.  ETH antiRug.backfillCapBlocks === 10; BSC/BASE/ARB === 500 (RESEARCH CRITICAL #1)
//     4.  ETH antiRug.gasMultiplier === 2.0 default
//     5.  ETH_ANTIRUG_LP_REMOVAL_PCT=75 overrides to 75
//     6.  ETH_ANTIRUG_LP_REMOVAL_PCT=150 (>100) → FATAL exit
//     7.  ETH_ANTIRUG_LP_REMOVAL_PCT=abc (NaN) → FATAL exit
//     8.  ETH_ANTIRUG_LIVE_EXECUTE=true → liveExecute=true; non-strict 'TRUE'/'1'/undefined → false
//     9.  ETH_ANTIRUG_CIRCUIT_BREAKER_TRIGGERS=0 (<1) → FATAL exit
//     10. ETH_ANTIRUG_GAS_MULTIPLIER=0.5 (<1.0) → FATAL exit
//     11. ETH_ANTIRUG_BACKFILL_CAP_BLOCKS > MAX (100000) → FATAL exit
//     12. ETH_ANTIRUG_MAX_BACKFILL_BLOCKS < BACKFILL_CAP_BLOCKS → FATAL exit
//     13. ETH allowlistV2 includes UNCX UniLockerV2 ETH + TeamFinance ETH + PinkLock V2 ETH + 0xdEaD
//     14. ETH allowlistV3 includes UNCX V3 Locker ETH
//     15. BSC allowlistV2 includes UNCX UniLockerV2 BSC + PinkLock V2 BSC; BSC allowlistV3 includes UNCX V3 Locker BSC
//     16. Arbitrum allowlistV3 includes BOTH UNCX V3 Locker Arb AND UNCX V3 Proof-of-Reserves 2 Arb (ANTIRUG-15)
//     17. ETH_ANTIRUG_ALLOWLIST_EXTRA=0x...,0x... merges into BOTH allowlistV2 AND allowlistV3
//     18. All hardcoded allowlist addresses are checksummed per ethers.getAddress()
//
//   Task 2 (config.ts + .env.example):
//     19. REQUIRED_ENV_VARS has >= 32 entries matching /^[A-Z]+_ANTIRUG_/
//     20. Every new entry has required: false
//     21. Every new entry has non-empty description
//     22. .env.example contains '# Anti-Rug Runtime Monitoring (Phase 19)' header
//     23. .env.example contains every <CHAIN>_ANTIRUG_* var with =<default> + # description
//     24. .env.example ANTIRUG_LIVE_EXECUTE lines default to false AND have 'dry-run' in inline comment
//     25. .env.example ETH_ANTIRUG_BACKFILL_CAP_BLOCKS=10 (Alchemy-cited); BSC/BASE/ARB=500
//
// Pattern: same env setup + vi.resetModules() as chainRegistry.test.ts,
// plus vi.spyOn(process, 'exit') for fail-loud paths (same pattern as the
// chainRegistry.test.ts Test 6/7/8 honeypot tax-threshold fail-loud tests).
//
// Phase 28 plan 28-29 Task 2 (D-07, AUD-TESTU-015): the provider fake is removed (the registry builds no
// provider), and the env goes through vi.stubEnv, restored after each case.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { ethers } from 'ethers';
import * as ts from 'typescript';
import { loadRepoModules } from '../../helpers/sourceGraph.ts';
import { initForTest } from '../../rails/initSetup.ts';
import { must } from '../../helpers/must.ts';

vi.mock('../../../src/infra/logger.ts', () => ({
    logger: {
        child: () => ({
            info: vi.fn(),
            warn: vi.fn(),
            debug: vi.fn(),
            error: vi.fn(),
            fatal: vi.fn(),
        }),
        info: vi.fn(),
        warn: vi.fn(),
        fatal: vi.fn(),
    },
}));

const ANTIRUG_ENV_KEYS = [
    'ETH_ANTIRUG_LIVE_EXECUTE',
    'ETH_ANTIRUG_LP_REMOVAL_PCT',
    'ETH_ANTIRUG_CONFIRM_BLOCKS',
    'ETH_ANTIRUG_CIRCUIT_BREAKER_TRIGGERS',
    'ETH_ANTIRUG_CIRCUIT_BREAKER_WINDOW_HOURS',
    'ETH_ANTIRUG_GAS_MULTIPLIER',
    'ETH_ANTIRUG_BACKFILL_CAP_BLOCKS',
    'ETH_ANTIRUG_MAX_BACKFILL_BLOCKS',
    'ETH_ANTIRUG_ALLOWLIST_EXTRA',
    'BSC_ANTIRUG_LIVE_EXECUTE',
    'BSC_ANTIRUG_LP_REMOVAL_PCT',
    'BSC_ANTIRUG_CONFIRM_BLOCKS',
    'BSC_ANTIRUG_CIRCUIT_BREAKER_TRIGGERS',
    'BSC_ANTIRUG_CIRCUIT_BREAKER_WINDOW_HOURS',
    'BSC_ANTIRUG_GAS_MULTIPLIER',
    'BSC_ANTIRUG_BACKFILL_CAP_BLOCKS',
    'BSC_ANTIRUG_MAX_BACKFILL_BLOCKS',
    'BSC_ANTIRUG_ALLOWLIST_EXTRA',
    'BASE_ANTIRUG_LIVE_EXECUTE',
    'BASE_ANTIRUG_LP_REMOVAL_PCT',
    'BASE_ANTIRUG_CONFIRM_BLOCKS',
    'BASE_ANTIRUG_CIRCUIT_BREAKER_TRIGGERS',
    'BASE_ANTIRUG_CIRCUIT_BREAKER_WINDOW_HOURS',
    'BASE_ANTIRUG_GAS_MULTIPLIER',
    'BASE_ANTIRUG_BACKFILL_CAP_BLOCKS',
    'BASE_ANTIRUG_MAX_BACKFILL_BLOCKS',
    'BASE_ANTIRUG_ALLOWLIST_EXTRA',
    'ARB_ANTIRUG_LIVE_EXECUTE',
    'ARB_ANTIRUG_LP_REMOVAL_PCT',
    'ARB_ANTIRUG_CONFIRM_BLOCKS',
    'ARB_ANTIRUG_CIRCUIT_BREAKER_TRIGGERS',
    'ARB_ANTIRUG_CIRCUIT_BREAKER_WINDOW_HOURS',
    'ARB_ANTIRUG_GAS_MULTIPLIER',
    'ARB_ANTIRUG_BACKFILL_CAP_BLOCKS',
    'ARB_ANTIRUG_MAX_BACKFILL_BLOCKS',
    'ARB_ANTIRUG_ALLOWLIST_EXTRA',
] as const;

beforeEach(() => {
    // Baseline env required for buildChainRegistry to succeed for eth.
    vi.stubEnv('ENABLED_CHAINS', 'eth');
    vi.stubEnv('ETH_RPC_URL', 'https://eth-rpc.example.com');
    // Plan 27-17 (AC-29, OD-63): the Flashbots auth key is a signing key (64 hex digits); the boot's
    // schema validation refuses any other text.
    vi.stubEnv('FLASHBOTS_AUTH_KEY', `0x${'f'.repeat(64)}`);
    vi.stubEnv('PRIVATE_KEY', '0x' + '1'.repeat(64));

    // Unset all anti-rug overlay keys so each test starts from defaults.
    for (const key of ANTIRUG_ENV_KEYS) {
        vi.stubEnv(key, undefined);
    }

    vi.resetModules();
});

afterEach(() => {
    vi.unstubAllEnvs();
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build registry via a fresh dynamic import (post-env-set, post-vi.resetModules). */
async function buildRegistry() {
    const mod = await import('../../../src/chain/index.ts');
    await initForTest();
    return mod.buildChainRegistry();
}

/**
 * Phase 24 plan 24-09 Task 3 (AUD-ANTIRUG-017, OD-53, D-19, D-22): the anti-rug numbers go through the
 * one strict parser, so a refused value throws EnvNumberError naming the key (the start's escalation
 * reports it). The old helper asserted FATAL + process.exit(1); each case keeps its value and now
 * asserts the build throws naming the key, with process.exit never called.
 */
async function expectRefused(envKey: string, envVal: string, message: string | RegExp = `${envKey} (set to ${envVal}) is not valid`) {
    vi.stubEnv(envKey, envVal);
    vi.resetModules();
    const mod = await import('../../../src/chain/index.ts');
    await initForTest();
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((): never => {
        throw new Error('process.exit-called');
    });
    try {
        expect(() => mod.buildChainRegistry()).toThrow(message);
        expect(exitSpy).not.toHaveBeenCalled();
    } finally {
        exitSpy.mockRestore();
    }
}

// Verified hardcoded locker addresses from 19-RESEARCH.md §2.1 / §2.2
const UNCX_V2_ETH = '0x59d7d55dDC58494fBbBcA29904f108EcE82AC7Fb';
const UNCX_V2_BSC = '0xC765bddB93b0D1c1A88282BA0fa6B2d00E3e0c83';
const TEAMFINANCE_V2_ETH = '0xE2fE530C047f2d85298b07D9333C05737f1435fB';
const PINKLOCK_V2_ETH = '0x71B5759d73262FBb223956913ecF4ecC51057641';
const PINKLOCK_V2_BSC = '0x407993575c91ce7643a4d4cCaCc9A98c36eE1BBE';
const DEAD_ADDRESS = '0x000000000000000000000000000000000000dEaD';
const UNCX_V3_ETH = '0xFD235968e65B0990584585763f837A5b5330e6DE';
const UNCX_V3_BSC = '0xfe88DAB083964C56429baa01F37eC2265AbF1557';
const UNCX_V3_ARB = '0x6b5360B419e0851b4b81644e0F63c1A9778f2506';
const UNCX_V3_POR2_ARB = '0xcb8B00D4018ad6031e28A44Bf74616014BFB62EC';

// ---------------------------------------------------------------------------
// Task 1: ChainConfig.antiRug field defaults + env overlay + allowlists
// ---------------------------------------------------------------------------

describe('Phase 19 plan 19-02 Task 1 — ChainConfig.antiRug field', () => {
    it('Test 1: ETH antiRug.liveExecute === false default (dry-run safety per D-LIVE-PER-CHAIN)', async () => {
        const registry = await buildRegistry();
        expect(must(registry.get('eth'), 'eth config').antiRug.liveExecute).toBe(false);
    });

    it('Test 2: ETH antiRug.lpRemovalPct === 50 default', async () => {
        const registry = await buildRegistry();
        expect(must(registry.get('eth'), 'eth config').antiRug.lpRemovalPct).toBe(50);
    });

    it('Test 3: ETH antiRug.backfillCapBlocks === 10 (Alchemy-safe); BSC/BASE/ARB === 500', async () => {
        const registry = await buildRegistry();
        expect(must(registry.get('eth'), 'eth config').antiRug.backfillCapBlocks).toBe(10);
        expect(must(registry.get('bsc'), 'bsc config').antiRug.backfillCapBlocks).toBe(500);
        expect(must(registry.get('base'), 'base config').antiRug.backfillCapBlocks).toBe(500);
        expect(must(registry.get('arb'), 'arb config').antiRug.backfillCapBlocks).toBe(500);
    });

    it('Test 4: ETH antiRug.gasMultiplier === 2.0 default', async () => {
        const registry = await buildRegistry();
        expect(must(registry.get('eth'), 'eth config').antiRug.gasMultiplier).toBe(2.0);
    });

    it('Test 5: ETH_ANTIRUG_LP_REMOVAL_PCT=75 overrides default to 75', async () => {
        vi.stubEnv('ETH_ANTIRUG_LP_REMOVAL_PCT', '75');
        const registry = await buildRegistry();
        expect(must(registry.get('eth'), 'eth config').antiRug.lpRemovalPct).toBe(75);
        // Independent per-prefix: BSC retains default
        expect(must(registry.get('bsc'), 'bsc config').antiRug.lpRemovalPct).toBe(50);
    });

    it('Test 6: ETH_ANTIRUG_LP_REMOVAL_PCT=150 (>100) → refused, naming the key', async () => {
        await expectRefused('ETH_ANTIRUG_LP_REMOVAL_PCT', '150');
    });

    it('Test 7: ETH_ANTIRUG_LP_REMOVAL_PCT=abc (NaN) → refused, naming the key', async () => {
        await expectRefused('ETH_ANTIRUG_LP_REMOVAL_PCT', 'abc');
    });

    it('Test 8: ETH_ANTIRUG_LIVE_EXECUTE=true → liveExecute=true; other values → false (strict match)', async () => {
        // Strict 'true' match → true
        vi.stubEnv('ETH_ANTIRUG_LIVE_EXECUTE', 'true');
        let registry = await buildRegistry();
        expect(must(registry.get('eth'), 'eth config').antiRug.liveExecute).toBe(true);

        // 'TRUE' → false (case-sensitive safety)
        vi.stubEnv('ETH_ANTIRUG_LIVE_EXECUTE', undefined);
        vi.stubEnv('ETH_ANTIRUG_LIVE_EXECUTE', 'TRUE');
        vi.resetModules();
        registry = await buildRegistry();
        expect(must(registry.get('eth'), 'eth config').antiRug.liveExecute).toBe(false);

        // '1' → false
        vi.stubEnv('ETH_ANTIRUG_LIVE_EXECUTE', '1');
        vi.resetModules();
        registry = await buildRegistry();
        expect(must(registry.get('eth'), 'eth config').antiRug.liveExecute).toBe(false);

        // undefined → false
        vi.stubEnv('ETH_ANTIRUG_LIVE_EXECUTE', undefined);
        vi.resetModules();
        registry = await buildRegistry();
        expect(must(registry.get('eth'), 'eth config').antiRug.liveExecute).toBe(false);
    });

    it('Test 9: ETH_ANTIRUG_CIRCUIT_BREAKER_TRIGGERS=0 (<1) → refused, naming the key', async () => {
        await expectRefused('ETH_ANTIRUG_CIRCUIT_BREAKER_TRIGGERS', '0');
    });

    it('Test 10: ETH_ANTIRUG_GAS_MULTIPLIER=0.5 (<1.0) → refused, naming the key', async () => {
        await expectRefused('ETH_ANTIRUG_GAS_MULTIPLIER', '0.5');
    });

    it('Test 11: ETH_ANTIRUG_BACKFILL_CAP_BLOCKS > 100000 → refused, naming the key', async () => {
        await expectRefused('ETH_ANTIRUG_BACKFILL_CAP_BLOCKS', '100001');
    });

    it('Test 12: ETH_ANTIRUG_MAX_BACKFILL_BLOCKS < BACKFILL_CAP_BLOCKS → refused, naming both keys', async () => {
        vi.stubEnv('ETH_ANTIRUG_BACKFILL_CAP_BLOCKS', '100');
        await expectRefused(
            'ETH_ANTIRUG_MAX_BACKFILL_BLOCKS',
            '50',
            'ETH_ANTIRUG_MAX_BACKFILL_BLOCKS (50) must be at least ETH_ANTIRUG_BACKFILL_CAP_BLOCKS (100)',
        );
    });

    // Plan 24-09 Task 3 (AUD-ANTIRUG-017, D-19, D-22): empty means the default; the new bounds.
    it('Test 12b: an empty anti-rug key means its documented default, never 0', async () => {
        vi.stubEnv('ETH_ANTIRUG_LP_REMOVAL_PCT', '');
        vi.stubEnv('ETH_ANTIRUG_CONFIRM_BLOCKS', '');
        vi.stubEnv('ETH_ANTIRUG_GAS_MULTIPLIER', ' ');
        const eth = must((await buildRegistry()).get('eth'), 'eth config');
        expect(eth.antiRug.lpRemovalPct).toBe(50);
        expect(eth.antiRug.confirmBlocks).toBe(1);
        expect(eth.antiRug.gasMultiplier).toBe(2);
    });

    it('Test 12c: GAS_MULTIPLIER above 5, LP_REMOVAL_PCT 0, CONFIRM_BLOCKS 0 and a fractional window are refused', async () => {
        await expectRefused('ETH_ANTIRUG_GAS_MULTIPLIER', '1000');
        vi.stubEnv('ETH_ANTIRUG_GAS_MULTIPLIER', undefined);
        await expectRefused('ETH_ANTIRUG_LP_REMOVAL_PCT', '0');
        vi.stubEnv('ETH_ANTIRUG_LP_REMOVAL_PCT', undefined);
        await expectRefused('ETH_ANTIRUG_CONFIRM_BLOCKS', '0');
        vi.stubEnv('ETH_ANTIRUG_CONFIRM_BLOCKS', undefined);
        await expectRefused('ETH_ANTIRUG_CIRCUIT_BREAKER_WINDOW_HOURS', '1.5');
    });

    it('Test 13: ETH allowlistV2 includes UNCX UniLockerV2 ETH + TeamFinance ETH + PinkLock V2 ETH + 0xdEaD', async () => {
        const registry = await buildRegistry();
        const eth = must(registry.get('eth'), 'eth config');
        const addresses = eth.antiRug.allowlistV2.map((e) => e.address.toLowerCase());
        expect(addresses).toContain(UNCX_V2_ETH.toLowerCase());
        expect(addresses).toContain(TEAMFINANCE_V2_ETH.toLowerCase());
        expect(addresses).toContain(PINKLOCK_V2_ETH.toLowerCase());
        expect(addresses).toContain(DEAD_ADDRESS.toLowerCase());
    });

    it('Test 14: ETH allowlistV3 includes UNCX V3 Locker ETH + TeamFinance V2+V3 unified proxy (D-V3-ALLOWLIST Task 3 resolution)', async () => {
        const registry = await buildRegistry();
        const eth = must(registry.get('eth'), 'eth config');
        const addresses = eth.antiRug.allowlistV3.map((e) => e.address.toLowerCase());
        expect(addresses).toContain(UNCX_V3_ETH.toLowerCase());
        // D-V3-ALLOWLIST Task 3 (2026-05-23): TeamFinance proxy upgraded for V3 NFT
        // support — same address as V2 allowlist; must appear in BOTH lists.
        expect(addresses).toContain(TEAMFINANCE_V2_ETH.toLowerCase());
    });

    it('Test 14b: ETH allowlistV3 does NOT include any PinkLock entry (D-V3-ALLOWLIST Task 3 OPERATOR-VERIFIED-NO-PINKLOCK-V3-eth)', async () => {
        // PinkLock V3 verified non-existent on Ethereum (2026-05-23 Etherscan
        // ABI inspection — both PinkLock contracts on ETH are ERC20-LP-only
        // with zero V3/NFT signatures). This test guards against an
        // accidental re-introduction of a PinkLock ETH entry into the V3
        // allowlist; if PinkLock ships V3 ETH support in the future, this
        // test must be updated alongside the new HARDCODED_V3_ALLOWLIST entry.
        const registry = await buildRegistry();
        const eth = must(registry.get('eth'), 'eth config');
        const addresses = eth.antiRug.allowlistV3.map((e) => e.address.toLowerCase());
        expect(addresses).not.toContain(PINKLOCK_V2_ETH.toLowerCase());
    });

    it('Test 15: BSC allowlistV2 includes UNCX V2 + PinkLock V2 BSC; allowlistV3 includes UNCX V3 BSC', async () => {
        const registry = await buildRegistry();
        const bsc = must(registry.get('bsc'), 'bsc config');
        const v2addresses = bsc.antiRug.allowlistV2.map((e) => e.address.toLowerCase());
        expect(v2addresses).toContain(UNCX_V2_BSC.toLowerCase());
        expect(v2addresses).toContain(PINKLOCK_V2_BSC.toLowerCase());
        const v3addresses = bsc.antiRug.allowlistV3.map((e) => e.address.toLowerCase());
        expect(v3addresses).toContain(UNCX_V3_BSC.toLowerCase());
    });

    it('Test 16: Arbitrum allowlistV3 includes UNCX V3 Locker Arb AND UNCX V3 Proof-of-Reserves 2 Arb (ANTIRUG-15)', async () => {
        const registry = await buildRegistry();
        const arb = must(registry.get('arb'), 'arb config');
        const addresses = arb.antiRug.allowlistV3.map((e) => e.address.toLowerCase());
        expect(addresses).toContain(UNCX_V3_ARB.toLowerCase());
        expect(addresses).toContain(UNCX_V3_POR2_ARB.toLowerCase());
    });

    it('Test 17: ETH_ANTIRUG_ALLOWLIST_EXTRA merges into BOTH allowlistV2 and allowlistV3', async () => {
        const extra1 = ethers.getAddress('0x1111111111111111111111111111111111111111');
        const extra2 = ethers.getAddress('0x2222222222222222222222222222222222222222');
        vi.stubEnv('ETH_ANTIRUG_ALLOWLIST_EXTRA', `${extra1},${extra2}`);
        const registry = await buildRegistry();
        const eth = must(registry.get('eth'), 'eth config');
        const v2 = eth.antiRug.allowlistV2.map((e) => e.address.toLowerCase());
        const v3 = eth.antiRug.allowlistV3.map((e) => e.address.toLowerCase());
        expect(v2).toContain(extra1.toLowerCase());
        expect(v2).toContain(extra2.toLowerCase());
        expect(v3).toContain(extra1.toLowerCase());
        expect(v3).toContain(extra2.toLowerCase());
        // Provenance is env-overlay for these
        const extraEntry = eth.antiRug.allowlistV2.find((e) => e.address.toLowerCase() === extra1.toLowerCase());
        expect(extraEntry?.provenance).toBe('env-overlay');
    });

    it('Test 18: All hardcoded allowlist addresses are checksummed per ethers.getAddress()', async () => {
        const registry = await buildRegistry();
        for (const chainName of ['eth', 'bsc', 'base', 'arb']) {
            const cfg = must(registry.get(chainName), `${chainName} config`);
            for (const entry of cfg.antiRug.allowlistV2) {
                // ethers.getAddress throws on invalid checksum; if address is
                // already checksummed, it returns the same string.
                expect(() => ethers.getAddress(entry.address)).not.toThrow();
                expect(ethers.getAddress(entry.address)).toBe(entry.address);
            }
            for (const entry of cfg.antiRug.allowlistV3) {
                expect(() => ethers.getAddress(entry.address)).not.toThrow();
                expect(ethers.getAddress(entry.address)).toBe(entry.address);
            }
        }
    });
});

// ---------------------------------------------------------------------------
// Task 2: src/config.ts REQUIRED_ENV_VARS + .env.example
// ---------------------------------------------------------------------------

// Tests 19 to 21 (plan 23-30, CHAR-06) read no named source file. REQUIRED_ENV_VARS is
// private to the config module and its only reader, validateEnvVars, reads only the
// `required` and `description` of required entries:
//   - Test 20 is behavior: with every <CHAIN>_ANTIRUG_* variable unset, the real config
//     module loads with no fatal exit, so no anti-rug variable is required.
//   - Tests 19 and 21 protect list contents no runtime code reads. Plan 27-15 (STRUCT-02, AC-27)
//     replaced the REQUIRED_ENV_VARS array with the zod config schema, so they find the one
//     module declaring the schema's env list (SCHEMA_ENTRIES) by a directory walk of src/
//     (test/helpers/sourceGraph.ts), and read every setting the schema parts pass to its field
//     builders (numberFields, chainNumberFields over every chain prefix, ruleFields, stringFields),
//     with its description literal. None or more than one env-list declaration fails, so a rename
//     or a second list fails loudly.

interface EnvSpecEntry {
    name: string;
    /** The description literal's text, or null when it is not a plain string literal. */
    description: string | null;
}

function literalText(node: ts.Expression | undefined): string | null {
    if (node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))) return node.text;
    return null;
}

let envSpecCache: { files: string[]; entries: EnvSpecEntry[] } | undefined;
const SCHEMA_BUILDERS = ['numberFields', 'chainNumberFields', 'ruleFields', 'stringFields'];
const SCHEMA_CHAIN_PREFIXES = ['ETH', 'BSC', 'BASE', 'ARB'];
/** Every setting of the config schema declared under src/ (its parts' field-builder literals), and the modules declaring its env list, found by symbol. */
function requiredEnvVarEntries(): { files: string[]; entries: EnvSpecEntry[] } {
    if (envSpecCache) return envSpecCache;
    const files: string[] = [];
    const entries: EnvSpecEntry[] = [];
    for (const mod of loadRepoModules(['src']).values()) {
        const visit = (node: ts.Node): void => {
            if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'SCHEMA_ENTRIES') files.push(mod.file);
            const fields = ts.isCallExpression(node) && node.arguments.length === 1 ? node.arguments[0] : undefined;
            if (
                ts.isCallExpression(node) &&
                ts.isIdentifier(node.expression) &&
                SCHEMA_BUILDERS.includes(node.expression.text) &&
                fields !== undefined &&
                ts.isObjectLiteralExpression(fields)
            ) {
                const perChain = node.expression.text === 'chainNumberFields';
                for (const p of fields.properties) {
                    if (!ts.isPropertyAssignment(p) || !ts.isIdentifier(p.name)) continue;
                    let init: ts.Expression = p.initializer;
                    // A rule key is written Object.freeze({ ... }).
                    if (ts.isCallExpression(init) && init.arguments.length === 1) init = must(init.arguments[0], 'Object.freeze argument');
                    const spec = ts.isObjectLiteralExpression(init) ? init : undefined;
                    const description = literalText(
                        spec?.properties.find(
                            (q): q is ts.PropertyAssignment => ts.isPropertyAssignment(q) && ts.isIdentifier(q.name) && q.name.text === 'description',
                        )?.initializer,
                    );
                    const suffix = p.name.text;
                    for (const name of perChain ? SCHEMA_CHAIN_PREFIXES.map((prefix) => `${prefix}_${suffix}`) : [suffix]) entries.push({ name, description });
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(mod.sf);
    }
    envSpecCache = { files, entries };
    return envSpecCache;
}

const ANTIRUG_NAME = /^[A-Z]+_ANTIRUG_/;

// The describe title still names config.ts: test-identity honours a rename of a test's own
// title only (deferred-items.md, plan 23-18), so the describe is kept.
describe('Phase 19 plan 19-02 Task 2 — config.ts + .env.example', () => {
    // 60 s: the directory walk builds compiler structures over src/; the unit default is 5 s.
    it('Test 19: REQUIRED_ENV_VARS has >= 32 entries matching /^[A-Z]+_ANTIRUG_/', { timeout: 60_000 }, () => {
        const { files, entries } = requiredEnvVarEntries();
        expect(files).toHaveLength(1);
        const antiRug = entries.filter((e) => ANTIRUG_NAME.test(e.name));
        expect(antiRug.length).toBeGreaterThanOrEqual(32);
    });

    it('Test 20: Every new ANTIRUG entry in REQUIRED_ENV_VARS has required: false', async () => {
        // Every <CHAIN>_ANTIRUG_* name the operator template documents, all unset.
        const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf-8');
        const names = [...new Set(envExample.match(/^[A-Z]+_ANTIRUG_[A-Z_]+(?==)/gm) ?? [])];
        expect(names.length).toBeGreaterThanOrEqual(32);
        for (const name of [...names, ...ANTIRUG_ENV_KEYS]) vi.stubEnv(name, undefined);

        vi.resetModules();
        const exitSpy = vi.spyOn(process, 'exit').mockImplementation((): never => {
            throw new Error('process.exit-called');
        });
        try {
            // Plan 27-17 (OD-63): the boot's settings validation (the legacy CONFIG module that loaded it is gone).
            const { validateEnvVars } = await import('../../../src/config/requiredEnv.ts');
            const { logger } = await import('../../../src/infra/logger.ts');
            await initForTest();
            // Plan 27-19 (D-08, AC-21): the validation runs where the boot calls it, no longer when its module loads.
            validateEnvVars(logger);
            const fatal = vi.mocked(logger.fatal);
            const missing = fatal.mock.calls
                .filter((call) => call[1] === 'Missing required environment variables')
                .flatMap((call) => (call[0] as { missing: string[] }).missing)
                // Each entry reads "NAME: description"; the names keep the failure message short.
                .map((entry) => must(entry.split(':')[0], 'setting name').trim());
            expect(missing).toEqual([]);
            expect(fatal).not.toHaveBeenCalled();
            expect(exitSpy).not.toHaveBeenCalled();
        } finally {
            exitSpy.mockRestore();
        }
    });

    // 60 s: see Test 19 (the walk is cached, but this test can run alone).
    it('Test 21: Every new ANTIRUG entry has a non-empty description', { timeout: 60_000 }, () => {
        const { files, entries } = requiredEnvVarEntries();
        expect(files).toHaveLength(1);
        const antiRug = entries.filter((e) => ANTIRUG_NAME.test(e.name));
        expect(antiRug.length).toBeGreaterThan(0);
        const offenders = antiRug.filter((e) => e.description === null || e.description.trim().length === 0).map((e) => e.name);
        // Names only: Vitest shortens a longer string in an array to Array(1) in the message.
        expect(offenders, 'anti-rug entries whose description is empty or not a string literal').toEqual([]);
    });

    it('Test 22: .env.example contains Phase 19 Anti-Rug section header', async () => {
        const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf-8');
        expect(envExample).toMatch(/Anti-Rug Runtime Monitoring \(Phase 19\)/);
    });

    it('Test 23: .env.example contains every <CHAIN>_ANTIRUG_* var with = and # description', async () => {
        const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf-8');
        const required = [
            'ETH_ANTIRUG_LIVE_EXECUTE',
            'ETH_ANTIRUG_LP_REMOVAL_PCT',
            'ETH_ANTIRUG_CONFIRM_BLOCKS',
            'ETH_ANTIRUG_CIRCUIT_BREAKER_TRIGGERS',
            'ETH_ANTIRUG_CIRCUIT_BREAKER_WINDOW_HOURS',
            'ETH_ANTIRUG_GAS_MULTIPLIER',
            'ETH_ANTIRUG_BACKFILL_CAP_BLOCKS',
            'ETH_ANTIRUG_MAX_BACKFILL_BLOCKS',
            'BSC_ANTIRUG_LIVE_EXECUTE',
            'BSC_ANTIRUG_LP_REMOVAL_PCT',
            'BSC_ANTIRUG_BACKFILL_CAP_BLOCKS',
            'BASE_ANTIRUG_LIVE_EXECUTE',
            'BASE_ANTIRUG_LP_REMOVAL_PCT',
            'BASE_ANTIRUG_BACKFILL_CAP_BLOCKS',
            'ARB_ANTIRUG_LIVE_EXECUTE',
            'ARB_ANTIRUG_LP_REMOVAL_PCT',
            'ARB_ANTIRUG_BACKFILL_CAP_BLOCKS',
        ];
        const missing: string[] = [];
        for (const v of required) {
            // Each var must be present in a NAME=VALUE form followed by a # comment line on the same line
            const re = new RegExp(`^${v}=[^\\s#]*\\s+#`, 'm');
            if (!re.test(envExample)) {
                missing.push(v);
            }
        }
        expect(missing).toEqual([]);
    });

    it('Test 24: .env.example ANTIRUG_LIVE_EXECUTE defaults to false AND inline comment contains "dry-run"', async () => {
        const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf-8');
        for (const chain of ['ETH', 'BSC', 'BASE', 'ARB']) {
            const re = new RegExp(`^${chain}_ANTIRUG_LIVE_EXECUTE=false\\s+#.*dry-run`, 'm');
            expect(envExample).toMatch(re);
        }
    });

    it('Test 25: .env.example ETH_ANTIRUG_BACKFILL_CAP_BLOCKS=10 (Alchemy-cited); BSC/BASE/ARB=500', async () => {
        const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf-8');
        // ETH must be 10 and cite Alchemy in the inline comment
        expect(envExample).toMatch(/^ETH_ANTIRUG_BACKFILL_CAP_BLOCKS=10\s+#.*Alchemy/m);
        // BSC/BASE/ARB must be 500
        expect(envExample).toMatch(/^BSC_ANTIRUG_BACKFILL_CAP_BLOCKS=500\s+#/m);
        expect(envExample).toMatch(/^BASE_ANTIRUG_BACKFILL_CAP_BLOCKS=500\s+#/m);
        expect(envExample).toMatch(/^ARB_ANTIRUG_BACKFILL_CAP_BLOCKS=500\s+#/m);
    });
});
