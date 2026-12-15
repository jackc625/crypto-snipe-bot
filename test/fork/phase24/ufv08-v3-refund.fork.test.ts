// test/fork/phase24/ufv08-v3-refund.fork.test.ts
// Phase 24 plan 24-04 Task 5 — UFV-08 (finding AUD-BUY-033, D-52 "one obvious fix", premise check D-49).
//
// The question (.planning/audit/inputs/unrun-fork-verifications.json, UFV-08): when a V3 snipe sends
// SwapRouter02 multicall(deadline, [exactInputSingle(amountIn = the snipe amount, sqrtPriceLimitX96 0)])
// with value = amountIn into a pool whose in-range liquidity fills only part of amountIn, does the
// router keep the unspent ETH, and does refundETH() called by an unrelated address receive it?
// D-52's fix for AUD-BUY-033 adds refundETH() to the same multicall; its premise is that the router
// keeps the ETH without it and that the fixed shape leaves none.
//
// The pool: a REAL Uniswap V3 pool created on the fork through the real factory and position manager,
// for WETH and a fresh FakeToken, with one position of 0.01 WETH + 0.01 token in ticks [-200, 200] at
// 1:1, so a 0.05 ETH buy is guaranteed to be only partly filled (a launched pool's depth cannot be
// guaranteed without reading it first). Three scenarios from one state (evm_snapshot / evm_revert):
//   (1) the bot's shape, multicall(deadline, [exactInputSingle]) with value 0.05 ETH: the router's ETH
//       balance after, and what the wallet spent;
//   (2) after (1), refundETH() from an unrelated impersonated address: what it received;
//   (3) the D-52 fix shape, multicall(deadline, [exactInputSingle, refundETH]): the router's ETH after
//       (expected 0) and the ETH refunded to the wallet.
// Asserts only that the scenarios ran and recorded their answers.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ethers } from 'ethers';
import { pinFork, recordForkResult } from './forkResults.ts';
import {
    WETH,
    V3_SWAP_ROUTER02,
    V3_ROUTER02_ABI,
    localForkProvider,
    forkWallet,
    prepareFork,
    deployFakeToken,
    createThinV3Pool,
    deadlineFrom,
    sendAndWait,
    impersonate,
    stopImpersonating,
    evmSnapshot,
    evmRevert,
} from './forkKit.ts';

const AMOUNT_IN = ethers.parseEther('0.05');
const FEE = 10000;
/** The settled mainnet block (PEPE fixture settledForkBlock) on which the thin pool is built. */
const BLOCK = 17065792;
/** An address with no code and no role in the swap (the "unrelated caller"). */
const STRANGER = ethers.getAddress('0x00000000000000000000000000000000000b0b08');

let provider: ethers.JsonRpcProvider;
let wallet: ethers.Wallet;

beforeAll(() => {
    provider = localForkProvider();
    wallet = forkWallet(provider);
});

afterAll(() => {
    provider.destroy();
});

describe('UFV-08: SwapRouter02 keeps unspent ETH on a partial V3 fill (AUD-BUY-033, D-52)', () => {
    it('partial fill: router ETH after the bot-shaped multicall, a stranger refundETH, and the multicall with refundETH', { timeout: 600_000 }, async (ctx) => {
        const forkBlock = await pinFork(provider, BLOCK, 'UFV-08');
        await prepareFork(provider, wallet);
        const token = await deployFakeToken(wallet, 'UFV08', ethers.parseEther('1000000'));
        const tokenAddress = await token.getAddress();
        const built = await createThinV3Pool(wallet, tokenAddress, FEE, -200, 200, ethers.parseEther('0.01'), ethers.parseEther('0.01'));

        const iface = new ethers.Interface(V3_ROUTER02_ABI);
        const router = new ethers.Contract(V3_SWAP_ROUTER02, V3_ROUTER02_ABI, wallet);
        const swapCall = iface.encodeFunctionData('exactInputSingle', [
            { tokenIn: WETH, tokenOut: tokenAddress, fee: FEE, recipient: wallet.address, amountIn: AMOUNT_IN, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n },
        ]);
        const refundCall = iface.encodeFunctionData('refundETH', []);
        const routerEthBefore = await provider.getBalance(V3_SWAP_ROUTER02);
        const snap = await evmSnapshot(provider);

        // (1) the bot's shape: no refund in the batch.
        const deadline = await deadlineFrom(provider);
        const walletBefore = await provider.getBalance(wallet.address);
        const botShape = await sendAndWait(
            () =>
                router.getFunction('multicall(uint256,bytes[])')(deadline, [swapCall], {
                    value: AMOUNT_IN,
                    gasLimit: 2_000_000n,
                }) as Promise<ethers.TransactionResponse>,
        );
        if (botShape.reverted || !botShape.receipt) throw new Error(`UFV-08 setup: the bot-shaped multicall reverted: ${botShape.reason ?? 'status 0'}`);
        const walletSpent = walletBefore - (await provider.getBalance(wallet.address)) - botShape.receipt.gasUsed * botShape.receipt.gasPrice;
        const routerEthAfterBotShape = await provider.getBalance(V3_SWAP_ROUTER02);

        // (2) an unrelated address calls refundETH().
        const stranger = await impersonate(provider, STRANGER);
        const strangerBefore = await provider.getBalance(STRANGER);
        const r2 = await sendAndWait(() => stranger.sendTransaction({ to: V3_SWAP_ROUTER02, data: refundCall, gasLimit: 200_000n }));
        await stopImpersonating(provider, STRANGER);
        const strangerGas = r2.receipt ? r2.receipt.gasUsed * r2.receipt.gasPrice : 0n;
        const strangerReceived = (await provider.getBalance(STRANGER)) - strangerBefore + strangerGas;
        const routerEthAfterStrangerRefund = await provider.getBalance(V3_SWAP_ROUTER02);

        // (3) the D-52 fix shape, from the same starting state.
        await evmRevert(provider, snap);
        const walletBefore3 = await provider.getBalance(wallet.address);
        const fixShape = await sendAndWait(
            async () =>
                router.getFunction('multicall(uint256,bytes[])')(await deadlineFrom(provider), [swapCall, refundCall], {
                    value: AMOUNT_IN,
                    gasLimit: 2_000_000n,
                }) as Promise<ethers.TransactionResponse>,
        );
        const walletSpent3 = fixShape.receipt
            ? walletBefore3 - (await provider.getBalance(wallet.address)) - fixShape.receipt.gasUsed * fixShape.receipt.gasPrice
            : null;
        const routerEthAfterFixShape = await provider.getBalance(V3_SWAP_ROUTER02);

        recordForkResult(ctx, {
            id: 'UFV-08',
            forkBlock,
            result: {
                amountIn: AMOUNT_IN,
                pool: built.pool,
                routerEthBefore,
                walletSpentBotShape: walletSpent,
                routerEthAfterBotShape,
                strangerRefundReverted: r2.reverted,
                strangerReceivedWei: strangerReceived,
                routerEthAfterStrangerRefund,
                fixShapeReverted: fixShape.reverted,
                fixShapeRevertReason: fixShape.reason,
                walletSpentFixShape: walletSpent3,
                routerEthAfterFixShape,
            },
            detail: 'real V3 pool built on the fork (0.01 WETH + 0.01 token in range); 0.05 ETH buy; bot shape vs multicall with refundETH',
        });
        expect(ctx.task.meta.forkResults?.some((r) => r.id === 'UFV-08')).toBe(true);
    });
});
