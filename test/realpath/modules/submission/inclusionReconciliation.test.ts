// test/realpath/modules/submission/inclusionReconciliation.test.ts
// Phase 28 plan 28-20 (TEST-06, D-07, D-08; AUD-TESTU-009, the V3 half of AUD-TESTU-004): inclusion reconciliation
// and the buy paths that record what it decides (src/submission/mev/reconciliation.ts submitWithReconciliation, the
// three strategies, src/execution/snipeV2.ts and snipeV3.ts through src/execution/submitBuy.ts submitBuyTx).
// Rewritten from test/unit/mevStrategies/inclusionReconciliation.test.ts, which faked the Flashbots library, ethers'
// FetchRequest, the tx manager, the database and every safety check, cast hand-built providers, wallets and chain
// contexts to src and ethers types, and checked the buy row's hash on a copy of the insert written inside the test
// (AUD-TESTU-009). The old file's header still called every case a skipped placeholder (AUD-TESTU-013); this file
// replaces it.
//
// Here every case runs the real code on the scenario graph against the FakeNode and its relay:
// - the real V2 and V3 snipe handlers, from the launch log to a landed buy: the trades row records the hash of the
//   transaction the wallet signed (never 'mev_bundle'); the V3 snipe waits on the wallet's real withNonceLock while
//   another op holds it (the V2 snipe's wait is test/realpath/modules/buy/buyNonceLock.test.ts);
// - the V2 safety bank sends no swap of its own (STOP-THE-LINE-03): its swap simulation is an eth_call only;
// - the fee each strategy actually signs at a market rate far above the buy ceiling (CR-01), read from the signed
//   transaction the node or relay received;
// - a bundle mined reverted, and a wallet that cannot cover the buy and its reserved exit (sendTxWithRetry).
// Cases of the old file that a real-path test already checks are listed in 28-PRUNE-LIST.md with that test.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { Interface, id, parseEther, parseUnits } from 'ethers';
import * as ts from 'typescript';
import { must } from '../../../helpers/must.ts';
import { loadRepoModules } from '../../../helpers/sourceGraph.ts';
import { REVERT_EMPTY, encodeResult, labelAddress, type Submitted } from '../../harness/chain.ts';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { driveChain } from '../../triage/fixtures/AUD-API-001-dashboard-sell.ts';
import { listen, msgLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { graphWithNonceLock, settleAntiRugArming } from '../../triage/fixtures/AUD-TX-002-lock.ts';
import { bundles, drive, graphModules, ops, publicSends, relayCalls, track } from './sendRun.ts';

const GWEI = 1_000_000_000n;
const DEAD = '0x000000000000000000000000000000000000dEaD';
const TARGET = labelAddress('submission-recon.target');
const ERC20 = new Interface(['function approve(address,uint256)']);
const APPROVE = id('approve(address,uint256)').slice(0, 10);
const SWAP_ETH_FOR_TOKENS = id('swapExactETHForTokens(uint256,address[],address,uint256)').slice(0, 10);

function walletTxs(sc: Scenario): Submitted[] {
    const w = sc.wallet.address.toLowerCase();
    return sc.node.submitted.filter((s) => (s.tx.from ?? '').toLowerCase() === w);
}

function buyRows(sc: Scenario): Array<{ tx_hash: string; status: string }> {
    return sc.graph.db.prepare("SELECT tx_hash, status FROM trades WHERE action = 'buy' AND token = ?").all(sc.token.toLowerCase()) as Array<{
        tx_hash: string;
        status: string;
    }>;
}

/** The wallet's approvals of the scenario token, in order. */
function approvals(sc: Scenario): Submitted[] {
    return walletTxs(sc).filter((s) => (s.tx.to ?? '').toLowerCase() === sc.token.toLowerCase() && s.tx.data.startsWith(APPROVE));
}

function alertsMatching(re: RegExp): string[] {
    return recordedAlerts()
        .map((a) => a.message)
        .filter((m) => re.test(m));
}

/** sendTxWithRetry on the scenario chain (the buy leg), inside the wallet lock; `tx` is the request the builder yields. */
async function sendWithRetry(sc: Scenario, tx: { to: string; value: bigint; data: string; gasLimit: bigint }, maxRetries: number, gasMultiplier?: number) {
    const m = await graphModules();
    return track(
        m.lock.withNonceLock(
            sc.ctx.chain.name,
            sc.ctx.wallet.address,
            () => m.tx.sendTxWithRetry(async () => ({ ...tx }), sc.ctx, maxRetries, undefined, undefined, gasMultiplier),
            { op: 'buy.snipe' },
        ),
    );
}

/** A transaction the strategy's own pre-send simulation (eth_call) passes: an approve the target answers true to. */
function approveTx(sc: Scenario): { to: string; value: bigint; data: string; gasLimit: bigint } {
    sc.node.setRead(TARGET, 'approve(address,uint256)', () => encodeResult(['bool'], [true]));
    return { to: TARGET, value: 0n, data: ERC20.encodeFunctionData('approve', [DEAD, 1n]), gasLimit: 200_000n };
}

/** Line numbers (1-based) of identifiers and string literals in sf whose text is exactly name. */
function linesNaming(sf: ts.SourceFile, name: string): number[] {
    const lines: number[] = [];
    const visit = (n: ts.Node): void => {
        if ((ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && n.text === name) {
            lines.push(sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1);
        }
        ts.forEachChild(n, visit);
    };
    visit(sf);
    return lines;
}

describe('D-RECORD-REAL-HASH: the real snipe handlers record the hash of the buy the wallet signed', () => {
    it(
        'V2: a launch the safety bank passes is bought once and the landed buy row records the signed hash; the safety simulation sent no swap (STOP-THE-LINE-03) and approve-at-buy sends one approval',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            await listen(sc);
            await sc.fireNewPair();
            await driveChain(sc, {
                mode: 'land',
                until: () => buyRows(sc).length === 1 && approvals(sc).length === 1,
                what: 'the snipe landing and its approval',
            });

            const router = sc.dex.routerAddress.toLowerCase();
            const swaps = walletTxs(sc).filter((s) => (s.tx.to ?? '').toLowerCase() === router && s.tx.data.startsWith(SWAP_ETH_FOR_TOKENS));
            expect(swaps.map((s) => [s.route, sc.node.statusOf(s.hash)])).toEqual([['bundle', 'mined']]);
            const [buy] = swaps;
            expect(buyRows(sc)).toEqual([{ tx_hash: must(buy, 'the buy').hash, status: 'pending' }]);
            expect(buyRows(sc).map((r) => r.tx_hash)).not.toContain('mev_bundle');
            // The safety bank's swap simulation is a read of the router (eth_call), never a sent transaction.
            const simulations = sc.node.callLog.filter((c) => c.method === 'eth_call' && c.to === router && c.selector === SWAP_ETH_FOR_TOKENS);
            expect(simulations.length).toBeGreaterThan(0);
            expect(approvals(sc)).toHaveLength(1);
            await settleAntiRugArming(sc, 1);
        },
    );

    it(
        'V3: a snipe signs nothing while another op holds the wallet lock, then after the release one buy lands and the buy row records its signed hash; approve-at-buy sends one approval',
        { timeout: 120_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
            const withNonceLock = await graphWithNonceLock();
            const { nonceLockHolderOp } = await import('../../../../src/infra/concurrency/nonceAuthority.ts');
            await listen(sc);
            let release!: () => void;
            const gate = new Promise<void>((r) => (release = r));
            let holderDone = false;
            void withNonceLock(sc.chain, sc.wallet.address, () => gate, { op: 'test.holder' }).then(() => (holderDone = true));
            const fromLog = recordedLogs().length;

            await sc.fireNewPool();
            await stepUntilTrue(() => msgLogged('All V3 safety checks passed, buying', fromLog), {
                what: 'the V3 snipe passing its safety checks',
                maxSteps: 20_000,
            });
            // 30 s of fake time with the lock held: nothing signed, no buy row.
            await stepFor(30_000, 100);
            expect(nonceLockHolderOp(sc.chain, sc.wallet.address)).toBe('test.holder');
            expect(walletTxs(sc)).toEqual([]);
            expect(buyRows(sc)).toEqual([]);

            release();
            await driveChain(sc, {
                mode: 'land',
                until: () => holderDone && buyRows(sc).length === 1 && approvals(sc).length === 1,
                what: 'the V3 snipe landing after the release, and its approval',
            });
            const buys = walletTxs(sc).filter((s) => !s.tx.data.startsWith(APPROVE));
            expect(buys.map((b) => [b.route, sc.node.statusOf(b.hash)])).toEqual([['bundle', 'mined']]);
            expect(buyRows(sc)).toEqual([{ tx_hash: must(buys[0], 'the buy').hash, status: 'pending' }]);
            expect(approvals(sc)).toHaveLength(1);
            await settleAntiRugArming(sc, 1);
        },
    );

    it('STOP-THE-LINE-03: hasHighTransferTaxForChain is not exported by tokenSafety and named by no src/ code', { timeout: 60_000 }, async () => {
        const fn = ['hasHighTransfer', 'TaxForChain'].join('');
        const tokenSafety: Record<string, unknown> = await import('../../../../src/safety/tokenSafety.ts');
        expect(Object.keys(tokenSafety).filter((k) => k === fn)).toEqual([]);
        const offenders = [...loadRepoModules(['src']).values()].flatMap((m) => linesNaming(m.sf, fn).map((line) => `${m.file}:${String(line)}`));
        expect(offenders, 'src code naming the removed function').toEqual([]);
    });
});

describe('CR-01: the buy ceiling binds the fee each strategy signs, at a market rate far above it', () => {
    it(
        'Flashbots (ETH): at a 50 gwei market tip and a 5 gwei buy ceiling the bundle is signed at 5 gwei (max fee 2 x base + 5 gwei); not landed, it ends at the ceiling with the ceiling-hit alert',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides: { MEV_BUY_MAX_PRIORITY_FEE_GWEI: '5' } });
            sc.node.setBalance(sc.wallet.address, parseEther('10'));
            sc.node.setFees({ maxPriorityFeePerGas: 50n * GWEI });
            const base = 10n * GWEI;
            const run = await sendWithRetry(sc, { to: DEAD, value: parseEther('0.01'), data: '0x', gasLimit: 200_000n }, 1);
            await drive(sc, () => run.done(), 'the buy ending');

            const signed = sc.node.submitted.filter((s) => s.route === 'bundle').map((s) => s.tx);
            expect(signed.length).toBeGreaterThan(0);
            for (const t of signed) {
                expect(t.maxPriorityFeePerGas).toBe(5n * GWEI);
                expect(t.maxFeePerGas).toBe(2n * base + 5n * GWEI);
            }
            expect(String(run.value())).toMatch(/ceiling/i);
            expect(ops('mev.escalation.ceiling-hit')).toEqual([expect.objectContaining({ leg: 'buy', boundBy: 'MEV_BUY_MAX_PRIORITY_FEE_GWEI' })]);
            expect(alertsMatching(/MEV_BUY_MAX_PRIORITY_FEE_GWEI/).length).toBeGreaterThan(0);
        },
    );

    it(
        'passthrough (Base): at a 0.5 gwei market tip and a 0.05 gwei buy ceiling the public transaction is signed at 0.05 gwei (max fee 2 x base + 0.05 gwei) and its mined hash is returned',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'base', dexType: 'v2', overrides: { MEV_BUY_MAX_PRIORITY_FEE_GWEI: '0.05' } });
            sc.node.setBalance(sc.wallet.address, parseEther('10'));
            sc.node.setFees({ maxPriorityFeePerGas: parseUnits('0.5', 'gwei') });
            const base = 5_000_000n;
            const run = await sendWithRetry(sc, approveTx(sc), 3);
            await stepUntilTrue(() => publicSends(sc).length === 1, { what: 'the public send', maxSteps: 20_000 });
            const [h] = publicSends(sc);
            const sent = must(
                sc.node.submitted.find((s) => s.hash === h),
                'the public send',
            ).tx;
            expect(sent.maxPriorityFeePerGas).toBe(parseUnits('0.05', 'gwei'));
            expect(sent.maxFeePerGas).toBe(2n * base + parseUnits('0.05', 'gwei'));
            sc.node.mine({ include: [must(h, 'the public send hash')] });
            await drive(sc, () => run.done(), 'the buy ending');
            expect(run.value()).toBe(h);
            expect(publicSends(sc)).toEqual([h]);
        },
    );

    it(
        'bloXroute (BSC, legacy): at a 3 gwei gas price and a 2x multiplier (a 3 gwei competitive floor) the relayed transaction is priced at the base plus the 0.5 gwei buy ceiling',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'bsc', dexType: 'v2', overrides: { MEV_BUY_MAX_PRIORITY_FEE_GWEI: '0.5' } });
            sc.node.setBalance(sc.wallet.address, parseEther('10'));
            sc.node.setFees({ legacy: true, gasPrice: 3n * GWEI });
            const run = await sendWithRetry(sc, approveTx(sc), 3, 2.0);
            const relayed = (): string[] => sc.node.submitted.filter((s) => s.route === 'bloxroute').map((s) => s.hash);
            await stepUntilTrue(() => relayed().length === 1, { what: 'the relayed transaction', maxSteps: 20_000 });
            const [h] = relayed();
            const sent = must(
                sc.node.submitted.find((s) => s.hash === h),
                'the relayed transaction',
            ).tx;
            expect(sent.gasPrice).toBe(3n * GWEI + GWEI / 2n);
            sc.node.mine({ include: [must(h, 'the relayed hash')] });
            await drive(sc, () => run.done(), 'the buy ending');
            expect(run.value()).toBe(h);
            expect(relayed()).toEqual([h]);
        },
    );
});

