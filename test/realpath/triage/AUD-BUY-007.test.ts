// test/realpath/triage/AUD-BUY-007.test.ts
// Phase 23 plan 23-13 Task 3 (AUDIT-02, D-07, D-08, D-NONCE-AUTHORITY-ALL): AUD-BUY-007 (S1, RC-16,
// ESC-CENSUS-01 "keep s1"), the dead "simulation" that really signs.
//
// The finding: src/utils/tokenSafety.ts simulateSell connects the token contract to the Wallet
// signer and calls approve(CONFIG.routerAddress, balance), a real signed transaction of the whole
// token balance, outside withNonceLock; only the swap that follows is a staticCall. Nothing calls it
// today (it is still imported into src/bot.ts), so the harm is a re-wiring trap: anything that calls
// a function named simulateSell signs an approve that can take the nonce of a live buy or sell.
//
// How: the real simulateSell, from the graph's own tokenSafety module, is called on the fake chain
// (an ETH scenario, so CONFIG.routerAddress is the scenario's Uniswap V2 router) for a wallet that
// really holds the token: another holder signs a real ERC-20 transfer to the bot's wallet and it is
// mined (fixtures/AUD-API-001-dashboard-sell.ts incomingHolder). While the call runs, the test holds
// the wallet's own nonce lock through the graph's real withNonceLock (fixtures/AUD-TX-002-lock.ts),
// so a signing that waited for the lock could not happen inside the window: what is signed while the
// lock is held was signed outside it. The window is bounded (60 s of fake time), then the lock is
// released and the call allowed to finish.
//   Correct:  { signed: [], signedWhileNonceLockHeld: 0 }: a simulation signs no transaction.
//   Observed: one public approve(router, the whole held balance) to the token, signed while the
//             wallet's nonce lock was held.
// The router answers the swap's eth_call as the real Uniswap V2 router does at the latest block: the
// approve is still pending (not mined), so the router's transferFrom fails with "TransferHelper:
// TRANSFER_FROM_FAILED"; simulateSell catches it, logs its "Sell simulation failed" warning and
// returns false. Both are asserted after the marker (the warning is this finding's own behavior). A
// real node answers the same way, so even as a check the function reports a sellable token unsellable.
//
// Phase 24/29 reading: deleting simulateSell (and its bot.ts import), the recommendation, flips the
// claim to "looks fixed": a module without the function signs nothing, recorded as the correct value
// (shown by a fix-shaped mutation, src restored byte for byte). A version that takes the nonce lock
// and still signs reads "the failure changed", not fixed: a simulation must not sign at all. This
// entry feeds the census exception list in plan 23-17 (its one src exception, tokenSafety
// simulateSell contract.approve).
//
// Fixed by plan 24-11 Task 11 (D-52, card-less "one obvious fix"; CAP-16, AC-34, AC-12): simulateSell
// is deleted from src/utils/tokenSafety.ts with its src/bot.ts import, and the dead bot.ts
// maybeApproveForChain (its own unlocked-by-construction approve, census row "dead") with it. The
// claim is a fixedBug call (correct unchanged): with the function gone nothing can sign through it.
// The second claim, dead-signing-functions-still-defined, is the deletion itself, checked through
// the TypeScript AST of every src/ module (test/helpers/sourceGraph.ts) and the graph module's own
// exports, never a source-text grep: no declaration, export or import of either function remains.
// The R2 proof restores the deleted code (AC-12) and both claims fail on their labels there.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import * as ts from 'typescript';
import { Interface, getAddress } from 'ethers';
import { loadRepoModules } from '../../helpers/sourceGraph.ts';
import { revertReason, type Submitted } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepUntil, stepUntilTrue } from '../harness/world.ts';
import { incomingHolder, stepUntilOrFor } from './fixtures/AUD-API-001-dashboard-sell.ts';
import { graphWithNonceLock } from './fixtures/AUD-TX-002-lock.ts';
import { must } from '../../helpers/must.ts';

const ERC20 = new Interface(['function approve(address spender, uint256 amount) returns (bool)']);
const ROUTER = new Interface([
    'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
]);
const APPROVE = must(ERC20.getFunction('approve'), "ERC20.getFunction('approve')").selector;
const SWAP = must(
    ROUTER.getFunction('swapExactTokensForETHSupportingFeeOnTransferTokens'),
    "ROUTER.getFunction('swapExactTokensForETHSupportingFeeOnTransferTokens')",
);

