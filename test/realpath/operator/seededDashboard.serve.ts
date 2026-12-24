// test/realpath/operator/seededDashboard.serve.ts
// Phase 24 plan 24-28 Task 10: the seeded dashboard, OPERATOR-ONLY. It serves the rebuilt dashboard/dist from the
// real API server (src/api/server.ts startApiServer: the real login, routes, WebSocket and static files) on a
// throwaway database seeded so that every check of the operator's Task 10 list can be seen and pressed, without
// booting the bot. It is not a test: no normal run includes it (vitest.config.ts includes test/realpath/**/*.test.ts;
// this is a .serve.ts file), and it runs only through its own config:
//   node node_modules/vitest/vitest.mjs run --config test/realpath/operator/vitest.seeded-dashboard.config.ts
// It stays up until Ctrl+C.
//
// What it never does: start src/main.ts or src/bot.ts's startMultiChainBot (the harness loads the bot's modules, as
// every real-path test does, and nothing here starts the bot), read .env (the rails load only test/.env.test), open
// data/ (the database is a new file in the OS temp folder, refused anywhere else by the harness), or reach the
// network (the rails allow loopback only; the chain is the harness's simulated node).
//
// What it serves:
//   - The real API server on 127.0.0.1, at a port the OS picks at start (DASHBOARD_PORT=0, never 8080), with a
//     DASHBOARD_API_KEY made at start and printed: the login key. The server serves dashboard/dist as built.
//   - Two enabled chains, eth and bsc. eth is the harness's simulated eth chain (one node; the scenario's V2 DEX).
//     bsc is a stand-in on the same simulated node (the harness hosts one chain per scenario; the stand-in pattern of
//     test/realpath/buyClaim.test.ts): the eth chain context with the chain named bsc, displayed as BNB Smart Chain,
//     its currency BNB, and its own wallet, so its positions, sells, Stop and breaker are its own. Its RPC details on
//     Chain Controls are the eth node's.
//   - The seeded database (schema at the current version, made by the real migrations), written through the bot's
//     own db functions: six open positions (eth: two in one token, one whose value cannot be quoted, and one in a
//     second token; bsc: one, and one whose exit failed while it is still held, with 3 attempts), a tripped anti-rug circuit breaker on bsc
//     (the real incrementCircuitBreaker, 3 triggers in its window), and dry-run review rows on both chains, one whose
//     stored signals is not an array and one whose outcome cannot be read.
//   - Sells act on the simulated node: Force Sell and Emergency Sell All run the real executeFullSell; the node
//     answers each position's token reads and mines what the wallets send, as fixtures/AUD-API-001-dashboard-sell.ts
//     driveChain does (a public transaction in the next block, a bundle one 12 s slot after it is first seen). The
//     fake clock runs at wall-clock speed.
//   - A small control page (its own loopback port and a secret path, printed at start) that lists the seeded
//     positions (trade id, chain, token address as the position table shows it, seeded symbol, what the row is for),
//     sets each chain's anti-rug state (pushed to the dashboard as the detector pushes it, and repeated every 30 s, as
//     its heartbeat does), trips the bsc breaker again after a reset, makes the pause write fail (a TEMP trigger on
//     this database connection) so "Buying was NOT paused" can be seen, and stops the whole thing.
//
// The dashboard broadcaster is the real one here (vi.unmock below, a module on the realpath mock list): pushes must
// reach the browser's WebSocket. Every other harness mock stays (the logger, the notifier, axios, Telegram).
//
// On Ctrl+C (seededDashboardMain.ts holds Vitest's main process for it), or the control page's Stop button (for a
// terminal that does not pass Ctrl+C on to Node), the servers close, the harness teardown closes the database and
// deletes its temp folder, and the result is printed. A start first removes any folder an earlier run of this file
// could not delete (it was stopped at once: a second Ctrl+C, a closed window, or a terminal that ends Node outright on
// Ctrl+C), recognised by the owner file it writes there.

import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { randomBytes } from 'node:crypto';
import { it, vi, type FakeTimersConfig } from 'vitest';
import { Interface, Wallet, getAddress, id, parseEther, parseUnits, type Transaction } from 'ethers';
import { REVERT_EMPTY, encodeResult, harnessState, labelAddress, type Submitted } from '../harness/chain.ts';
import { createScenario, createTempDbFile, disposeScenarios, v2AmountOut, type Scenario } from '../harness/world.ts';
import { LOOPBACK_DASHBOARD_ENV, startDashboard, type Dashboard } from '../triage/fixtures/AUD-BUY-011-dashboard.ts';
import { decodeSellRaw } from '../triage/fixtures/AUD-EXIT-001-sell-path.ts';
import { ERC20, V2_ROUTER } from '../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';
import { readNow } from '../../../src/infra/guardReads.ts';

