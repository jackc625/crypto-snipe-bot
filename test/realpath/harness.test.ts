// test/realpath/harness.test.ts
// Phase 23 plan 23-01 (CHAR-01): the real-path harness proves itself.
//   - The Phase 22 rails are on for the realpath project.
//   - AC-01: one V2 Flashbots buy runs end to end: a real PairCreated log through the real
//     listener, real ethers signing, the simulated node, the real-migration :memory: database,
//     and a submitted transaction that decodes through real ethers to the expected swap call.
//   - AC-03: anything the fake is asked that it does not know (a JSON-RPC method, a contract
//     read, a URL) fails the test by name, a fault or hold that never fired fails the test, a
//     startup that fails part way leaves nothing behind, and a missed seam throws.
// Only the logger, notifier, broadcaster, axios and the Telegram library are mocked
// (harness/setup.ts); the chain is a transport seam (harness/chain.ts).

import * as net from 'node:net';
import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import axios from 'axios';
import {
    FetchRequest,
    Interface,
    JsonRpcProvider,
    Network,
    Transaction,
    WebSocketProvider,
    Wallet,
    ethers,
    parseEther,
    parseUnits,
    getAddress,
    toQuantity,
    type WebSocketLike,
} from 'ethers';
import { FlashbotsBundleProvider } from '@flashbots/ethers-provider-bundle';
import { FakeNode, FakeWebSocket, encodeResult, harnessState, installSeams, labelAddress } from './harness/chain.ts';
import { decodeReceipt } from '../../src/submission/receiptDecoder.ts';
import { recordedAlerts } from './harness/capture.ts';
import { fixedBug } from './harness/fixedBug.ts';
import {
    BASE_L1_FEE_ORACLE,
    BASE_SCENARIO_L1_FEE,
    assertAllFaultsFired,
    assertNoStrays,
    createScenario,
    expectStillPending,
    routeHttp,
    stepFor,
    stepUntil,
    stepUntilTrue,
    useFixedClock,
    type Scenario,
} from './harness/world.ts';
import { must } from '../helpers/must.ts';

const req = createRequire(import.meta.url);

const core = req('../rails/core.cjs') as {
    railsStatus(): { installed: boolean; mode: string; project: string; repoRoot: string; netDenyInstalled: boolean };
};

/** The canonical Uniswap V2 router ABI, independent of src/utils/abis.ts. */
const ROUTER = new Interface([
    'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
]);

function opLogged(op: string): boolean {
    return harnessState().logs.some((l) => l.obj?.op === op);
}

const ERC20 = new Interface(['function balanceOf(address) view returns (uint256)', 'function totalSupply() view returns (uint256)']);
const BARE_RPC = 'http://realpath-bare.invalid/rpc';
const BARE_WS = 'ws://realpath-bare.invalid/ws';

/** A socket on BARE_WS from ethers' own ws module, as src/utils/provider.ts builds one for its providers. */
function bareSocket(): WebSocketLike {
    const ws = createRequire(req.resolve('ethers'))('ws') as { WebSocket: new (url: string) => WebSocketLike };
    return new ws.WebSocket(BARE_WS);
}

/**
 * A node with no bot graph, reached through a real ethers JsonRpcProvider on the fixed clock
 * (its 10 ms batch timer is fake). Torn down by the same afterEach as a scenario.
 */
function bareNode(): { node: FakeNode; provider: JsonRpcProvider } {
    const st = harnessState();
    const installedClock = !vi.isFakeTimers();
    useFixedClock();
    installSeams();
    const node = new FakeNode({ chainId: 1 });
    node.serve({ rpc: [BARE_RPC], ws: [BARE_WS] });
    st.node = node;
    st.nodes.push(node);
    // cacheTimeout -1: ethers otherwise answers a repeated identical call from a 250 ms cache, so a
    // fault aimed at the second call would never reach the node.
    const provider = new JsonRpcProvider(BARE_RPC, 1, { staticNetwork: Network.from(1), cacheTimeout: -1 });
    st.disposers.push(async () => {
        node.releaseAll();
        for (let i = 0; i < 50; i++) await Promise.resolve();
        provider.destroy();
        if (st.node === node) st.node = null;
        if (installedClock && vi.isFakeTimers()) vi.useRealTimers();
    });
    return { node, provider };
}

/** Every message an ethers error carries, including the node's own JSON-RPC error. */
function errorText(e: unknown): string {
    const x = e as { message?: string; info?: { error?: { message?: string; code?: number } }; error?: { message?: string; code?: number } } | null | undefined;
    return [x?.message, x?.info?.error?.message, x?.error?.message].filter(Boolean).join(' | ');
}

/** Start the real listener and wait for its PairCreated subscription (as AC-01 does). */
async function listen(sc: Scenario): Promise<void> {
    await sc.graph.bot.startDexListener(sc.ctx, sc.dex);
    await stepUntilTrue(
        () =>
            sc.node.subscriptions.some(
                (s) => s.kind === 'logs' && String((s.filter as { address?: string }).address).toLowerCase() === sc.dex.factoryAddress.toLowerCase(),
            ),
        { what: 'the listener subscribing to PairCreated on the factory' },
    );
}

