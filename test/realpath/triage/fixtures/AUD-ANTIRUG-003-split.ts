// test/realpath/triage/fixtures/AUD-ANTIRUG-003-split.ts
// Phase 24 plan 24-19 Task 1 (AUD-ANTIRUG-003, OD-47, D-40): one V2 liquidity removal whose matched
// logs reach the detector in two deliveries. Lives beside its tests; adds no behavior to the node.
//
// splitPull: the same removal as fixtures/AUD-EXIT-014-rug.ts pullLiquidity (the deployer's real
// router removeLiquidityETH, the pair's own logs in UniswapV2Pair order, real encoders, the reserves
// and totalSupply moving by the pair's pro-rata math), delivered in two steps:
//   first()  mines the removal with only its first log, Transfer(deployer -> pair), while the pair
//            still answers its pre-removal reserves and totalSupply (an HTTP read served by a node
//            a moment behind the socket that pushed the log), so that log alone is below every
//            threshold;
//   rest()   moves the pair's state by the removal, then delivers the removal's other logs in the
//            same block: Transfer(pair -> 0x0), Sync and Burn.

import { Interface, Wallet, ZeroAddress, ethers } from 'ethers';
import { encodeResult } from '../../harness/chain.ts';
import { v2Dex } from '../../harness/v2Dex.ts';
import type { Scenario } from '../../harness/world.ts';
import { lpTotalSupply } from './AUD-EXIT-014-rug.ts';

const ROUTER = new Interface([
    'function removeLiquidityETH(address token, uint256 liquidity, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline) returns (uint256 amountToken, uint256 amountETH)',
]);
const PAIR = new Interface([
    'event Transfer(address indexed from, address indexed to, uint256 value)',
    'event Sync(uint112 reserve0, uint112 reserve1)',
    'event Burn(address indexed sender, uint256 amount0, uint256 amount1, address indexed to)',
]);

export interface SplitPull {
    hash: string;
    block: number;
    /** Move the pair's state by the removal and deliver its other three logs. */
    rest(): void;
}

/** See the file header. */
export async function splitPull(sc: Scenario, opts: { removeBps: bigint }): Promise<SplitPull> {
    if (sc.dex.dexType !== 'v2') throw new Error('splitPull: a V2 scenario is required');
    const { node, reserves, pair, token, weth } = sc;
    const deployer = new Wallet(ethers.id(`realpath.deployer.${sc.chain}`));
    if (node.minedCount(deployer.address) < 1) throw new Error('splitPull: the deployer never launched the pair');
    const supply = await lpTotalSupply(sc);
    const liquidity = (supply * opts.removeBps) / 10_000n;
    const outWeth = (reserves.weth * liquidity) / supply;
    const outToken = (reserves.token * liquidity) / supply;
    const raw = await deployer.signTransaction({
        chainId: node.chainId,
        nonce: node.minedCount(deployer.address),
        to: sc.dex.routerAddress,
        value: 0n,
        gasLimit: 300_000n,
        type: 2,
        maxFeePerGas: 200_000_000_000n,
        maxPriorityFeePerGas: 2_000_000_000n,
        data: ROUTER.encodeFunctionData('removeLiquidityETH', [token, liquidity, 0n, 0n, deployer.address, BigInt(Math.floor(Date.now() / 1000) + 600)]),
    });
    const hash = node.addForeignTransaction(raw);
    const toPair = PAIR.encodeEventLog('Transfer', [deployer.address, pair, liquidity]);
    const block = node.mine({ include: [hash], logs: [{ address: pair, topics: toPair.topics, data: toPair.data, transactionHash: hash }] });
    return {
        hash,
        block,
        rest(): void {
            reserves.weth -= outWeth;
            reserves.token -= outToken;
            node.setRead(pair, 'totalSupply()', encodeResult(['uint256'], [supply - liquidity]));
            const wethIs0 = weth.toLowerCase() < token.toLowerCase();
            const [r0, r1] = wethIs0 ? [reserves.weth, reserves.token] : [reserves.token, reserves.weth];
            const [a0, a1] = wethIs0 ? [outWeth, outToken] : [outToken, outWeth];
            const burnLp = PAIR.encodeEventLog('Transfer', [pair, ZeroAddress, liquidity]);
            const sync = PAIR.encodeEventLog('Sync', [r0, r1]);
            const burn = PAIR.encodeEventLog('Burn', [v2Dex(sc.dex).routerAddress, a0, a1, v2Dex(sc.dex).routerAddress]);
            node.emitLogs([burnLp, sync, burn].map((e) => ({ address: pair, topics: e.topics, data: e.data, transactionHash: hash })));
        },
    };
}