vi.unmock('../../../src/infra/broadcast.ts');

// Real timers, captured when this module loads, before the scenario installs the fake clock.
const REAL_SET_TIMEOUT: (cb: () => void, ms: number) => unknown = globalThis.setTimeout;
const realSleep = (ms: number): Promise<void> => new Promise<void>((resolve) => REAL_SET_TIMEOUT(resolve, ms));
const TO_FAKE: FakeTimersConfig['toFake'] = [
    'Date',
    'setTimeout',
    'clearTimeout',
    'setInterval',
    'clearInterval',
    'setImmediate',
    'clearImmediate',
    'performance',
];

const OWNER_FILE = 'seeded-dashboard.owner.json';
const TEMP_DB_PREFIX = 'csb-realpath-db-';
const STATES = ['connected', 'armed-no-positions', 'reconnecting', 'disconnected', 'unprotected', 'starting'] as const;
type AntiRugState = (typeof STATES)[number];
const WETH9 = new Interface(['event Withdrawal(address indexed src, uint256 wad)']);
const V2_SELLS = ['swapExactTokensForETH', 'swapExactTokensForETHSupportingFeeOnTransferTokens'] as const;
const APPROVE = must(ERC20.getFunction('approve'), "ERC20.getFunction('approve')").selector;
const ERC20_SELECTORS = ['06fdde03', '95d89b41', '313ce567', '18160ddd', '70a08231', 'a9059cbb', '095ea7b3', 'dd62ed3e', '23b872dd'];

const say = (text: string): void => void process.stdout.write(`[seeded dashboard] ${text}\n`);

/** True when a process with this pid is running. */
function alive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (e) {
        return (e as NodeJS.ErrnoException).code === 'EPERM';
    }
}

/** Remove the temp folders an earlier run of this file left behind (its owner file names a process that is gone). */
function removeStaleFolders(): string[] {
    const removed: string[] = [];
    for (const name of fs.readdirSync(os.tmpdir())) {
        if (!name.startsWith(TEMP_DB_PREFIX)) continue;
        const dir = path.join(os.tmpdir(), name);
        let owner: { pid?: unknown };
        try {
            owner = JSON.parse(fs.readFileSync(path.join(dir, OWNER_FILE), 'utf8')) as { pid?: unknown };
        } catch {
            continue; // not ours (another real-path run's folder), or unreadable: left alone
        }
        if (typeof owner.pid !== 'number' || alive(owner.pid)) continue;
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
        removed.push(dir);
    }
    return removed;
}

interface TokenSpec {
    address: string;
    symbol: string;
    /** The pair's reserves, or null for a token the router cannot quote. */
    reserves: { weth: bigint; token: bigint } | null;
    pair: string;
}

interface SeedPosition {
    chain: 'eth' | 'bsc';
    token: TokenSpec;
    wallet: string;
    costWei: bigint;
    units: bigint;
    ageSec: number;
    failedAttempts: number;
    /** What the row is for in the operator's checklist (shown on the control page's position map). */
    role: string;
}

/** The sender of a submission, read once (ethers recovers it from the signature on every read). */
const SENDER = new WeakMap<Submitted, string>();
function senderOf(s: Submitted): string {
    let from = SENDER.get(s);
    if (from === undefined) {
        from = (s.tx.from ?? '').toLowerCase();
        SENDER.set(s, from);
    }
    return from;
}

/**
 * The token side of the simulated node for every seeded token, through the public FakeNode API (as
 * fixtures/AUD-EXIT-001-sell-path.ts installSellPath does for one token): the router's getAmountsOut on each pair's
 * reserves (a token with no pair reverts, as a router with no pair does), each wallet's balance (what it holds minus
 * the amountIn of each of its mined sells), each allowance replayed from the wallet's mined transactions, and the
 * WETH Withdrawal log a V2 sell's receipt carries.
 */
