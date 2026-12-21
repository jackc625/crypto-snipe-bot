// test/unit/mevStrategies/inclusionReconciliationConfig.test.ts
// Phase 21.1 Plan 21.1-01 / Task 2 — Wave-0 Nyquist RED stub file (config half).
//
// Failing-test contract (RED before GREEN; Phase 20-00 wave-0-stub pattern) for
// the FIVE new MEV env vars that the inclusion-reconciliation fix introduces
// (STOP-THE-LINE-02 / D-ENV-EXAMPLE [USER-BINDING]). One `it.skip` per var,
// asserting the var CONTROLS BEHAVIOR (not merely that it is present) — mirroring
// the env-var-controls-behavior idiom in test/unit/configEnvVar.test.ts.
//
// Every test is `it.skip` (skipped, NOT failing-red) so the Wave-0 commit keeps
// `npx vitest run --project unit` green-with-skips. Bodies are placeholders until
// the GREEN wave (plan 21.1-04 — the shared reconciliation helper + config) wires
// each var. D-04's no-hollow-fill rule applies to ENABLED tests, not skipped
// scaffolds.
//
// New vars (RESEARCH §Q7 recommended defaults; global / non-chain-prefixed,
// matching MID_RUN_CHECK_INTERVAL_SEC / STALE_WARN_SEC, NOT the per-chain ETH_*
// anti-rug pattern):
//   MEV_CONFIRM_WINDOW_MS     (default 45000) — bounded confirm-window to poll
//                              receipt+nonce before declaring not-landed.
//   MEV_CONFIRM_POLL_MS       (default 4000)  — poll interval within the window.
//   (plan 24-12, AUD-TX-010: the shared tip-cap key once listed here was read nowhere
//    and is deleted; each leg reads its own ceiling, MEV_BUY_ / MEV_SELL_MAX_PRIORITY_FEE_GWEI.)
//   (plan 24-12 Task 6, AUD-TX-016: the global MEV_PRIORITY_FEE_STEP_GWEI once listed here is
//    deleted; the tip floor and step are per chain, <PREFIX>_PRIORITY_FEE_FLOOR_GWEI and
//    <PREFIX>_PRIORITY_FEE_STEP_GWEI, read by the chain registry and passed as chain.gas.)
//   MEV_RESERVE_SELL_GAS      (default true)  — when true, a buy's affordability bound
//                              reserves the eventual sell (sells reserve nothing).
//
// Cited analog: test/unit/configEnvVar.test.ts — the logger mock, the REQUIRED_ENV fixture, setEnv/cleanup, and the
// `await import('../../src/config')` re-import idiom under vi.resetModules().

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { initForTest } from '../../rails/initSetup.ts';

// Mock logger to prevent real logging and capture process.exit fatal paths.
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
        error: vi.fn(),
        fatal: vi.fn(),
    },
}));

// Required env vars so validateEnvVars does not exit during config import.
const REQUIRED_ENV: Record<string, string> = {
    PRIVATE_KEY: '0x' + '1'.repeat(64),
    ALCHEMY_URL: 'https://eth-rpc.example.com',
    TELEGRAM_BOT_TOKEN: 'test-bot-token',
    TELEGRAM_CHAT_ID: 'test-chat-id',
    TELEGRAM_API_ID: '12345',
    TELEGRAM_API_HASH: 'test-api-hash',
    TELEGRAM_SESSION: 'test-session-string',
    DASHBOARD_API_KEY: 'test-dashboard-key',
};

const envKeysToClean: string[] = [];

function setEnv(key: string, value: string): void {
    process.env[key] = value;
    envKeysToClean.push(key);
}

const mockExit = vi.spyOn(process, 'exit').mockImplementation((() => {
    throw new Error('process.exit called');
}) as never);

beforeEach(() => {
    vi.resetModules();
    for (const [key, value] of Object.entries(REQUIRED_ENV)) {
        setEnv(key, value);
    }
    mockExit.mockClear();
    mockExit.mockImplementation((() => {
        throw new Error('process.exit called');
    }) as never);
});

afterEach(() => {
    for (const key of envKeysToClean) {
        delete process.env[key];
    }
    envKeysToClean.length = 0;
});

// Reference the harness so tsc/lint stay clean while every test is skipped.
void setEnv;
void mockExit;

