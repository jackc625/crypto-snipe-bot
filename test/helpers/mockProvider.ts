// test/helpers/mockProvider.ts
// Shared MockProvider and MockContract factories for all tests.
// Returns objects with vi.fn() mocks matching ethers v6 provider/contract API.

import { vi } from 'vitest';
import { withL1FeeOracle } from './strategyChain.ts';

/**
 * Create a mock ethers v6 JsonRpcProvider with sensible defaults.
 * All methods are vi.fn() mocks that can be overridden.
 */
export function createMockProvider(overrides: Record<string, unknown> = {}) {
    const provider: Record<string, unknown> = {
        getCode: vi.fn().mockResolvedValue('0x6080604052'),
        getBlockNumber: vi.fn().mockResolvedValue(18000000),
        getTransactionCount: vi.fn().mockResolvedValue(42),
        getNetwork: vi.fn().mockResolvedValue({ chainId: 1n }),
        getFeeData: vi.fn().mockResolvedValue({
            gasPrice: 30000000000n,
            maxFeePerGas: 30000000000n,
            maxPriorityFeePerGas: 1000000000n,
        }),
        // Plan 24-12 (AUD-TX-007): the strategies and the entry gate read the REAL base fee from the
        // latest block (latestFeeMarket). The block answers the base fee real ethers implies for the
        // getFeeData answer in force (maxFeePerGas = 2 x base + priority; 14.5 gwei for the default
        // above), so every submitted maxFeePerGas (2 x base + the clamped priority) is the number the
        // strategies submitted before the fix, whatever fee data a test sets.
        getBlock: vi.fn(async () => {
            const fd = (await (provider.getFeeData as () => Promise<{ maxFeePerGas?: bigint | null; maxPriorityFeePerGas?: bigint | null }>)()) ?? {};
            return { number: 18000000, baseFeePerGas: fd.maxFeePerGas != null ? (fd.maxFeePerGas - (fd.maxPriorityFeePerGas ?? 0n)) / 2n : null };
        }),
        // A legacy (BSC) chain's fee read is eth_gasPrice (the getFeeData gasPrice in force); other
        // raw sends delegate to the mocks.
        send: vi.fn(async (method: string, params: unknown[]) => {
            if (method === 'eth_gasPrice') {
                const fd = (await (provider.getFeeData as () => Promise<{ gasPrice?: bigint | null }>)()) ?? {};
                if (fd.gasPrice == null) throw new Error('createMockProvider: eth_gasPrice has no gasPrice in the fee data');
                return '0x' + fd.gasPrice.toString(16);
            }
            if (method === 'eth_getTransactionCount') {
                const n = await (provider.getTransactionCount as (a: unknown, t: unknown) => Promise<number>)(params[0], params[1]);
                return '0x' + BigInt(n).toString(16);
            }
            throw new Error(`createMockProvider: send(${method}) is not mocked`);
        }),
        getBalance: vi.fn().mockResolvedValue(1000000000000000000n), // 1 ETH
        // Plan 24-12 (AUD-TX-021): a Base strategy reads the exit's L1 data fee through call (0 here).
        call: withL1FeeOracle(async () => '0x'),
        estimateGas: vi.fn().mockResolvedValue(21000n),
        broadcastTransaction: vi.fn().mockResolvedValue({
            hash: '0xmocktxhash',
            wait: vi.fn().mockResolvedValue({ status: 1, blockNumber: 18000001 }),
        }),
        waitForTransaction: vi.fn().mockResolvedValue({ status: 1, blockNumber: 18000001 }),
        getTransactionReceipt: vi.fn().mockResolvedValue({ status: 1, blockNumber: 18000001 }),
        ...overrides,
    };
    return provider as Record<string, any>;
}

/**
 * Create a mock ethers v6 Contract with vi.fn() wrappers for each method.
 * Also creates `.staticCall` variants and `.interface.encodeFunctionData` mock.
 *
 * @param methods - Map of method names to their mock return values
 */
export function createMockContract(methods: Record<string, unknown> = {}) {
    const contract: Record<string, unknown> = {};
    const staticCall: Record<string, unknown> = {};

    for (const [name, returnValue] of Object.entries(methods)) {
        contract[name] = vi.fn().mockResolvedValue(returnValue);
        staticCall[name] = vi.fn().mockResolvedValue(returnValue);
    }

    contract.staticCall = staticCall;
    contract.interface = {
        encodeFunctionData: vi.fn().mockReturnValue('0xmockencoded'),
        decodeFunctionResult: vi.fn().mockReturnValue([]),
    };

    return contract;
}