function installTokenSide(sc: Scenario, tokens: TokenSpec[], positions: SeedPosition[]): void {
    const { node, weth } = sc;
    const router = getAddress(sc.dex.dexType === 'v2' ? sc.dex.routerAddress : sc.dex.swapRouterAddress);
    const byAddress = new Map(tokens.map((t) => [t.address.toLowerCase(), t]));
    const minedFrom = (wallet: string): Submitted[] =>
        node.submitted.filter((s) => s.status === 'mined' && senderOf(s) === wallet).sort((a, b) => a.tx.nonce - b.tx.nonce);
    const soldBy = (wallet: string, token: string): bigint =>
        minedFrom(wallet)
            .map((s) => decodeSellRaw(s.raw, router, token))
            .reduce((a, d) => a + (d?.amountIn ?? 0n), 0n);

    node.setRead(router, 'getAmountsOut(uint256,address[])', ({ args }) => {
        const amountIn = args[0] as bigint;
        const p = (args[1] as unknown[]).map((a) => String(a).toLowerCase());
        if (p.length !== 2) return REVERT_EMPTY;
        const wethLc = weth.toLowerCase();
        const t = byAddress.get(must(p[0] === wethLc ? p[1] : p[0], 'p[0] === wethLc ? p[1] : p[0]'));
        if (!t || !t.reserves || (p[0] !== wethLc && p[1] !== wethLc)) return REVERT_EMPTY;
        const out = p[0] === wethLc ? v2AmountOut(amountIn, t.reserves.weth, t.reserves.token) : v2AmountOut(amountIn, t.reserves.token, t.reserves.weth);
        return encodeResult(['uint256[]'], [[amountIn, out]]);
    });

    for (const t of tokens) {
        const holders = new Map<string, bigint>();
        for (const p of positions) if (p.token === t) holders.set(p.wallet, (holders.get(p.wallet) ?? 0n) + p.units);
        if (t.address !== sc.token) {
            node.setCode(t.address, '0x608060405234801561001057600080fd5b50600436106100a95760003560e01c' + ERC20_SELECTORS.map((s) => `8063${s}14`).join(''));
            node.setRead(t.address, 'name()', encodeResult(['string'], [`Seeded ${t.symbol}`]));
            node.setRead(t.address, 'symbol()', encodeResult(['string'], [t.symbol]));
            node.setRead(t.address, 'decimals()', encodeResult(['uint8'], [18]));
            node.setRead(t.address, 'totalSupply()', encodeResult(['uint256'], [parseEther('1000000000')]));
        }
        node.setRead(t.address, 'balanceOf(address)', ({ args }) => {
            const who = String(args[0]).toLowerCase();
            if (who === t.pair.toLowerCase()) return encodeResult(['uint256'], [t.reserves?.token ?? 0n]);
            const held = holders.get(who);
            if (held === undefined) return encodeResult(['uint256'], [0n]);
            const left = held - soldBy(who, t.address);
            return encodeResult(['uint256'], [left > 0n ? left : 0n]);
        });
        node.setRead(t.address, 'allowance(address,address)', ({ args }) => {
            const owner = String(args[0]).toLowerCase();
            if (!holders.has(owner)) return encodeResult(['uint256'], [0n]);
            const spender = getAddress(String(args[1]));
            let allowance = 0n;
            for (const s of minedFrom(owner)) {
                if (s.tx.to && getAddress(s.tx.to) === getAddress(t.address) && s.tx.data.slice(0, 10) === APPROVE) {
                    const a = ERC20.decodeFunctionData('approve', s.tx.data);
                    if (getAddress(a[0] as string) === spender) allowance = a[1] as bigint;
                    continue;
                }
                const d = decodeSellRaw(s.raw, router, t.address);
                if (d && spender === router) allowance = allowance > d.amountIn ? allowance - d.amountIn : 0n;
            }
            return encodeResult(['uint256'], [allowance]);
        });
    }

    for (const name of V2_SELLS) {
        node.setReceiptLogs({ to: router, selector: must(V2_ROUTER.getFunction(name), 'V2_ROUTER.getFunction(name)').selector }, (tx: Transaction) => {
            for (const t of tokens) {
                const d = decodeSellRaw(tx.serialized, router, t.address);
                if (!d || !t.reserves) continue;
                const e = WETH9.encodeEventLog('Withdrawal', [router, v2AmountOut(d.amountIn, t.reserves.token, t.reserves.weth)]);
                return [{ address: weth, topics: e.topics, data: e.data }];
            }
            return [];
        });
    }
}

/**
 * One step of the network, as fixtures/AUD-API-001-dashboard-sell.ts driveChain answers the bot's wallets ('land'):
 * each wallet's public transactions are mined in the next block; each bundle transaction gets one 12 s slot from
 * when it was first seen, then the newest transaction per sender and nonce that targets the next block lands.
 */
function driveStep(sc: Scenario, senders: Set<string>, slotStart: Map<string, number>): void {
    const { node } = sc;
    const waiting = node.submitted.filter((s) => s.status === 'accepted' && senders.has(senderOf(s)));
    const publicTxs = waiting.filter((s) => s.route === 'public').map((s) => s.hash);
    if (publicTxs.length > 0) node.mine({ include: publicTxs });
    const bundled = waiting.filter((s) => s.route === 'bundle');
    for (const s of bundled) if (!slotStart.has(s.hash)) slotStart.set(s.hash, Date.now());
    const due = bundled.filter((s) => Date.now() - must(slotStart.get(s.hash), 'slotStart.get(s.hash)') >= 12_000);
    if (due.length === 0) return;
    const next = node.head + 1;
    const byNonce = new Map<string, Submitted>();
    for (const s of bundled) if (s.targetBlocks.includes(next)) byNonce.set(`${senderOf(s)}:${s.tx.nonce}`, s);
    node.mine({ include: [...byNonce.values()].sort((a, b) => a.tx.nonce - b.tx.nonce).map((s) => s.hash) });
    for (const s of due) slotStart.set(s.hash, Date.now());
}

