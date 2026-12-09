// test/unit/safetyBank/isLiquidityLockedForChain.test.ts
// HONEY-11 regression contract for isLiquidityLockedForChain (src/utils/tokenSafety.ts).
// Asserts the gate NEVER returns its safe-equivalent (`true` = locked = safe) on edge cases.
// Unsafe semantic for this gate is INVERTED: `false` = unlocked = unsafe = block buy;
//                                            `true` = locked = safe.
//
// Edge cases exercised:
//   1) Every lock provider throws AND the LP totalSupply read fails: must return false
//      (unsafe — block the buy). NEVER return true vacuously.
//   2) API returns an empty-locks payload: must return false (no lock = unsafe).
//   3) Observable effect: a structured warn log was emitted on the provider-failure path
//      (proves the gate exercised the underlying behavior, not a method-name probe).
//   4-5) Plan 24-11 Task 10 (AUD-BUY-028, D-15): the locked share decides: a 90 percent lock held by
//      the registry Unicrypt locker passes, capped by its on-chain LP balance; an expired lock
//      counts 0; 80 percent burned passes with no lock.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ChainContext } from '../../../src/chainRegistry';

const MOCK_PAIR = '0xabcdef1234567890abcdef1234567890abcdef12';
// Plan 24-11 (AUD-BUY-016): the dispatch takes the token with the pair (GoPlus answers lock data for a token).
const MOCK_TOKEN = '0x1234567890abcdef1234567890abcdef12345678';

// ---- Mock axios so unicrypt API call paths are intercepted ----
const mockAxiosGet = vi.fn();
vi.mock('axios', () => ({
    default: { get: mockAxiosGet, post: vi.fn() },
}));

// ---- Mock retry to invoke the inner fn directly ----
vi.mock('../../../src/utils/retry', () => ({
    retry: vi.fn((fn: () => Promise<unknown>) => fn()),
}));

// ---- Mock the module-level logger used inside safetyProviders/unicrypt.ts ----
vi.mock('../../../src/utils/logger', () => ({
    logger: {
        child: () => ({
            info: vi.fn(),
            warn: vi.fn(),
            debug: vi.fn(),
            error: vi.fn(),
            fatal: vi.fn(),
        }),
    },
}));

// ---- Mock ethers Contract so the burn-fallback Contract construction is captured ----
const balanceOfMock = vi.fn();
const totalSupplyMock = vi.fn();
vi.mock('ethers', async () => {
    const actual = (await vi.importActual('ethers')) as Record<string, unknown>;
    return {
        ...actual,
        Contract: vi.fn().mockImplementation(function () {
            return {
                balanceOf: balanceOfMock,
                totalSupply: totalSupplyMock,
            };
        }),
    };
});

// ---- Per-context (ctx.log) mocks ----
const loggerWarnMock = vi.fn();
const loggerInfoMock = vi.fn();
const loggerDebugMock = vi.fn();
const loggerErrorMock = vi.fn();

function makeMockCtx(): ChainContext {
    return {
        chain: {
            chainId: 1,
            name: 'eth',
            displayName: '[ETH]',
            enabled: true,
            nativeCurrency: 'ETH',
            wethAddress: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
            httpRpcUrl: '',
            wsRpcUrl: null,
            dexes: [],
            mevStrategy: 'flashbots',
            mevConfig: {},
            safetyApis: { honeypot: 'honeypot.is', liquidityLock: 'unicrypt', tokenSecurity: 'goplus' },
            gas: { type: 'eip1559', multiplier: 1.2, maxGasLimit: 500000n },
            snipeAmount: '0.01',
            maxCapital: '0.1',
            explorerUrl: 'https://etherscan.io',
            minLiquidityThreshold: '1',
        },
        httpProvider: {} as unknown as ChainContext['httpProvider'],
        wsProvider: null,
        wallet: { address: '0xMockWallet' } as unknown as ChainContext['wallet'],
        log: {
            info: loggerInfoMock,
            warn: loggerWarnMock,
            debug: loggerDebugMock,
            error: loggerErrorMock,
            fatal: vi.fn(),
            child: () => ({ info: loggerInfoMock, warn: loggerWarnMock, debug: loggerDebugMock, error: loggerErrorMock }),
        } as unknown as ChainContext['log'],
    } as ChainContext;
}

let tokenSafetyModule: typeof import('../../../src/utils/tokenSafety');

// Plan 24-11 Task 10 (AUD-BUY-028, D-15): the gate asks Unicrypt (the chain's lock provider) and
// GoPlus (its token-security provider), then reads the LP totalSupply and balanceOf on chain.
const UNCX = '0x59d7d55ddc58494fbbbca29904f108ece82ac7fb';
const NOW_S = () => Math.floor(Date.now() / 1000);
function withUncx(ctx: ChainContext): ChainContext {
    (ctx.chain as unknown as { antiRug: unknown }).antiRug = {
        allowlistV2: [{ address: UNCX, lockerName: 'Unicrypt UniLockerV2 ETH', provenance: 'hardcoded' }],
    };
    return ctx;
}
/** Route the mocked axios.get: Unicrypt by its URL, GoPlus by its URL. */
function answer(unicrypt: () => Promise<unknown>, goplus: () => Promise<unknown>): void {
    mockAxiosGet.mockImplementation((url: string) =>
        url.includes('unicrypt') ? unicrypt() : url.includes('gopluslabs') ? goplus() : Promise.reject(new Error(`unexpected ${url}`)),
    );
}
/** LP reads: totalSupply, and balanceOf per holder (lowercase), 0 for anyone else. */
function lp(totalSupply: bigint, balances: Record<string, bigint>): void {
    totalSupplyMock.mockResolvedValue(totalSupply);
    balanceOfMock.mockImplementation((who: string) => Promise.resolve(balances[who.toLowerCase()] ?? 0n));
}