/** The tokens the other holder has, and what it sends to the bot's wallet. */
const HOLDER_BALANCE = 1_000_000n * 10n ** 18n;
const HELD = 12_345n * 10n ** 18n;
/** The bounded observation window while the test holds the wallet's nonce lock (fake time). */
const WINDOW_MS = 60_000;

interface SignedTx {
    route: Submitted['route'];
    to: string;
    call: string;
    spender: string | null;
    amount: bigint | null;
}

function decodeSigned(s: Submitted): SignedTx {
    const to = s.tx.to ? getAddress(s.tx.to) : '';
    if (s.tx.data.slice(0, 10) === APPROVE) {
        const a = ERC20.decodeFunctionData('approve', s.tx.data);
        return { route: s.route, to, call: 'approve', spender: getAddress(a[0] as string), amount: a[1] as bigint };
    }
    return { route: s.route, to, call: s.tx.data.slice(0, 10), spender: null, amount: null };
}

type SimulateSell = (tokenAddress: string, wallet: unknown) => Promise<boolean>;

describe('AUD-BUY-007: the dead simulateSell signs a real approve of the whole balance, outside the nonce lock', () => {
    it(
        'simulate-sell-signs-approve-outside-nonce-lock: calling simulateSell on a held token signs one approve while the wallet lock is held',
        { timeout: 60_000 },
        async (ctx) => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            // Plan 27-17 (OD-63): the legacy CONFIG module is gone; the router and WETH addresses simulateSell
            // used were the ETH template's Uniswap V2 ones (the legacy module said so), read from the template.
            const { CHAIN_TEMPLATES } = await import('../../../src/chain/index.ts');
            const uniswapV2 = must(CHAIN_TEMPLATES.eth, 'CHAIN_TEMPLATES.eth').dexes.find((d) => d.name === 'uniswap-v2') as { routerAddress: string };
            // The ETH scenario's V2 router is the legacy routerAddress simulateSell uses.
            expect(getAddress(sc.dex.routerAddress)).toBe(getAddress(uniswapV2.routerAddress));
            expect(getAddress(sc.weth)).toBe(getAddress(must(CHAIN_TEMPLATES.eth, 'CHAIN_TEMPLATES.eth').wethAddress));
            const router = getAddress(uniswapV2.routerAddress);
            const wallet = sc.wallet.address.toLowerCase();
            const fromWallet = (from: number): Submitted[] => sc.node.submitted.slice(from).filter((s) => s.tx.from?.toLowerCase() === wallet);

            // A held token: a real transfer from another holder, mined.
            const holder = incomingHolder(sc, { bought: 0n, holding: HOLDER_BALANCE });
            const { hash } = await holder.send(HELD);
            sc.node.mine({ include: [hash] });
            expect(sc.node.isMined(hash)).toBe(true);

            // The router's answer to the swap's eth_call, as the real router gives it at the latest
            // block: transferFrom needs a mined allowance of at least amountIn.
            const minedAllowance = (): bigint => {
                let allowance = 0n;
                for (const s of sc.node.submitted) {
                    if (
                        s.status !== 'mined' ||
                        s.tx.from?.toLowerCase() !== wallet ||
                        !s.tx.to ||
                        getAddress(s.tx.to) !== getAddress(sc.token) ||
                        s.tx.data.slice(0, 10) !== APPROVE
                    )
                        continue;
                    const a = ERC20.decodeFunctionData('approve', s.tx.data);
                    if (getAddress(a[0] as string) === router) allowance = a[1] as bigint;
                }
                return allowance;
            };
            sc.node.setRead(router, SWAP.format('sighash'), ({ args }) =>
                minedAllowance() < (args[0] as bigint) ? revertReason('TransferHelper: TRANSFER_FROM_FAILED') : '0x',
            );

            // Hold the wallet's nonce lock (the graph's own withNonceLock) for the window.
            const withNonceLock = await graphWithNonceLock();
            let entered = false;
            let release!: () => void;
            const gate = new Promise<void>((r) => {
                release = r;
            });
            const lockHeld = withNonceLock(sc.ctx.chain.name, sc.wallet.address, async () => {
                entered = true;
                await gate;
            });
            await stepUntilTrue(() => entered, { what: 'the test taking the wallet nonce lock' });

            const fromSubmit = sc.node.submitted.length;
            const fromLog = recordedLogs().length;
            const fromCall = sc.node.callLog.length;
            // The graph's own module instance (loadGraph reset the registry, then imported the graph).
            const tokenSafety = (await import('../../../src/safety/tokenSafety.ts')) as unknown as Record<string, unknown>;
            const simulateSell = tokenSafety.simulateSell as SimulateSell | undefined;
            let settled = false;
            let signedWhileNonceLockHeld = 0;
            if (typeof simulateSell === 'function') {
                const call = simulateSell(sc.token, sc.wallet).then((v) => {
                    settled = true;
                    return v;
                });
                await stepUntilOrFor(() => settled, WINDOW_MS);
                signedWhileNonceLockHeld = fromWallet(fromSubmit).length;
                release();
                await stepUntil(lockHeld);
                await stepUntil(call);
            } else {
                // The recommended fix deleted the function: nothing can sign through it.
                release();
                await stepUntil(lockHeld);
            }
            const signed = fromWallet(fromSubmit).map(decodeSigned);

            // closes-finding: AUD-BUY-007
            fixedBug(ctx, 'AUD-BUY-007', {
                claim: 'simulate-sell-signs-approve-outside-nonce-lock',
                correct: { signed: [] as SignedTx[], signedWhileNonceLockHeld: 0 },
                actual: { signed, signedWhileNonceLockHeld },
            });

            // Counterparts of the old detail pins (the call settled inside the window, the approve took
            // the next nonce and stayed pending, the router eth_call reverted, the warning and false):
            // the graph's tokenSafety module has no simulateSell, nothing was sent, no router swap was
            // simulated and no "Sell simulation failed" warning was logged.
            expect(simulateSell).toBeUndefined();
            expect(sc.node.submitted.length).toBe(fromSubmit);
            expect(
                sc.node.callLog.slice(fromCall).filter((c) => c.method === 'eth_call' && c.to === router.toLowerCase() && c.selector === SWAP.selector),
            ).toHaveLength(0);
            expect(
                recordedLogs()
                    .slice(fromLog)
                    .filter((l) => l.msg === 'Sell simulation failed'),
            ).toHaveLength(0);
        },
    );

    it('dead-signing-functions-still-defined: no src module declares, exports or imports simulateSell or maybeApproveForChain', async (ctx) => {
        const NAMES = new Set(['simulateSell', 'maybeApproveForChain']);
        const declarations: string[] = [];
        const imports: string[] = [];
        for (const mod of loadRepoModules(['src']).values()) {
            const visit = (node: ts.Node): void => {
                const named = (n: ts.Node & { name?: ts.Node }): string | null =>
                    n.name && ts.isIdentifier(n.name) && NAMES.has(n.name.text) ? n.name.text : null;
                if (ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node) || ts.isMethodDeclaration(node)) {
                    const n = named(node);
                    if (n) declarations.push(`${mod.file}:${n}`);
                }
                if (ts.isImportSpecifier(node) && NAMES.has((node.propertyName ?? node.name).text))
                    imports.push(`${mod.file}:${(node.propertyName ?? node.name).text}`);
                ts.forEachChild(node, visit);
            };
            visit(mod.sf);
            for (const e of mod.exports) if (NAMES.has(e)) declarations.push(`${mod.file}:export ${e}`);
        }
        // The graph's own module instance agrees (what the realpath graph would call).
        const tokenSafety = (await import('../../../src/safety/tokenSafety.ts')) as unknown as Record<string, unknown>;
        const exported = Object.keys(tokenSafety).filter((k) => NAMES.has(k));
        // closes-finding: AUD-BUY-007
        fixedBug(ctx, 'AUD-BUY-007', {
            claim: 'dead-signing-functions-still-defined',
            correct: { declarations: [] as string[], imports: [] as string[], tokenSafetyExports: [] as string[] },
            actual: { declarations: [...new Set(declarations)].sort(), imports: imports.sort(), tokenSafetyExports: exported },
        });
    });
});