// A representative per-chain sell gas limit (ETH template: ctx.chain.gas.maxGasLimit).
const SELL_GAS_LIMIT = 300_000n;

// Lazily import config (proves it loads with the var registered, no validateEnvVars
// exit) THEN the helper's env reader, and return the parsed ReconcileConfig. Mirrors
// configEnvVar.test.ts's `await import('../../src/config')` idiom under
// vi.resetModules(). buildReconcileConfig is the single point env vars are parsed
// into the helper config, so asserting its output proves the var CONTROLS behavior
// (D-04 observable effect), not mere presence.
//
// `leg` selects which priority-fee ceiling feeds maxPriorityFeeCeilingWei:
//   'buy'                   → MEV_BUY_MAX_PRIORITY_FEE_GWEI  (default 25)
//   'sell' / 'antirug-sell' → MEV_SELL_MAX_PRIORITY_FEE_GWEI (default 25)
// The default (no leg) is 'buy' (plan 24-12, AUD-TX-010: the strategies pass each send's leg).
async function loadReconcileConfig(leg?: 'buy' | 'sell' | 'antirug-sell') {
    // Plan 27-17 (OD-63): the boot's settings validation (the legacy CONFIG module is gone).
    const { validateEnvVars } = await import('../../../src/config/requiredEnv.ts');
    await initForTest();
    expect(validateEnvVars).toBeDefined(); // config imported cleanly (var registered, no exit)
    expect(mockExit).not.toHaveBeenCalled();
    const { buildReconcileConfig } = await import('../../../src/submission/mev/reconciliation.ts');
    await initForTest();
    const { STRATEGY_CHAIN } = await import('../../helpers/strategyChain.ts');
    return buildReconcileConfig(process.env, SELL_GAS_LIMIT, 3, leg, STRATEGY_CHAIN.eth);
}

// =============================================================================
// Each test asserts the var CONTROLS BEHAVIOR (RESEARCH §Q7 / Wave-0 gap 2):
// the parsed value flows into the ReconcileConfig the shared helper consumes —
// override vs default. GREEN form landed by plan 21.1-02 (config plumbing).
// =============================================================================

describe('MEV_CONFIRM_WINDOW_MS env var', () => {
    it('controls the confirm-window the reconciliation polls before declaring not-landed (override)', async () => {
        setEnv('MEV_CONFIRM_WINDOW_MS', '12345');
        const cfg = await loadReconcileConfig();
        expect(cfg.confirmWindowMs).toBe(12345);
    });

    it('defaults to 45000 when MEV_CONFIRM_WINDOW_MS is unset', async () => {
        delete process.env.MEV_CONFIRM_WINDOW_MS;
        const cfg = await loadReconcileConfig();
        expect(cfg.confirmWindowMs).toBe(45000);
    });
});

describe('MEV_CONFIRM_POLL_MS env var', () => {
    it('controls the poll interval within the confirm-window (override)', async () => {
        setEnv('MEV_CONFIRM_POLL_MS', '2500');
        const cfg = await loadReconcileConfig();
        expect(cfg.pollMs).toBe(2500);
    });

    it('defaults to 4000 when MEV_CONFIRM_POLL_MS is unset', async () => {
        delete process.env.MEV_CONFIRM_POLL_MS;
        const cfg = await loadReconcileConfig();
        expect(cfg.pollMs).toBe(4000);
    });
});

describe('Buy-leg priority-fee ceiling (default leg)', () => {
    // 21.3 D-PRIVATE-INCLUSION-HARDEN mech 3: the buy leg now reads its own
    // independent ceiling MEV_BUY_MAX_PRIORITY_FEE_GWEI (default 25). Detailed buy-ceiling cases live
    // in the dedicated MEV_BUY_MAX_PRIORITY_FEE_GWEI describe below; these two keep
    // the original "controls the parsed wei ceiling" contract on the default leg.
    it('controls the hard ceiling (wei) on escalated maxPriorityFeePerGas (override via MEV_BUY_MAX_PRIORITY_FEE_GWEI)', async () => {
        const { parseUnits } = await import('ethers');
        setEnv('MEV_BUY_MAX_PRIORITY_FEE_GWEI', '9');
        const cfg = await loadReconcileConfig();
        // The parsed gwei ceiling becomes the load-bearing wei cap the fee escalation clamps to.
        expect(cfg.maxPriorityFeeCeilingWei).toBe(parseUnits('9', 'gwei'));
    });

    it('defaults to 25 gwei when MEV_BUY_MAX_PRIORITY_FEE_GWEI is unset (the 21.3 raised default)', async () => {
        const { parseUnits } = await import('ethers');
        delete process.env.MEV_BUY_MAX_PRIORITY_FEE_GWEI;
        const cfg = await loadReconcileConfig();
        expect(cfg.maxPriorityFeeCeilingWei).toBe(parseUnits('25', 'gwei'));
    });
});