beforeEach(async () => {
    mockAxiosGet.mockReset();
    balanceOfMock.mockReset();
    totalSupplyMock.mockReset();
    loggerWarnMock.mockReset();
    loggerInfoMock.mockReset();
    loggerDebugMock.mockReset();
    loggerErrorMock.mockReset();
    // The unit project resets every mock between tests (the Contract factory included): re-install it.
    const ethersMod = await import('ethers');
    (ethersMod.Contract as unknown as ReturnType<typeof vi.fn>).mockImplementation(function () {
        return { balanceOf: balanceOfMock, totalSupply: totalSupplyMock };
    });
    tokenSafetyModule = await import('../../../src/utils/tokenSafety');
});

describe('isLiquidityLockedForChain regression — never returns safe on edge cases', () => {
    it('returns unsafe (false) when the Unicrypt API, GoPlus and the LP totalSupply read all fail', async () => {
        answer(
            () => Promise.reject(new Error('Unicrypt 503')),
            () => Promise.reject(new Error('GoPlus 503')),
        );
        totalSupplyMock.mockRejectedValue(new Error('eth_call failed'));
        balanceOfMock.mockRejectedValue(new Error('eth_call failed'));
        const result = await tokenSafetyModule.isLiquidityLockedForChain(makeMockCtx(), MOCK_TOKEN, MOCK_PAIR);
        expect(result).toBe(false);
    });

    it('returns unsafe (false) on an empty Unicrypt answer (no locks array), no GoPlus data and nothing burned', async () => {
        answer(
            () => Promise.resolve({ data: {} }),
            () => Promise.resolve({ data: { code: 1, result: {} } }),
        );
        lp(1_000_000n, {});
        const result = await tokenSafetyModule.isLiquidityLockedForChain(makeMockCtx(), MOCK_TOKEN, MOCK_PAIR);
        expect(result).toBe(false);
    });

    it('exercises the underlying behavior — the Unicrypt failure warn log is emitted with its check tag (D-04 observable effect)', async () => {
        answer(
            () => Promise.reject(new Error('Unicrypt timeout')),
            () => Promise.resolve({ data: { code: 1, result: {} } }),
        );
        lp(1_000_000n, {});
        await tokenSafetyModule.isLiquidityLockedForChain(makeMockCtx(), MOCK_TOKEN, MOCK_PAIR);
        expect(loggerWarnMock).toHaveBeenCalledWith(expect.objectContaining({ check: 'unicrypt' }), expect.anything());
    });

    it('passes a Unicrypt lock of 90 percent held by the registry Unicrypt locker, and refuses the same report when that locker holds only half the LP (custody cap)', async () => {
        answer(
            () => Promise.resolve({ data: { locks: [{ id: 1, amount: '900000', unlock_date: NOW_S() + 86_400 }] } }),
            () => Promise.resolve({ data: { code: 1, result: {} } }),
        );
        lp(1_000_000n, { [UNCX]: 900_000n });
        expect(await tokenSafetyModule.isLiquidityLockedForChain(withUncx(makeMockCtx()), MOCK_TOKEN, MOCK_PAIR)).toBe(true);
        lp(1_000_000n, { [UNCX]: 500_000n });
        expect(await tokenSafetyModule.isLiquidityLockedForChain(withUncx(makeMockCtx()), MOCK_TOKEN, MOCK_PAIR)).toBe(false);
    });

    it('refuses a Unicrypt lock whose unlock date has passed, and passes an LP supply 80 percent burned with no lock at all', async () => {
        answer(
            () => Promise.resolve({ data: { locks: [{ id: 1, amount: '900000', unlock_date: NOW_S() - 1 }] } }),
            () => Promise.resolve({ data: { code: 1, result: {} } }),
        );
        lp(1_000_000n, { [UNCX]: 900_000n });
        expect(await tokenSafetyModule.isLiquidityLockedForChain(withUncx(makeMockCtx()), MOCK_TOKEN, MOCK_PAIR)).toBe(false);
        answer(
            () => Promise.resolve({ data: {} }),
            () => Promise.resolve({ data: { code: 1, result: {} } }),
        );
        lp(1_000_000n, { '0x000000000000000000000000000000000000dead': 800_000n });
        expect(await tokenSafetyModule.isLiquidityLockedForChain(makeMockCtx(), MOCK_TOKEN, MOCK_PAIR)).toBe(true);
    });
});