function html(text: string): string {
    return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

it('seeded dashboard: serves the rebuilt dashboard on a seeded temp database until Ctrl+C (operator-only)', { timeout: 24 * 60 * 60 * 1000 }, async () => {
    for (const dir of removeStaleFolders()) say(`removed a temp database folder an earlier run left behind: ${dir}`);
    const distIndex = path.resolve(import.meta.dirname, '../../../dashboard/dist/index.html');
    if (!fs.existsSync(distIndex)) throw new Error(`seeded dashboard: ${distIndex} is missing: build the dashboard first (npm --prefix dashboard run build)`);
    const bundle = /assets\/(index-[A-Za-z0-9_-]+\.js)/.exec(fs.readFileSync(distIndex, 'utf8'))?.[1] ?? '(no bundle named in index.html)';

    // The fake clock at wall-clock time (the harness's scenario clock is a fixed 2026-01-01 otherwise); it is moved
    // with the wall clock below.
    vi.useFakeTimers({ now: Date.now(), toFake: TO_FAKE });
    const apiKey = randomBytes(24).toString('hex');
    const dbFile = createTempDbFile();
    fs.writeFileSync(
        path.join(path.dirname(dbFile), OWNER_FILE),
        JSON.stringify({ pid: process.pid, what: 'test/realpath/operator/seededDashboard.serve.ts' }),
    );
    const sc = await createScenario({
        chain: 'eth',
        dexType: 'v2',
        db: { file: dbFile },
        overrides: { ...LOOPBACK_DASHBOARD_ENV, DASHBOARD_API_KEY: apiKey },
    });
    const { graph, node } = sc;
    const db = graph.db;
    const schema = db.pragma('user_version', { simple: true }) as number;
    const { CURRENT_SCHEMA_VERSION } = await import('../../../src/infra/db/dbSchema.ts');
    if (schema !== CURRENT_SCHEMA_VERSION)
        throw new Error(`seeded dashboard: the temp database is at schema ${schema}, not the current ${CURRENT_SCHEMA_VERSION}`);

    // The broadcaster must be the real one (the pushes reach the browser), not the harness's recorder.
    const broadcaster = await import('../../../src/infra/broadcast.ts');
    const recordedBefore = harnessState().broadcasts.length;
    broadcaster.broadcast('seeded_dashboard_selfcheck', {});
    if (harnessState().broadcasts.length !== recordedBefore)
        throw new Error('seeded dashboard: the broadcaster is still the harness recorder, so nothing would reach the browser');

    // --- The two chain contexts ---------------------------------------------------------------------------------
    const ethCtx = sc.ctx;
    const bscWallet = new Wallet(id('csb.seeded-dashboard.bsc-wallet'), ethCtx.httpProvider);
    node.setBalance(bscWallet.address, parseEther('10'));
    const bscCtx = Object.create(ethCtx, {
        chain: { value: { ...ethCtx.chain, name: 'bsc', displayName: 'BNB Smart Chain', nativeCurrency: 'BNB' }, enumerable: true },
        wallet: { value: bscWallet, enumerable: true },
        log: { value: ethCtx.log.child({ chain: 'bsc' }), enumerable: true },
    }) as typeof ethCtx;
    const contexts = [ethCtx, bscCtx];
    const ethWallet = ethCtx.wallet.address.toLowerCase();
    const bscWalletLc = bscWallet.address.toLowerCase();

    // --- Tokens and positions -----------------------------------------------------------------------------------
    const tokenA: TokenSpec = { address: getAddress(sc.token), symbol: 'RPLT', reserves: sc.reserves, pair: sc.pair };
    const tokenB: TokenSpec = {
        address: labelAddress('seeded.bsc.token-b'),
        symbol: 'SDB',
        reserves: { weth: parseEther('40'), token: parseEther('2000000') },
        pair: labelAddress('seeded.bsc.pair-b'),
    };
    const tokenC: TokenSpec = {
        address: labelAddress('seeded.eth.token-c-unquotable'),
        symbol: 'SDC',
        reserves: null,
        pair: labelAddress('seeded.eth.pair-c'),
    };
    const tokenD: TokenSpec = {
        address: labelAddress('seeded.bsc.token-d-failed-held'),
        symbol: 'SDD',
        reserves: { weth: parseEther('25'), token: parseEther('500000') },
        pair: labelAddress('seeded.bsc.pair-d'),
    };
    const tokenE: TokenSpec = {
        address: labelAddress('seeded.eth.token-e'),
        symbol: 'SDE',
        reserves: { weth: parseEther('30'), token: parseEther('900000') },
        pair: labelAddress('seeded.eth.pair-e'),
    };
    const tokens = [tokenA, tokenB, tokenC, tokenD, tokenE];
    const unitsFor = (t: TokenSpec, cost: bigint): bigint => (t.reserves ? v2AmountOut(cost, t.reserves.weth, t.reserves.token) : parseUnits('750000', 18));
    const seed = (chain: 'eth' | 'bsc', token: TokenSpec, cost: string, ageSec: number, role: string, failedAttempts = 0): SeedPosition => {
        const costWei = parseEther(cost);
        return { chain, token, wallet: chain === 'eth' ? ethWallet : bscWalletLc, costWei, units: unitsFor(token, costWei), ageSec, failedAttempts, role };
    };
    const positions: SeedPosition[] = [
        seed(
            'eth',
            tokenA,
            '0.05',
            3 * 3600,
            'The first of two positions in one token (two rows). Emergency Sell All: "waiting for wallet" while a Force Sell of SDE runs, then sold; its sale sells the token\'s whole balance (AUD-EXIT-028, known).',
        ),
        seed(
            'eth',
            tokenA,
            '0.02',
            40 * 60,
            'The second position in the same token (two rows). Emergency Sell All: reads "sold" without a sale of its own once the first sells (AUD-EXIT-028, known).',
        ),
        seed(
            'eth',
            tokenC,
            '0.03',
            2 * 3600,
            'Cannot be quoted: "value unavailable (quote failed)", "P&L unavailable", sorts last. Force Sell fails inside the dialog; Emergency Sell All ends "failed (still held)", no-sell-quote.',
        ),
        seed('bsc', tokenB, '0.5', 5 * 3600, 'An ordinary held position: the Force Sell example ("Selling…", a second press sends nothing, success closes).'),
        seed('bsc', tokenD, '0.2', 7 * 3600, 'Exit failed while still held: "Exit failed — still held (3 attempts)".', 3),
        // A second quotable eth token: a Force Sell of it holds the eth wallet while Emergency Sell All's first eth
        // position waits for it (the job panel's "waiting for wallet").
        seed(
            'eth',
            tokenE,
            '0.04',
            90 * 60,
            'A second quotable eth token: Force Sell it, then press Emergency Sell All within about 5 s, to see "waiting for wallet" on the first RPLT row.',
        ),
    ];
    installTokenSide(sc, tokens, positions);

    const m = graph.dbModule;
    const nowSec = Math.floor(Date.now() / 1000);
    const tradeIds: number[] = [];
    for (const [i, p] of positions.entries()) {
        const r = m.insertTrade.run({
            token: p.token.address.toLowerCase(),
            chain: p.chain,
            action: 'buy',
            txHash: id(`seeded.buy.${i}`),
            block: null,
            timestamp: nowSec - p.ageSec,
            amountIn: p.costWei.toString(),
            amountOut: null,
            gasCost: null,
            priceAtAction: null,
            status: 'pending',
            poolType: 'v2',
            feeTier: null,
            dexName: sc.dex.name,
        });
        const tradeId = Number(r.lastInsertRowid);
        tradeIds.push(tradeId);
        m.setBuyGasWei.run((150_000n * 12_000_000_000n).toString(), tradeId);
        m.upsertExitState.run({
            tradeId,
            entryPrice: null,
            highWaterMark: null,
            trailingActivated: 0,
            partialTiersCompleted: '[]',
            originalTokenAmount: p.units.toString(),
            urgencyStartTs: (nowSec - p.ageSec) * 1000,
            volatilitySamples: '[]',
            tokenDecimals: 18,
        });
        for (let k = 0; k < p.failedAttempts; k++) m.markExitFailedHeld.run(tradeId);
    }

    // --- The tripped anti-rug breaker (bsc) and the dry-run review rows -----------------------------------------
    const breaker = await import('../../../src/anti-rug/circuitBreaker.ts');
    let tripSerial = 0;
    const tripBsc = (): void => {
        const threshold = bscCtx.chain.antiRug.circuitBreakerTriggers;
        for (let k = 0; k < threshold; k++) {
            tripSerial += 1;
            breaker.incrementCircuitBreaker(bscCtx, {
                token: tokenB.address.toLowerCase(),
                pair: tokenB.pair.toLowerCase(),
                destination: labelAddress(`seeded.rug.destination.${tripSerial}`).toLowerCase(),
                signals: {
                    lpRemovedPct: 90 + k,
                    destination: labelAddress(`seeded.rug.destination.${tripSerial}`).toLowerCase(),
                    allowlistHit: 'unsafe',
                    sellSimSlippagePct: null,
                    v2ReservePctBelow: 12.5,
                },
                outcome: k % 2 === 0 ? 'exit-fired-failure' : 'exit-fired-success',
                timestamp: Date.now() - (threshold - k) * 60_000,
                chain: 'bsc',
                rugEventId: `seeded-rug-${tripSerial}`,
            });
        }
    };
    tripBsc();

    const dry = (chain: string, i: number, tradeId: number | null, token: TokenSpec, signalsJson: string, minutesAgo: number, outcome: unknown): void => {
        const detectedAt = Date.now() - minutesAgo * 60_000;
        const r = m.insertDryRunEvent({
            chain,
            token: token.address.toLowerCase(),
            pool: token.pair.toLowerCase(),
            block: node.head - i,
            detectedAt,
            signalsJson,
            verdict: 'unsafe',
            tradeId,
            priceAtDetection: '41000000000000',
            rugEventId: `seeded-dry-${chain}-${i}`,
            dexName: sc.dex.name,
            feeTier: null,
            probeAmountRaw: '1000000000000000000',
            tokenDecimals: 18,
        });
        if (outcome !== undefined && r.id !== null)
            m.writeDryRunOutcome(r.id, typeof outcome === 'string' ? outcome : JSON.stringify(outcome), detectedAt + 3_600_000);
    };
    const signals = (lp: number, k: number): string =>
        JSON.stringify([
            { name: 'lp-removed-pct', value: lp },
            { name: 'destination-not-allowlisted', value: labelAddress(`seeded.dry.destination.${k}`).toLowerCase() },
            { name: 'v2-reserve-pct-below', value: 18.75 },
        ]);
    dry('eth', 1, must(tradeIds[0], 'tradeIds[0]'), tokenA, signals(93.4, 1), 190, {
        position: 'held',
        price_1h_wei: '24000000000000',
        change_pct: -41.46,
        measured_at: Date.now() - 130 * 60_000,
        late_ms: 2_000,
    });
    dry(
        'eth',
        2,
        must(tradeIds[1], 'tradeIds[1]'),
        tokenA,
        JSON.stringify({ 'lp-removed-pct': 88.1, note: 'a stored signals value that is not an array' }),
        150,
        {
            position: 'held',
            price_1h_wei: '39000000000000',
            change_pct: -4.88,
            measured_at: Date.now() - 90 * 60_000,
            late_ms: 0,
        },
    );
    dry('eth', 3, must(tradeIds[2], 'tradeIds[2]'), tokenC, signals(71.2, 3), 95, '{"position":"gone","note":"an outcome of an unknown shape"}');
    dry('eth', 4, must(tradeIds[0], 'tradeIds[0]'), tokenA, signals(64.9, 4), 20, undefined);
    dry('bsc', 1, must(tradeIds[3], 'tradeIds[3]'), tokenB, signals(97.3, 5), 240, {
        position: 'sold',
        sold_at: nowSec - 3 * 3600,
        price_1h_wei: '0',
        change_pct: -100,
        measured_at: Date.now() - 180 * 60_000,
        late_ms: 7 * 60_000,
    });
    dry('bsc', 2, must(tradeIds[4], 'tradeIds[4]'), tokenD, signals(81.6, 6), 200, {
        position: 'held',
        status: 'price-unavailable',
        reason: 'no quote for the probe amount',
        measured_at: Date.now() - 140 * 60_000,
        late_ms: 0,
    });

    // --- Anti-rug state per chain: none reported until the control page sets one ---------------------------------
    const health = await import('../../../src/anti-rug/health.ts');
    const antiRug = new Map<string, AntiRugState>();
    const pushState = (chain: string): void => {
        const state = antiRug.get(chain);
        if (state !== undefined) broadcaster.broadcast('chain_ws_health_change', { chain, state, lastPongTs: Date.now() });
    };
    for (const ctx of contexts) health.setAntiRugHealthSource(ctx.chain.name, async () => antiRug.get(ctx.chain.name) ?? 'starting');

    // --- The pause write refusal (a TEMP trigger on this connection only) ----------------------------------------
    let refusingPause = false;
    const setRefusePause = (on: boolean): void => {
        if (on)
            db.exec(
                "CREATE TEMP TRIGGER IF NOT EXISTS seeded_refuse_pause BEFORE UPDATE OF paused ON pause_state WHEN NEW.paused = 1 BEGIN SELECT RAISE(ABORT, 'seeded dashboard: the pause write was refused on purpose (control page)'); END",
            );
        else db.exec('DROP TRIGGER IF EXISTS temp.seeded_refuse_pause');
        refusingPause = on;
    };

    // --- The real API server ------------------------------------------------------------------------------------
    const { startApiServer } = await import('../../../src/api/server.ts');
    // The bot's own Start callback is a closure inside startMultiChainBot, which is never started here; this one does
    // what it does to a chain's WebSocket owner (resume the DEX subscribers Stop paused; there are none here).
    const onRestart = async (ctx: typeof ethCtx): Promise<{ warnings: string[] }> => {
        if (ctx.wsOwner) await ctx.wsOwner.resume('dex');
        return { warnings: [] };
    };
    const dash: Dashboard = await startDashboard((ctxs: never[]) => startApiServer(ctxs, onRestart), contexts);
    const port = Number(new URL(dash.baseUrl).port);
    if (port === 8080) throw new Error('seeded dashboard: the OS gave port 8080, which this machine reserves for Docker Desktop');

    // --- The control page ---------------------------------------------------------------------------------------
    // Set by Ctrl+C, or by the control page's Stop button (for a terminal that does not pass Ctrl+C on to Node).
    let stopping = false;
    const secret = randomBytes(12).toString('hex');
    const page = (): string => {
        const rows = contexts
            .map((ctx) => {
                const chain = ctx.chain.name;
                const buttons = STATES.map((s) => `<button name="state" value="${s}"${antiRug.get(chain) === s ? ' disabled' : ''}>${s}</button>`).join(' ');
                return `<form method="post" action="/${secret}/antirug/${chain}"><b>${chain.toUpperCase()}</b> anti-rug state now: <code>${html(antiRug.get(chain) ?? 'not reported')}</code><br>${buttons}</form>`;
            })
            .join('<hr>');
        // The position map: the dashboard's position table shows each token by its address (formatAddress: the first 6
        // and last 4 characters), not by the symbol the checklist names, so the map gives both.
        const positionMap = positions
            .map((p, i) => {
                const addr = p.token.address.toLowerCase();
                return `<tr><td>${String(tradeIds[i])}</td><td>${p.chain.toUpperCase()}</td><td><code>${html(`${addr.slice(0, 6)}...${addr.slice(-4)}`)}</code><br><code style="font-size:80%">${html(addr)}</code></td><td>${html(p.token.symbol)}</td><td>${html(p.role)}</td></tr>`;
            })
            .join('');
        const positionTable = `<h3>Seeded positions</h3><table border="1" cellpadding="4" style="border-collapse:collapse;font-size:90%"><tr><th>Trade id</th><th>Chain</th><th>Token address (as the position table shows it, then in full)</th><th>Seeded symbol</th><th>What the row is for</th></tr>${positionMap}</table>`;
        return `<!doctype html><meta charset="utf-8"><title>Seeded dashboard controls</title><body style="font-family:sans-serif;max-width:60em">
<h2>Seeded dashboard controls</h2><p>Dashboard: <a href="${dash.baseUrl}/" target="_blank">${dash.baseUrl}/</a>. Each button pushes that state to the dashboard now (and every 30 s after, as the bot's heartbeat does).</p>
${positionTable}<hr>
${rows}<hr>
<form method="post" action="/${secret}/trip/bsc"><button>Trip the BSC circuit breaker again</button> (after a reset on the dashboard; tripped now: <code>${String(breaker.isCircuitBreakerTripped('bsc'))}</code>)</form><hr>
<form method="post" action="/${secret}/refuse-pause/${refusingPause ? 'off' : 'on'}"><button>${refusingPause ? 'Let pause writes succeed again' : 'Make pause writes fail'}</button> (now: pause writes <b>${refusingPause ? 'fail' : 'succeed'}</b>)</form><hr>
<form method="post" action="/${secret}/stop"><button>Stop the seeded dashboard</button> (the same as Ctrl+C: the servers close and the temp database is deleted)</form>
</body>`;
    };
    const control = http.createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        const parts = url.pathname.split('/').filter(Boolean);
        if (parts[0] !== secret) {
            res.writeHead(404).end();
            return;
        }
        const back = (): void => void res.writeHead(303, { location: `/${secret}/` }).end();
        if (req.method === 'GET' && parts.length === 1) {
            res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page());
            return;
        }
        if (req.method !== 'POST') {
            res.writeHead(405).end();
            return;
        }
        let body = '';
        req.on('data', (c: Buffer) => (body += c.toString('utf8')));
        req.on('end', () => {
            try {
                if (parts[1] === 'antirug' && contexts.some((c) => c.chain.name === parts[2])) {
                    const state = new URLSearchParams(body).get('state');
                    if (!STATES.includes(state as AntiRugState)) throw new Error(`unknown state ${String(state)}`);
                    antiRug.set(must(parts[2], 'parts[2]'), state as AntiRugState);
                    pushState(must(parts[2], 'parts[2]'));
                    say(`control: ${String(parts[2])} anti-rug state set to ${String(state)} (pushed)`);
                } else if (parts[1] === 'trip' && parts[2] === 'bsc') {
                    if (breaker.isCircuitBreakerTripped('bsc')) say('control: the bsc breaker is already tripped');
                    else {
                        tripBsc();
                        say('control: the bsc breaker tripped again');
                    }
                } else if (parts[1] === 'stop') {
                    say('control: Stop pressed');
                    stopping = true;
                    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end(
                        'The seeded dashboard is stopping: the servers close and the temp database is deleted. See its window.',
                    );
                    return;
                } else if (parts[1] === 'refuse-pause') {
                    setRefusePause(parts[2] === 'on');
                    say(`control: pause writes now ${refusingPause ? 'FAIL' : 'succeed'}`);
                } else {
                    res.writeHead(404).end();
                    return;
                }
                back();
            } catch (e) {
                res.writeHead(400, { 'content-type': 'text/plain' }).end(String(e instanceof Error ? e.message : e));
            }
        });
    });
    await new Promise<void>((resolve, reject) => {
        control.once('error', reject);
        control.listen(0, '127.0.0.1', () => {
            resolve();
        });
    });
    const controlUrl = `http://127.0.0.1:${(control.address() as AddressInfo).port}/${secret}/`;

    say('ready.');
    say(`dashboard:      ${dash.baseUrl}/   (the real API server, serving dashboard/dist ${bundle})`);
    say(`log in with:    ${apiKey}   (the API key, made for this run only)`);
    say(`control page:   ${controlUrl}   (anti-rug state per chain, breaker, pause-write failure)`);
    say(`database:       ${dbFile} (schema ${schema}, deleted when this stops)`);
    say(`chains:         eth and bsc (bsc is a stand-in on the same simulated node); trade ids ${tradeIds.join(', ')}`);
    say('stop:           press Ctrl+C once in this window (or the Stop button on the control page).');

    // --- Run until Ctrl+C: the fake clock follows the wall clock, the network answers the wallets -----------------
    process.once('SIGINT', () => {
        stopping = true;
    });
    const senders = new Set([ethWallet, bscWalletLc]);
    const slotStart = new Map<string, number>();
    let strayCount = 0;
    let logIndex = 0;
    const lastShown = new Map<string, number>();
    let lastHeartbeat = Date.now();
    let last = process.hrtime.bigint();
    while (!readNow(() => stopping)) {
        await realSleep(25);
        const now = process.hrtime.bigint();
        let due = Number(now - last) / 1e6;
        last = now;
        while (due > 0 && !readNow(() => stopping)) {
            const step = Math.min(50, due);
            await vi.advanceTimersByTimeAsync(step);
            due -= step;
            driveStep(sc, senders, slotStart);
        }
        if (Date.now() - lastHeartbeat >= 30_000) {
            lastHeartbeat = Date.now();
            for (const ctx of contexts) pushState(ctx.chain.name);
        }
        const st = harnessState();
        for (; logIndex < st.logs.length; logIndex++) {
            const l = must(st.logs[logIndex], 'st.logs[logIndex]');
            if (l.level !== 'warn' && l.level !== 'error' && l.level !== 'fatal') continue;
            // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a log field of any type: String() keeps the text the bot logged
            const line = `bot log ${l.level}: ${String(l.obj?.op ?? '')} ${l.msg ?? ''}`.trim();
            // A failed-held position is retried on every exit poll: a line seen in the last 5 minutes is not repeated.
            const seenAt = lastShown.get(line);
            if (seenAt !== undefined && Date.now() - seenAt < 5 * 60_000) continue;
            lastShown.set(line, Date.now());
            say(line);
        }
        if (node.strays.length > strayCount) {
            for (const s of node.strays.slice(strayCount)) say(`simulated node: unanswered call: ${s.detail}`);
            strayCount = node.strays.length;
        }
    }

    // --- Teardown -----------------------------------------------------------------------------------------------
    say('stopping: closing the servers and the database.');
    await new Promise<void>((resolve) =>
        control.close(() => {
            resolve();
        }),
    );
    const tempDir = path.dirname(dbFile);
    await disposeScenarios();
    vi.useRealTimers();
    const gone = !fs.existsSync(tempDir);
    say(
        gone
            ? `stopped. The temp database folder is deleted: ${tempDir}`
            : `stopped, but the temp database folder is still there: ${tempDir} (the next start removes it)`,
    );
    if (!gone) throw new Error(`seeded dashboard: ${tempDir} was not deleted`);
});