// Plan 24-12 Task 6 (AUD-TX-016, OD-55, D-17): the old global step key is deleted; the per-retry
// step and the first attempt's tip are per chain. Old -> new: "MEV_PRIORITY_FEE_STEP_GWEI=2 sets the
// step" -> "ETH_PRIORITY_FEE_STEP_GWEI=2 sets ETH's step (and FLOOR its first tip), through the chain
// registry into chain.gas, which buildReconcileConfig carries"; "defaults to 1 gwei" -> "ETH defaults
// to 1 / 1 gwei, BSC 0.1, Base and Arbitrum 0.01".
describe('<PREFIX>_PRIORITY_FEE_STEP_GWEI / <PREFIX>_PRIORITY_FEE_FLOOR_GWEI (per chain)', () => {
    it("controls the chain's per-retry step and first-attempt tip (wei) (override), carried from chain.gas into the config", async () => {
        const { parseUnits } = await import('ethers');
        setEnv('ETH_PRIORITY_FEE_STEP_GWEI', '2');
        setEnv('ETH_PRIORITY_FEE_FLOOR_GWEI', '0.5');
        const { readChainGweiWei } = await import('../../../src/config/envNumber.ts');
        const stepWei = readChainGweiWei('ETH', 'PRIORITY_FEE_STEP_GWEI');
        const floorWei = readChainGweiWei('ETH', 'PRIORITY_FEE_FLOOR_GWEI');
        expect(stepWei).toBe(parseUnits('2', 'gwei'));
        expect(floorWei).toBe(parseUnits('0.5', 'gwei'));
        const { STRATEGY_CHAIN } = await import('../../helpers/strategyChain.ts');
        const { buildReconcileConfig } = await import('../../../src/submission/mev/reconciliation.ts');
        await initForTest();
        const chain = { ...STRATEGY_CHAIN.eth, gas: { ...STRATEGY_CHAIN.eth.gas, priorityFeeStepWei: stepWei, priorityFeeFloorWei: floorWei } };
        const cfg = buildReconcileConfig(process.env, SELL_GAS_LIMIT, 3, 'buy', chain);
        expect(cfg.priorityFeeStepWei).toBe(parseUnits('2', 'gwei'));
        expect(cfg.priorityFeeFloorWei).toBe(parseUnits('0.5', 'gwei'));
        expect(cfg.priorityFeeStepKey).toBe('ETH_PRIORITY_FEE_STEP_GWEI');
    });

    it('defaults per chain when unset: ETH 1 / 1 gwei, BSC 0.1, Base and Arbitrum 0.01', async () => {
        const { parseUnits } = await import('ethers');
        for (const p of ['ETH', 'BSC', 'BASE', 'ARB']) {
            delete process.env[`${p}_PRIORITY_FEE_STEP_GWEI`];
            delete process.env[`${p}_PRIORITY_FEE_FLOOR_GWEI`];
        }
        const { readChainGweiWei } = await import('../../../src/config/envNumber.ts');
        const want: Record<'ETH' | 'BSC' | 'BASE' | 'ARB', string> = { ETH: '1', BSC: '0.1', BASE: '0.01', ARB: '0.01' };
        for (const [p, gwei] of Object.entries(want) as Array<['ETH' | 'BSC' | 'BASE' | 'ARB', string]>) {
            expect(readChainGweiWei(p, 'PRIORITY_FEE_STEP_GWEI')).toBe(parseUnits(gwei, 'gwei'));
            expect(readChainGweiWei(p, 'PRIORITY_FEE_FLOOR_GWEI')).toBe(parseUnits(gwei, 'gwei'));
        }
        const cfg = await loadReconcileConfig();
        expect(cfg.priorityFeeStepWei).toBe(parseUnits('1', 'gwei'));
        expect(cfg.priorityFeeFloorWei).toBe(parseUnits('1', 'gwei'));
    });

    it("refuses (throws) a chain with no tip schedule: never another chain's numbers", async () => {
        const { STRATEGY_CHAIN } = await import('../../helpers/strategyChain.ts');
        const { buildReconcileConfig } = await import('../../../src/submission/mev/reconciliation.ts');
        await initForTest();
        const { priorityFeeStepWei: _s, priorityFeeFloorWei: _f, ...gas } = STRATEGY_CHAIN.base.gas;
        void _s;
        void _f;
        expect(() => buildReconcileConfig(process.env, SELL_GAS_LIMIT, 3, 'buy', { name: 'base', gas } as never)).toThrow(/no tip schedule for chain base/);
    });
});

