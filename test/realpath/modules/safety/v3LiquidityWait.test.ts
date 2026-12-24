// test/realpath/modules/safety/v3LiquidityWait.test.ts
// Phase 28 plan 28-26 Task 1 (TEST-06, D-07, D-08): the V3 liquidity wait (src/safety/liquidity.ts
// waitForLiquidity) on the real path. Rewritten from test/integration/v3LiquidityWait.test.ts, which faked
// ethers' Contract (a queryFilter that answered nothing and an on('Mint') that never fired), the database and
// the logger, and cast a hand-built chain context to the function's parameter type.
//
// Here the launch is mined in two blocks on the fake chain: the deployer's createAndInitializePoolIfNecessary
// (the factory's PoolCreated, no Mint), then, 5 s later, its first mint through the position manager (the
// pool's Mint). The bot's own V3 handler (handleNewV3PoolForChain, as the V3 listener calls it) is called for the
// PoolCreated block: the same-block log query finds no Mint, the Mint watch subscribes on the chain's
// WebSocket, the Mint reaches it through the node's log push, and the buy goes on as the code decides
// (signed, sent as a Flashbots bundle and recorded).
//
// Covered (D-09, 28-PRUNE-LIST.md): the old file's one case, the 30 s timeout with no Mint, is
// test/realpath/characterization/snipeNewV3Pool.test.ts › pins 118:4.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { Interface, Wallet, ethers, getAddress } from 'ethers';
import type { LogInput } from '../../harness/chain.ts';
import { recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { msgLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';

/** The real NonfungiblePositionManager on ETH (the scenario's launches go through it). */
const ETH_V3_NPM = '0xC36442b4a4522E871399CD717aBDD847Ab11FE88';
const NPM = new Interface([
    'function createAndInitializePoolIfNecessary(address token0, address token1, uint24 fee, uint160 sqrtPriceX96) payable returns (address pool)',
    'function mint(tuple(address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address recipient, uint256 deadline) params) payable returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)',
]);
const FACTORY = new Interface(['event PoolCreated(address indexed token0, address indexed token1, uint24 indexed fee, int24 tickSpacing, address pool)']);
const POOL = new Interface([
    'event Mint(address sender, address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)',
]);
const MINT_TOPIC = must(POOL.getEvent('Mint'), 'the Mint event').topicHash;
/** Uniswap V3 fee tier to tick spacing (the factory defaults). */
const TICK_SPACING: Record<number, number> = { 100: 1, 500: 10, 3000: 60, 10000: 200 };

/** The scenario's deployer (its funded launch key) signs a call to the position manager; the block holds `logs`. */
async function deployerCall(sc: Scenario<'v3'>, data: string, value: bigint, logs: (hash: string) => LogInput[]): Promise<number> {
    const deployer = new Wallet(ethers.id(`realpath.deployer.${sc.chain}`));
    const raw = await deployer.signTransaction({
        chainId: sc.node.chainId,
        nonce: sc.node.minedCount(deployer.address),
        to: ETH_V3_NPM,
        value,
        gasLimit: 6_000_000n,
        type: 2,
        maxFeePerGas: 200_000_000_000n,
        maxPriorityFeePerGas: 2_000_000_000n,
        data,
    });
    const hash = sc.node.addForeignTransaction(raw);
    return sc.node.mine({ include: [hash], logs: logs(hash) });
}

/** True while the node holds a logs subscription for the pool's Mint. */
function mintWatched(sc: Scenario): boolean {
    return sc.node.subscriptions.some((s) => {
        const f = JSON.stringify(s.filter).toLowerCase();
        return s.kind === 'logs' && f.includes(sc.pair.toLowerCase()) && f.includes(MINT_TOPIC.toLowerCase());
    });
}

function walletBundles(sc: Scenario): Array<{ hash: string; to: string | null }> {
    const wallet = sc.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => s.route === 'bundle' && (s.tx.from ?? '').toLowerCase() === wallet).map((s) => ({ hash: s.hash, to: s.tx.to }));
}

describe('V3 liquidity wait on the real path (src/safety/liquidity.ts waitForLiquidity)', () => {
    it(
        'a pool whose Mint is mined 5 s after its PoolCreated block: the wait ends on the Mint and the buy goes on (signed, sent as a bundle, recorded)',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario<'v3'>({ chain: 'eth', dexType: 'v3' });
            const fee = must(sc.feeTier, 'the scenario fee tier');
            const [token0, token1] = sc.token.toLowerCase() < sc.weth.toLowerCase() ? [sc.token, sc.weth] : [sc.weth, sc.token];
            const tickBound = Math.floor(887272 / must(TICK_SPACING[fee], 'the tick spacing')) * must(TICK_SPACING[fee], 'the tick spacing');
            const deadline = (): number => Math.floor(Date.now() / 1000) + 600;

            // Block 1 of the launch: the pool is created and initialized (the node does not read the price); no Mint.
            const created = FACTORY.encodeEventLog('PoolCreated', [token0, token1, fee, must(TICK_SPACING[fee], 'the tick spacing'), sc.pair]);
            const createBlock = await deployerCall(
                sc,
                NPM.encodeFunctionData('createAndInitializePoolIfNecessary', [token0, token1, fee, 1n << 96n]),
                0n,
                (hash) => [{ address: sc.dex.factoryAddress, topics: created.topics, data: created.data, transactionHash: hash }],
            );

            const fromLog = recordedLogs().length;
            const fromCall = sc.node.callLog.length;
            const handled = sc.graph.bot.handleNewV3PoolForChain(sc.ctx, sc.dex, getAddress(token0), getAddress(token1), fee, sc.pair, createBlock);
            await stepUntilTrue(() => mintWatched(sc), { what: 'the Mint watch subscribing for the pool', maxSteps: 5_000 });

            // The same-block check asked the node for the pool's Mint logs of the PoolCreated block, and found none.
            const blockHex = ethers.toQuantity(createBlock);
            expect(
                sc.node.callLog.slice(fromCall).some((c) => {
                    if (c.method !== 'eth_getLogs') return false;
                    const p = JSON.stringify(c.params).toLowerCase();
                    return p.includes(sc.pair.toLowerCase()) && p.includes(MINT_TOPIC.toLowerCase()) && p.includes(`"fromblock":"${blockHex}"`);
                }),
            ).toBe(true);
            expect(msgLogged('Mint found in same block as PoolCreated', fromLog)).toBe(false);

            // 5 s with no Mint: the handler still waits, nothing is signed.
            await stepFor(5_000);
            expect(msgLogged('Mint event received, proceeding to snipe', fromLog)).toBe(false);
            expect(walletBundles(sc)).toEqual([]);

            // Block 2 of the launch: the first full-range mint, with the pool's Mint log.
            const [r0, r1] = token0 === sc.token ? [sc.reserves.token, sc.reserves.weth] : [sc.reserves.weth, sc.reserves.token];
            const minted = POOL.encodeEventLog('Mint', [ETH_V3_NPM, ETH_V3_NPM, -tickBound, tickBound, 10n ** 18n, r0, r1]);
            await deployerCall(
                sc,
                NPM.encodeFunctionData('mint', [[token0, token1, fee, -tickBound, tickBound, r0, r1, 0n, 0n, ETH_V3_NPM, deadline()]]),
                sc.reserves.weth,
                (hash) => [{ address: sc.pair, topics: minted.topics, data: minted.data, transactionHash: hash }],
            );

            // The wait ends on the pushed Mint (not its 30 s timeout), its watch is stopped, and the buy is signed.
            await stepUntilTrue(() => walletBundles(sc).length === 1, { what: 'the buy bundle reaching the relay', maxSteps: 20_000 });
            expect(msgLogged('Mint event received, proceeding to snipe', fromLog)).toBe(true);
            expect(msgLogged('Mint timeout (30s), dropping opportunity', fromLog)).toBe(false);
            expect(mintWatched(sc)).toBe(false);
            const buy = must(walletBundles(sc)[0], 'the buy bundle');
            expect(buy.to?.toLowerCase()).toBe(sc.dex.swapRouterAddress.toLowerCase());

            await stepFor(12_000);
            sc.node.mine({ include: [buy.hash] });
            expect(await stepUntil(handled, { maxSteps: 20_000 })).toBe('evaluated');
            expect(sc.graph.db.prepare("SELECT token, tx_hash, status, fee_tier FROM trades WHERE action = 'buy'").all()).toEqual([
                { token: sc.token.toLowerCase(), tx_hash: buy.hash, status: 'pending', fee_tier: fee },
            ]);
        },
    );
});