/** Mine the accepted buy at its target and wait until the position is armed (as AC-01 does). */
async function mineAndArm(sc: Scenario, target: number): Promise<void> {
    const { node, graph } = sc;
    await stepFor(12_000);
    expect(node.mine({ include: [must(node.submitted[0], 'node.submitted[0]').hash] })).toBe(target);
    await stepUntilTrue(() => graph.db.prepare('SELECT 1 FROM trades').get() !== undefined, { what: 'the trades row for the buy' });
    const cursor = (): number | undefined =>
        (graph.db.prepare('SELECT last_seen_block AS b FROM chain_state WHERE chain = ?').get('eth') as { b: number } | undefined)?.b;
    await stepUntilTrue(
        () =>
            opLogged('exit.monitor.started') &&
            node.subscriptions.some((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(sc.pair.toLowerCase())) &&
            cursor() === node.head,
        { what: 'the position being armed (exit monitor, anti-rug subscription, block cursor)' },
    );
}

function listeningServers(): number {
    const handles = (process as unknown as { _getActiveHandles(): unknown[] })._getActiveHandles();
    return handles.filter((h) => h instanceof net.Server && h.listening).length;
}

describe('realpath harness', () => {
    it('rails installed in mode full for the realpath project', () => {
        const st = core.railsStatus();
        expect(st.installed).toBe(true);
        expect(st.mode).toBe('full');
        expect(st.project).toBe('realpath');
        expect(st.netDenyInstalled).toBe(true);
    });

    it('AC-01: one V2 Flashbots buy runs end to end on real ethers, the fake node and the real-migration database', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node, graph, ctx, dex, token, weth, wallet } = sc;

        // The real database came from the real migrations.
        // Plan 24-09 Task 6 (AUD-DB-003, D-23): schema 9, the status lifecycle and trades.close_kind; Task 8
        // (AUD-DB-002, D-21): schema 10, wei units; Task 9 (AUD-DB-013, D-21): schema 11, buy gas and links;
        // plan 24-10 Task 2 (D-12): schema 12, the write-ahead buy intents table; plan 24-17 Task 1 (D-29,
        // D-30): schema 13, the exit_state rebuild (nullable entry price, probe and sell-tax columns); Task 9
        // (D-36): schema 14, completed tiers by target value; plan 24-17 (AUD-EXIT-017): schema 15, the
        // exit_attempts table; plan 24-19: schema 16, the antirug_breaker table, and schema 17 (AUD-DASH-003),
        // the antirug_dryrun_events table; plan 24-28 Task 4 (D-259): schema 18, the chain_stop table.
        expect(graph.db.pragma('user_version', { simple: true })).toBe(18);

        await graph.bot.startDexListener(ctx, dex);
        await stepUntilTrue(
            () =>
                node.subscriptions.some(
                    (s) => s.kind === 'logs' && String((s.filter as { address?: string }).address).toLowerCase() === dex.factoryAddress.toLowerCase(),
                ),
            { what: 'the listener subscribing to PairCreated on the factory' },
        );

        const launch = await sc.fireNewPair();

        await stepUntilTrue(() => node.submitted.length === 1, { what: 'the bot submitting its buy bundle' });
        const buy = must(node.submitted[0], 'node.submitted[0]');
        expect(buy.route).toBe('bundle');
        expect(buy.status).toBe('accepted');
        // A relay acceptance changes no count at latest, and the receipt is a valid null.
        expect(node.minedCount(wallet.address)).toBe(0);
        const target = launch.block + 1;
        expect(buy.targetBlocks).toContain(target);

        // One slot passes, then a builder includes the bundle at its target block.
        await stepFor(12_000);
        const mined = node.mine({ include: [buy.hash] });
        expect(mined).toBe(target);
        expect(node.minedCount(wallet.address)).toBe(1);

        const tradeRow = (): { status: string; action: string; token: string; chain: string; tx_hash: string; amount_in: string } | undefined =>
            graph.db.prepare('SELECT status, action, token, chain, tx_hash, amount_in FROM trades').get() as never;
        await stepUntilTrue(() => tradeRow() !== undefined, { what: 'the trades row for the buy' });
        // Let the handler finish arming the position before teardown: the exit monitor started,
        // the pair's anti-rug subscription is on the node, and the anti-rug block cursor reached
        // the head (true on every backfill branch, so this pins no backfill behavior).
        const cursor = (): number | undefined =>
            (graph.db.prepare('SELECT last_seen_block AS b FROM chain_state WHERE chain = ?').get('eth') as { b: number } | undefined)?.b;
        await stepUntilTrue(
            () =>
                opLogged('exit.monitor.started') &&
                node.subscriptions.some((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(sc.pair.toLowerCase())) &&
                cursor() === node.head,
            { what: 'the position being armed (exit monitor, anti-rug subscription, block cursor)' },
        );

        // The submitted transaction, decoded with real ethers.
        const tx = Transaction.from(buy.raw);
        expect(tx.hash).toBe(buy.hash);
        expect(getAddress(must(tx.to, 'tx.to'))).toBe(getAddress(dex.routerAddress));
        expect(tx.value).toBe(parseEther(ctx.chain.snipeAmount));
        expect(tx.chainId).toBe(1n);
        expect(getAddress(must(tx.from, 'tx.from'))).toBe(getAddress(wallet.address));
        const call = ROUTER.parseTransaction({ data: tx.data, value: tx.value });
        expect(call?.name).toBe('swapExactETHForTokens');
        expect((must(call, 'call').args[1] as string[]).map((a) => getAddress(a))).toEqual([getAddress(weth), getAddress(token)]);
        expect(getAddress(must(call, 'call').args[2] as string)).toBe(getAddress(wallet.address));

        // The trades row, read from the real connection.
        const row = must(tradeRow(), 'tradeRow()');
        expect(row.status).toBe('pending');
        expect(row.action).toBe('buy');
        expect(row.token).toBe(token.toLowerCase());
        expect(row.chain).toBe('eth');
        expect(row.tx_hash).toBe(buy.hash);
    });

    it('AC-03: an unknown JSON-RPC method fails the test by name, even when the caller swallows the error', async () => {
        const { node, provider } = bareNode();
        let swallowed: unknown;
        // A caller with its own catch, as src/ has many (E3c): the returned error alone is not enough.
        await stepUntil(provider.send('eth_frobnicate', ['0x1']).catch((e: unknown) => (swallowed = e)));
        expect((swallowed as { code?: string }).code).toBe('UNSUPPORTED_OPERATION');
        expect((swallowed as { info?: { error?: { code?: number } } }).info?.error?.code).toBe(-32601);
        expect(errorText(swallowed)).toContain('eth_frobnicate');
        expect(node.strays.map((s) => s.kind)).toEqual(['method']);
        expect(() => {
            assertNoStrays();
        }).toThrow(/stray call: unknown JSON-RPC method "eth_frobnicate"/);
        node.strays.length = 0;
    });

    it('AC-03: an unknown contract read fails the test naming its selector and target, and reverts like a real node', async () => {
        const { node, provider } = bareNode();
        const token = labelAddress('ac03.unknown-read');
        const data = ERC20.encodeFunctionData('totalSupply', []);
        const err = await stepUntil(provider.call({ to: token, data })).then(
            () => null,
            (e: unknown) => e,
        );
        expect((err as { code?: string }).code).toBe('CALL_EXCEPTION');
        expect(node.strays).toHaveLength(1);
        expect(() => {
            assertNoStrays();
        }).toThrow(new RegExp(`unknown contract read ${data.slice(0, 10)} on ${token.toLowerCase()}`));
        node.strays.length = 0;
    });

    it('AC-03: an unknown URL fails the test by name on axios, on ethers FetchRequest and on a WebSocket connect', async () => {
        const { node } = bareNode();
        await expect(axios.get('https://api.not-routed.invalid/v1/thing')).rejects.toThrow(/no route for GET https:\/\/api\.not-routed\.invalid\/v1\/thing/);
        expect(() => {
            assertNoStrays();
        }).toThrow(/unknown URL https:\/\/api\.not-routed\.invalid\/v1\/thing \(axios GET\)/);
        node.strays.length = 0;

        const resp = await stepUntil(new FetchRequest('http://unknown-rpc.invalid/').send());
        expect(resp.statusCode).toBe(404);
        expect(() => {
            assertNoStrays();
        }).toThrow(/unknown URL http:\/\/unknown-rpc\.invalid\/ \(FetchRequest/);
        node.strays.length = 0;

        const ws = new FakeWebSocket('ws://unknown-ws.invalid/');
        const closed = new Promise<number>((resolve) =>
            ws.once('close', (code: number) => {
                resolve(code);
            }),
        );
        expect(await closed).toBe(1006);
        expect(() => {
            assertNoStrays();
        }).toThrow(/unknown URL ws:\/\/unknown-ws\.invalid\/ \(WebSocket connect\)/);
        node.strays.length = 0;
    });

    // WR-04 (Phase 23 review): a route handler that throws is a harness error, as on the JSON-RPC
    // path. Production wraps every axios call in a catch (bloxroute.ts, goplus.ts), so without a
    // stray the scenario would carry on down a relay-failure branch on a harness exception.
    it('WR-04: an axios route handler that throws records a stray naming the URL and rejects as an axios error, even when the caller swallows it', async () => {
        const { node } = bareNode();
        routeHttp('https://api.throws.invalid/', () => {
            throw new Error('handler blew up');
        });
        let swallowed: unknown;
        await axios.get('https://api.throws.invalid/v1/x').catch((e: unknown) => (swallowed = e));
        expect(axios.isAxiosError(swallowed)).toBe(true);
        expect((swallowed as { code?: string }).code).toBe('ERR_REALPATH_HARNESS');
        expect((swallowed as { response?: { status?: number } }).response?.status).toBe(500);
        expect(() => {
            assertNoStrays();
        }).toThrow(/stray call: harness error answering axios GET https:\/\/api\.throws\.invalid\/v1\/x: handler blew up/);
        node.strays.length = 0;
    });

    it("WR-04: the scenario's own bloXroute route throwing on an unsigned transaction is a stray, not a relay failure", async () => {
        const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
        const endpoint = (sc.ctx.chain.mevConfig as { endpoint: string }).endpoint;
        const unsigned = Transaction.from({
            chainId: 56n,
            nonce: 0,
            to: sc.dex.routerAddress,
            gasLimit: 21_000n,
            gasPrice: 1n,
            value: 0n,
            data: '0x',
        }).unsignedSerialized;
        const err = await axios
            .post(
                endpoint,
                { jsonrpc: '2.0', id: 1, method: 'bsc_private_tx', params: { transaction: unsigned } },
                { headers: { Authorization: process.env.BLOXROUTE_AUTH_HEADER } },
            )
            .then(
                () => null,
                (e: unknown) => e,
            );
        expect(axios.isAxiosError(err)).toBe(true);
        expect(sc.node.submitted).toHaveLength(0);
        expect(() => {
            assertNoStrays();
        }).toThrow(
            new RegExp(
                `stray call: harness error answering axios POST ${endpoint.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}: acceptRelayTransaction: the bloxroute transaction is not signed`,
            ),
        );
        sc.node.strays.length = 0;
    });

    it('AC-03: a fault names its exact operation, does not fire before its stage, and an unfired fault or hold fails the test', async () => {
        const { node, provider } = bareNode();
        const token = labelAddress('ac03.fault.token');
        const other = labelAddress('ac03.fault.other');
        const holder = labelAddress('ac03.fault.holder');
        for (const a of [token, other]) {
            node.setRead(a, 'balanceOf(address)', encodeResult(['uint256'], [123n]));
            node.setRead(a, 'totalSupply()', encodeResult(['uint256'], [1000n]));
        }
        const balanceOf = ERC20.encodeFunctionData('balanceOf', [holder]);
        const totalSupply = ERC20.encodeFunctionData('totalSupply', []);

        // A match that could never fire is refused when it is armed, by name.
        expect(() => node.failNext('eth_blockNumber', { selector: 'balanceOf(address)' })).toThrow(/selector applies only to eth_call, eth_estimateGas/);

        let reached = false;
        const fault = node.failNext('eth_call', { selector: 'balanceOf(address)', to: token, after: () => reached });
        expect(fault.fired).toBe(0);

        // Before the stage: the same call passes, and the fault is reported as never fired.
        expect(await stepUntil(provider.call({ to: token, data: balanceOf }))).toBe(encodeResult(['uint256'], [123n]));
        expect(fault.fired).toBe(0);
        expect(() => {
            assertAllFaultsFired();
        }).toThrow(
            /a fault never fired: failNext\("eth_call", selector balanceOf\(address\) \(0x70a08231\), to 0x[0-9a-f]{40}, after <predicate>, times 1\): fired 0 of 1/,
        );

        // At the stage: another selector and another target are not hit; the named one is, once.
        reached = true;
        expect(await stepUntil(provider.call({ to: token, data: totalSupply }))).toBe(encodeResult(['uint256'], [1000n]));
        expect(await stepUntil(provider.call({ to: other, data: balanceOf }))).toBe(encodeResult(['uint256'], [123n]));
        expect(fault.fired).toBe(0);
        const err = await stepUntil(provider.call({ to: token, data: balanceOf })).then(
            () => null,
            (e: unknown) => e,
        );
        expect(errorText(err)).toContain('realpath harness: injected fault on eth_call');
        expect(fault.fired).toBe(1);
        expect(await stepUntil(provider.call({ to: token, data: balanceOf }))).toBe(encodeResult(['uint256'], [123n]));
        expect(fault.fired).toBe(1);
        expect(() => {
            assertAllFaultsFired();
        }).not.toThrow();

        // A hold that never parked a call is reported the same way, until it fires.
        const hold = node.hold('eth_getCode', { to: token });
        expect(() => {
            assertAllFaultsFired();
        }).toThrow(/a hold never fired: hold\("eth_getCode", to 0x[0-9a-f]{40}\): held 0 call\(s\)/);
        const code = provider.getCode(token);
        await stepUntilTrue(() => hold.parkedNow === 1, { what: 'eth_getCode being parked' });
        await expectStillPending(code, 5_000, { what: 'the held eth_getCode' });
        hold.release();
        expect(await stepUntil(code)).toBe('0x');
        expect(hold.heldCount).toBe(1);
        expect(() => {
            assertAllFaultsFired();
        }).not.toThrow();
        expect(node.strays).toEqual([]);
    });

    it('AC-03: callLog holds the raw params, calldata, selector, target and block tag of a real read', async () => {
        const { node, provider } = bareNode();
        const token = labelAddress('ac03.calllog.token');
        const holder = labelAddress('ac03.calllog.holder');
        node.setRead(token, 'balanceOf(address)', ({ args }) => encodeResult(['uint256'], [String(args[0]).toLowerCase() === holder.toLowerCase() ? 77n : 0n]));
        const data = ERC20.encodeFunctionData('balanceOf', [holder]);
        expect(await stepUntil(provider.call({ to: token, data, blockTag: 'latest' }))).toBe(encodeResult(['uint256'], [77n]));

        const calls = node.callLog.filter((c) => c.method === 'eth_call');
        expect(calls).toHaveLength(1);
        const entry = must(calls[0], 'calls[0]');
        expect(entry.endpoint).toBe('rpc');
        expect(entry.url).toBe(BARE_RPC);
        expect(entry.to).toBe(token.toLowerCase());
        expect(entry.data).toBe(data);
        expect(entry.selector).toBe(data.slice(0, 10));
        expect(entry.blockTag).toBe('latest');
        const params = entry.params as [{ to: string; data: string }, string];
        expect(Array.isArray(params)).toBe(true);
        expect(getAddress(params[0].to)).toBe(getAddress(token));
        expect(params[0].data).toBe(data);
        expect(params[1]).toBe('latest');
        // The calldata is the real encoding: it decodes back to the holder.
        expect(getAddress(ERC20.decodeFunctionData('balanceOf', must(entry.data, 'entry.data'))[0] as string)).toBe(getAddress(holder));
    });

    it("AC-03: hold on eth_sendBundle parks the bot's relay call until release, then the buy goes through", async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node } = sc;
        const hold = node.hold('eth_sendBundle');
        await listen(sc);
        const launch = await sc.fireNewPair();

        await stepUntilTrue(() => hold.parkedNow === 1, { what: "the bot's first eth_sendBundle being parked" });
        // The call arrived (logged and on the relay record) but the node has not answered it.
        const parkedCall = node.relay.filter((r) => r.method === 'eth_sendBundle');
        expect(parkedCall).toHaveLength(1);
        expect(must(parkedCall[0], 'parkedCall[0]').url).toBe(sc.ctx.chain.mevConfig.relayUrl);
        expect(node.submitted).toHaveLength(0);
        // It stays parked while virtual time passes.
        await stepFor(500);
        expect(hold.parkedNow).toBe(1);
        expect(node.submitted).toHaveLength(0);
        expect(node.relay.filter((r) => r.method === 'eth_sendBundle')).toHaveLength(1);

        hold.release();
        await stepUntilTrue(() => node.submitted.length === 1, { what: 'the released bundle being accepted' });
        expect(hold.heldCount).toBe(1);
        // The quote the buy was sized from is in the call log with its real calldata.
        const quote = node.callLog.find((c) => c.method === 'eth_call' && c.to === sc.dex.routerAddress.toLowerCase() && c.selector === '0xd06ca61f');
        expect(quote?.data).toBeDefined();
        await mineAndArm(sc, launch.block + 1);
    });

    it('AC-03: a startup that fails part way leaves no port, no socket, no clock and no environment change behind', async () => {
        const wsModule = createRequire(req.resolve('ethers'))('ws') as { WebSocket: unknown };
        for (const stage of ['graph', 'context'] as const) {
            const envBefore = { ...process.env };
            const serversBefore = listeningServers();
            expect(vi.isFakeTimers()).toBe(false);
            await expect(
                createScenario({ chain: 'eth', dexType: 'v2', overrides: { REALPATH_STARTUP_PROBE: stage, MEV_BUY_TARGET_BLOCKS: '2' }, failAfter: stage }),
            ).rejects.toThrow(`createScenario: injected failure after the ${stage === 'graph' ? 'graph loaded' : 'chain context was built'}`);
            const st = harnessState();
            const node = must(st.nodes[st.nodes.length - 1], 'st.nodes[st.nodes.length - 1]');
            expect({ ...process.env }).toEqual(envBefore);
            expect(process.env.REALPATH_STARTUP_PROBE).toBeUndefined();
            expect(listeningServers()).toBe(serversBefore);
            expect(vi.isFakeTimers()).toBe(false);
            expect(FakeWebSocket.instances).toHaveLength(0);
            expect(node.openSocketCount).toBe(0);
            expect(st.node).toBeNull();
            expect(st.disposers).toHaveLength(1);
            // The seam is still the one this worker installed.
            expect(wsModule.WebSocket).toBe(FakeWebSocket);
            if (stage === 'context') {
                // The context's real ethers WebSocketProvider had a live socket on the node before failing.
                expect(node.socketsOpened).toBeGreaterThan(0);
            }
            // Disposing again is a no-op: the disposer is idempotent.
            await must(st.disposers.pop(), 'st.disposers.pop()')();
        }
    });

    it('seam self-check: installSeams throws when its WebSocket swap does not reach ethers', () => {
        installSeams();
        // eslint-disable-next-line @typescript-eslint/no-extraneous-class -- an empty class is the point: a constructor that is not ethers' WebSocket
        class NotTheEthersWs {}
        const wrong: { WebSocket: unknown } = { WebSocket: NotTheEthersWs };
        expect(() => {
            installSeams({ wsExports: wrong });
        }).toThrow(/did not reach/);
        // The wrong target is left as it was, and the real swap is untouched.
        expect(wrong.WebSocket).toBe(NotTheEthersWs);
        expect((createRequire(req.resolve('ethers'))('ws') as { WebSocket: unknown }).WebSocket).toBe(FakeWebSocket);
        // And a provider built as production builds it still gets the fake.
        const st = harnessState();
        const node = new FakeNode({ chainId: 1 });
        node.serve({ ws: [BARE_WS] });
        st.node = node;
        st.nodes.push(node);
        const p = new WebSocketProvider(bareSocket, 1);
        expect(p.websocket).toBeInstanceOf(FakeWebSocket);
        // Destroyed while CONNECTING: ws emits 'error' then (WR-03), so this probe listens for it.
        (p.websocket as unknown as FakeWebSocket).on('error', () => undefined);
        void p.destroy();
        FakeWebSocket.instances.length = 0;
    });

    // AC-41 (plan 26-10): two ethers copies are loaded, and a request from either one without the fake
    // transport would leave the harness. installSeams re-checks both whenever it is given a ws module.
    it('seam self-check: installSeams throws when either ethers copy lacks the fake transport', () => {
        installSeams();
        const ws = createRequire(req.resolve('ethers'))('ws') as { WebSocket: unknown };
        const flashbotsEthers = createRequire(req.resolve('@flashbots/ethers-provider-bundle'))('ethers') as { FetchRequest: typeof FetchRequest };
        expect(flashbotsEthers.FetchRequest).not.toBe(FetchRequest);
        for (const [build, Copy] of [
            ['ESM', FetchRequest],
            ['CommonJS', flashbotsEthers.FetchRequest],
        ] as const) {
            const hook = new Copy('http://127.0.0.1:1/').getUrlFunc;
            Copy.registerGetUrl(() => Promise.reject(new Error('not the fake transport')));
            try {
                expect(() => {
                    installSeams({ wsExports: ws });
                }, build).toThrow(new RegExp(`did not reach the ${build} ethers FetchRequest`));
            } finally {
                Copy.registerGetUrl(hook);
            }
            expect(() => {
                installSeams({ wsExports: ws });
            }, build).not.toThrow();
        }
        expect(ws.WebSocket).toBe(FakeWebSocket);
    });

    it('expectStillPending passes on a promise that never settles and fails on one that settles in the window', async () => {
        bareNode();
        await expectStillPending(new Promise(() => {}), 60_000, { what: 'a promise that never settles' });

        const resolves = new Promise<string>((resolve) =>
            setTimeout(() => {
                resolve('done');
            }, 1_500),
        );
        await expect(expectStillPending(resolves, 5_000, { what: 'a timer-resolved promise' })).rejects.toThrow(
            /expectStillPending: a timer-resolved promise settled \(resolved\) after 1500 of 5000 virtual ms: "done"/,
        );
        const rejects = new Promise<never>((_, reject) =>
            setTimeout(() => {
                reject(new Error('boom'));
            }, 200),
        );
        await expect(expectStillPending(rejects, 1_000)).rejects.toThrow(/settled \(rejected\) after 200 of 1000 virtual ms: Error: boom/);
        await expect(expectStillPending(Promise.resolve(1), 1_000)).rejects.toThrow(/settled \(resolved\) after 0 of 1000/);
        // A promise that settles only after the window is still pending inside it.
        const late = new Promise((resolve) => setTimeout(resolve, 2_000));
        await expectStillPending(late, 1_000);
        await stepUntil(late);
    });
});

// ---------------------------------------------------------------------------------------------
// Plan 23-28 Task 1 (D-03, AC-48): the public route's whole transaction life on the node.
// ---------------------------------------------------------------------------------------------

const GWEI = 1_000_000_000n;
const SENDER = new Wallet(ethers.id('realpath.23-28.sender'));
const RECIPIENT = labelAddress('23-28.recipient');
const RELAY = 'https://relay.realpath.invalid/';