describe('MEV_RESERVE_SELL_GAS env var', () => {
    it('toggles the affordability sell-gas reserve OFF when set to "false"', async () => {
        setEnv('MEV_RESERVE_SELL_GAS', 'false');
        const cfg = await loadReconcileConfig();
        expect(cfg.reserveSellGas).toBe(false);
    });

    it('defaults to true (reserve ON) when MEV_RESERVE_SELL_GAS is unset', async () => {
        delete process.env.MEV_RESERVE_SELL_GAS;
        const cfg = await loadReconcileConfig();
        expect(cfg.reserveSellGas).toBe(true);
    });
});

// =============================================================================
// Phase 21.2 Plan 04 / Finding A — independent SELL-leg priority-fee ceiling
// (MEV_SELL_MAX_PRIORITY_FEE_GWEI, default 25) decoupled from the BUY ceiling
// (MEV_BUY_MAX_PRIORITY_FEE_GWEI), and the reserve retargeted to the
// GUARANTEED public-exit gas (normal-priced) instead of the private CEILING
// priority fee. CRITICAL invariant (Pitfall 5): the higher sell ceiling raises
// the ceiling INPUT only — computeAffordablePriorityFee's affordability bound
// STILL clamps the final bid (try harder privately, NEVER overspend).
//
// These hermetic env pins (buy=5 / sell=25) keep the
// assertions independent of the operator's real .env (mirrors the pre-wave
// hardening in inclusionReconciliation.test.ts / gasMultiplier.test.ts).
// =============================================================================

describe('MEV_SELL_MAX_PRIORITY_FEE_GWEI env var (Finding A — independent sell ceiling)', () => {
    it('Test 1 — sell leg uses the SELL ceiling (25 gwei) when MEV_SELL_MAX_PRIORITY_FEE_GWEI=25', async () => {
        const { parseUnits } = await import('ethers');
        setEnv('MEV_SELL_MAX_PRIORITY_FEE_GWEI', '25');
        setEnv('MEV_BUY_MAX_PRIORITY_FEE_GWEI', '5'); // pin the buy ceiling for hermeticity (was the deleted shared key, which pinned nothing)
        const cfg = await loadReconcileConfig('sell');
        // The sell leg reads its OWN ceiling, NOT the 5-gwei buy ceiling (the Finding A trap).
        expect(cfg.maxPriorityFeeCeilingWei).toBe(parseUnits('25', 'gwei'));
        expect(cfg.maxPriorityFeeCeilingWei).not.toBe(parseUnits('5', 'gwei'));
    });

    it('Test 5 — sell ceiling defaults to 25 gwei when MEV_SELL_MAX_PRIORITY_FEE_GWEI is unset', async () => {
        const { parseUnits } = await import('ethers');
        delete process.env.MEV_SELL_MAX_PRIORITY_FEE_GWEI;
        const cfg = await loadReconcileConfig('sell');
        expect(cfg.maxPriorityFeeCeilingWei).toBe(parseUnits('25', 'gwei'));
    });

    it('respects an operator override of the sell ceiling (e.g. 40 gwei)', async () => {
        const { parseUnits } = await import('ethers');
        setEnv('MEV_SELL_MAX_PRIORITY_FEE_GWEI', '40');
        const cfg = await loadReconcileConfig('sell');
        expect(cfg.maxPriorityFeeCeilingWei).toBe(parseUnits('40', 'gwei'));
    });
});