describe('sendTxWithRetry outcomes the buy must never read as a success', () => {
    it(
        'mined-but-reverted: a bundle mined REVERTED rejects as reverted after one signed transaction, with the mined-but-reverted op and an alert',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            sc.node.setBalance(sc.wallet.address, parseEther('10'));
            let dead = false;
            sc.node.setRead(TARGET, 'approve(address,uint256)', () => (dead ? REVERT_EMPTY : encodeResult(['bool'], [true])));
            const fromAlert = recordedAlerts().length;
            const run = await sendWithRetry(sc, { to: TARGET, value: 0n, data: ERC20.encodeFunctionData('approve', [DEAD, 1n]), gasLimit: 200_000n }, 3);
            await drive(sc, () => relayCalls(sc, 'flashbots_getBundleStatsV2').length > 0, "the first attempt's stats call");
            const [h0] = bundles(sc);
            const hash = must(h0, 'the signed bundle transaction');
            dead = true;
            sc.node.mine({ include: [hash] });
            await drive(sc, () => run.done(), 'the send ending');
            expect(sc.node.succeeded(hash)).toBe(false);
            expect(String(run.value())).toMatch(/REVERTED/i);
            expect(bundles(sc)).toEqual([hash]);
            expect(ops('mev.reconcile.mined-but-reverted').map((o) => o.signedTxHash)).toEqual([hash]);
            expect(recordedAlerts().length).toBeGreaterThan(fromAlert);
        },
    );

    it(
        'stranded exit: a buy whose wallet cannot cover the buy and its reserved exit is refused as unaffordable before anything is signed, with an alert',
        { timeout: 60_000 },
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            sc.node.setBalance(sc.wallet.address, parseEther('0.001'));
            const fromAlert = recordedAlerts().length;
            const run = await sendWithRetry(sc, { to: DEAD, value: parseEther('0.0005'), data: '0x', gasLimit: 200_000n }, 3);
            await drive(sc, () => run.done(), 'the send ending');
            expect(String(run.value())).toMatch(/unaffordable/i);
            expect(sc.node.relay).toEqual([]);
            expect(walletTxs(sc)).toEqual([]);
            expect(ops('mev.escalation.unaffordable').map((o) => o.attempt)).toEqual([0]);
            expect(recordedAlerts().length).toBeGreaterThan(fromAlert);
        },
    );
});