interface SignOpts {
    nonce: number;
    chainId?: number;
    maxFeeGwei?: bigint;
    tipGwei?: bigint;
    /** Sign a type-0 transaction with this gas price instead of EIP-1559 fields. */
    gasPriceGwei?: bigint;
    gasLimit?: bigint;
    value?: bigint;
    data?: string;
}

/** A real signed transaction from SENDER (real ethers signing, real serialization, real hash). */
function signed(o: SignOpts): Promise<string> {
    const base = {
        chainId: o.chainId ?? 1,
        nonce: o.nonce,
        to: RECIPIENT,
        value: o.value ?? parseEther('0.01'),
        gasLimit: o.gasLimit ?? 21_000n,
        data: o.data ?? '0x',
    };
    if (o.gasPriceGwei !== undefined) return SENDER.signTransaction({ ...base, type: 0, gasPrice: o.gasPriceGwei * GWEI });
    return SENDER.signTransaction({ ...base, type: 2, maxFeePerGas: (o.maxFeeGwei ?? 30n) * GWEI, maxPriorityFeePerGas: (o.tipGwei ?? 2n) * GWEI });
}

/** Broadcast through the real provider; resolves to the hash or to the refusal. */
async function broadcast(provider: JsonRpcProvider, raw: string): Promise<{ hash?: string; err?: unknown }> {
    return stepUntil(provider.broadcastTransaction(raw)).then(
        (r) => ({ hash: r.hash }),
        (err: unknown) => ({ err }),
    );
}

async function counts(provider: JsonRpcProvider, who: string): Promise<{ latest: number; pending: number }> {
    return { latest: await stepUntil(provider.getTransactionCount(who, 'latest')), pending: await stepUntil(provider.getTransactionCount(who, 'pending')) };
}

/** A relay eth_sendBundle as the bot's Flashbots library sends it (via the relay endpoint). */
async function sendBundle(node: FakeNode, raws: string[], target: number): Promise<unknown> {
    node.serve({ relay: [RELAY] });
    return node.handle({ jsonrpc: '2.0', id: 1, method: 'eth_sendBundle', params: [{ txs: raws, blockNumber: toQuantity(target) }] }, undefined, {
        endpoint: 'relay',
        url: RELAY,
    });
}

describe('simulated node: the public route (23-28 Task 1, D-03, AC-48)', () => {
    it('tracer: a real signed public transaction is accepted, stays pending, and becomes visible only by being mined, with a real receipt', async () => {
        const { node, provider } = bareNode();
        const wallet = SENDER.connect(provider);
        node.setBalance(wallet.address, parseEther('1'));

        expect(await counts(provider, wallet.address)).toEqual({ latest: 0, pending: 0 });
        // Real ethers populates (pending count, estimate, fee data, chain) and signs.
        const sent = await stepUntil(wallet.sendTransaction({ to: RECIPIENT, value: parseEther('0.1') }));
        expect(sent.hash).toBe(ethers.keccak256(must(node.submitted[0], 'node.submitted[0]').raw));
        expect(node.submitted).toHaveLength(1);
        expect(node.submitted[0]).toMatchObject({ route: 'public', status: 'accepted', block: null });

        // Accepted is not mined: latest is unchanged, pending has risen, the receipt is a valid null.
        expect(await counts(provider, wallet.address)).toEqual({ latest: 0, pending: 1 });
        expect(await stepUntil(provider.getTransactionReceipt(sent.hash))).toBeNull();
        const seen = await stepUntil(provider.getTransaction(sent.hash));
        expect(seen?.blockNumber).toBeNull();

        // Virtual time alone mines nothing.
        const waiting = sent.wait();
        await stepFor(30_000);
        expect(node.isMined(sent.hash)).toBe(false);

        const block = node.mine();
        const receipt = await stepUntil(waiting);
        expect(receipt?.status).toBe(1);
        expect(receipt?.hash).toBe(sent.hash);
        expect(receipt?.blockNumber).toBe(block);
        expect(receipt?.from).toBe(wallet.address);
        expect(await counts(provider, wallet.address)).toEqual({ latest: 1, pending: 1 });
        expect(node.submitted[0]).toMatchObject({ status: 'mined', block });
        expect(node.history.filter((h) => h.hash === sent.hash).map((h) => h.event)).toEqual(['accepted', 'mined']);
        // The sender paid for the gas it used and the value it sent.
        const spent = must(receipt, 'receipt').gasUsed * must(receipt, 'receipt').gasPrice + parseEther('0.1');
        expect(await stepUntil(provider.getBalance(wallet.address))).toBe(parseEther('1') - spent);
    });

    it('refuses a wrong chain ID, a nonce too low, short gas and missing funds with the real node text, and none grows node.submitted', async () => {
        const { node, provider } = bareNode();
        node.setBalance(SENDER.address, parseEther('1'));
        const first = await broadcast(provider, await signed({ nonce: 0 }));
        expect(first.hash).toBeDefined();
        node.mine();
        expect(node.submitted).toHaveLength(1);

        const cases: Array<[SignOpts, RegExp]> = [
            [{ nonce: 1, chainId: 5 }, /invalid sender: invalid chain id for signer: have 5 want 1/],
            [{ nonce: 0 }, /nonce too low: next nonce 1, tx nonce 0/],
            [{ nonce: 1, gasLimit: 20_000n }, /intrinsic gas too low: gas 20000, minimum needed 21000/],
            [{ nonce: 1, value: parseEther('5') }, /insufficient funds for gas \* price \+ value: balance \d+, tx cost \d+, overshot \d+/],
        ];
        for (const [opts, text] of cases) {
            const r = await broadcast(provider, await signed(opts));
            expect(r.hash, `${String(text)} was accepted`).toBeUndefined();
            expect(errorText(r.err)).toMatch(text);
        }
        expect(node.submitted).toHaveLength(1);
        expect(node.history.map((h) => h.event)).toEqual(['accepted', 'mined']);
        expect(await counts(provider, SENDER.address)).toEqual({ latest: 1, pending: 1 });
        // ethers maps the nonce refusal to its own code, as it would on a real node.
        const low = await broadcast(provider, await signed({ nonce: 0 }));
        expect((low.err as { code?: string }).code).toBe('NONCE_EXPIRED');
    });

    it('a same-nonce replacement needs a 10 percent bump on both fees: below it is refused with the real text, at it the old hash becomes replaced', async () => {
        const { node, provider } = bareNode();
        node.setBalance(SENDER.address, parseEther('1'));
        const original = await broadcast(provider, await signed({ nonce: 0, maxFeeGwei: 100n, tipGwei: 10n }));
        expect(original.hash).toBeDefined();
        // Each misses on one field only: the cap up 9 percent (tip up 10), then the tip unchanged (cap up 10).
        for (const fees of [
            { maxFeeGwei: 109n, tipGwei: 11n },
            { maxFeeGwei: 110n, tipGwei: 10n },
        ]) {
            const r = await broadcast(provider, await signed({ nonce: 0, value: parseEther('0.02'), ...fees }));
            expect(errorText(r.err)).toContain('replacement transaction underpriced');
            expect((r.err as { code?: string }).code).toBe('REPLACEMENT_UNDERPRICED');
        }
        expect(node.submitted).toHaveLength(1);
        // Exactly 10 percent on both: accepted, and the original leaves the pool.
        const replacement = await broadcast(provider, await signed({ nonce: 0, value: parseEther('0.02'), maxFeeGwei: 110n, tipGwei: 11n }));
        expect(replacement.hash).toBeDefined();
        expect(node.statusOf(must(original.hash, 'original.hash'))).toBe('replaced');
        expect(node.history.find((h) => h.event === 'replaced')).toMatchObject({ hash: original.hash, by: replacement.hash });
        expect(await stepUntil(provider.getTransaction(must(original.hash, 'original.hash')))).toBeNull();
        expect(await counts(provider, SENDER.address)).toEqual({ latest: 0, pending: 1 });

        node.mine();
        expect(node.isMined(must(replacement.hash, 'replacement.hash'))).toBe(true);
        expect(await stepUntil(provider.getTransactionReceipt(must(original.hash, 'original.hash')))).toBeNull();
        expect(node.history.filter((h) => h.hash === original.hash).map((h) => h.event)).toEqual(['accepted', 'replaced']);
    });

    it('a relay acceptance moves neither count, stays invisible, and is never mined by default', async () => {
        const { node, provider } = bareNode();
        node.setBalance(SENDER.address, parseEther('1'));
        const raw = await signed({ nonce: 0 });
        const target = node.head + 1;
        const reply = (await sendBundle(node, [raw], target)) as { result?: { bundleHash?: string } };
        expect(reply.result?.bundleHash).toMatch(/^0x[0-9a-f]{64}$/);
        const hash = ethers.keccak256(raw);
        expect(node.submitted).toMatchObject([{ hash, route: 'bundle', status: 'accepted', targetBlocks: [target] }]);
        const bloxHash = node.acceptRelayTransaction(await signed({ nonce: 1 }), 'bloxroute');
        expect(node.submitted[1]).toMatchObject({ hash: bloxHash, route: 'bloxroute', status: 'accepted', targetBlocks: [] });

        expect(await counts(provider, SENDER.address)).toEqual({ latest: 0, pending: 0 });
        expect(await stepUntil(provider.getTransaction(hash))).toBeNull();
        expect(await stepUntil(provider.getTransactionReceipt(hash))).toBeNull();
        expect(await stepUntil(provider.getTransaction(bloxHash))).toBeNull();
        // A default block takes only the public pool.
        node.mine();
        expect(node.isMined(hash)).toBe(false);
        expect(node.isMined(bloxHash)).toBe(false);
        expect(await counts(provider, SENDER.address)).toEqual({ latest: 0, pending: 0 });
        // A bundle can only go in its target block; the next one is past it.
        expect(() => node.mine({ include: [hash] })).toThrow(/targets blocks \d+, not \d+/);
    });

    it('of two transactions competing for one nonce the one mined wins and the other is dropped, with a receipt only for the winner', async () => {
        const { node, provider } = bareNode();
        node.setBalance(SENDER.address, parseEther('1'));
        const target = node.head + 1;
        const bundleRaw = await signed({ nonce: 0, gasLimit: 21_016n, data: '0x01' });
        await sendBundle(node, [bundleRaw], target);
        const first = ethers.keccak256(bundleRaw);
        const competitor = await broadcast(provider, await signed({ nonce: 0, gasLimit: 21_016n, data: '0x02' }));
        expect(competitor.hash).toBeDefined();
        expect(await counts(provider, SENDER.address)).toEqual({ latest: 0, pending: 1 });

        expect(node.mine({ include: [first] })).toBe(target);
        expect(node.statusOf(first)).toBe('mined');
        expect(node.statusOf(must(competitor.hash, 'competitor.hash'))).toBe('dropped');
        expect(node.history.find((h) => h.event === 'dropped')).toMatchObject({ hash: competitor.hash, by: first, block: target });
        expect((await stepUntil(provider.getTransactionReceipt(first)))?.status).toBe(1);
        expect(await stepUntil(provider.getTransactionReceipt(must(competitor.hash, 'competitor.hash')))).toBeNull();
        expect(await stepUntil(provider.getTransaction(must(competitor.hash, 'competitor.hash')))).toBeNull();
        expect(await counts(provider, SENDER.address)).toEqual({ latest: 1, pending: 1 });
        expect(() => node.mine({ include: [must(competitor.hash, 'competitor.hash')] })).toThrow(/it is dropped/);
    });

    it('neverMine keeps a hash out of every block while later blocks mine; exclude leaves one out of one block only', async () => {
        const { node, provider } = bareNode();
        node.setBalance(SENDER.address, parseEther('1'));
        const stuck = await broadcast(provider, await signed({ nonce: 0 }));
        node.neverMine(must(stuck.hash, 'stuck.hash'));
        const head = node.head;
        node.mine();
        node.mine();
        expect(node.head).toBe(head + 2);
        expect(await stepUntil(provider.getTransactionReceipt(must(stuck.hash, 'stuck.hash')))).toBeNull();
        expect(node.statusOf(must(stuck.hash, 'stuck.hash'))).toBe('accepted');
        expect(await counts(provider, SENDER.address)).toEqual({ latest: 0, pending: 1 });
        expect(() => node.mine({ include: [must(stuck.hash, 'stuck.hash')] })).toThrow(/under neverMine/);
        expect(() => {
            node.neverMine('0x' + 'ab'.repeat(32));
        }).toThrow(/never accepted/);

        const other = new Wallet(ethers.id('realpath.23-28.other'), provider);
        node.setBalance(other.address, parseEther('1'));
        const later = await stepUntil(other.sendTransaction({ to: RECIPIENT, value: 1n }));
        node.mine({ exclude: [later.hash] });
        expect(node.isMined(later.hash)).toBe(false);
        node.mine();
        expect(node.isMined(later.hash)).toBe(true);
        expect(node.isMined(must(stuck.hash, 'stuck.hash'))).toBe(false);
    });

    it("a future nonce stays queued until its gap fills; under setFutureNoncePolicy('reject') it is refused with nonce too high", async () => {
        const { node, provider } = bareNode();
        node.setBalance(SENDER.address, parseEther('1'));
        const ahead = await broadcast(provider, await signed({ nonce: 1 }));
        expect(node.statusOf(must(ahead.hash, 'ahead.hash'))).toBe('queued');
        expect(await counts(provider, SENDER.address)).toEqual({ latest: 0, pending: 0 });
        node.mine();
        expect(node.isMined(must(ahead.hash, 'ahead.hash'))).toBe(false);
        expect(() => node.mine({ include: [must(ahead.hash, 'ahead.hash')] })).toThrow(/it is queued/);

        const gap = await broadcast(provider, await signed({ nonce: 0 }));
        expect(node.statusOf(must(ahead.hash, 'ahead.hash'))).toBe('accepted');
        expect(await counts(provider, SENDER.address)).toEqual({ latest: 0, pending: 2 });
        const block = node.mine();
        expect((await stepUntil(provider.getTransactionReceipt(must(gap.hash, 'gap.hash'))))?.index).toBe(0);
        const aheadReceipt = await stepUntil(provider.getTransactionReceipt(must(ahead.hash, 'ahead.hash')));
        expect(aheadReceipt?.index).toBe(1);
        expect(aheadReceipt?.blockNumber).toBe(block);
        expect(node.history.filter((h) => h.hash === ahead.hash).map((h) => h.event)).toEqual(['queued', 'promoted', 'mined']);

        node.setFutureNoncePolicy('reject');
        const refused = await broadcast(provider, await signed({ nonce: 5 }));
        expect(errorText(refused.err)).toContain('nonce too high: next nonce 2, tx nonce 5');
        expect(node.submitted).toHaveLength(2);
    });
});

