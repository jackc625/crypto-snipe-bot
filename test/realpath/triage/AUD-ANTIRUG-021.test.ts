// test/realpath/triage/AUD-ANTIRUG-021.test.ts
// Phase 24 plan 24-03 Task 7 (R3, AC-16; card OD-47 / D-40): AUD-ANTIRUG-021, LP Transfer logs use
// their own `to` address as the withdrawal destination, so an allowlisted withdrawal can still trip
// the exit.
//
// The sites (re-read at HEAD), src/anti-rug/detector.ts: decodeDestination takes a V2 Pair Burn's
// `to` (topics[2]) and a V2 Pair Transfer's `to` (topics[2]) alike as "the destination";
// evaluateRugSignals evaluates every Burn and every Transfer on the pair as its own V2 multi-signal
// event, and evaluateV2MultiSignal suppresses an event only when ITS destination is on the V2
// allowlist (antirug.allowlist-hit). One removal emits, in UniswapV2Pair order, Transfer(holder ->
// pair) for the router's transferFrom, Transfer(pair -> 0x0) for burn()'s _burn, Sync, and
// Burn(sender, amount0, amount1, to): only the Burn names where the withdrawn tokens go.
//
// What the allowlist already covers (the plan's first case, checked from the code): an LP move
// INTO a locker or to 0xdEaD is a Transfer(holder -> locker / dead) that leaves the LP supply
// unchanged, so signal 1 (supply removed above the threshold) cannot trip on it, and its
// destination is allowlisted anyway. That case never trips, so it is not claimed.
//
// Claim proven here, lp-transfer-to-used-as-destination: a removal whose withdrawal destination is
// an allowlisted locker (the Burn's `to` is the Unicrypt UniLockerV2 ETH address on the V2
// allowlist, as when the locker contract removes the liquidity it holds to itself) still trips,
// through the removal's two LP Transfer logs, whose `to` is the pair and the zero address. Real
// ETH V2 snipe, bought and armed, dry run (default ETH settings, confirm 1 block); the removal is
// a real router removeLiquidity of 95 percent of the LP supply called through the locker, mined
// with the pair's own logs (real encoders), the reserves and totalSupply moving by the pair's
// pro-rata math. STOP_LOSS_PCT=99 keeps the routine stop-loss out of it, so only anti-rug acts.
// Correct (D-40: the destination is taken from the Burn of the same removal): every log of this
// removal is judged by the locker destination and nothing is dispatched. Today: the Burn is
// suppressed (allowlist hit) but each LP Transfer is judged by its own `to` and dispatched.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, Wallet, ZeroAddress, ethers, getAddress } from 'ethers';
import { encodeResult } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, type Scenario } from '../harness/world.ts';
import { buyAndMine, listen, opEntries, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { lpTotalSupply } from './fixtures/AUD-EXIT-014-rug.ts';

const PAIR = new Interface([
    'event Transfer(address indexed from, address indexed to, uint256 value)',
    'event Sync(uint112 reserve0, uint112 reserve1)',
    'event Burn(address indexed sender, uint256 amount0, uint256 amount1, address indexed to)',
]);
const ROUTER = new Interface([
    'function removeLiquidity(address tokenA, address tokenB, uint256 liquidity, uint256 amountAMin, uint256 amountBMin, address to, uint256 deadline)',
]);
/** Unicrypt UniLockerV2 ETH, on the hardcoded V2 allowlist (src/chainRegistry.ts). */
const UNICRYPT_V2_ETH = getAddress('0x59d7d55ddc58494fbbbca29904f108ece82ac7fb');

/**
 * The deployer has the locker remove `removeBps` of the LP supply through the router to the
 * locker itself (the locker holds the LP; the withdrawn tokens go to the locker).
 */
async function lockerWithdrawal(sc: Scenario<'v2'>, removeBps: bigint): Promise<{ hash: string; block: number }> {
    const { node, reserves, pair, token, weth } = sc;
    const deployer = new Wallet(ethers.id(`realpath.deployer.${sc.chain}`));
    const supply = await lpTotalSupply(sc);
    const liquidity = (supply * removeBps) / 10_000n;
    const outWeth = (reserves.weth * liquidity) / supply;
    const outToken = (reserves.token * liquidity) / supply;
    const data = ROUTER.encodeFunctionData('removeLiquidity', [token, weth, liquidity, 0n, 0n, UNICRYPT_V2_ETH, BigInt(Math.floor(Date.now() / 1000) + 600)]);
    const raw = await deployer.signTransaction({
        chainId: node.chainId,
        nonce: node.minedCount(deployer.address),
        to: UNICRYPT_V2_ETH,
        value: 0n,
        gasLimit: 400_000n,
        type: 2,
        maxFeePerGas: 200_000_000_000n,
        maxPriorityFeePerGas: 2_000_000_000n,
        data,
    });
    const hash = node.addForeignTransaction(raw);
    reserves.weth -= outWeth;
    reserves.token -= outToken;
    node.setRead(pair, 'totalSupply()', encodeResult(['uint256'], [supply - liquidity]));
    const wethIs0 = weth.toLowerCase() < token.toLowerCase();
    const [r0, r1] = wethIs0 ? [reserves.weth, reserves.token] : [reserves.token, reserves.weth];
    const [a0, a1] = wethIs0 ? [outWeth, outToken] : [outToken, outWeth];
    const logs = [
        PAIR.encodeEventLog('Transfer', [UNICRYPT_V2_ETH, pair, liquidity]),
        PAIR.encodeEventLog('Transfer', [pair, ZeroAddress, liquidity]),
        PAIR.encodeEventLog('Sync', [r0, r1]),
        PAIR.encodeEventLog('Burn', [sc.dex.routerAddress, a0, a1, UNICRYPT_V2_ETH]),
    ];
    const block = node.mine({ include: [hash], logs: logs.map((e) => ({ address: pair, topics: e.topics, data: e.data, transactionHash: hash })) });
    return { hash, block };
}

describe('AUD-ANTIRUG-021: the V2 LP Transfer destination', () => {
    it(
        'lp-transfer-to-used-as-destination: a 95 percent removal whose withdrawal goes to an allowlisted locker is suppressed for its Burn but dispatched through its two LP Transfer logs',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = (await createScenario({ chain: 'eth', dexType: 'v2', overrides: { STOP_LOSS_PCT: '99' } })) as Scenario<'v2'>;
            await listen(sc);
            await buyAndMine(sc);
            await waitAntiRugArmed(sc);
            expect(sc.ctx.chain.antiRug.allowlistV2.some((e) => getAddress(e.address) === UNICRYPT_V2_ETH)).toBe(true);
            expect(sc.ctx.chain.antiRug.liveExecute).toBe(false);
            const fromLog = recordedLogs().length;
            const removal = await lockerWithdrawal(sc, 9_500n);
            // The confirm block, then time for the gates.
            await stepFor(12_000);
            sc.node.mine();
            await stepFor(12_000);
            const dispatched = opEntries('antirug.dry-run.would-have-sold', fromLog).map((e) =>
                String((e.signals as { destination?: string } | undefined)?.destination ?? '').toLowerCase(),
            );
            // Reachability: the Burn of this removal reached the evaluation and was judged by its `to`.
            expect(opEntries('antirug.allowlist-hit', fromLog).some((e) => e.destination === UNICRYPT_V2_ETH.toLowerCase())).toBe(true);
            expect(sc.node.logs.filter((l) => l.transactionHash === removal.hash && l.address === sc.pair.toLowerCase())).toHaveLength(4);

            // closes-finding: AUD-ANTIRUG-021
            fixedBug(ctx, 'AUD-ANTIRUG-021', {
                claim: 'lp-transfer-to-used-as-destination',
                correct: { allowlistedWithdrawalDispatched: false },
                actual: { allowlistedWithdrawalDispatched: dispatched.length > 0 },
            });
            // Details (plan 24-19 Task 3): both LP Transfers waited for the Burn, and the one allowlist
            // hit is the Burn's, which judged the whole removal.
            expect(opEntries('antirug.event.awaiting-burn', fromLog)).toHaveLength(2);
            expect(opEntries('antirug.allowlist-hit', fromLog)).toHaveLength(1);
            expect(ZeroAddress).toBe('0x0000000000000000000000000000000000000000');
        },
    );
});
