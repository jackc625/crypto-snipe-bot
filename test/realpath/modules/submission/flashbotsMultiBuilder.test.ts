// test/realpath/modules/submission/flashbotsMultiBuilder.test.ts
// Phase 28 plan 28-20 (TEST-06, D-07, D-08): the Flashbots multi-builder fan-out (src/submission/mev/flashbots.steps.ts
// fanOutAttemptBundle, src/submission/mev/flashbotsBundle.ts rawSendBundle; STOP-THE-LINE-05-A/-D, 21.3-06 WR-01). The
// installed Flashbots library drops the `builders` field, so the fan-out is a raw eth_sendBundle per target block; what
// counts is the wire body the relay receives, never a call count. Rewritten from
// test/unit/mevStrategies/flashbotsMultiBuilder.test.ts, which faked the Flashbots library and ethers' FetchRequest,
// cast hand-built provider and wallet objects to ethers types, and wrote process.env directly (AUD-TESTU-015).
//
// Here the real strategy, with the real Flashbots library, sends to the FakeNode's relay; each case reads the relay
// calls the node recorded (their JSON-RPC params and HTTP headers). Settings go through the scenario's env overrides.
// The old sign-once and same-bytes-after-the-reorder cases are merged into the first case (28-PRUNE-LIST.md).
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { Transaction, Wallet, id, keccak256, parseEther, verifyMessage } from 'ethers';
import { must } from '../../../helpers/must.ts';
import { createScenario, type Scenario } from '../../harness/world.ts';
import { bundles, drive, firstParam, graphModules, ops, relayCalls, underLock, type Run } from './sendRun.ts';

const DEAD = '0x000000000000000000000000000000000000dEaD';
const DEFAULT_BUILDERS =
    'flashbots,f1b.io,rsync,beaverbuild.org,builder0x69,Titan,EigenPhi,Gambit Labs,payload,Loki,JetBuilder,tbuilder,bobthebuilder,BTCS,bloXroute,Blockbeelder,Quasar,Eureka,Bombora';

async function funded(overrides: Record<string, string | undefined>): Promise<Scenario> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides });
    sc.node.setBalance(sc.wallet.address, parseEther('10'));
    return sc;
}

/** One direct strategy send (no retry), inside the wallet lock; `handle` receives what the strategy writes for the guard. */
async function send(sc: Scenario, handle: { signedTxHash?: string; submittedNonce?: number } = {}): Promise<Run<string>> {
    const { tx } = await graphModules();
    const strategy = tx.createMevStrategy(sc.ctx.chain);
    return underLock(sc, () =>
        strategy.sendTransaction({ to: DEAD, value: 0n, data: '0x', gasLimit: 200_000n }, sc.ctx.wallet, sc.ctx.httpProvider, 0, undefined, handle),
    );
}

/** The raw fan-out calls: the eth_sendBundle calls that carry a builders field (the library's own call has none). */
function fanOut(sc: Scenario): Array<{ params: Record<string, unknown>; headers: Record<string, string> }> {
    return relayCalls(sc, 'eth_sendBundle')
        .map((c) => ({ params: firstParam(c), headers: c.headers ?? {} }))
        .filter((c) => c.params.builders !== undefined);
}