// ---------------------------------------------------------------------------------------------
// Plan 23-28 Task 2 (AC-48): fee answers, stored logs, subscription filtering and receipt logs.
// ---------------------------------------------------------------------------------------------

const EMITTER_A = labelAddress('23-28.emitter.a');
const EMITTER_B = labelAddress('23-28.emitter.b');
const EMITTER_C = labelAddress('23-28.emitter.c');
const EVENTS = new Interface([
    'event Ping(address indexed who, uint256 n)',
    'event Pong(address indexed who, uint256 n)',
    'event Other(address indexed who, uint256 n)',
]);

function eventLog(address: string, name: 'Ping' | 'Pong' | 'Other', n: bigint): { address: string; topics: string[]; data: string } {
    const e = EVENTS.encodeEventLog(name, [SENDER.address, n]);
    return { address, topics: e.topics, data: e.data };
}

/** A real WebSocketProvider on the bare node, destroyed by the afterEach disposers. */
function bareWs(): WebSocketProvider {
    const ws = new WebSocketProvider(bareSocket, 1);
    harnessState().disposers.push(async () => {
        await ws.destroy();
        FakeWebSocket.instances.length = 0;
    });
    return ws;
}

describe('simulated node: fees, logs and receipts (23-28 Task 2, AC-48)', () => {
    it('a legacy fee node: real getFeeData gives a null maxFeePerGas and the set gasPrice, blocks carry no baseFeePerGas, and no stray is recorded', async () => {
        const { node, provider } = bareNode();
        node.setFees({ legacy: true, gasPrice: 7n * GWEI });
        const fee = await stepUntil(provider.getFeeData());
        expect(fee.maxFeePerGas).toBeNull();
        expect(fee.maxPriorityFeePerGas).toBeNull();
        expect(fee.gasPrice).toBe(7n * GWEI);
        expect((await stepUntil(provider.getBlock('latest')))?.baseFeePerGas).toBeNull();
        const rawBlock = (await stepUntil(provider.send('eth_getBlockByNumber', ['latest', false]))) as Record<string, unknown>;
        for (const field of ['baseFeePerGas', 'withdrawalsRoot', 'withdrawals', 'blobGasUsed', 'parentBeaconBlockRoot'])
            expect(rawBlock).not.toHaveProperty(field);
        // The method a legacy node does not serve: geth's own answer, which is not a stray.
        const tip = await stepUntil(
            provider.send('eth_maxPriorityFeePerGas', []).then(
                () => null,
                (e: unknown) => e,
            ),
        );
        expect((tip as { error?: { code?: number } }).error?.code ?? (tip as { info?: { error?: { code?: number } } }).info?.error?.code).toBe(-32601);
        expect(errorText(tip)).toContain('the method eth_maxPriorityFeePerGas does not exist/is not available');
        expect(node.strays).toEqual([]);

        // Settings persist until changed; a type-2 transaction is refused; a type-0 one mines at its gasPrice.
        node.setFees({ estimateGas: 90_000n });
        expect(await stepUntil(provider.estimateGas({ to: RECIPIENT }))).toBe(90_000n);
        expect((await stepUntil(provider.getFeeData())).gasPrice).toBe(7n * GWEI);
        node.setBalance(SENDER.address, parseEther('1'));
        const eip1559 = await broadcast(provider, await signed({ nonce: 0 }));
        expect(errorText(eip1559.err)).toContain('transaction type not supported');
        const legacyTx = await broadcast(provider, await signed({ nonce: 0, gasPriceGwei: 7n }));
        node.mine();
        expect((await stepUntil(provider.getTransactionReceipt(must(legacyTx.hash, 'legacyTx.hash'))))?.gasPrice).toBe(7n * GWEI);
        expect(() => node.mine({ baseFeePerGas: 1n })).toThrow(/legacy chain .* has no base fee/);
        expect(() => {
            node.setFees({ gasPrice: -1n });
        }).toThrow(/non-negative bigint/);
    });

    it('a type-0 same-nonce replacement needs the 10 percent bump on gasPrice, on a legacy node and on an EIP-1559 node alike', async () => {
        const { node, provider } = bareNode();
        node.setBalance(SENDER.address, parseEther('1'));
        for (const legacy of [true, false]) {
            node.setFees({ legacy });
            const nonce = node.minedCount(SENDER.address);
            const first = await broadcast(provider, await signed({ nonce, gasPriceGwei: 100n }));
            expect(first.hash).toBeDefined();
            const under = await broadcast(provider, await signed({ nonce, gasPriceGwei: 109n, value: 2n }));
            expect(errorText(under.err)).toContain('replacement transaction underpriced');
            const bumped = await broadcast(provider, await signed({ nonce, gasPriceGwei: 110n, value: 2n }));
            expect(bumped.hash).toBeDefined();
            expect(node.statusOf(must(first.hash, 'first.hash'))).toBe('replaced');
            node.mine();
            expect(node.isMined(must(bumped.hash, 'bumped.hash'))).toBe(true);
        }
    });

    it('a log placed by mine({ logs }) and one placed by emitLogs each come back from a real queryFilter over their block and not over another', async () => {
        const { node, provider } = bareNode();
        node.setBalance(SENDER.address, parseEther('1'));
        expect(() => node.mine({ logs: [eventLog(EMITTER_A, 'Ping', 0n)] })).toThrow(/names no transactionHash and block \d+ holds 0 transactions/);
        const before = node.head;

        const tx1 = await broadcast(provider, await signed({ nonce: 0 }));
        const b1 = node.mine({ logs: [eventLog(EMITTER_A, 'Ping', 1n)] });
        const tx2 = await broadcast(provider, await signed({ nonce: 1 }));
        const b2 = node.mine();
        node.emitLogs([eventLog(EMITTER_A, 'Ping', 2n)]);
        expect(node.head).toBe(before + 2);

        const contract = new ethers.Contract(EMITTER_A, EVENTS, provider);
        const inB1 = (await stepUntil(contract.queryFilter(must(contract.filters.Ping, 'contract.filters.Ping')(), b1, b1))) as ethers.EventLog[];
        expect(inB1).toHaveLength(1);
        expect(must(inB1[0], 'inB1[0]').args.n).toBe(1n);
        expect(inB1[0]).toMatchObject({ blockNumber: b1, blockHash: node.blockHash(b1), transactionHash: tx1.hash, transactionIndex: 0, index: 0 });
        const inB2 = (await stepUntil(contract.queryFilter(must(contract.filters.Ping, 'contract.filters.Ping')(), b2, b2))) as ethers.EventLog[];
        expect(inB2.map((e): unknown => e.args.n)).toEqual([2n]);
        expect(inB2[0]).toMatchObject({ blockNumber: b2, transactionHash: tx2.hash });
        // Another block holds neither, a range above the head is empty, and a range covering both returns both in order.
        expect(await stepUntil(contract.queryFilter(must(contract.filters.Ping, 'contract.filters.Ping')(), before, before))).toEqual([]);
        expect(await stepUntil(contract.queryFilter(must(contract.filters.Ping, 'contract.filters.Ping')(), b2 + 1, b2 + 5))).toEqual([]);
        expect(
            ((await stepUntil(contract.queryFilter(must(contract.filters.Ping, 'contract.filters.Ping')(), b1, b2))) as ethers.EventLog[]).map(
                (e): unknown => e.args.n,
            ),
        ).toEqual([1n, 2n]);
        // Address and topic filtering: another emitter or another event finds nothing.
        expect(await stepUntil(new ethers.Contract(EMITTER_B, EVENTS, provider).queryFilter('Ping', b1, b2))).toEqual([]);
        expect(await stepUntil(contract.queryFilter(must(contract.filters.Pong, 'contract.filters.Pong')(), b1, b2))).toEqual([]);
        // The log is in its transaction's receipt and the block's bloom is no longer empty.
        expect((await stepUntil(provider.getTransactionReceipt(must(tx1.hash, 'tx1.hash'))))?.logs).toHaveLength(1);
        const blockRaw = (await stepUntil(provider.send('eth_getBlockByNumber', [toQuantity(b1), false]))) as { logsBloom: string };
        expect(BigInt(blockRaw.logsBloom)).not.toBe(0n);
        // A real node's range rules.
        const bad = await stepUntil(
            provider.send('eth_getLogs', [{ fromBlock: toQuantity(b2), toBlock: toQuantity(b1) }]).then(
                () => null,
                (e: unknown) => e,
            ),
        );
        expect(errorText(bad)).toContain('invalid block range params');
    });

    it('a subscription with an address list and an OR topic list receives only the logs that match, after the block head, in order', async () => {
        const { node } = bareNode();
        node.setBalance(SENDER.address, parseEther('1'));
        const ws = bareWs();
        const got: ethers.Log[] = [];
        const filter = {
            address: [EMITTER_A, EMITTER_B],
            topics: [[must(EVENTS.getEvent('Ping'), "EVENTS.getEvent('Ping')").topicHash, must(EVENTS.getEvent('Pong'), "EVENTS.getEvent('Pong')").topicHash]],
        };
        await ws.on(filter, (log: ethers.Log) => got.push(log));
        await stepUntilTrue(() => node.subscriptions.some((s) => s.kind === 'logs'), { what: 'the logs subscription' });

        // A raw connection beside it, to see the order the node pushes in.
        const pushed: Array<{ params: { result: { number?: string; address?: string } } }> = [];
        const conn = { send: (text: string): void => void pushed.push(JSON.parse(text) as (typeof pushed)[number]) };
        await node.handle({ jsonrpc: '2.0', id: 1, method: 'eth_subscribe', params: ['newHeads'] }, conn, { endpoint: 'ws', url: BARE_WS });
        await node.handle({ jsonrpc: '2.0', id: 2, method: 'eth_subscribe', params: ['logs', filter] }, conn, { endpoint: 'ws', url: BARE_WS });

        const raw = await signed({ nonce: 0 });
        const hash = node.addForeignTransaction(raw);
        const block = node.mine({
            logs: [
                eventLog(EMITTER_A, 'Ping', 1n), // matches
                eventLog(EMITTER_C, 'Ping', 2n), // address not in the list
                eventLog(EMITTER_B, 'Other', 3n), // topic not in the OR list
                eventLog(EMITTER_B, 'Pong', 4n), // matches
            ],
        });
        await stepUntilTrue(() => got.length === 2, { what: 'the two matching logs' });
        await stepFor(1_000);
        expect(got).toHaveLength(2);
        expect(got.map((l) => getAddress(l.address))).toEqual([getAddress(EMITTER_A), getAddress(EMITTER_B)]);
        expect(got.map((l): unknown => EVENTS.parseLog(l)?.args.n)).toEqual([1n, 4n]);
        expect(got.every((l) => l.blockNumber === block && l.transactionHash === hash)).toBe(true);
        // The node pushed the head first, then the matching logs in block order (logIndex 0 and 3).
        expect(pushed.map((m) => (m.params.result.number !== undefined ? 'head' : m.params.result.address))).toEqual([
            'head',
            EMITTER_A.toLowerCase(),
            EMITTER_B.toLowerCase(),
        ]);
        expect(pushed.slice(1).map((m) => (m.params.result as { logIndex: string }).logIndex)).toEqual(['0x0', '0x3']);
    });

    it('a WETH Withdrawal set through setReceiptLogs is in the sell receipt and the real decodeReceipt reads it', async () => {
        const { node, provider } = bareNode();
        const wallet = SENDER.connect(provider);
        node.setBalance(wallet.address, parseEther('1'));
        const router = labelAddress('23-28.router');
        const weth = labelAddress('23-28.weth');
        const SELL = new Interface([
            'function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)',
        ]);
        const WETH9 = new Interface(['event Withdrawal(address indexed src, uint256 wad)']);
        node.setReceiptLogs({ to: router, selector: 'swapExactTokensForETH(uint256,uint256,address[],address,uint256)' }, (tx) => {
            const wad = (SELL.decodeFunctionData('swapExactTokensForETH', tx.data)[1] as bigint) + 1n;
            const e = WETH9.encodeEventLog('Withdrawal', [router, wad]);
            return [{ address: weth, topics: e.topics, data: e.data }];
        });
        const sellData = SELL.encodeFunctionData('swapExactTokensForETH', [1000n, 41n, [labelAddress('23-28.token'), weth], wallet.address, 9_999_999_999n]);
        const sell = await stepUntil(wallet.sendTransaction({ to: router, data: sellData }));
        const plain = await stepUntil(wallet.sendTransaction({ to: router, value: 1n }));
        node.mine();

        const decoded = await stepUntil(decodeReceipt(sell.hash, provider, weth, wallet.address));
        const receipt = must(await stepUntil(provider.getTransactionReceipt(sell.hash)), '(await stepUntil(provider.getTransactionReceipt(sell.hash)))');
        expect(decoded).toEqual({ amountOut: '42', gasCost: (receipt.gasUsed * receipt.gasPrice).toString(), blockNumber: receipt.blockNumber });
        expect(receipt.logs).toHaveLength(1);
        expect(must(receipt.logs[0], 'receipt.logs[0]').transactionHash).toBe(sell.hash);
        // A transaction the rule does not match carries no log.
        expect((await stepUntil(provider.getTransactionReceipt(plain.hash)))?.logs).toEqual([]);
        expect(() => {
            node.setReceiptLogs({ selector: 'nope' }, () => []);
        }).toThrow(/not a 4-byte selector/);
    });
});

// ---------------------------------------------------------------------------------------------
// Plan 23-28 Task 3: every chain and DEX type through createScenario, each on its real route.
// ---------------------------------------------------------------------------------------------

const V2_ROUTER = new Interface([
    'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
]);
const V3_ROUTER = new Interface([
    'function multicall(uint256 deadline, bytes[] data) payable returns (bytes[] results)',
    'function exactInputSingle(tuple(address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
]);
const CHECKER = new Interface([
    'function checkV2(address router, address token, uint256 amountIn)',
    'function checkV3(address router, address quoter, address token, uint256 amountIn, uint24 fee)',
]);

type TradeRow = { status: string; action: string; token: string; chain: string; tx_hash: string; pool_type: string; fee_tier: number | null; dex_name: string };

