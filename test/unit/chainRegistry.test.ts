// test/unit/chainRegistry.test.ts
// Unit tests for chain registry building and validation.
// Tests ChainConfig construction from env vars and DexConfig discriminated union.
//
// Phase 28 plan 28-29 Task 1 (D-07, AUD-TESTU-015): the provider fake is removed (the registry builds no
// provider), and the env goes through vi.stubEnv, restored after each case.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { initForTest } from '../rails/initSetup.ts';
import { must } from '../helpers/must.ts';

// ---- Mock dependencies ----

vi.mock('../../src/infra/logger.ts', () => ({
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

let buildChainRegistry: (typeof import('../../src/chain/index.ts'))['buildChainRegistry'];
let getEnabledChains: (typeof import('../../src/chain/index.ts'))['getEnabledChains'];
let isDexV2: (typeof import('../../src/chain/index.ts'))['isDexV2'];
let isDexV3: (typeof import('../../src/chain/index.ts'))['isDexV3'];

// Plan 18-06 Task 1: env keys this suite sets per-test for honeypotChecker
// overlay coverage. Each case starts with them unset (vi.stubEnv; restored after each case).
const HONEYPOT_ENV_KEYS = [
    'ETH_HONEYPOT_CHECKER_ADDRESS',
    'BSC_HONEYPOT_CHECKER_ADDRESS',
    'BASE_HONEYPOT_CHECKER_ADDRESS',
    'ARB_HONEYPOT_CHECKER_ADDRESS',
    'ETH_MAX_BUY_TAX_BPS',
    'ETH_MAX_SELL_TAX_BPS',
    'BSC_MAX_BUY_TAX_BPS',
    'BSC_MAX_SELL_TAX_BPS',
    'BASE_MAX_BUY_TAX_BPS',
    'BASE_MAX_SELL_TAX_BPS',
    'ARB_MAX_BUY_TAX_BPS',
    'ARB_MAX_SELL_TAX_BPS',
] as const;

beforeEach(async () => {
    // Set required env vars for enabled chains
    vi.stubEnv('ENABLED_CHAINS', 'eth');
    vi.stubEnv('ETH_RPC_URL', 'https://eth-rpc.example.com');
    vi.stubEnv('FLASHBOTS_AUTH_KEY', 'test-flashbots-key');
    vi.stubEnv('PRIVATE_KEY', '0x' + '1'.repeat(64));

    // Unset plan 18-06 honeypot overlay env vars so per-test setup is explicit.
    for (const key of HONEYPOT_ENV_KEYS) {
        vi.stubEnv(key, undefined);
    }

    // Reset module cache so each test re-reads process.env fresh.
    vi.resetModules();

    const mod = await import('../../src/chain/index.ts');
    await initForTest();
    buildChainRegistry = mod.buildChainRegistry;
    getEnabledChains = mod.getEnabledChains;
    isDexV2 = mod.isDexV2;
    isDexV3 = mod.isDexV3;
});

afterEach(() => {
    vi.unstubAllEnvs();
});

describe('buildChainRegistry', () => {
    it('returns array of ChainConfig objects for configured chains', () => {
        const registry = buildChainRegistry();
        expect(registry.size).toBeGreaterThan(0);
        const ethConfig = registry.get('eth');
        expect(ethConfig).toBeDefined();
        expect(must(ethConfig, 'eth config').chainId).toBe(1);
        expect(must(ethConfig, 'eth config').name).toBe('eth');
        expect(must(ethConfig, 'eth config').enabled).toBe(true);
    });

    it('ChainConfig has required fields: chainId, name, dexes, mevStrategy', () => {
        const registry = buildChainRegistry();
        const ethConfig = must(registry.get('eth'), 'eth config');
        expect(ethConfig.chainId).toBe(1);
        expect(ethConfig.name).toBe('eth');
        expect(ethConfig.dexes.length).toBeGreaterThan(0);
        expect(ethConfig.mevStrategy).toBe('flashbots');
        expect(ethConfig.nativeCurrency).toBe('ETH');
        expect(ethConfig.wethAddress).toBeDefined();
        expect(ethConfig.httpRpcUrl).toBe('https://eth-rpc.example.com');
    });

    it('includes all 4 chain templates in registry', () => {
        const registry = buildChainRegistry();
        expect(registry.has('eth')).toBe(true);
        expect(registry.has('bsc')).toBe(true);
        expect(registry.has('base')).toBe(true);
        expect(registry.has('arb')).toBe(true);
    });

    it('getEnabledChains returns only enabled chains', () => {
        const registry = buildChainRegistry();
        const enabled = getEnabledChains(registry);
        expect(enabled.every((c) => c.enabled)).toBe(true);
        expect(enabled.length).toBe(1); // Only 'eth' enabled
        expect(must(enabled[0], 'first enabled chain').name).toBe('eth');
    });
});

describe('DexConfig discriminated union', () => {
    it('v2 configs have dexType="v2" and routerAddress', () => {
        const registry = buildChainRegistry();
        const ethConfig = must(registry.get('eth'), 'eth config');
        const v2Dex = must(
            ethConfig.dexes.find((d) => d.dexType === 'v2'),
            'eth v2 dex',
        );
        expect(isDexV2(v2Dex)).toBe(true);
        if (isDexV2(v2Dex)) {
            expect(v2Dex.routerAddress).toBeDefined();
            expect(typeof v2Dex.routerAddress).toBe('string');
        }
    });

    it('v3 configs have dexType="v3" and swapRouterAddress', () => {
        const registry = buildChainRegistry();
        const ethConfig = must(registry.get('eth'), 'eth config');
        const v3Dex = must(
            ethConfig.dexes.find((d) => d.dexType === 'v3'),
            'eth v3 dex',
        );
        expect(isDexV3(v3Dex)).toBe(true);
        if (isDexV3(v3Dex)) {
            expect(v3Dex.swapRouterAddress).toBeDefined();
            expect(v3Dex.quoterAddress).toBeDefined();
        }
    });

    it('isDexV2 and isDexV3 type guards work correctly', () => {
        const registry = buildChainRegistry();
        const ethConfig = must(registry.get('eth'), 'eth config');
        for (const dex of ethConfig.dexes) {
            if (dex.dexType === 'v2') {
                expect(isDexV2(dex)).toBe(true);
                expect(isDexV3(dex)).toBe(false);
            } else {
                expect(isDexV3(dex)).toBe(true);
                expect(isDexV2(dex)).toBe(false);
            }
        }
    });
});

// ---------------------------------------------------------------------------
// Plan 18-06 Task 1: HoneypotChecker field + per-chain env overlay
// ---------------------------------------------------------------------------

describe('ChainConfig.honeypotChecker (plan 18-06)', () => {
    it('Test 1: with no env vars, deployedAddress resolves to template default per chain', () => {
        // Plan 18-07 (HONEY-03) iter-2 Blocker #3 committed the canonical ETH
        // HoneypotChecker literal `0x8243dBeA5caD296B9e72a6ed557D7E0fEBee13eD`
        // as the ETH template default (CHAIN_TEMPLATES.eth.defaultHoneypotCheckerAddress).
        // BSC / Base / Arb remain null until plan 18-08 deploys them.
        // Plan 18-10 D-18-09-01 fix-along: assert per-chain expected defaults
        // rather than the iter-1 "null for every chain" invariant.
        const ETH_LITERAL = '0x8243dBeA5caD296B9e72a6ed557D7E0fEBee13eD';
        const registry = buildChainRegistry();
        expect(must(registry.get('eth'), 'eth config').honeypotChecker).toBeDefined();
        expect(must(registry.get('eth'), 'eth config').honeypotChecker.deployedAddress).toBe(ETH_LITERAL);
        for (const chainName of ['bsc', 'base', 'arb']) {
            const cfg = must(registry.get(chainName), `${chainName} config`);
            expect(cfg.honeypotChecker).toBeDefined();
            expect(cfg.honeypotChecker.deployedAddress).toBeNull();
        }
    });

    it('Test 2: ETH_HONEYPOT_CHECKER_ADDRESS overrides ETH chain deployedAddress', async () => {
        vi.stubEnv('ETH_HONEYPOT_CHECKER_ADDRESS', '0x1234567890123456789012345678901234567890');
        vi.resetModules();
        const mod = await import('../../src/chain/index.ts');
        await initForTest();
        const registry = mod.buildChainRegistry();
        expect(must(registry.get('eth'), 'eth config').honeypotChecker.deployedAddress).toBe('0x1234567890123456789012345678901234567890');
        // Other chains remain null (per-prefix isolation).
        expect(must(registry.get('bsc'), 'bsc config').honeypotChecker.deployedAddress).toBeNull();
        expect(must(registry.get('base'), 'base config').honeypotChecker.deployedAddress).toBeNull();
        expect(must(registry.get('arb'), 'arb config').honeypotChecker.deployedAddress).toBeNull();
    });

    it('Test 3: maxBuyTaxBps defaults to 1000 (per D-TAX-THRESHOLDS) when env unset', () => {
        const registry = buildChainRegistry();
        for (const chainName of ['eth', 'bsc', 'base', 'arb']) {
            const cfg = must(registry.get(chainName), `${chainName} config`);
            expect(cfg.honeypotChecker.maxBuyTaxBps).toBe(1000);
            expect(cfg.honeypotChecker.maxSellTaxBps).toBe(1000);
        }
    });

    it('Test 4: ETH_MAX_BUY_TAX_BPS=500 overrides ETH maxBuyTaxBps', async () => {
        vi.stubEnv('ETH_MAX_BUY_TAX_BPS', '500');
        vi.stubEnv('ETH_MAX_SELL_TAX_BPS', '750');
        vi.resetModules();
        const mod = await import('../../src/chain/index.ts');
        await initForTest();
        const registry = mod.buildChainRegistry();
        expect(must(registry.get('eth'), 'eth config').honeypotChecker.maxBuyTaxBps).toBe(500);
        expect(must(registry.get('eth'), 'eth config').honeypotChecker.maxSellTaxBps).toBe(750);
        // BSC remains default — independent per-prefix overlay.
        expect(must(registry.get('bsc'), 'bsc config').honeypotChecker.maxBuyTaxBps).toBe(1000);
        expect(must(registry.get('bsc'), 'bsc config').honeypotChecker.maxSellTaxBps).toBe(1000);
    });

    it('Test 5: method defaults to "on-chain-contract" for every chain', () => {
        const registry = buildChainRegistry();
        for (const chainName of ['eth', 'bsc', 'base', 'arb']) {
            const cfg = must(registry.get(chainName), `${chainName} config`);
            expect(cfg.honeypotChecker.method).toBe('on-chain-contract');
        }
    });

    // Phase 24 plan 24-09 Task 1 (AUD-DB-001, OD-25, D-19, D-20): the tax thresholds are read through
    // the one strict parser; a refused value throws EnvNumberError naming the key and its range (the
    // start's escalation reports it), where the old check logged FATAL and called process.exit(1).
    // Each old pin (process.exit called with 1) maps to: the build throws EnvNumberError naming the
    // key and "expected integer from 0 to 10000", and process.exit is never called.
    async function refusesTax(key: string, value: string): Promise<void> {
        vi.stubEnv(key, value);
        vi.resetModules();
        const mod = await import('../../src/chain/index.ts');
        await initForTest();
        const exitSpy = vi.spyOn(process, 'exit').mockImplementation((): never => {
            throw new Error('process.exit-called');
        });
        try {
            expect(() => mod.buildChainRegistry()).toThrow(`${key} (set to ${value}) is not valid: expected integer from 0 to 10000 (bps)`);
            expect(exitSpy).not.toHaveBeenCalled();
        } finally {
            exitSpy.mockRestore();
        }
    }

    it('Test 6: out-of-range tax threshold env refuses the build (EnvNumberError, no process.exit)', async () => {
        await refusesTax('ETH_MAX_BUY_TAX_BPS', '12345'); // > 10000 — invalid bps
    });

    it('Test 7: negative tax threshold env refuses the build (EnvNumberError, no process.exit)', async () => {
        await refusesTax('ETH_MAX_SELL_TAX_BPS', '-50');
    });

    it('Test 8: NaN tax threshold env refuses the build (EnvNumberError, no process.exit)', async () => {
        await refusesTax('ETH_MAX_BUY_TAX_BPS', 'not-a-number');
    });

    it('Test 8b: a fractional or suffixed tax threshold is refused, never read as its integer prefix', async () => {
        await refusesTax('ETH_MAX_BUY_TAX_BPS', '10.5');
    });
});
