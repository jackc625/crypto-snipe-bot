// test/realpath/triage/fixtures/AUD-ANTIRUG-004-retry.ts
// Phase 24 plan 24-19 Task 2 (AUD-ANTIRUG-004, OD-45, D-40, D-57): helpers for the retry cases.
// Lives beside its tests; adds no behavior to the simulated node.
//
// - pullSecondV2: a 95 percent V2 liquidity removal on the pair of fixtures/AUD-TX-002-two-tokens.ts
//   secondV2Launch (T), mined from the scenario deployer key (funded) with the pair's own logs in
//   UniswapV2Pair order (Transfer holder->pair, Transfer pair->0x0, Sync, Burn to the router), the
//   reserves and totalSupply moving by the pair's pro-rata math.
// - driveBlocks: one block per block time for a bounded window (or until a condition holds); each
//   block includes every accepted public transaction of the wallet except the held ones, as the
//   network would (the same rule as AUD-TX-002.test.ts driveBlocks).

import { Interface, Wallet, ZeroAddress, ethers } from 'ethers';
import { encodeResult, type Submitted } from '../../harness/chain.ts';
import { stepFor, type Scenario } from '../../harness/world.ts';
import type { SecondV2Launch } from './AUD-TX-002-two-tokens.ts';

const ROUTER = new Interface([
    'function removeLiquidityETH(address token, uint256 liquidity, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline) returns (uint256 amountToken, uint256 amountETH)',
]);
const PAIR = new Interface([
    'event Transfer(address indexed from, address indexed to, uint256 value)',
    'event Sync(uint112 reserve0, uint112 reserve1)',
    'event Burn(address indexed sender, uint256 amount0, uint256 amount1, address indexed to)',
]);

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

/** See the file header. `supply` is T's LP totalSupply before the pull (secondV2Launch serves isqrt(weth*token) at launch). */
export async function pullSecondV2(
    sc: Scenario,
    t: SecondV2Launch,
    opts: { removeBps: bigint; supply?: bigint },
): Promise<{ hash: string; block: number; supplyAfter: bigint }> {
    const { node, weth } = sc;
    const supply = opts.supply ?? isqrt(ethers.parseEther('5') * ethers.parseEther('1000000'));
    const deployer = new Wallet(ethers.id(`realpath.deployer.${sc.chain}`));
    const liquidity = (supply * opts.removeBps) / 10_000n;
    const outWeth = (t.reserves.weth * liquidity) / supply;
    const outToken = (t.reserves.token * liquidity) / supply;
    const raw = await deployer.signTransaction({
        chainId: node.chainId,
        nonce: node.minedCount(deployer.address),
        to: t.dex.routerAddress,
        value: 0n,
        gasLimit: 300_000n,
        type: 2,
        maxFeePerGas: 200_000_000_000n,
        maxPriorityFeePerGas: 2_000_000_000n,
        data: ROUTER.encodeFunctionData('removeLiquidityETH', [t.token, liquidity, 0n, 0n, deployer.address, BigInt(Math.floor(Date.now() / 1000) + 600)]),
    });
    const hash = node.addForeignTransaction(raw);
    t.reserves.weth -= outWeth;
    t.reserves.token -= outToken;
    const supplyAfter = supply - liquidity;
    node.setRead(t.pair, 'totalSupply()', encodeResult(['uint256'], [supplyAfter]));
    const wethIs0 = weth.toLowerCase() < t.token.toLowerCase();
    const [r0, r1] = wethIs0 ? [t.reserves.weth, t.reserves.token] : [t.reserves.token, t.reserves.weth];
    const [a0, a1] = wethIs0 ? [outWeth, outToken] : [outToken, outWeth];
    const logs = [
        PAIR.encodeEventLog('Transfer', [deployer.address, t.pair, liquidity]),
        PAIR.encodeEventLog('Transfer', [t.pair, ZeroAddress, liquidity]),
        PAIR.encodeEventLog('Sync', [r0, r1]),
        PAIR.encodeEventLog('Burn', [t.dex.routerAddress, a0, a1, t.dex.routerAddress]),
    ];
    const block = node.mine({ include: [hash], logs: logs.map((e) => ({ address: t.pair, topics: e.topics, data: e.data, transactionHash: hash })) });
    return { hash, block, supplyAfter };
}

/** The wallet's public transactions the node holds as accepted, but those in `held`. */
function walletAccepted(sc: Scenario, held: ReadonlySet<string>): string[] {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted
        .filter((s) => s.route === 'public' && s.status === 'accepted' && (s.tx.from ?? '').toLowerCase() === w && !held.has(s.hash))
        .map((s) => s.hash);
}

/** See the file header. Returns whether `until` held. */
export async function driveBlocks(
    sc: Scenario,
    opts: { blockMs: number; forMs: number; held: Set<string>; until?: () => boolean; holdIf?: (s: Submitted) => boolean },
): Promise<boolean> {
    const end = Date.now() + opts.forMs;
    while (Date.now() < end) {
        if (opts.until?.()) return true;
        await stepFor(opts.blockMs, 50);
        for (const s of sc.node.submitted) if (opts.holdIf?.(s)) opts.held.add(s.hash);
        sc.node.mine({ include: walletAccepted(sc, opts.held) });
    }
    return opts.until?.() ?? false;
}