// =============================================================================
// Phase 21.3 Plan 01 / D-PRIVATE-INCLUSION-HARDEN mech 3 — the BUY leg now reads
// its OWN independent ceiling MEV_BUY_MAX_PRIORITY_FEE_GWEI (default 25), decoupled
// from the sell ceiling. CRITICAL invariant (Pitfall 5 / CR-01): the
// higher buy ceiling raises the ceiling INPUT only — computeAffordablePriorityFee's
// affordability bound STILL clamps the final bid (try harder, never overspend).
// =============================================================================

describe('the leg rules (plan 24-12, AUD-TX-010, OD-55, D-17)', () => {
    it('both sell legs read the sell ceiling and reserve no further sell; a buy reads the buy ceiling and reserves its exit', async () => {
        const { parseUnits } = await import('ethers');
        setEnv('MEV_BUY_MAX_PRIORITY_FEE_GWEI', '30');
        setEnv('MEV_SELL_MAX_PRIORITY_FEE_GWEI', '7');
        const buy = await loadReconcileConfig('buy');
        const sell = await loadReconcileConfig('sell');
        const antiRug = await loadReconcileConfig('antirug-sell');
        expect([buy.maxPriorityFeeCeilingWei, buy.reserveSellGas]).toEqual([parseUnits('30', 'gwei'), true]);
        expect([sell.maxPriorityFeeCeilingWei, sell.reserveSellGas]).toEqual([parseUnits('7', 'gwei'), false]);
        expect([antiRug.maxPriorityFeeCeilingWei, antiRug.reserveSellGas]).toEqual([parseUnits('7', 'gwei'), false]);
        // The exit reserve's tip is the sell ceiling on every leg (AUD-TX-021).
        expect([buy.sellPriorityReserveWei, sell.sellPriorityReserveWei, antiRug.sellPriorityReserveWei]).toEqual([
            parseUnits('7', 'gwei'),
            parseUnits('7', 'gwei'),
            parseUnits('7', 'gwei'),
        ]);
    });
});

describe('MEV_BUY_MAX_PRIORITY_FEE_GWEI env var (21.3 — independent higher buy ceiling)', () => {
    it('(a) buy ceiling defaults to 25 gwei when MEV_BUY_MAX_PRIORITY_FEE_GWEI is unset', async () => {
        const { parseUnits } = await import('ethers');
        delete process.env.MEV_BUY_MAX_PRIORITY_FEE_GWEI;
        setEnv('MEV_SELL_MAX_PRIORITY_FEE_GWEI', '5'); // the sell ceiling pinned to 5 — must NOT be the buy ceiling
        const cfg = await loadReconcileConfig('buy');
        expect(cfg.maxPriorityFeeCeilingWei).toBe(parseUnits('25', 'gwei'));
        // The new default is the INDEPENDENT 25, NOT the legacy 5-gwei cap (the 21.3 trap).
        expect(cfg.maxPriorityFeeCeilingWei).not.toBe(parseUnits('5', 'gwei'));
    });

    it('(b) respects an operator override of the buy ceiling (MEV_BUY_MAX_PRIORITY_FEE_GWEI=40)', async () => {
        const { parseUnits } = await import('ethers');
        setEnv('MEV_BUY_MAX_PRIORITY_FEE_GWEI', '40');
        const cfg = await loadReconcileConfig('buy');
        expect(cfg.maxPriorityFeeCeilingWei).toBe(parseUnits('40', 'gwei'));
    });

    // Plan 24-23 Task 4 (AUD-DB-033, WR-34): old -> new. "a malformed/negative value falls back to 25"
    // -> "a malformed/negative value is refused, naming the key" (the one strict parser; the boot and
    // the preflight's settings stage refuse it before any send).
    // Phase 27 plan 27-17 (AC-29, OD-63): the boot's schema validation now refuses a malformed value
    // when the config module loads, so the modules load first (valid env) and the reader is then
    // called on the malformed value: its own refusal, unchanged.
    it('(c) a malformed/negative MEV_BUY_MAX_PRIORITY_FEE_GWEI is refused, naming the key (never a silent 25)', async () => {
        await loadReconcileConfig('buy');
        const { buildReconcileConfig } = await import('../../../src/submission/mev/reconciliation.ts');
        await initForTest();
        const { STRATEGY_CHAIN } = await import('../../helpers/strategyChain.ts');
        const build = () => buildReconcileConfig(process.env, SELL_GAS_LIMIT, 3, 'buy', STRATEGY_CHAIN.eth);
        setEnv('MEV_BUY_MAX_PRIORITY_FEE_GWEI', '-7');
        expect(build).toThrow(/MEV_BUY_MAX_PRIORITY_FEE_GWEI \(set to -7\) is not valid/);

        setEnv('MEV_BUY_MAX_PRIORITY_FEE_GWEI', 'not-a-number');
        expect(build).toThrow(/MEV_BUY_MAX_PRIORITY_FEE_GWEI \(set to not-a-number\) is not valid/);
    });

    it('the default leg (no leg arg) is the BUY leg — the 3 existing strategy callers read the 25-gwei buy ceiling', async () => {
        const { parseUnits } = await import('ethers');
        delete process.env.MEV_BUY_MAX_PRIORITY_FEE_GWEI; // default 25
        setEnv('MEV_SELL_MAX_PRIORITY_FEE_GWEI', '25');
        const cfg = await loadReconcileConfig(); // no leg → 'buy'
        expect(cfg.maxPriorityFeeCeilingWei).toBe(parseUnits('25', 'gwei'));
    });

    it('the buy ceiling is INDEPENDENT of the sell ceiling', async () => {
        const { parseUnits } = await import('ethers');
        setEnv('MEV_BUY_MAX_PRIORITY_FEE_GWEI', '30');
        setEnv('MEV_SELL_MAX_PRIORITY_FEE_GWEI', '25'); // sell ceiling — must NOT leak either
        const cfg = await loadReconcileConfig('buy');
        expect(cfg.maxPriorityFeeCeilingWei).toBe(parseUnits('30', 'gwei'));
        expect(cfg.maxPriorityFeeCeilingWei).not.toBe(parseUnits('5', 'gwei'));
        expect(cfg.maxPriorityFeeCeilingWei).not.toBe(parseUnits('25', 'gwei'));
    });
});