/** Wait until the buy's position is armed: trades row, exit monitor, anti-rug subscription, block cursor. */
async function armed(sc: Scenario): Promise<TradeRow> {
    const { node, graph } = sc;
    const row = (): TradeRow | undefined =>
        graph.db.prepare('SELECT status, action, token, chain, tx_hash, pool_type, fee_tier, dex_name FROM trades').get() as TradeRow | undefined;
    await stepUntilTrue(() => row() !== undefined, { what: `the ${sc.chain} trades row for the buy`, maxSteps: 20_000 });
    const cursor = (): number | undefined =>
        (graph.db.prepare('SELECT last_seen_block AS b FROM chain_state WHERE chain = ?').get(sc.chain) as { b: number } | undefined)?.b;
    await stepUntilTrue(
        () =>
            opLogged('exit.monitor.started') &&
            node.subscriptions.some((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(sc.pair.toLowerCase())) &&
            cursor() === node.head,
        { what: `the ${sc.chain} position being armed (exit monitor, anti-rug subscription, block cursor)` },
    );
    return must(row(), 'row()');
}

/** The checker reads the safety path made (proves the honeypot gate actually ran on this chain). */
function checkerReads(sc: Scenario, fn: 'checkV2' | 'checkV3'): Array<{ args: ethers.Result }> {
    const selector = must(CHECKER.getFunction(fn), 'CHECKER.getFunction(fn)').selector;
    return sc.node.callLog
        .filter((c) => c.method === 'eth_call' && c.to === sc.checker.toLowerCase() && c.selector === selector)
        .map((c) => ({ args: CHECKER.decodeFunctionData(fn, must(c.data, 'c.data')) }));
}

describe('scenario builder: every chain and DEX type on its real route (23-28 Task 3)', () => {
    it('route bundle: an ETH V3 buy from a real PoolCreated, with the same-block Mint found through eth_getLogs, decodes as SwapRouter02 multicall(exactInputSingle)', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        const { node, ctx, dex, token, weth, wallet } = sc;
        await listen(sc);
        const launch = await sc.fireNewPool();
        expect(launch.poolCreated.address).toBe(dex.factoryAddress.toLowerCase());
        expect(launch.mint.address).toBe(sc.pair.toLowerCase());

        await stepUntilTrue(() => node.submitted.length === 1, { what: 'the bot submitting its V3 buy bundle' });
        const buy = must(node.submitted[0], 'node.submitted[0]');
        expect(buy.route).toBe('bundle');
        // waitForLiquidity found the Mint in the PoolCreated block through a real eth_getLogs.
        const mintQuery = node.callLog.find((c) => c.method === 'eth_getLogs' && JSON.stringify(c.params).toLowerCase().includes(sc.pair.toLowerCase()));
        expect(mintQuery).toBeDefined();
        expect(harnessState().logs.some((l) => l.msg === 'Mint found in same block as PoolCreated')).toBe(true);
        expect(checkerReads(sc, 'checkV3').length).toBeGreaterThan(0);
        expect(checkerReads(sc, 'checkV3').every((r) => getAddress(r.args.token as string) === getAddress(token) && Number(r.args.fee) === 3000)).toBe(true);

        await stepFor(12_000);
        expect(node.mine({ include: [buy.hash] })).toBe(launch.block + 1);
        const row = await armed(sc);

        const tx = Transaction.from(buy.raw);
        expect(getAddress(must(tx.to, 'tx.to'))).toBe(getAddress(dex.swapRouterAddress));
        expect(tx.chainId).toBe(1n);
        expect(tx.value).toBe(parseEther(ctx.chain.snipeAmount));
        const outer = V3_ROUTER.parseTransaction({ data: tx.data, value: tx.value });
        expect(outer?.name).toBe('multicall');
        const inner = V3_ROUTER.parseTransaction({
            data: must((must(outer, 'outer').args[1] as string[])[0], "(must(outer, 'outer').args[1] as string[])[0]"),
            value: tx.value,
        });
        expect(inner?.name).toBe('exactInputSingle');
        const p = must(inner, 'inner').args[0] as unknown as { tokenIn: string; tokenOut: string; fee: bigint; recipient: string; amountIn: bigint };
        expect([getAddress(p.tokenIn), getAddress(p.tokenOut), Number(p.fee), getAddress(p.recipient), p.amountIn]).toEqual([
            getAddress(weth),
            getAddress(token),
            3000,
            getAddress(wallet.address),
            parseEther(ctx.chain.snipeAmount),
        ]);
        expect(row).toMatchObject({
            status: 'pending',
            action: 'buy',
            chain: 'eth',
            tx_hash: buy.hash,
            pool_type: 'v3',
            fee_tier: 3000,
            dex_name: 'uniswap-v3',
        });
    });

    it('route bloxroute: a bsc V2 buy goes to bloXroute as a type-0 chain-56 transaction, the scenario checker ran, and only mine() includes it', async () => {
        const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
        const { node, ctx, dex, token, weth, wallet } = sc;
        expect(process.env.BSC_HONEYPOT_CHECKER_ADDRESS).toBe(sc.checker);
        expect(ctx.chain.honeypotChecker.deployedAddress).toBe(sc.checker);
        await listen(sc);
        const launch = await sc.fireNewPair();

        await stepUntilTrue(() => node.submitted.length === 1, { what: 'the bot relaying its buy to bloXroute' });
        const buy = must(node.submitted[0], 'node.submitted[0]');
        expect(buy.route).toBe('bloxroute');
        expect(node.minedCount(wallet.address)).toBe(0);
        const relayed = harnessState().httpLog.filter((h) => h.method === 'post' && h.url === ctx.chain.mevConfig.endpoint);
        expect(relayed.map((h) => (h.data as { method?: string }).method)).toContain('bsc_private_tx');
        const checks = checkerReads(sc, 'checkV2');
        expect(checks.length).toBeGreaterThan(0);
        expect(
            checks.every(
                (r) => getAddress(r.args.token as string) === getAddress(token) && getAddress(r.args.router as string) === getAddress(dex.routerAddress),
            ),
        ).toBe(true);
        // The Mudra lock answer was asked for this pair.
        expect(harnessState().httpLog.some((h) => h.url.toLowerCase() === `https://api.mudra.website/api/v1/locker/pair/${sc.pair.toLowerCase()}`)).toBe(true);

        // Virtual time alone does not land it.
        await stepFor(8_000);
        expect(node.isMined(buy.hash)).toBe(false);
        node.mine({ include: [buy.hash] });
        expect(node.head).toBeGreaterThan(launch.block);
        const row = await armed(sc);

        const tx = Transaction.from(buy.raw);
        expect(tx.type).toBe(0);
        expect(tx.chainId).toBe(56n);
        expect(tx.gasPrice).toBeGreaterThan(0n);
        expect(getAddress(must(tx.to, 'tx.to'))).toBe(getAddress(dex.routerAddress));
        expect(tx.value).toBe(parseEther(ctx.chain.snipeAmount));
        const call = V2_ROUTER.parseTransaction({ data: tx.data, value: tx.value });
        expect(call?.name).toBe('swapExactETHForTokens');
        expect((must(call, 'call').args[1] as string[]).map((a) => getAddress(a))).toEqual([getAddress(weth), getAddress(token)]);
        expect(row).toMatchObject({ status: 'pending', action: 'buy', chain: 'bsc', tx_hash: buy.hash, pool_type: 'v2', dex_name: 'pancakeswap-v2' });
    });

    for (const [chain, chainId] of [
        ['base', 8453n],
        ['arb', 42161n],
    ] as const) {
        it(`route public: a ${chain} V3 buy goes through eth_sendRawTransaction, the scenario checker ran, and the trades row comes at its first receipt`, async () => {
            const sc = await createScenario({ chain, dexType: 'v3' });
            const { node, ctx, dex, token, weth, wallet } = sc;
            expect(ctx.chain.mevStrategy).toBe('passthrough');
            expect(process.env[`${chain.toUpperCase()}_HONEYPOT_CHECKER_ADDRESS`]).toBe(sc.checker);
            await listen(sc);
            const launch = await sc.fireNewPool();
            await stepUntilTrue(() => node.submitted.length === 1, { what: `the bot sending its ${chain} V3 buy publicly` });
            const buy = must(node.submitted[0], 'node.submitted[0]');
            expect(buy.route).toBe('public');
            expect(node.statusOf(buy.hash)).toBe('accepted');
            const checks = checkerReads(sc, 'checkV3');
            expect(checks.length).toBeGreaterThan(0);
            expect(
                checks.every(
                    (r) =>
                        getAddress(r.args.token as string) === getAddress(token) && getAddress(r.args.router as string) === getAddress(dex.swapRouterAddress),
                ),
            ).toBe(true);
            // Accepted is not mined: no trades row while the buy is unmined. Plan 24-12 (AUD-TX-002, OD-54, D-04):
            // the public buy settles through the bounded settle helper, which reports it landed at its first
            // receipt (its depth is re-checked afterwards, AUD-TX-012), no longer after ethers' three-block
            // tx.wait(3) (was: still no trades row 8 s after the first block, the row only after two more).
            await stepFor(8_000);
            expect(sc.graph.db.prepare('SELECT 1 FROM trades').get()).toBeUndefined();
            expect(node.mine()).toBe(launch.block + 1);
            expect(node.isMined(buy.hash)).toBe(true);
            const row = await armed(sc);
            const tx = Transaction.from(buy.raw);
            expect(tx.chainId).toBe(chainId);
            expect(tx.type).toBe(2);
            expect(getAddress(must(tx.to, 'tx.to'))).toBe(getAddress(dex.swapRouterAddress));
            expect(tx.value).toBe(parseEther(ctx.chain.snipeAmount));
            const outer = V3_ROUTER.parseTransaction({ data: tx.data, value: tx.value });
            const inner = V3_ROUTER.parseTransaction({
                data: must((must(outer, 'outer').args[1] as string[])[0], "(must(outer, 'outer').args[1] as string[])[0]"),
                value: tx.value,
            });
            expect(inner?.name).toBe('exactInputSingle');
            const p = must(inner, 'inner').args[0] as unknown as { tokenIn: string; tokenOut: string; recipient: string };
            expect([getAddress(p.tokenIn), getAddress(p.tokenOut), getAddress(p.recipient)]).toEqual([
                getAddress(weth),
                getAddress(token),
                getAddress(wallet.address),
            ]);
            expect(row).toMatchObject({ status: 'pending', action: 'buy', chain, tx_hash: buy.hash, pool_type: 'v3', fee_tier: 3000, dex_name: 'uniswap-v3' });
        });
    }

    // AUD-BUY-016 (S3, card OD-30, ruling D-14; fixed by plan 24-11 Task 9). Until the fix, on base
    // and Arbitrum the V2 lock check asked GoPlus token_security about the PAIR address as if it
    // were a token and read its lp_holders. GoPlus returns lp_holders only for a token traded on a
    // DEX ("When is_in_dex: 0, there will be no return", docs.gopluslabs.io response details), so
    // the pair read "not locked" and every V2 launch on these chains was skipped (operator ruling
    // at the 23-28 checkpoint, "Test today's skip": these tests recorded that skip and threw
    // the fix signal once the bot bought). Now GoPlus is asked about the token and its
    // lp_holders are read for the pair being bought (src/utils/safetyProviders/goplus.ts), so the
    // launch passes the lock check and the bot buys on the chain's public route. The GoPlus fake
    // answers only what GoPlus documents (AC-48): for the token, lp_holders with the locker and the
    // token's dex list naming this pair; for the pair, is_in_dex "0" and no lp_holders.
    // The labelled assertion (the bank's decision and what GoPlus was asked) runs before any
    // assertion of the buy, so a reversed fix fails on the label first.
    for (const [chain, chainId] of [
        ['base', 8453n],
        ['arb', 42161n],
    ] as const) {
        it(`route public: a ${chain} V2 buy passes the GoPlus lock check asked about the token, goes through eth_sendRawTransaction, the scenario checker ran, and the trades row comes at its first receipt`, async (ctx) => {
            const sc = await createScenario({ chain, dexType: 'v2' });
            const { node, ctx: chainCtx, dex, token, pair, weth, wallet } = sc;
            expect(chainCtx.chain.mevStrategy).toBe('passthrough');
            expect(chainCtx.chain.safetyApis.liquidityLock).toBe('goplus');
            expect(process.env[`${chain.toUpperCase()}_HONEYPOT_CHECKER_ADDRESS`]).toBe(sc.checker);
            await listen(sc);
            const launch = await sc.fireNewPair();

            type SkipLine = { checks: Record<string, unknown> };
            const skip = (): SkipLine | undefined => harnessState().logs.find((l) => l.msg === 'Safety checks failed, skipping')?.obj as SkipLine | undefined;
            const buying = (): boolean => harnessState().logs.some((l) => l.msg === 'All safety checks passed, buying');
            await stepUntilTrue(() => skip() !== undefined || buying(), { what: `the ${chain} V2 safety bank deciding`, maxSteps: 20_000 });
            const asked = harnessState()
                .httpLog.filter((h) => h.method === 'get' && h.url === `https://api.gopluslabs.io/api/v1/token_security/${chainId}`)
                .map((h) => String((h.params as { contract_addresses?: unknown } | undefined)?.contract_addresses).toLowerCase())
                .map((a) => (a === token.toLowerCase() ? 'token' : a === pair.toLowerCase() ? 'pair' : a));
            // closes-finding: AUD-BUY-016
            fixedBug(ctx, 'AUD-BUY-016', {
                claim: 'goplus-asked-about-pair',
                correct: { decision: 'buying', goplusAskedAbout: ['token'] },
                actual: { decision: buying() ? 'buying' : 'skipped', goplusAskedAbout: asked },
            });

            await stepUntilTrue(() => node.submitted.length === 1, { what: `the bot sending its ${chain} V2 buy publicly` });
            const buy = must(node.submitted[0], 'node.submitted[0]');
            expect(buy.route).toBe('public');
            expect(node.statusOf(buy.hash)).toBe('accepted');
            // The safety path ran: the on-chain honeypot roundtrip was served for this token and router.
            const checks = checkerReads(sc, 'checkV2');
            expect(checks.length).toBeGreaterThan(0);
            expect(
                checks.every(
                    (r) => getAddress(r.args.token as string) === getAddress(token) && getAddress(r.args.router as string) === getAddress(dex.routerAddress),
                ),
            ).toBe(true);
            // The real alert reads the lock as found.
            expect(
                recordedAlerts().some((a) => a.via === 'ctx' && a.chain === chain && typeof a.message === 'string' && a.message.includes('Locked: `Yes`')),
            ).toBe(true);
            // Accepted is not mined: no trades row while the buy is unmined. Plan 24-12 (AUD-TX-002, OD-54, D-04):
            // the public buy settles through the bounded settle helper, which reports it landed at its first
            // receipt (its depth is re-checked afterwards, AUD-TX-012), no longer after ethers' three-block
            // tx.wait(3) (was: still no trades row 8 s after the first block, the row only after two more).
            await stepFor(8_000);
            expect(sc.graph.db.prepare('SELECT 1 FROM trades').get()).toBeUndefined();
            expect(node.mine()).toBe(launch.block + 1);
            expect(node.isMined(buy.hash)).toBe(true);
            const row = await armed(sc);
            const tx = Transaction.from(buy.raw);
            expect(tx.chainId).toBe(chainId);
            expect(tx.type).toBe(2);
            expect(getAddress(must(tx.to, 'tx.to'))).toBe(getAddress(dex.routerAddress));
            expect(tx.value).toBe(parseEther(chainCtx.chain.snipeAmount));
            const call = V2_ROUTER.parseTransaction({ data: tx.data, value: tx.value });
            expect(call?.name).toBe('swapExactETHForTokens');
            expect((must(call, 'call').args[1] as string[]).map((a) => getAddress(a))).toEqual([getAddress(weth), getAddress(token)]);
            expect(getAddress(must(call, 'call').args[2] as string)).toBe(getAddress(wallet.address));
            expect(row).toMatchObject({ status: 'pending', action: 'buy', chain, tx_hash: buy.hash, pool_type: 'v2' });

            // The same GoPlus fake reports the token's lock for this pair, held by the scenario's lock
            // custodian, and nothing for the pair asked about as a token: the lock data comes from the
            // token query (plan 24-11 Task 10: goplusLocks returns the per-lock records the gate sums).
            const goplus = await import('../../src/safety/providers/goplus.ts');
            expect((await stepUntil(goplus.goplusLocks(chainCtx, token, pair))).map((r) => r.locker)).toEqual([sc.lpLockCustodian.toLowerCase()]);
            expect(await stepUntil(goplus.goplusLocks(chainCtx, pair, pair))).toEqual([]);
        });
    }
});

