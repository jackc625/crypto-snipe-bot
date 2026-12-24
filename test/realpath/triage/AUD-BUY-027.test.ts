// test/realpath/triage/AUD-BUY-027.test.ts
// Phase 23 plan 23-06 Task 3 (AUDIT-02): AUD-BUY-027, factory events are not filtered to
// wrapped-native pairs. src/bot.ts handleNewPairForChain takes token1 as the target only when
// token0 is WETH and token0 otherwise, with no check that either side is WETH; the PairCreated
// listener forwards every pair. For an A/B pair the safety bank then reads the A/B pair: the
// liquidity check (src/utils/tokenSafety.ts isLiquiditySufficientForChain) takes reserve1 as the
// WETH reserve whenever token0 is not WETH, and the lock check asks about the A/B pair. The buy
// itself goes WETH -> A through the router, a different pair from the one checked.
//
// Proof on the real path: the scenario token A already trades against WETH (the scenario's pair,
// with its reads), and a second pair A/B is launched against another ERC-20 B: a real signed
// router.addLiquidity(A, B, ...) mined with its real PairCreated (token0 = A, token1 = B, the
// pair at its real CREATE2 address). The A/B pair holds 2 B and has 95 percent of its LP at the
// dead address, so Unicrypt (which the harness answers 404 for a pair it does not know) falls
// back to the real burn check, which passes. Measured: whether the bot processed the A/B pair as
// a snipe and whether it submitted a buy. Correct: the event is dropped, nothing bought.
//
// The V3 path has the same shape (the finding's sibling_sites_checked: the V3 target selection in
// handleNewV3PoolForChain takes token1 only when token0 is WETH, and the V3 listener forwards every
// PoolCreated), so it is its own claim (review WR-22), non-native-v3-pool-processed: on an ETH
// Uniswap V3 scenario, the deployer of another pool A/B (B another ERC-20) launches it through the
// real position manager, a real signed multicall(createAndInitializePoolIfNecessary, mint) mined
// with the factory's PoolCreated(A, B, fee) and the pool's Mint in the same block, as a real launch
// emits them. Measured: whether the bot processed the A/B pool as a snipe ("New V3 pool detected"
// for that pool) and whether it submitted a buy. Correct: the event is dropped, nothing bought.
//
// Fix signal (D-08): dropping an event whose pair or pool has no wrapped-native side reads "looks
// fixed" for each path; a fix placed in handleNewPairForChain (or the V2 listener) only flips the
// V2 claim and leaves the V3 claim recorded (in-memory mutants, review WR-22).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, Wallet, ethers, getAddress, getCreate2Address, parseEther, solidityPackedKeccak256 } from 'ethers';
import { encodeResult, labelAddress } from '../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue } from '../harness/world.ts';
import { must } from '../../helpers/must.ts';

/** The Uniswap V3 pool init code hash on Ethereum, and the position manager the launch goes through. */
const UNISWAP_V3_POOL_INIT_CODE_HASH = '0xe34f199b19b2b4f47f68442619d555527d244f78a3297ea89325f843f87b8b54';
const ETH_V3_NPM = '0xC36442b4a4522E871399CD717aBDD847Ab11FE88';

/** Integer square root (Newton), for the pool's full-range liquidity and sqrt price. */
function isqrt(n: bigint): bigint {
    if (n < 2n) return n;
    let x = n;
    let y = (x + 1n) / 2n;
    while (y < x) {
        x = y;
        y = (x + n / x) / 2n;
    }
    return x;
}
const V3 = new Interface([
    'function createAndInitializePoolIfNecessary(address token0, address token1, uint24 fee, uint160 sqrtPriceX96) payable returns (address pool)',
    'function mint(tuple(address token0, address token1, uint24 fee, int24 tickLower, int24 tickUpper, uint256 amount0Desired, uint256 amount1Desired, uint256 amount0Min, uint256 amount1Min, address recipient, uint256 deadline) params) payable returns (uint256 tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)',
    'function multicall(bytes[] data) payable returns (bytes[] results)',
    'event PoolCreated(address indexed token0, address indexed token1, uint24 indexed fee, int24 tickSpacing, address pool)',
    'event Mint(address sender, address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)',
]);

