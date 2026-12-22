// test/realpath/triage/AUD-TX-049.test.ts
// Phase 24 plan 24-26 Task 3 (AUD-TX-049, 24-REVIEW.md IN-25; D-17): two fee and signing faults of the
// public and relayed sends.
//
// Two claims, each in its own test (one claim per it):
//   - bloxroute-signs-hardcoded-chainid: src/utils/mevStrategies/bloxroute.ts signs every relayed
//     transaction with `chainId: 56n`, whatever chain its provider is on. On the real path: the real
//     BloxrouteMevStrategy, under the graph's real withNonceLock, sends a buy of the BSC scenario's token
//     through a provider configured as the bot's providers are (src/utils/provider.ts: a static network,
//     here chain 97, BSC testnet) on the scenario's RPC; the relay accepts what it is sent. Correct: the
//     relayed transaction is signed for the provider's chain (97). The send is then left to end by itself
//     (one attempt, its confirm window, then the cancel of its still-open nonce, AUD-TX-039, decided by a
//     chain-56 transfer of the wallet mined at that nonce) within a bounded 2-minute window of fake time.
//   - public-tip-above-leg-tip-ceiling: src/utils/mevStrategies/reconciliation.ts publicFeeOverrides (the
//     fee of the exit's public fallback sell and of the deliberate public buy) takes the node's
//     maxPriorityFeePerGas uncapped by the leg's tip ceiling. On the real path: an ETH scenario whose node
//     answers a 30 gwei priority fee, above MEV_SELL_MAX_PRIORITY_FEE_GWEI (25 in test/.env.test), read
//     through the scenario's own provider for the sell leg. Correct: the tip is held at the 25 gwei
//     ceiling (and maxFeePerGas keeps 2 x base fee + that tip).
//
// Converted to fixedBug with the fix: bloXroute signs for (await provider.getNetwork()).chainId, and publicFeeOverrides holds the node's tip at the leg's tip ceiling.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, it } from 'vitest';
import { Contract, JsonRpcProvider, Network, ethers } from 'ethers';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue } from '../harness/world.ts';
import { ROUTER_ABI } from '../../../src/infra/abis.ts';
import { must } from '../../helpers/must.ts';
import { readNow } from '../../../src/infra/guardReads.ts';

const GWEI = 1_000_000_000n;

describe("AUD-TX-049: bloXroute signs with a hardcoded chainId; the public tip is not capped by the leg's tip ceiling", () => {
    it(
        'bloxroute-signs-hardcoded-chainid: a bloXroute send through a chain-97 provider relays a transaction signed for chain 97',
        { timeout: 120_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
            const { node } = sc;
            const { BloxrouteMevStrategy } = await import('../../../src/submission/mev/bloxroute.ts');
            const { withNonceLock } = await import('../../../src/infra/concurrency/nonceAuthority.ts');
            // A provider configured as the bot's are (static network), for chain 97, on the scenario's RPC.
            const provider = new JsonRpcProvider(sc.ctx.chain.httpRpcUrl, Network.from(97), { staticNetwork: true });
            const wallet = sc.ctx.wallet.connect(provider);
            const router = new Contract(sc.dex.routerAddress, ROUTER_ABI);
            const deadline = Math.floor(Date.now() / 1000) + 60;
            const txRequest = {
                to: sc.dex.routerAddress,
                data: router.interface.encodeFunctionData('swapExactETHForTokens', [0n, [sc.ctx.chain.wethAddress, sc.token], wallet.address, deadline]),
                value: ethers.parseEther(sc.ctx.chain.snipeAmount),
                gasLimit: 300_000n,
            };
            const strategy = new BloxrouteMevStrategy(sc.ctx.chain.mevConfig, sc.ctx.chain);
            let ended = false;
            withNonceLock(sc.ctx.chain.name, wallet.address, () => strategy.sendTransaction(txRequest, wallet, provider, 0, undefined, { leg: 'buy' }), {
                op: 'buy.snipe',
            }).then(
                () => (ended = true),
                () => (ended = true),
            );
            await stepUntilTrue(() => node.submitted.length > 0, { what: 'the relay accepting the transaction', maxSteps: 20_000 });
            const relayed = must(node.submitted[0], 'relayed');
            // AUD-TX-039 (D-426): once its one attempt misses its window, the send cancels the still-open nonce with a
            // public 0-value transfer signed for the provider's chain (97), which this chain-56 node refuses, and
            // keeps the lock until the nonce is decided. Once that cancel reached the node, another 0-value
            // transfer of the wallet signed for chain 56 (the operator's own cancel from another tool) is mined at
            // the nonce, so the send ends by itself.
            const end = Date.now() + 2 * 60_000;
            let consumed = false;
            while (!readNow(() => ended) && Date.now() < end) {
                await stepFor(250, 50);
                if (!consumed && node.callLog.some((c) => c.method === 'eth_sendRawTransaction')) {
                    consumed = true;
                    const raw = await sc.ctx.wallet.signTransaction({
                        type: 0,
                        chainId: 56n,
                        nonce: relayed.tx.nonce,
                        to: wallet.address,
                        value: 0n,
                        data: '0x',
                        gasLimit: 21_000n,
                        gasPrice: 10n * GWEI,
                    });
                    node.mine({ include: [node.addForeignTransaction(raw)] });
                }
            }

            // closes-finding: AUD-TX-049
            fixedBug(ctx, 'AUD-TX-049', {
                claim: 'bloxroute-signs-hardcoded-chainid',
                correct: { route: 'bloxroute', chainId: '97', sendEnded: true },
                actual: { route: relayed.route, chainId: String(relayed.tx.chainId), sendEnded: ended },
            });
        },
    );

    it(
        'public-tip-above-leg-tip-ceiling: with the node answering a 30 gwei priority fee, the public sell fee holds the tip at the 25 gwei sell tip ceiling',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const { publicFeeOverrides, latestFeeMarket } = await import('../../../src/submission/mev/reconciliation.ts');
            sc.node.setFees({ maxPriorityFeePerGas: 30n * GWEI });
            const ceiling = BigInt(process.env.MEV_SELL_MAX_PRIORITY_FEE_GWEI ?? '') * GWEI;
            const fee = await stepUntil(publicFeeOverrides(sc.ctx, 'sell'), { maxSteps: 2_000 });
            const market = await stepUntil(latestFeeMarket(sc.ctx), { maxSteps: 2_000 });
            const base = market.kind === 'eip1559' ? market.baseFeeWei : 0n;
            const tip = fee.type === 2 ? fee.maxPriorityFeePerGas : null;
            const maxFee = fee.type === 2 ? fee.maxFeePerGas : null;

            // closes-finding: AUD-TX-049
            fixedBug(ctx, 'AUD-TX-049', {
                claim: 'public-tip-above-leg-tip-ceiling',
                correct: { ceilingGwei: '25', tipGwei: '25', maxFeeIsTwoBasePlusTip: true },
                actual: {
                    ceilingGwei: (ceiling / GWEI).toString(),
                    tipGwei: tip === null ? null : ethers.formatUnits(tip, 'gwei').replace(/\.0$/, ''),
                    maxFeeIsTwoBasePlusTip: tip !== null && maxFee === 2n * base + tip,
                },
            });
        },
    );
});