describe('(d) the affordability clamp STILL binds on a thin wallet (the buy raise is INPUT-only — CR-01 not regressed)', () => {
    it('submitted fee = the affordability bound, NOT the raised 25-gwei buy ceiling', async () => {
        const { parseUnits } = await import('ethers');
        const { computeAffordablePriorityFee } = await import('../../../src/submission/mev/reconciliation.ts');
        await initForTest();

        // Buy ceiling = 25 gwei (the new raised default). Desired fee absurdly high.
        const buyCeilingWei = parseUnits('25', 'gwei');
        const baseFeeWei = parseUnits('2', 'gwei');
        const buyGasLimit = 200_000n;
        const sellGasLimit = 300_000n;
        const snipeValueWei = 0n;

        // Construct a THIN wallet whose affordability bound is EXACTLY 6 gwei so the
        // clamp (min(ceiling, bound)) must return 6 gwei, NOT the raised 25 ceiling.
        // Reserve = the exit: sellGasLimit × (baseFee×buffer + the sell tip ceiling) — plan 24-12
        // (AUD-TX-021, OD-55, D-17) counts the sell's priority fee (was base fee×buffer only).
        const SELL_GAS_BASEFEE_BUFFER = 150n; // 1.5x, fractional-bigint /100n
        const SELL_TIP_WEI = parseUnits('25', 'gwei');
        const bufferedSellBaseFee = (baseFeeWei * SELL_GAS_BASEFEE_BUFFER) / 100n;
        const reservedSellGas = sellGasLimit * (bufferedSellBaseFee + SELL_TIP_WEI);
        const wantBoundWei = parseUnits('6', 'gwei');
        const headroom = wantBoundWei * buyGasLimit;
        const walletBalanceWei = headroom + snipeValueWei + reservedSellGas + buyGasLimit * baseFeeWei;

        const result = computeAffordablePriorityFee({
            desiredPriorityFeeWei: parseUnits('250', 'gwei'), // 10x the 25-gwei ceiling
            ceilingWei: buyCeilingWei,
            walletBalanceWei,
            snipeValueWei,
            baseFeeWei,
            buyGasLimit,
            sellGasLimit,
            reserveSellGas: true,
            sellPriorityReserveWei: SELL_TIP_WEI,
            l1ExitFeeWei: 0n,
        });

        expect(result.affordable).toBe(true);
        // The affordability bound — NOT the raised 25-gwei buy ceiling — wins.
        expect(result.affordabilityBoundWei).toBe(wantBoundWei);
        expect(result.priorityFeeWei).toBe(wantBoundWei);
        // Hard proof of "never overspend": the submitted fee is below the raised ceiling.
        expect(result.priorityFeeWei < buyCeilingWei).toBe(true);
        expect(result.priorityFeeWei).not.toBe(buyCeilingWei);
    });
});