/** The Uniswap V2 pair init code hash on Ethereum (keccak256 of the pair creation code). */
const UNISWAP_V2_INIT_CODE_HASH = '0x96e8ac4277198ff8b6f785478aa9a39f403cb768dd02cbee326c3e7da348845f';
const DEAD = '0x000000000000000000000000000000000000dEaD';
const V2 = new Interface([
    'function addLiquidity(address tokenA, address tokenB, uint256 amountADesired, uint256 amountBDesired, uint256 amountAMin, uint256 amountBMin, address to, uint256 deadline) returns (uint256 amountA, uint256 amountB, uint256 liquidity)',
    'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
    'event PairCreated(address indexed token0, address indexed token1, address pair, uint256)',
]);
/** Runtime code of a plain ERC-20 (a PUSH4 per selector), built like the scenario token's. */
const ERC20_CODE =
    '0x608060405234801561001057600080fd5b50600436106100a95760003560e01c' +
    ['06fdde03', '95d89b41', '313ce567', '18160ddd', '70a08231', 'a9059cbb', '095ea7b3', '23b872dd'].map((s) => `8063${s}14`).join('');
const PAIR_CODE = '0x608060405234801561001057600080fd5b50600436106101b05760003560e01c80630902f1ac14';

function logged(msg: string): Array<Record<string, unknown> | undefined> {
    return recordedLogs()
        .filter((l) => l.msg === msg)
        .map((l) => l.obj);
}

async function stepUntilOrFor(pred: () => boolean, windowMs: number): Promise<void> {
    const end = Date.now() + windowMs;
    while (!pred() && Date.now() < end) await stepFor(500);
}