// ---------------------------------------------------------------------------------------------
// Plan 23-15 harness gap (Harness Gap Procedure, 23-27-PLAN.md): a relay answer with its own HTTP
// status and raw body. A real relay can refuse with a non-2xx status (the one AC-15 request got
// HTTP 403); the Flashbots library throws on any non-2xx (its request() calls assertOk), so a fake
// that can only answer 200 cannot show what production does on that answer.
// ---------------------------------------------------------------------------------------------

const RELAY_HTTP = 'https://relay-http.realpath.invalid/';
/** The body the live relay sent with its 403 (.planning/audit/inputs/aud-tx-006-relay-response.json). */
const NOT_WHITELISTED = '{"jsonrpc":"2.0","error":{"code":-32601,"message":"rpc method is not whitelisted"},"id":1}\n';
const STATS_HASH = '0x' + 'ab'.repeat(32);

/** A real FlashbotsBundleProvider on the bare node's relay URL, signing with a fixed test key. */
async function bareFlashbots(provider: JsonRpcProvider): Promise<FlashbotsBundleProvider> {
    return stepUntil(FlashbotsBundleProvider.create(provider, new Wallet(ethers.id('realpath.relay-http.auth')), RELAY_HTTP));
}

/** One JSON-RPC request through a real ethers FetchRequest, as the library's request() sends it. */
function relayRequest(body: unknown): FetchRequest {
    const r = new FetchRequest(RELAY_HTTP);
    r.setHeader('Content-Type', 'application/json');
    r.body = JSON.stringify(body);
    return r;
}

const STATS_CALL = { jsonrpc: '2.0', id: 7, method: 'flashbots_getBundleStatsV2', params: [{ bundleHash: STATS_HASH, blockNumber: '0x1' }] };

describe('simulated relay: an answer with its own HTTP status and raw body (plan 23-15 harness gap)', () => {
    it('a relay override answering { http: { status, body } } reaches real ethers as that status, status text and exact body, and the real Flashbots library throws on it as on a live 403', async () => {
        const { node, provider } = bareNode();
        node.serve({ relay: [RELAY_HTTP] });
        node.setRelay('flashbots_getBundleStatsV2', () => ({ http: { status: 403, statusMessage: 'Forbidden', body: NOT_WHITELISTED } }));

        const resp = await stepUntil(relayRequest(STATS_CALL).send());
        expect(resp.statusCode).toBe(403);
        expect(resp.statusMessage).toBe('Forbidden');
        expect(resp.bodyText).toBe(NOT_WHITELISTED);
        expect(resp.headers['content-type']).toBe('application/json');
        expect(resp.ok()).toBe(false);

        // The real library: getBundleStatsV2 -> request() -> assertOk() throws with the status and body.
        const fb = await bareFlashbots(provider);
        const err = await stepUntil(fb.getBundleStatsV2(STATS_HASH, 1)).then(
            () => null,
            (e: unknown) => e,
        );
        expect(err).toBeInstanceOf(Error);
        expect((err as Error).message).toBe(`Request failed with status 403 (URL: ${RELAY_HTTP}): ${NOT_WHITELISTED}`);

        // Both calls arrived and are on the relay record, as any relay call is.
        expect(node.relay.map((r) => r.method)).toEqual(['flashbots_getBundleStatsV2', 'flashbots_getBundleStatsV2']);
        expect(node.relay.every((r) => r.url === RELAY_HTTP)).toBe(true);
        expect(node.strays).toEqual([]);
    });

    it('headers given with the answer are sent (names lower-cased); content-type stays application/json unless one is given', async () => {
        const { node } = bareNode();
        node.serve({ relay: [RELAY_HTTP] });
        node.setRelay('flashbots_getBundleStatsV2', () => ({
            http: { status: 429, body: 'slow down', headers: { 'Content-Type': 'text/plain', 'Retry-After': '1' } },
        }));
        const req = relayRequest(STATS_CALL);
        // No retry here: real ethers would otherwise retry a 429 (its own throttle rule), which is
        // ethers behavior, not the harness's.
        req.retryFunc = async () => false;
        const resp = await stepUntil(req.send());
        expect(resp.statusCode).toBe(429);
        expect(resp.bodyText).toBe('slow down');
        expect(resp.headers['content-type']).toBe('text/plain');
        expect(resp.headers['retry-after']).toBe('1');
        expect(node.strays).toEqual([]);
    });

    it('control: without an http answer nothing changes: a JSON-RPC error override, the default stats answer and an unknown relay method all go out as HTTP 200, and the library returns the error quietly', async () => {
        const { node, provider } = bareNode();
        node.serve({ relay: [RELAY_HTTP] });
        const fb = await bareFlashbots(provider);

        // Default answer (no override): HTTP 200 with a JSON-RPC result.
        const plain = await stepUntil(relayRequest(STATS_CALL).send());
        expect(plain.statusCode).toBe(200);
        expect(plain.statusMessage).toBe('OK');
        expect(plain.headers['content-type']).toBe('application/json');
        expect(plain.bodyJson).toMatchObject({ jsonrpc: '2.0', id: 7 });
        expect('result' in (plain.bodyJson as object)).toBe(true);

        // The same error text as the live relay's, but as a JSON-RPC error at HTTP 200: the library
        // does not throw; it returns { error } and the caller sees no failure.
        node.setRelay('flashbots_getBundleStatsV2', () => ({ error: { code: -32601, message: 'rpc method is not whitelisted' } }));
        const atOk = await stepUntil(relayRequest(STATS_CALL).send());
        expect(atOk.statusCode).toBe(200);
        expect(atOk.bodyJson).toEqual({ jsonrpc: '2.0', id: 7, error: { code: -32601, message: 'rpc method is not whitelisted' } });
        expect(await stepUntil(fb.getBundleStatsV2(STATS_HASH, 1))).toEqual({ error: { message: 'rpc method is not whitelisted', code: -32601 } });

        // An unknown relay method is still a stray answered at HTTP 200 with -32601.
        const unknown = await stepUntil(relayRequest({ jsonrpc: '2.0', id: 8, method: 'flashbots_frobnicate', params: [] }).send());
        expect(unknown.statusCode).toBe(200);
        expect((unknown.bodyJson as { error?: { code?: number } }).error?.code).toBe(-32601);
        expect(() => {
            assertNoStrays();
        }).toThrow(/flashbots_frobnicate/);
        node.strays.length = 0;
    });

    it('a held relay call answered with an HTTP status is parked until release and then gets that status', async () => {
        const { node, provider } = bareNode();
        node.serve({ relay: [RELAY_HTTP] });
        node.setRelay('flashbots_getBundleStatsV2', () => ({ http: { status: 403, statusMessage: 'Forbidden', body: NOT_WHITELISTED } }));
        const held = node.hold('flashbots_getBundleStatsV2');
        const fb = await bareFlashbots(provider);

        let settled: unknown = 'pending';
        const call = fb.getBundleStatsV2(STATS_HASH, 1).then(
            (v) => (settled = { value: v }),
            (e: unknown) => (settled = e),
        );
        await stepUntilTrue(() => held.parkedNow === 1, { what: 'the stats call being held' });
        await stepFor(30_000, 100);
        expect(settled).toBe('pending');

        held.release();
        await stepUntil(call);
        expect(settled).toBeInstanceOf(Error);
        expect((settled as Error).message).toBe(`Request failed with status 403 (URL: ${RELAY_HTTP}): ${NOT_WHITELISTED}`);
        expect(held.heldCount).toBe(1);
        expect(node.strays).toEqual([]);
    });

    it('an http answer that cannot be sent is a harness error, never a node answer: a status outside 200-599, a body that is not text, one mixed with result, and one inside a JSON-RPC batch each record a stray', async () => {
        const { node } = bareNode();
        node.serve({ relay: [RELAY_HTTP] });
        const bad: unknown[] = [
            { http: { status: 99, body: 'x' } },
            { http: { status: 600, body: 'x' } },
            { http: { status: 403.5, body: 'x' } },
            { http: { status: 403, body: { not: 'text' } } },
            { http: { status: 403, body: 'x' }, result: 1 },
        ];
        for (const answer of bad) {
            node.setRelay('flashbots_getBundleStatsV2', () => answer as never);
            const resp = await stepUntil(relayRequest(STATS_CALL).send());
            // A harness error answers like the harness's other internal errors: -32603 at HTTP 200.
            expect(resp.statusCode).toBe(200);
            expect((resp.bodyJson as { error?: { code?: number } }).error?.code).toBe(-32603);
        }
        expect(node.strays).toHaveLength(bad.length);
        expect(node.strays.every((s) => s.kind === 'method' && /harness error answering flashbots_getBundleStatsV2: .*http answer/.test(s.detail))).toBe(true);
        node.strays.length = 0;

        // One HTTP response carries one status, so an http answer inside a batch cannot be sent.
        node.setRelay('flashbots_getBundleStatsV2', () => ({ http: { status: 403, body: NOT_WHITELISTED } }));
        const batch = await stepUntil(relayRequest([STATS_CALL, { ...STATS_CALL, id: 9 }]).send());
        expect(batch.statusCode).toBe(200);
        expect((batch.bodyJson as Array<{ id: unknown; error?: { code?: number } }>).map((r) => [r.id, r.error?.code])).toEqual([
            [7, -32603],
            [9, -32603],
        ]);
        expect(node.strays).toHaveLength(2);
        expect(node.strays.every((s) => /inside a JSON-RPC batch/.test(s.detail))).toBe(true);
        node.strays.length = 0;
    });
});

// ---------------------------------------------------------------------------------------------
// Phase 23 review WR-03: FakeWebSocket against ws (node_modules/ws, the copy production loads:
// the root ws, which ethers also uses through the package.json `ws` override since plan 25-23)
// on every path where the socket is not OPEN. Written against ws 8.17.1; ws 8.23.2's send, ping,
// sendAfterClose, abortHandshake and terminate are unchanged on these paths.
// ---------------------------------------------------------------------------------------------

/** Resolve after the current process.nextTick queue (ws reports these on the next tick). */
function nextTick(): Promise<void> {
    return new Promise((resolve) => {
        process.nextTick(resolve);
    });
}