describe('Test 3 — affordability bound STILL binds at a 10x market rate (try harder, never overspend)', () => {
    it('clamps a 25-gwei sell ceiling down to the affordable 8-gwei bound', async () => {
        const { parseUnits, parseEther } = await import('ethers');
        const { computeAffordablePriorityFee } = await import('../../../src/submission/mev/reconciliation.ts');
        await initForTest();

        // Sell ceiling = 25 gwei; desired (escalated/market) fee absurdly high (10x).
        const sellCeilingWei = parseUnits('25', 'gwei');
        const baseFeeWei = parseUnits('2', 'gwei');
        const buyGasLimit = 200_000n;
        const sellGasLimit = 300_000n;
        const snipeValueWei = 0n;

        // Construct a wallet balance whose affordability bound is EXACTLY 8 gwei so
        // the clamp (min(ceiling, bound)) must return 8 gwei, NOT the 25 ceiling and
        // NOT the absurd 10x desired. With reserveSellGas the internal reserve is the exit:
        // sellGasLimit × (baseFee×buffer + the sell tip ceiling) — plan 24-12 (AUD-TX-021) counts
        // the sell's priority fee (was base fee×buffer only).
        const SELL_GAS_BASEFEE_BUFFER = 150n; // 1.5x, fractional-bigint /100n
        const bufferedSellBaseFee = (baseFeeWei * SELL_GAS_BASEFEE_BUFFER) / 100n;
        const reservedSellGas = sellGasLimit * (bufferedSellBaseFee + sellCeilingWei); // the exit reserve with the sell tip
        const wantBoundWei = parseUnits('8', 'gwei');
        // headroom = bound × buyGasLimit; walletBalance = headroom + snipe + reserve + buyGasLimit×baseFee
        const headroom = wantBoundWei * buyGasLimit;
        const walletBalanceWei = headroom + snipeValueWei + reservedSellGas + buyGasLimit * baseFeeWei;

        const result = computeAffordablePriorityFee({
            desiredPriorityFeeWei: parseUnits('250', 'gwei'), // 10x the 25-gwei ceiling
            ceilingWei: sellCeilingWei,
            walletBalanceWei,
            snipeValueWei,
            baseFeeWei,
            buyGasLimit,
            sellGasLimit,
            reserveSellGas: true,
            sellPriorityReserveWei: sellCeilingWei,
            l1ExitFeeWei: 0n,
        });

        expect(result.affordable).toBe(true);
        // The affordability bound — NOT the 25-gwei ceiling, NOT the 250-gwei desire — wins.
        expect(result.affordabilityBoundWei).toBe(wantBoundWei);
        expect(result.priorityFeeWei).toBe(wantBoundWei);
        // Hard proof of "never overspend": the submitted fee is below BOTH the
        // sell ceiling and the 10x market desire.
        expect(result.priorityFeeWei < sellCeilingWei).toBe(true);
        expect(result.priorityFeeWei < parseUnits('250', 'gwei')).toBe(true);
        // Sanity: parseEther import exercised (keeps the helper honest about wei math).
        void parseEther;
    });
});