describe('AUD-BUY-027: factory events are not filtered to wrapped-native pairs', () => {
    it('non-native-pair-checked-and-bought: a PairCreated for an A/B pair is processed as a snipe, its B reserve is read as native, and the bot buys A through WETH', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node, graph, dex, token, weth, wallet } = sc;
        // B: another ERC-20, ordered after A so the A/B pair's token0 is A (the bot's target).
        let other = '';
        for (let i = 0; ; i++) {
            other = labelAddress(`eth.v2.other-token.${i}`);
            if (token.toLowerCase() < other.toLowerCase()) break;
        }
        expect(other.toLowerCase()).not.toBe(weth.toLowerCase());
        const abPair = getCreate2Address(dex.factoryAddress, solidityPackedKeccak256(['address', 'address'], [token, other]), UNISWAP_V2_INIT_CODE_HASH);
        expect(abPair.toLowerCase()).not.toBe(sc.pair.toLowerCase());
        node.setCode(other, ERC20_CODE);
        node.setCode(abPair, PAIR_CODE);
        // The A/B pair: 100 000 A against 2 B, LP supply sqrt-ish, 95 percent of LP burned to dead.
        const reserveA = parseEther('100000');
        const reserveB = parseEther('2');
        const lpSupply = parseEther('447');
        node.setRead(abPair, 'token0()', encodeResult(['address'], [token]));
        node.setRead(abPair, 'token1()', encodeResult(['address'], [other]));
        node.setRead(abPair, 'getReserves()', encodeResult(['uint112', 'uint112', 'uint32'], [reserveA, reserveB, Math.floor(Date.now() / 1000)]));
        node.setRead(abPair, 'totalSupply()', encodeResult(['uint256'], [lpSupply]));
        node.setRead(abPair, 'balanceOf(address)', ({ args }) =>
            encodeResult(['uint256'], [String(args[0]).toLowerCase() === DEAD.toLowerCase() ? (lpSupply * 95n) / 100n : 0n]),
        );

        await graph.bot.startDexListener(sc.ctx, dex);
        await stepUntilTrue(
            () =>
                node.subscriptions.some(
                    (s) => s.kind === 'logs' && String((s.filter as { address?: string }).address).toLowerCase() === dex.factoryAddress.toLowerCase(),
                ),
            { what: 'the factory subscription' },
        );

        // The A/B launch: a real signed addLiquidity, mined with its PairCreated.
        const launcher = new Wallet(ethers.id('realpath.aud-buy-027.launcher'));
        node.setBalance(launcher.address, parseEther('1'));
        const raw = await launcher.signTransaction({
            chainId: 1,
            nonce: 0,
            to: dex.routerAddress,
            value: 0n,
            gasLimit: 4_000_000n,
            type: 2,
            maxFeePerGas: 60_000_000_000n,
            maxPriorityFeePerGas: 1_000_000_000n,
            data: V2.encodeFunctionData('addLiquidity', [
                token,
                other,
                reserveA,
                reserveB,
                reserveA,
                reserveB,
                launcher.address,
                Math.floor(Date.now() / 1000) + 600,
            ]),
        });
        const hash = node.addForeignTransaction(raw);
        const created = V2.encodeEventLog('PairCreated', [token, other, abPair, 2n]);
        node.mine({ include: [hash], logs: [{ address: dex.factoryAddress, topics: created.topics, data: created.data, transactionHash: hash }] });

        await stepUntilOrFor(() => node.submitted.length > 0 || logged('Safety checks failed, skipping').length > 0, 60_000);
        // closes-finding: AUD-BUY-027
        fixedBug(ctx, 'AUD-BUY-027', {
            claim: 'non-native-pair-checked-and-bought',
            correct: { processedAsSnipe: false, buySubmitted: false },
            actual: {
                processedAsSnipe: logged('New pair detected').some((o) => String(o?.pair).toLowerCase() === abPair.toLowerCase()),
                buySubmitted: node.submitted.length > 0,
            },
        });

        // Counterparts (old -> new, plan 24-11 Task 7, D-14): "the New Token alert with B's reserve as
        // 'WETH LP: 2.0 ETH', the safety reads of the A/B pair, the LP-burned line, the WETH -> A buy,
        // its arming and anti-rug on the A/B pair" -> one buy.skip.pair-not-wrapped-native line naming
        // the A/B pair and both tokens, no New Token alert, no read of the A/B pair, nothing
        // submitted, no trades row, no anti-rug registration.
        expect(logged('Pair or pool has no wrapped-native side, skipping before any safety read')).toEqual([
            {
                op: 'buy.skip.pair-not-wrapped-native',
                reason: 'pair-not-wrapped-native',
                token0: token.toLowerCase(),
                token1: other.toLowerCase(),
                pair: abPair,
                dex: dex.name,
                route: 'v2',
            },
        ]);
        expect(recordedAlerts().some((a) => a.message.startsWith('*New Token Detected!*'))).toBe(false);
        expect(node.callLog.filter((c) => c.method === 'eth_call' && c.to === abPair.toLowerCase())).toHaveLength(0);
        expect(node.submitted).toHaveLength(0);
        expect(graph.db.prepare('SELECT 1 FROM trades').get()).toBeUndefined();
        expect(graph.registry.getRegisteredPositions('eth')).toEqual([]);
        expect([getAddress(weth), getAddress(wallet.address)]).toEqual([getAddress(sc.weth), getAddress(sc.wallet.address)]);
    });

    it('non-native-v3-pool-processed: a PoolCreated for an A/B V3 pool reaches the real V3 listener and is processed as a snipe of A', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        const { node, graph, dex, token, weth } = sc;
        const fee = must(sc.feeTier, 'sc.feeTier');
        // B: another ERC-20, ordered after A so the A/B pool's token0 is A (the bot's target).
        let other = '';
        for (let i = 0; ; i++) {
            other = labelAddress(`eth.v3.other-token.${i}`);
            if (token.toLowerCase() < other.toLowerCase()) break;
        }
        expect(other.toLowerCase()).not.toBe(weth.toLowerCase());
        const abPool = getCreate2Address(
            dex.factoryAddress,
            ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['address', 'address', 'uint24'], [token, other, fee])),
            UNISWAP_V3_POOL_INIT_CODE_HASH,
        );
        expect(abPool.toLowerCase()).not.toBe(sc.pair.toLowerCase());
        node.setCode(other, ERC20_CODE);
        node.setCode(abPool, PAIR_CODE);
        // The A/B pool: 100 000 A against 2 B, full range.
        const amountA = parseEther('100000');
        const amountB = parseEther('2');
        const liquidity = isqrt(amountA * amountB);
        const sqrtPriceX96 = isqrt((amountB << 192n) / amountA); // sqrt(token1 / token0) * 2^96
        const tickBound = Math.floor(887272 / 60) * 60;
        node.setRead(abPool, 'token0()', encodeResult(['address'], [token]));
        node.setRead(abPool, 'token1()', encodeResult(['address'], [other]));
        node.setRead(abPool, 'fee()', encodeResult(['uint24'], [fee]));
        node.setRead(abPool, 'liquidity()', encodeResult(['uint128'], [liquidity]));
        node.setRead(abPool, 'slot0()', encodeResult(['uint160', 'int24', 'uint16', 'uint16', 'uint16', 'uint8', 'bool'], [sqrtPriceX96, 0, 0, 1, 1, 0, true]));

        await graph.bot.startDexListener(sc.ctx, dex);
        await stepUntilTrue(
            () =>
                node.subscriptions.some(
                    (s) => s.kind === 'logs' && String((s.filter as { address?: string }).address).toLowerCase() === dex.factoryAddress.toLowerCase(),
                ),
            { what: 'the factory subscription' },
        );

        // The A/B launch: a real signed position-manager multicall, mined with PoolCreated and Mint.
        const launcher = new Wallet(ethers.id('realpath.aud-buy-027.v3-launcher'));
        node.setBalance(launcher.address, parseEther('1'));
        const deadline = Math.floor(Date.now() / 1000) + 600;
        const raw = await launcher.signTransaction({
            chainId: 1,
            nonce: 0,
            to: ETH_V3_NPM,
            value: 0n,
            gasLimit: 6_000_000n,
            type: 2,
            maxFeePerGas: 60_000_000_000n,
            maxPriorityFeePerGas: 1_000_000_000n,
            data: V3.encodeFunctionData('multicall', [
                [
                    V3.encodeFunctionData('createAndInitializePoolIfNecessary', [token, other, fee, sqrtPriceX96]),
                    V3.encodeFunctionData('mint', [[token, other, fee, -tickBound, tickBound, amountA, amountB, 0n, 0n, launcher.address, deadline]]),
                ],
            ]),
        });
        const hash = node.addForeignTransaction(raw);
        const created = V3.encodeEventLog('PoolCreated', [token, other, fee, 60, abPool]);
        const minted = V3.encodeEventLog('Mint', [ETH_V3_NPM, ETH_V3_NPM, -tickBound, tickBound, liquidity, amountA, amountB]);
        node.mine({
            include: [hash],
            logs: [
                { address: dex.factoryAddress, topics: created.topics, data: created.data, transactionHash: hash },
                { address: abPool, topics: minted.topics, data: minted.data, transactionHash: hash },
            ],
        });

        const v3Refused = (): boolean =>
            [
                'V3 pool below min liquidity threshold, skipping',
                'Known bad token or creator, skipping',
                'Risk check failed, skipping V3 snipe',
                'V3 safety checks failed, skipping',
            ].some((m) => logged(m).length > 0);
        await stepUntilOrFor(() => node.submitted.length > 0 || v3Refused(), 60_000);
        const processedAsSnipe = logged('New V3 pool detected').some((o) => String(o?.pool).toLowerCase() === abPool.toLowerCase());
        // closes-finding: AUD-BUY-027
        fixedBug(ctx, 'AUD-BUY-027', {
            claim: 'non-native-v3-pool-processed',
            correct: { processedAsSnipe: false, buySubmitted: false },
            actual: { processedAsSnipe, buySubmitted: node.submitted.length > 0 },
        });

        // Counterparts (old -> new, plan 24-11 Task 7, D-14): "the WETH -> A buy at the pool's fee
        // through the swap router, mined and armed" -> one buy.skip.pair-not-wrapped-native line naming
        // the A/B pool, nothing submitted, no trades row.
        expect(logged('Pair or pool has no wrapped-native side, skipping before any safety read')).toEqual([
            {
                op: 'buy.skip.pair-not-wrapped-native',
                reason: 'pair-not-wrapped-native',
                token0: token.toLowerCase(),
                token1: other.toLowerCase(),
                pool: abPool,
                dex: dex.name,
                route: 'v3',
                feeTier: fee,
            },
        ]);
        expect(node.submitted).toHaveLength(0);
        expect(graph.db.prepare('SELECT 1 FROM trades').get()).toBeUndefined();
        expect(getAddress(weth)).toBe(getAddress(sc.weth));
    });
});