describe('FakeWebSocket matches ws when the socket is not OPEN (Phase 23 review WR-03)', () => {
    // 25-REVIEW IN-92: every expectation below is a literal reviewed by hand against ws 8.23.2; nothing
    // else ties the fake to the installed ws. A ws bump fails here and forces a re-review of the fake
    // (re-check these paths against the new ws, then update this version).
    it('the installed ws is the version the fake was last reviewed against (8.23.2)', () => {
        expect((req('ws/package.json') as { version: string }).version).toBe('8.23.2');
    });

    it('send and ping throw only while CONNECTING; on CLOSED the frame is dropped and a callback gets the error on the next tick; send(data, options, cb) is accepted', async () => {
        const { node } = bareNode();
        // A new socket is CONNECTING until its handshake completes (a microtask here).
        const ws = new FakeWebSocket(BARE_WS);
        expect(ws.readyState).toBe(FakeWebSocket.CONNECTING);
        expect(() => {
            ws.send('{}');
        }).toThrow(new Error('WebSocket is not open: readyState 0 (CONNECTING)'));
        expect(() => {
            ws.ping();
        }).toThrow(new Error('WebSocket is not open: readyState 0 (CONNECTING)'));
        for (let i = 0; i < 5; i++) await Promise.resolve();
        expect(ws.readyState).toBe(FakeWebSocket.OPEN);

        // OPEN: the ws signature (data, options, cb); the callback runs once the frame is written.
        const replies: string[] = [];
        ws.on('message', (m: Buffer) => replies.push(m.toString('utf8')));
        const written = new Promise<Error | null>((resolve) => {
            ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }), {}, (err?: Error) => {
                resolve(err ?? null);
            });
        });
        expect(await written).toBeNull();
        for (let i = 0; i < 10 && replies.length === 0; i++) await Promise.resolve();
        expect(replies.map((r) => JSON.parse(r) as { result: string })).toEqual([{ jsonrpc: '2.0', id: 1, result: '0x1' }]);

        node.dropSocket();
        // The server's close arrives after the call, as from socket I/O; until then it reads OPEN.
        expect(ws.readyState).toBe(FakeWebSocket.OPEN);
        for (let i = 0; i < 3; i++) await Promise.resolve();
        expect(ws.readyState).toBe(FakeWebSocket.CLOSED);
        const callsBefore = node.callLog.length;
        // No callback: the frame is dropped silently.
        expect(() => {
            ws.send(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'eth_chainId', params: [] }));
        }).not.toThrow();
        expect(() => {
            ws.ping();
        }).not.toThrow();
        // With a callback: the error arrives on the next tick, never inside the call.
        const errors: string[] = [];
        ws.send('{}', (err?: Error) => errors.push(`send ${String(err?.message)}`));
        ws.ping((err?: Error) => errors.push(`ping ${String(err?.message)}`));
        expect(errors).toEqual([]);
        await nextTick();
        expect(errors).toEqual(['send WebSocket is not open: readyState 3 (CLOSED)', 'ping WebSocket is not open: readyState 3 (CLOSED)']);
        expect(node.callLog.length).toBe(callsBefore);
        FakeWebSocket.instances.length = 0;
    });

    it('close and terminate while CONNECTING go CLOSING at once, then on the next tick emit error ("closed before the connection was established") and close 1006, as ws abortHandshake does; an onerror attribute counts as a listener', async () => {
        const { node } = bareNode();
        for (const how of ['close', 'terminate'] as const) {
            const ws = new FakeWebSocket(BARE_WS);
            expect(ws.readyState).toBe(FakeWebSocket.CONNECTING);
            const events: string[] = [];
            ws.on('error', (e: Error) => events.push(`error ${e.message}`));
            ws.on('close', (code: number) => events.push(`close ${code}`));
            ws[how]();
            expect(ws.readyState).toBe(FakeWebSocket.CLOSING);
            expect(events).toEqual([]);
            await nextTick();
            expect(events, how).toEqual(['error WebSocket was closed before the connection was established', 'close 1006']);
            expect(ws.readyState).toBe(FakeWebSocket.CLOSED);
        }
        const withAttribute = new FakeWebSocket(BARE_WS);
        let seen = '';
        withAttribute.onerror = (ev) => {
            seen = ev.message;
        };
        withAttribute.close();
        await nextTick();
        expect(seen).toBe('WebSocket was closed before the connection was established');
        // A socket closed during its handshake never opens.
        for (let i = 0; i < 5; i++) await Promise.resolve();
        expect(node.socketsOpened).toBe(0);
        FakeWebSocket.instances.length = 0;
    });

    it('a subscription push from mine() reaches the client after mine() returns, never inside it', async () => {
        const { node } = bareNode();
        const ws = new FakeWebSocket(BARE_WS);
        for (let i = 0; i < 5; i++) await Promise.resolve();
        const messages: Array<{ id?: number; method?: string }> = [];
        ws.on('message', (m: Buffer) => messages.push(JSON.parse(m.toString('utf8')) as { id?: number; method?: string }));
        ws.send(JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'eth_subscribe', params: ['newHeads'] }));
        for (let i = 0; i < 10 && messages.length === 0; i++) await Promise.resolve();
        expect(messages.map((m) => m.id)).toEqual([7]);
        node.mine({ include: [] });
        expect(messages).toHaveLength(1);
        await Promise.resolve();
        expect(messages.map((m) => m.method ?? m.id)).toEqual([7, 'eth_subscription']);
        FakeWebSocket.instances.length = 0;
    });

    it('AUD-TESTI-032: an eth_subscribe held across its socket closing is refused on release and records no subscription', async () => {
        const { node } = bareNode();
        const ws = new FakeWebSocket(BARE_WS);
        for (let i = 0; i < 5; i++) await Promise.resolve();
        const held = node.hold('eth_subscribe');
        ws.send(JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'eth_subscribe', params: ['newHeads'] }));
        for (let i = 0; i < 10 && held.parkedNow === 0; i++) await Promise.resolve();
        expect(held.parkedNow).toBe(1);
        node.dropSocket();
        for (let i = 0; i < 3; i++) await Promise.resolve();
        expect(ws.readyState).toBe(FakeWebSocket.CLOSED);
        held.release();
        for (let i = 0; i < 20; i++) await Promise.resolve();
        expect(node.subscriptions).toEqual([]);
        FakeWebSocket.instances.length = 0;
    });

    it('hangSocketOpens keeps new sockets CONNECTING (a stalled handshake) until turned off, then opens the ones still waiting', async () => {
        const { node } = bareNode();
        node.hangSocketOpens(true);
        const waiting = new FakeWebSocket(BARE_WS);
        const abandoned = new FakeWebSocket(BARE_WS);
        for (let i = 0; i < 20; i++) await Promise.resolve();
        expect([waiting.readyState, abandoned.readyState]).toEqual([FakeWebSocket.CONNECTING, FakeWebSocket.CONNECTING]);
        abandoned.on('error', () => undefined);
        abandoned.terminate();
        await nextTick();
        node.hangSocketOpens(false);
        for (let i = 0; i < 5; i++) await Promise.resolve();
        expect([waiting.readyState, abandoned.readyState]).toEqual([FakeWebSocket.OPEN, FakeWebSocket.CLOSED]);
        expect(node.socketsOpened).toBe(1);
        FakeWebSocket.instances.length = 0;
    });

    it('refuseSocketOpens refuses new sockets as ws does on ECONNREFUSED (CLOSING, then error ECONNREFUSED and close 1006, never open) until turned off; open sockets are untouched', async () => {
        const { node } = bareNode();
        const open = new FakeWebSocket(BARE_WS);
        for (let i = 0; i < 5; i++) await Promise.resolve();
        expect(open.readyState).toBe(FakeWebSocket.OPEN);
        node.refuseSocketOpens(true);
        const refused = new FakeWebSocket(BARE_WS);
        const events: string[] = [];
        refused.on('open', () => events.push('open'));
        refused.on('error', (e: Error & { code?: string }) => events.push(`error ${String(e.code)} ${e.message}`));
        refused.on('close', (code: number) => events.push(`close ${code}`));
        for (let i = 0; i < 5; i++) await Promise.resolve();
        expect(refused.readyState).toBe(FakeWebSocket.CLOSING);
        expect(events).toEqual([]);
        await nextTick();
        expect(events).toEqual(['error ECONNREFUSED connect ECONNREFUSED realpath-bare.invalid:80', 'close 1006']);
        expect([refused.readyState, open.readyState]).toEqual([FakeWebSocket.CLOSED, FakeWebSocket.OPEN]);
        expect(() => {
            node.refuseSocketOpens('yes' as unknown as boolean);
        }).toThrow('refuseSocketOpens: on must be a boolean');
        node.refuseSocketOpens(false);
        const later = new FakeWebSocket(BARE_WS);
        for (let i = 0; i < 5; i++) await Promise.resolve();
        expect([later.readyState, refused.readyState]).toEqual([FakeWebSocket.OPEN, FakeWebSocket.CLOSED]);
        expect(node.socketsOpened).toBe(2);
        FakeWebSocket.instances.length = 0;
    });

    it('a real ethers WebSocketProvider whose socket the node dropped hangs on its next request, as on ws, instead of rejecting at once', async () => {
        const { node } = bareNode();
        const ws = bareWs();
        expect(await stepUntil(ws.getBlockNumber())).toBe(node.head);
        node.dropSocket();
        // ethers writes with no readyState guard: ws drops the frame, so no answer ever comes.
        await expectStillPending(ws.send('eth_blockNumber', []), 30_000, { what: 'a request written to the dropped socket' });
    });
});

// ---------------------------------------------------------------------------------------------
// Phase 23 review WR-01: one revert source for every answer, on by default (FakeNode.enforceReverts).
// A mined transaction, eth_estimateGas and eth_callBundle consult the same scenario read the
// eth_call path does, so a deadline or an output floor the scenario's router encodes reverts on
// chain too.
// ---------------------------------------------------------------------------------------------

const V2_SWAP = new Interface([
    'function swapExactETHForTokens(uint256 amountOutMin, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
]);

/** A V2 buy signed by the scenario's bot wallet, for the scenario router, at the wallet's next nonce. */
async function signedV2Buy(sc: Scenario<'v2'>, opts: { deadline: number; amountOutMin: bigint; value?: bigint }): Promise<string> {
    const data = V2_SWAP.encodeFunctionData('swapExactETHForTokens', [opts.amountOutMin, [sc.weth, sc.token], sc.wallet.address, opts.deadline]);
    return sc.wallet.signTransaction({
        chainId: 1,
        nonce: sc.node.pendingCount(sc.wallet.address),
        to: sc.dex.routerAddress,
        data,
        value: opts.value ?? parseEther('0.01'),
        gasLimit: 300_000n,
        type: 2,
        maxFeePerGas: 40n * GWEI,
        maxPriorityFeePerGas: GWEI,
    });
}

async function rpc(sc: Scenario, method: string, params: unknown[]): Promise<{ result?: unknown; error?: { code: number; message: string; data?: string } }> {
    return (await sc.node.handle({ jsonrpc: '2.0', id: 1, method, params })) as never;
}

describe('simulated node: reverts on chain, in estimateGas and in bundle simulation (Phase 23 review WR-01)', () => {
    it('a buy mined after its deadline reverts: receipt status 0, gas paid, no value sent, nonce consumed, no tokens; one mined in time succeeds', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node, wallet } = sc;
        const tokenBalance = async (): Promise<bigint> =>
            BigInt((await rpc(sc, 'eth_call', [{ to: sc.token, data: ERC20.encodeFunctionData('balanceOf', [wallet.address]) }, 'latest'])).result as string);
        const ethBalance = async (): Promise<bigint> => BigInt((await rpc(sc, 'eth_getBalance', [wallet.address, 'latest'])).result as string);

        const late = await signedV2Buy(sc, { deadline: Math.floor(Date.now() / 1000) + 60, amountOutMin: 0n });
        const lateHash = (await rpc(sc, 'eth_sendRawTransaction', [late])).result as string;
        await stepFor(61_000);
        const before = await ethBalance();
        node.mine({ include: [lateHash] });
        const receipt = (await rpc(sc, 'eth_getTransactionReceipt', [lateHash])).result as {
            status: string;
            gasUsed: string;
            effectiveGasPrice: string;
            logs: unknown[];
        };
        expect(receipt.status).toBe('0x0');
        expect(receipt.logs).toEqual([]);
        expect(before - (await ethBalance())).toBe(BigInt(receipt.gasUsed) * BigInt(receipt.effectiveGasPrice));
        expect(node.minedCount(wallet.address)).toBe(1);
        expect(await tokenBalance()).toBe(0n);

        const inTime = await signedV2Buy(sc, { deadline: Math.floor(Date.now() / 1000) + 60, amountOutMin: 0n });
        const okHash = (await rpc(sc, 'eth_sendRawTransaction', [inTime])).result as string;
        node.mine({ include: [okHash] });
        expect(((await rpc(sc, 'eth_getTransactionReceipt', [okHash])).result as { status: string }).status).toBe('0x1');
        expect(await tokenBalance()).toBeGreaterThan(0n);
    });

    it("eth_estimateGas reverts with the read's revert data where the scenario router would revert, and still answers the estimate where it would not", async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const call = (deadline: number) => ({
            from: sc.wallet.address,
            to: sc.dex.routerAddress,
            value: toQuantity(parseEther('0.01')),
            data: V2_SWAP.encodeFunctionData('swapExactETHForTokens', [0n, [sc.weth, sc.token], sc.wallet.address, deadline]),
        });
        const expired = await rpc(sc, 'eth_estimateGas', [call(Math.floor(Date.now() / 1000) - 1)]);
        expect(expired.error?.code).toBe(3);
        expect(expired.error?.message).toBe('execution reverted');
        expect(
            new Interface(['function Error(string)']).decodeFunctionData('Error', must(must(expired.error, 'expired.error').data, 'expired.error.data'))[0],
        ).toBe('UniswapV2Router: EXPIRED');
        const fine = await rpc(sc, 'eth_estimateGas', [call(Math.floor(Date.now() / 1000) + 60)]);
        expect(fine.result).toBe(toQuantity(150_000n));
    });

    it("the bot's Flashbots simulate gate is reachable: a price move between its quote and its simulation makes eth_callBundle report the revert, and the bot does not send that bundle", async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        await listen(sc);
        const held = sc.node.hold('eth_callBundle');
        await sc.fireNewPair();
        await stepUntilTrue(() => held.heldCount >= 1, { what: 'the bot simulating its buy bundle' });
        // The price moves after the quote: the bundle's output floor is now above what the pool pays.
        sc.reserves.token = sc.reserves.token / 4n;
        const relayBefore = sc.node.relay.length;
        held.release();
        await stepUntilTrue(() => opLogged('flashbots.simulate.revert'), { what: 'the bot refusing a bundle whose simulation reverted' });
        const firstSend = sc.node.relay.findIndex((r, i) => i >= relayBefore && r.method === 'eth_sendBundle');
        const refusedAt = harnessState().logs.findIndex((l) => l.obj?.op === 'flashbots.simulate.revert');
        expect(refusedAt).toBeGreaterThanOrEqual(0);
        // Nothing from the refused attempt reached the relay as a bundle before the refusal.
        expect(
            firstSend === -1 ||
                must(sc.node.relay[firstSend], 'sc.node.relay[firstSend]').seq > must(harnessState().logs[refusedAt], 'harnessState().logs[refusedAt]').seq,
        ).toBe(true);
        sc.reserves.token = sc.reserves.token * 4n;
    });

    it('the default node is the realistic one: with nothing configured, a late buy mines with status 0, eth_estimateGas reverts it and eth_callBundle reports its revert; enforceReverts(false) gives the old always-succeeds node', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const now = (): number => Math.floor(Date.now() / 1000);
        const late = await signedV2Buy(sc, { deadline: now() + 60, amountOutMin: 0n });
        const lateHash = (await rpc(sc, 'eth_sendRawTransaction', [late])).result as string;
        await stepFor(61_000);
        // The relay's simulation of the expired buy, as the Flashbots library sends it.
        const relayUrl = (sc.ctx.chain.mevConfig as { relayUrl: string }).relayUrl;
        const sim = (await sc.node.handle(
            {
                jsonrpc: '2.0',
                id: 9,
                method: 'eth_callBundle',
                params: [{ txs: [late], blockNumber: toQuantity(sc.node.head + 1), stateBlockNumber: 'latest' }],
            },
            undefined,
            { endpoint: 'relay', url: relayUrl },
        )) as { result: { results: Array<{ error?: string; revert?: string }> } };
        expect(must(sim.result.results[0], 'sim.result.results[0]').error).toBe('execution reverted');
        expect(
            new Interface(['function Error(string)']).decodeFunctionData(
                'Error',
                must(must(sim.result.results[0], 'sim.result.results[0]').revert, 'sim.result.results[0].revert'),
            )[0],
        ).toBe('UniswapV2Router: EXPIRED');
        const estimate = await rpc(sc, 'eth_estimateGas', [
            {
                from: sc.wallet.address,
                to: sc.dex.routerAddress,
                value: toQuantity(parseEther('0.01')),
                data: V2_SWAP.encodeFunctionData('swapExactETHForTokens', [0n, [sc.weth, sc.token], sc.wallet.address, now() - 1]),
            },
        ]);
        expect(estimate.error?.code).toBe(3);
        sc.node.mine({ include: [lateHash] });
        expect(((await rpc(sc, 'eth_getTransactionReceipt', [lateHash])).result as { status: string }).status).toBe('0x0');
        expect(sc.node.succeeded(lateHash)).toBe(false);

        // The switch back, for a test that genuinely needs it (none in the suite does today).
        sc.node.enforceReverts(false);
        const late2 = await signedV2Buy(sc, { deadline: now() - 1, amountOutMin: 0n });
        const late2Hash = (await rpc(sc, 'eth_sendRawTransaction', [late2])).result as string;
        sc.node.mine({ include: [late2Hash] });
        expect(sc.node.succeeded(late2Hash)).toBe(true);
        expect(
            (
                await rpc(sc, 'eth_estimateGas', [
                    {
                        from: sc.wallet.address,
                        to: sc.dex.routerAddress,
                        value: toQuantity(parseEther('0.01')),
                        data: V2_SWAP.encodeFunctionData('swapExactETHForTokens', [0n, [sc.weth, sc.token], sc.wallet.address, now() - 1]),
                    },
                ])
            ).result,
        ).toBe(toQuantity(150_000n));
    });
});