// Plan 24-12 (AUD-TX-021, card OD-55, ruling D-17): the exit reserve counts the sell's priority fee
// (the sell tip ceiling, MEV_SELL_MAX_PRIORITY_FEE_GWEI) and, on Base, its L1 data fee. This supersedes
// the Phase 21.2 Finding A reserve (base fee × buffer only), which these cases pinned before: old ->
// new, "reserve = sellGasLimit × baseFee×buffer, and NOT sellGasLimit × (baseFee×buffer + ceiling)" ->
// "reserve = (sellGasLimit + approval) × (baseFee×buffer + sell tip) + L1 fee×buffer", with the base-fee
// buffer still the only padding of the base fee and no tip beyond the one passed.
describe('Test 4 — the exit reserve: buffered base fee + the sell tip, + the buffered L1 data fee (AUD-TX-021)', () => {
    it('computePublicExitReserveWei = sellGasLimit × (baseFee×buffer + sell tip) + L1 fee×buffer', async () => {
        const { parseUnits } = await import('ethers');
        const { computePublicExitReserveWei, SELL_GAS_BASEFEE_BUFFER } = await import('../../../src/submission/mev/reconciliation.ts');
        await initForTest();

        const baseFeeWei = parseUnits('20', 'gwei');
        const sellGasLimit = 300_000n;
        const sellTipWei = parseUnits('25', 'gwei'); // the sell tip ceiling the exit may bid up to
        const l1FeeWei = parseUnits('0.0002', 'ether');

        // applyGasMultiplier does fee × round(buffer×100) / 100n (no float drift).
        const buffer = BigInt(Math.round(SELL_GAS_BASEFEE_BUFFER * 100));
        const bufferedSellBaseFee = (baseFeeWei * buffer) / 100n;
        const bufferedL1 = (l1FeeWei * buffer) / 100n;

        const reserve = computePublicExitReserveWei({ baseFeeWei, sellGasLimit, sellPriorityFeeWei: sellTipWei, l1FeeWei });
        expect(reserve).toBe(sellGasLimit * (bufferedSellBaseFee + sellTipWei) + bufferedL1);
        // With no tip and no L1 fee it is the base-fee-only reserve (the term each input adds is exact).
        expect(computePublicExitReserveWei({ baseFeeWei, sellGasLimit, sellPriorityFeeWei: 0n, l1FeeWei: 0n })).toBe(sellGasLimit * bufferedSellBaseFee);
        expect(reserve - computePublicExitReserveWei({ baseFeeWei, sellGasLimit, sellPriorityFeeWei: 0n, l1FeeWei })).toBe(sellGasLimit * sellTipWei);
    });

    it('includes a one-time approval gas leg when approvalGasLimit is supplied (entry-gate use)', async () => {
        const { parseUnits } = await import('ethers');
        const { computePublicExitReserveWei, SELL_GAS_BASEFEE_BUFFER } = await import('../../../src/submission/mev/reconciliation.ts');
        await initForTest();

        const baseFeeWei = parseUnits('20', 'gwei');
        const sellGasLimit = 300_000n;
        const approvalGasLimit = 50_000n;

        const sellTipWei = parseUnits('25', 'gwei');
        const bufferedSellBaseFee = (baseFeeWei * BigInt(Math.round(SELL_GAS_BASEFEE_BUFFER * 100))) / 100n;
        // The approval gas is reserved at the same price as the sell (base fee×buffer + tip).
        const expected = (sellGasLimit + approvalGasLimit) * (bufferedSellBaseFee + sellTipWei);

        const reserve = computePublicExitReserveWei({ baseFeeWei, sellGasLimit, approvalGasLimit, sellPriorityFeeWei: sellTipWei, l1FeeWei: 0n });
        expect(reserve).toBe(expected);
    });

    it('computeAffordablePriorityFee internally reserves the public-exit gas (more headroom than the old ceiling reserve)', async () => {
        const { parseUnits } = await import('ethers');
        const { computeAffordablePriorityFee, computePublicExitReserveWei } = await import('../../../src/submission/mev/reconciliation.ts');
        await initForTest();

        const ceilingWei = parseUnits('25', 'gwei');
        const baseFeeWei = parseUnits('20', 'gwei');
        const buyGasLimit = 200_000n;
        const sellGasLimit = 300_000n;
        const snipeValueWei = 0n;
        const walletBalanceWei = parseUnits('1', 'ether');

        const result = computeAffordablePriorityFee({
            desiredPriorityFeeWei: parseUnits('1000', 'gwei'), // absurd → bound binds
            ceilingWei,
            walletBalanceWei,
            snipeValueWei,
            baseFeeWei,
            buyGasLimit,
            sellGasLimit,
            reserveSellGas: true,
            sellPriorityReserveWei: ceilingWei,
            l1ExitFeeWei: 0n,
        });

        // The affordability bound must be computed against the exit reserve (with the sell tip).
        const publicReserve = computePublicExitReserveWei({ baseFeeWei, sellGasLimit, sellPriorityFeeWei: ceilingWei, l1FeeWei: 0n });
        const expectedBound = (walletBalanceWei - snipeValueWei - publicReserve - buyGasLimit * baseFeeWei) / buyGasLimit;
        expect(result.affordabilityBoundWei).toBe(expectedBound);
    });
});