describe('the Flashbots multi-builder fan-out (STOP-THE-LINE-05-A/-D, WR-01)', () => {
    it(
        'with the default settings each of the three target blocks head+1..head+3 gets a raw eth_sendBundle carrying the default builders and the one signed transaction, signed with the auth key',
        { timeout: 60_000 },
        async () => {
            const sc = await funded({ MEV_BUILDERS: undefined, MEV_BUY_TARGET_BLOCKS: undefined });
            const head = sc.node.head;
            const run = await send(sc);
            await drive(sc, () => run.done(), 'the send ending (not landed)');

            const calls = fanOut(sc);
            expect(calls.map((c) => c.params.blockNumber)).toEqual([head + 1, head + 2, head + 3].map((b) => '0x' + b.toString(16)));
            for (const c of calls) expect(c.params.builders).toEqual(DEFAULT_BUILDERS.split(','));
            expect(calls.map((c) => c.params.builders)).toContainEqual(expect.arrayContaining(['beaverbuild.org', 'Titan']));
            // Signed once: the library's call and every fan-out call carry the same bytes, one signed transaction.
            const library = firstParam(must(relayCalls(sc, 'eth_sendBundle')[0], 'the library eth_sendBundle call'));
            for (const c of calls) expect(c.params.txs).toEqual(library.txs);
            expect(bundles(sc)).toHaveLength(1);
            expect((library.txs as string[]).map((raw) => Transaction.from(raw).hash)).toEqual(bundles(sc));
            // X-Flashbots-Signature: the auth key's address and its signature over the body's id, as the library signs.
            const authAddress = new Wallet(must(sc.ctx.chain.mevConfig.authKey, 'the Flashbots auth key')).address;
            for (const c of calls) {
                const [address, sig] = must(c.headers['x-flashbots-signature'], 'the X-Flashbots-Signature header').split(':');
                expect(address).toBe(authAddress);
                const body = JSON.stringify({ method: 'eth_sendBundle', params: [c.params], id: 1, jsonrpc: '2.0' });
                expect(verifyMessage(id(body), must(sig, 'the signature'))).toBe(authAddress);
            }
        },
    );

    it('an MEV_BUILDERS override reaches the wire comma-split and trimmed', { timeout: 60_000 }, async () => {
        const sc = await funded({ MEV_BUILDERS: 'beaverbuild.org, Titan , rsync', MEV_BUY_TARGET_BLOCKS: '1' });
        const run = await send(sc);
        await drive(sc, () => run.done(), 'the send ending (not landed)');
        expect(fanOut(sc).map((c) => c.params.builders)).toEqual([['beaverbuild.org', 'Titan', 'rsync']]);
    });

    it('an MEV_BUILDERS of commas only names no builder, so the default builders are used', { timeout: 60_000 }, async () => {
        const sc = await funded({ MEV_BUILDERS: ' , ,', MEV_BUY_TARGET_BLOCKS: '1' });
        const run = await send(sc);
        await drive(sc, () => run.done(), 'the send ending (not landed)');
        expect(fanOut(sc).map((c) => c.params.builders)).toEqual([DEFAULT_BUILDERS.split(',')]);
    });

    it(
        'a bundle not landed logs flashbots.bundle.stats with the builders the relay names for its first target block and no auth key or signed transaction',
        { timeout: 60_000 },
        async () => {
            const sc = await funded({ MEV_BUILDERS: 'beaverbuild.org,Titan', MEV_BUY_TARGET_BLOCKS: '1' });
            const considered = '0x' + 'c1'.repeat(48);
            const sealed = '0x' + '5e'.repeat(48);
            const at = '2026-01-01T00:00:01.000Z';
            sc.node.setRelay('flashbots_getBundleStatsV2', () => ({
                result: {
                    isHighPriority: true,
                    isSimulated: true,
                    simulatedAt: at,
                    receivedAt: at,
                    consideredByBuildersAt: [{ pubkey: considered, timestamp: at }],
                    sealedByBuildersAt: [{ pubkey: sealed, timestamp: at }],
                },
            }));
            const head = sc.node.head;
            const run = await send(sc);
            await drive(sc, () => run.done(), 'the send ending (not landed)');

            const [h] = bundles(sc);
            const bundleHash = keccak256(must(h, 'the signed bundle transaction'));
            const [query] = relayCalls(sc, 'flashbots_getBundleStatsV2');
            expect(firstParam(must(query, 'the stats query'))).toMatchObject({ bundleHash, blockNumber: '0x' + (head + 1).toString(16) });
            const stats = ops('flashbots.bundle.stats');
            expect(stats).toEqual([
                {
                    op: 'flashbots.bundle.stats',
                    bundleHash,
                    targetBlock: head + 1,
                    isSimulated: true,
                    isHighPriority: true,
                    consideredByBuilders: [considered],
                    sealedByBuilders: [sealed],
                },
            ]);
            const text = JSON.stringify(stats);
            const signed = must(firstParam(must(relayCalls(sc, 'eth_sendBundle')[0], 'the library eth_sendBundle call')).txs, 'its txs') as string[];
            for (const raw of signed) expect(text).not.toContain(raw.slice(2));
            expect(text).not.toContain(must(sc.ctx.chain.mevConfig.authKey, 'the Flashbots auth key').slice(2));
        },
    );

    it(
        'WR-01: a relay error on the second fan-out call (block head+2) ends the send after the signed hash and nonce were written to the handle',
        { timeout: 60_000 },
        async () => {
            const sc = await funded({ MEV_BUILDERS: 'beaverbuild.org,Titan', MEV_BUY_TARGET_BLOCKS: '3' });
            const head = sc.node.head;
            const nonce = sc.node.minedCount(sc.wallet.address);
            // The library's call is the first eth_sendBundle; the second fan-out call is the third.
            sc.node.failNext('eth_sendBundle', {
                error: { code: -32000, message: 'relay refused block+2' },
                after: () => relayCalls(sc, 'eth_sendBundle').length >= 3,
            });
            const handle: { signedTxHash?: string; submittedNonce?: number } = {};
            const run = await send(sc, handle);
            await drive(sc, () => run.done(), 'the send ending');

            expect(run.value()).toBeInstanceOf(Error);
            expect(String(run.value())).toContain(`Flashbots eth_sendBundle error (block ${String(head + 2)}): relay refused block+2`);
            expect(fanOut(sc).map((c) => c.params.blockNumber)).toEqual([head + 1, head + 2].map((b) => '0x' + b.toString(16)));
            expect(handle.signedTxHash).toBe(must(bundles(sc)[0], 'the signed bundle transaction'));
            expect(handle.submittedNonce).toBe(nonce);
        },
    );
});
