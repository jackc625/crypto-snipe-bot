// test/realpath/modules/submission/mevStrategies.test.ts
// Phase 28 plan 28-20 (TEST-06, D-07, D-08; AUD-TESTI-003, the strategy half of AUD-TESTI-002): the three MEV
// strategies (src/submission/mev/flashbots.ts, bloxroute.ts, passthrough.ts), built the way the bot builds them
// (src/submission/txManager.ts createMevStrategy from the scenario's own chain config) and sent directly, inside the
// wallet's real withNonceLock. Rewritten from test/integration/mevStrategies.test.ts, which faked the Flashbots
// library, ethers' FetchRequest, axios and the database, and fed the strategies the happy-path mock provider (the
// shared test helper deleted in 28-22: every receipt status 1, a wait() that resolves or rejects on command), so a status-0
// receipt, a never-mined transaction and a replacement could not be expressed (AUD-TESTI-002). Its passthrough
// "wait-timeout" case faked a tx.wait(3) rejection that ethers 6 cannot produce (no timeout is armed by default,
// AUD-TESTI-003).
//
// Here each strategy gets a real ethers TransactionResponse from the FakeNode (passthrough), or the node's relay
// (Flashbots) and its bloXroute route records the relayed transaction; the node decides what is mined. The passthrough
// cases cover a mined transaction, one never mined (replaced on its nonce within PUBLIC_TX_WAIT_MS, and the replacement
// reconciled), and one mined with status 0. The reorg case is in txManager.test.ts beside it. Settings go through the
// scenario's env overrides.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it, vi } from 'vitest';
import { Interface, Transaction, keccak256, parseEther } from 'ethers';
import { must } from '../../../helpers/must.ts';
import { REVERT_EMPTY, encodeResult, harnessState, labelAddress } from '../../harness/chain.ts';
import { createScenario, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { bundles, drive, firstParam, graphModules, ops, publicSends, relayCalls, underLock } from './sendRun.ts';

const DEAD = '0x000000000000000000000000000000000000dEaD';
const TARGET = labelAddress('submission-strategies.target');
const ERC20 = new Interface(['function approve(address,uint256)']);
const PUBLIC_TX_WAIT_MS = 60_000;

async function funded(chain: 'eth' | 'bsc' | 'base', overrides: Record<string, string | undefined> = {}): Promise<Scenario> {
    const sc = await createScenario({ chain, dexType: 'v2', overrides });
    sc.node.setBalance(sc.wallet.address, parseEther('10'));
    return sc;
}

/** An approve the target answers `true` to while `reverts()` is false (the strategies simulate before they send). */
function approveTx(sc: Scenario, reverts: () => boolean = () => false): { to: string; data: string; gasLimit: bigint } {
    sc.node.setRead(TARGET, 'approve(address,uint256)', () => (reverts() ? REVERT_EMPTY : encodeResult(['bool'], [true])));
    return { to: TARGET, data: ERC20.encodeFunctionData('approve', [DEAD, 1n]), gasLimit: 200_000n };
}

/** The scenario chain's own strategy, as the bot builds it. */
async function strategyOf(sc: Scenario) {
    const { tx } = await graphModules();
    return tx.createMevStrategy(sc.ctx.chain);
}

describe('FlashbotsMevStrategy (ETH)', () => {
    it(
        'createMevStrategy builds flashbots, healthy with the auth key; a send signs at the wallet nonce, sends the bundle for head+1 and returns the hash of the signed transaction once mined',
        { timeout: 60_000 },
        async () => {
            const sc = await funded('eth');
            const strategy = await strategyOf(sc);
            expect(strategy.name).toBe('flashbots');
            expect(await strategy.healthCheck()).toBe(true);
            const nonce = sc.node.minedCount(sc.wallet.address);
            const head = sc.node.head;
            const send = await underLock(sc, () =>
                strategy.sendTransaction({ to: DEAD, value: 0n, data: '0x', gasLimit: 200_000n }, sc.ctx.wallet, sc.ctx.httpProvider, 0),
            );
            await drive(
                sc,
                () => bundles(sc).length === 1,
                "the strategy's bundle",
                120_000,
                () => false,
            );
            const h = must(bundles(sc)[0], 'the signed bundle transaction');
            const library = firstParam(must(relayCalls(sc, 'eth_sendBundle')[0], 'the library eth_sendBundle call'));
            expect(library.blockNumber).toBe('0x' + (head + 1).toString(16));
            const signed = (library.txs as string[]).map((raw) => Transaction.from(raw));
            expect(signed.map((t) => [t.hash, t.nonce, t.from])).toEqual([[h, nonce, sc.wallet.address]]);
            sc.node.mine({ include: [h] });
            await drive(sc, () => send.done(), 'the send ending');
            expect(send.value()).toBe(h);
        },
    );

    it('with no auth key (none in the chain config, FLASHBOTS_AUTH_KEY unset) the strategy reports itself unhealthy', { timeout: 60_000 }, async () => {
        const sc = await funded('eth');
        const { FlashbotsMevStrategy } = await import('../../../../src/submission/mev/flashbots.ts');
        // The boot refuses a Flashbots chain with no key, so the key is unset after the scenario started.
        vi.stubEnv('FLASHBOTS_AUTH_KEY', undefined);
        try {
            expect(await new FlashbotsMevStrategy({}, sc.ctx.chain).healthCheck()).toBe(false);
        } finally {
            vi.unstubAllEnvs();
        }
        expect(sc.node.relay).toEqual([]);
    });
});

describe('BloxrouteMevStrategy (BSC)', () => {
    it(
        'createMevStrategy builds bloxroute-bsc; a send posts bsc_private_tx with the signed transaction (the relay accepts only the configured Authorization header) and returns its hash once mined',
        { timeout: 60_000 },
        async () => {
            const sc = await funded('bsc');
            const strategy = await strategyOf(sc);
            expect(strategy.name).toBe('bloxroute-bsc');
            const req = approveTx(sc);
            const send = await underLock(sc, () => strategy.sendTransaction({ ...req, value: 0n }, sc.ctx.wallet, sc.ctx.httpProvider, 0));
            const relayed = (): string[] => sc.node.submitted.filter((s) => s.route === 'bloxroute').map((s) => s.hash);
            await stepUntilTrue(() => relayed().length === 1, { what: 'the relayed transaction', maxSteps: 20_000 });
            const sub = must(
                sc.node.submitted.find((s) => s.route === 'bloxroute'),
                'the relayed transaction',
            );
            const posts = harnessState().httpLog.filter((e) => e.url.startsWith(sc.ctx.chain.mevConfig.endpoint ?? '\u0000'));
            expect(
                posts.map((e) => [e.method, (e.data as { method?: string }).method, (e.data as { params?: { transaction?: string } }).params?.transaction]),
            ).toEqual([['post', 'bsc_private_tx', sub.raw]]);
            sc.node.mine({ include: [sub.hash] });
            await drive(sc, () => send.done(), 'the send ending');
            expect(send.value()).toBe(sub.hash);
            expect(send.value()).toBe(keccak256(sub.raw));
        },
    );

    it(
        'with no auth header (none in the chain config, BLOXROUTE_AUTH_HEADER unset) the strategy reports itself unhealthy without calling the relay',
        { timeout: 60_000 },
        async () => {
            const sc = await funded('bsc');
            const { BloxrouteMevStrategy } = await import('../../../../src/submission/mev/bloxroute.ts');
            const endpoint = must(sc.ctx.chain.mevConfig.endpoint, 'the bloXroute endpoint');
            // The boot refuses a bloXroute chain with no header, so the header is unset after the scenario started.
            vi.stubEnv('BLOXROUTE_AUTH_HEADER', undefined);
            try {
                expect(await new BloxrouteMevStrategy({ endpoint }, sc.ctx.chain).healthCheck()).toBe(false);
            } finally {
                vi.unstubAllEnvs();
            }
            expect(harnessState().httpLog.filter((e) => e.url.startsWith(endpoint))).toEqual([]);
        },
    );
});

describe('PassthroughMevStrategy (Base)', () => {
    it(
        "createMevStrategy builds passthrough-base, which is always healthy; a send signs and broadcasts one transaction at the wallet's latest nonce, settles it mined (tx.settle.settled) and returns its hash",
        { timeout: 60_000 },
        async () => {
            const sc = await funded('base');
            const strategy = await strategyOf(sc);
            expect(strategy.name).toBe('passthrough-base');
            expect(await strategy.healthCheck()).toBe(true);
            const nonce = sc.node.minedCount(sc.wallet.address);
            // A sell-shaped request: no value field.
            const send = await underLock(sc, () => strategy.sendTransaction(approveTx(sc), sc.ctx.wallet, sc.ctx.httpProvider, 3));
            await stepUntilTrue(() => publicSends(sc).length === 1, { what: 'the public send', maxSteps: 20_000 });
            const h = must(publicSends(sc)[0], 'the public send');
            const sent = must(
                sc.node.submitted.find((s) => s.hash === h),
                'the public send',
            ).tx;
            expect([sent.nonce, sent.value]).toEqual([nonce, 0n]);
            sc.node.mine({ include: [h] });
            await drive(sc, () => send.done(), 'the send ending');
            expect(send.value()).toBe(h);
            expect(publicSends(sc)).toEqual([h]);
            expect(ops('tx.settle.settled')).toEqual([expect.objectContaining({ outcome: 'mined', hash: h })]);
        },
    );

    it(
        'never mined (AUD-TESTI-003 a, c): a transaction that is never mined is replaced on its nonce within PUBLIC_TX_WAIT_MS of the send, and the send returns the replacement once it is mined',
        { timeout: 60_000 },
        async () => {
            const sc = await funded('base');
            const strategy = await strategyOf(sc);
            const send = await underLock(sc, () => strategy.sendTransaction(approveTx(sc), sc.ctx.wallet, sc.ctx.httpProvider, 3));
            await stepUntilTrue(() => publicSends(sc).length === 1, { what: 'the public send', maxSteps: 20_000 });
            const sentAt = Date.now();
            const h0 = must(publicSends(sc)[0], 'the public send');
            sc.node.neverMine(h0);
            await drive(sc, () => publicSends(sc).length === 2, 'the replacement', PUBLIC_TX_WAIT_MS + 30_000);
            expect(Date.now() - sentAt).toBeLessThanOrEqual(PUBLIC_TX_WAIT_MS + 15_000);
            const h1 = must(publicSends(sc)[1], 'the replacement');
            const [orig, repl] = [h0, h1].map(
                (h) =>
                    must(
                        sc.node.submitted.find((s) => s.hash === h),
                        'a public send',
                    ).tx,
            );
            expect(must(repl, 'the replacement').nonce).toBe(must(orig, 'the original').nonce);
            expect(send.done()).toBe(false);
            sc.node.mine({ include: [h1] });
            await drive(sc, () => send.done(), 'the send ending');
            expect(send.value()).toBe(h1);
        },
    );

    it(
        'status 0 (AUD-TESTI-003 b): a transaction mined REVERTED makes the send reject as mined-but-reverted after one broadcast, never resubmitted',
        { timeout: 60_000 },
        async () => {
            const sc = await funded('base');
            const strategy = await strategyOf(sc);
            let dead = false;
            const send = await underLock(sc, () =>
                strategy.sendTransaction(
                    approveTx(sc, () => dead),
                    sc.ctx.wallet,
                    sc.ctx.httpProvider,
                    2,
                ),
            );
            await stepUntilTrue(() => publicSends(sc).length === 1, { what: 'the public send', maxSteps: 20_000 });
            const h = must(publicSends(sc)[0], 'the public send');
            dead = true;
            sc.node.mine({ include: [h] });
            await drive(sc, () => send.done(), 'the send ending');
            expect(sc.node.succeeded(h)).toBe(false);
            expect(String(send.value())).toMatch(/REVERTED/i);
            expect(publicSends(sc)).toEqual([h]);
            expect(ops('mev.reconcile.mined-but-reverted').map((o) => o.signedTxHash)).toEqual([h]);
        },
    );
});