// ---------------------------------------------------------------------------------------------
// Phase 23 review WR-02: the scenario's default balanceOf for the bot wallet is what its mined
// buys bought at the price when each was mined, less what its mined sells spent.
// ---------------------------------------------------------------------------------------------

const V2_SELL = new Interface([
    'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline)',
]);

describe('SwapRouter02 fake: refundETH() inside multicall (plan 24-11, additive capability for AUD-BUY-033)', () => {
    const ROUTER02 = new Interface([
        'function exactInputSingle(tuple(address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
        'function multicall(uint256 deadline, bytes[] data) payable returns (bytes[] results)',
        'function refundETH() payable',
        'function sweepToken(address token, uint256 amountMinimum, address recipient) payable',
    ]);

    it('multicall(deadline, [exactInputSingle, refundETH]) answers the swap output and an empty refundETH result; the swap alone answers as before; any other call or a refundETH with arguments still reverts', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        await sc.fireNewPool();
        const amountIn = parseEther(sc.ctx.chain.snipeAmount);
        const swap = ROUTER02.encodeFunctionData('exactInputSingle', [
            {
                tokenIn: sc.weth,
                tokenOut: sc.token,
                fee: must(sc.feeTier, 'sc.feeTier'),
                recipient: sc.wallet.address,
                amountIn,
                amountOutMinimum: 1n,
                sqrtPriceLimitX96: 0n,
            },
        ]);
        const refund = ROUTER02.encodeFunctionData('refundETH', []);
        const deadline = BigInt(Math.floor(Date.now() / 1000) + 60);
        const call = (batch: string[]): Promise<{ result?: unknown; error?: { code: number; message: string } }> =>
            rpc(sc, 'eth_call', [
                {
                    to: sc.dex.swapRouterAddress,
                    from: sc.wallet.address,
                    data: ROUTER02.encodeFunctionData('multicall', [deadline, batch]),
                    value: toQuantity(amountIn),
                },
                'latest',
            ]);

        const both = await call([swap, refund]);
        expect(both.error).toBeUndefined();
        const [results] = ROUTER02.decodeFunctionResult('multicall', both.result as string) as unknown as [string[]];
        const alone = await call([swap]);
        const [aloneResults] = ROUTER02.decodeFunctionResult('multicall', alone.result as string) as unknown as [string[]];
        expect(results).toHaveLength(2);
        expect(results[0]).toBe(aloneResults[0]);
        expect(BigInt(must(results[0], 'results[0]'))).toBeGreaterThan(0n);
        expect(results[1]).toBe('0x');

        // Not widened beyond refundETH(): another periphery call, or refundETH with trailing data, reverts.
        const sweep = ROUTER02.encodeFunctionData('sweepToken', [sc.token, 0n, sc.wallet.address]);
        expect((await call([swap, sweep])).error).toBeDefined();
        expect((await call([swap, refund + '00'])).error).toBeDefined();
    });
});

describe('QuoterV2 fake: quoteExactOutputSingle (plan 24-11, additive capability for AUD-BUY-015)', () => {
    const QUOTER = new Interface([
        'function quoteExactOutputSingle(tuple(address tokenIn, address tokenOut, uint256 amount, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountIn, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
        'function quoteExactInputSingle(tuple(address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
    ]);

    it('answers the input an exact output needs (the exact-input quote of that input delivers at least the output), and reverts when the pool cannot deliver it or the fee tier has no pool', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v3' });
        await sc.fireNewPool();
        const q = (fn: 'quoteExactOutputSingle' | 'quoteExactInputSingle', p: Record<string, unknown>) =>
            rpc(sc, 'eth_call', [{ to: sc.dex.quoterAddress, data: QUOTER.encodeFunctionData(fn, [p]) }, 'latest']);
        const want = parseEther('0.5');
        const exactOut = await q('quoteExactOutputSingle', {
            tokenIn: sc.token,
            tokenOut: sc.weth,
            amount: want,
            fee: must(sc.feeTier, 'sc.feeTier'),
            sqrtPriceLimitX96: 0n,
        });
        expect(exactOut.error).toBeUndefined();
        const [amountIn] = QUOTER.decodeFunctionResult('quoteExactOutputSingle', exactOut.result as string) as unknown as [bigint];
        expect(amountIn).toBeGreaterThan(0n);
        const back = await q('quoteExactInputSingle', {
            tokenIn: sc.token,
            tokenOut: sc.weth,
            amountIn,
            fee: must(sc.feeTier, 'sc.feeTier'),
            sqrtPriceLimitX96: 0n,
        });
        const [delivered] = QUOTER.decodeFunctionResult('quoteExactInputSingle', back.result as string) as unknown as [bigint];
        expect(delivered >= want).toBe(true);
        // A little less in (one part per million plus 2 wei) delivers less than the output (the rounding is tight).
        const short = await q('quoteExactInputSingle', {
            tokenIn: sc.token,
            tokenOut: sc.weth,
            amountIn: amountIn - (amountIn / 1_000_000n + 2n),
            fee: must(sc.feeTier, 'sc.feeTier'),
            sqrtPriceLimitX96: 0n,
        });
        expect((QUOTER.decodeFunctionResult('quoteExactInputSingle', short.result as string) as unknown as [bigint])[0] < want).toBe(true);
        // The pool holds sc.reserves.weth: asking for all of it (or more), or at another fee tier, reverts.
        expect(
            (
                await q('quoteExactOutputSingle', {
                    tokenIn: sc.token,
                    tokenOut: sc.weth,
                    amount: sc.reserves.weth,
                    fee: must(sc.feeTier, 'sc.feeTier'),
                    sqrtPriceLimitX96: 0n,
                })
            ).error,
        ).toBeDefined();
        expect(
            (await q('quoteExactOutputSingle', { tokenIn: sc.token, tokenOut: sc.weth, amount: want, fee: 500, sqrtPriceLimitX96: 0n })).error,
        ).toBeDefined();
    });
});

describe('Base GasPriceOracle fake: getL1Fee(bytes) (plan 24-12, additive capability for AUD-TX-021)', () => {
    const ORACLE = new Interface(['function getL1Fee(bytes _data) view returns (uint256)']);
    it('a base scenario answers getL1Fee with the default L1 data fee for any transaction bytes, and a test can set its own answer (other chains register no oracle: a read there is a stray call)', async () => {
        const sc = await createScenario({ chain: 'base', dexType: 'v2' });
        const ask = async (s: Scenario, bytes: string) =>
            rpc(s, 'eth_call', [{ to: BASE_L1_FEE_ORACLE, data: ORACLE.encodeFunctionData('getL1Fee', [bytes]) }, 'latest']);
        for (const bytes of ['0x', '0x02f86c0180', '0x' + 'ff'.repeat(300)]) {
            const r = await ask(sc, bytes);
            expect(r.error).toBeUndefined();
            expect((ORACLE.decodeFunctionResult('getL1Fee', r.result as string) as unknown as [bigint])[0]).toBe(BASE_SCENARIO_L1_FEE);
        }
        sc.node.setRead(BASE_L1_FEE_ORACLE, 'getL1Fee(bytes)', encodeResult(['uint256'], [parseEther('0.001')]));
        expect((ORACLE.decodeFunctionResult('getL1Fee', (await ask(sc, '0x')).result as string) as unknown as [bigint])[0]).toBe(parseEther('0.001'));
    });
});

describe('V2 pair LP balances and the lock custodian (plan 24-11, additive capability for AUD-BUY-028)', () => {
    const LP = new Interface(['function balanceOf(address) view returns (uint256)', 'function totalSupply() view returns (uint256)']);
    for (const chain of ['eth', 'bsc', 'base', 'arb'] as const) {
        it(`${chain}: the pair answers balanceOf with the whole LP supply for the lock custodian and 0 for anyone else (burn addresses included), and the GoPlus token answer names the custodian as the locked holder`, async () => {
            const sc = await createScenario({ chain, dexType: 'v2' });
            const read = async (data: string): Promise<bigint> => {
                const r = await rpc(sc, 'eth_call', [{ to: sc.pair, data }, 'latest']);
                expect(r.error).toBeUndefined();
                return BigInt(r.result as string);
            };
            const supply = await read(LP.encodeFunctionData('totalSupply', []));
            expect(supply).toBeGreaterThan(0n);
            expect(await read(LP.encodeFunctionData('balanceOf', [sc.lpLockCustodian]))).toBe(supply);
            for (const who of ['0x000000000000000000000000000000000000dEaD', '0x0000000000000000000000000000000000000000', sc.wallet.address]) {
                expect(await read(LP.encodeFunctionData('balanceOf', [who]))).toBe(0n);
            }
            // The custodian is the chain's Unicrypt / UNCX UniLockerV2 from the registry allowlist.
            const uncx = must(sc.graph.chainRegistry.HARDCODED_V2_ALLOWLIST[chain], 'sc.graph.chainRegistry.HARDCODED_V2_ALLOWLIST[chain]').find((e) =>
                /^(Unicrypt|UNCX) /.test(e.lockerName),
            );
            expect(uncx).toBeDefined();
            expect(getAddress(sc.lpLockCustodian)).toBe(getAddress(must(uncx, 'uncx').address));
            // GoPlus asked about the token names the custodian, locked, with the whole supply in LP tokens.
            const { data } = await axios.get<{
                result: Record<string, { lp_holders: Array<{ address: string; is_locked: number; locked_detail: Array<{ amount: string }> }> }>;
            }>(`https://api.gopluslabs.io/api/v1/token_security/${sc.ctx.chain.chainId}`, { params: { contract_addresses: sc.token } });
            const holders = must(data.result[sc.token.toLowerCase()], 'data.result[sc.token.toLowerCase()]').lp_holders;
            expect(holders.map((h) => h.address)).toEqual([sc.lpLockCustodian.toLowerCase()]);
            expect(must(holders[0], 'holders[0]').is_locked).toBe(1);
            expect(parseUnits(must(must(holders[0], 'holders[0]').locked_detail[0], "must(holders[0], 'holders[0]').locked_detail[0]").amount, 18)).toBe(
                supply,
            );
        });
    }
});

describe("scenario balanceOf: frozen at each buy's mining, less mined sells (Phase 23 review WR-02)", () => {
    it('a later price move does not re-price tokens already bought, and a mined sell through the router subtracts its amountIn', async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { node, wallet } = sc;
        const tokenBalance = async (): Promise<bigint> =>
            BigInt((await rpc(sc, 'eth_call', [{ to: sc.token, data: ERC20.encodeFunctionData('balanceOf', [wallet.address]) }, 'latest'])).result as string);
        const buy = await signedV2Buy(sc, { deadline: Math.floor(Date.now() / 1000) + 60, amountOutMin: 0n });
        node.mine({ include: [(await rpc(sc, 'eth_sendRawTransaction', [buy])).result as string] });
        const bought = await tokenBalance();
        expect(bought).toBeGreaterThan(0n);

        // Liquidity is pulled: both reserves shrink to 5 percent. Tokens already held do not change.
        sc.reserves.weth = sc.reserves.weth / 20n;
        sc.reserves.token = sc.reserves.token / 20n;
        expect(await tokenBalance()).toBe(bought);

        // A sell of half the position, mined: the balance drops by exactly what it spent.
        const half = bought / 2n;
        const data = V2_SELL.encodeFunctionData('swapExactTokensForETHSupportingFeeOnTransferTokens', [
            half,
            0n,
            [sc.token, sc.weth],
            wallet.address,
            Math.floor(Date.now() / 1000) + 60,
        ]);
        const sell = await wallet.signTransaction({
            chainId: 1,
            nonce: node.pendingCount(wallet.address),
            to: sc.dex.routerAddress,
            data,
            value: 0n,
            gasLimit: 300_000n,
            type: 2,
            maxFeePerGas: 40n * GWEI,
            maxPriorityFeePerGas: GWEI,
        });
        node.mine({ include: [(await rpc(sc, 'eth_sendRawTransaction', [sell])).result as string] });
        expect(await tokenBalance()).toBe(bought - half);
    });
});
