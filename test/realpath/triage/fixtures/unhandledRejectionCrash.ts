// test/realpath/triage/fixtures/unhandledRejectionCrash.ts
// Phase 23 plan 23-12 Task 2 (AUDIT-02, D-08, AC-48): AUD-BUY-005 as a real process death.
// Started only by test/realpath/triage/AUD-BUY-005.test.ts through spawnRailedChild:
//   node <this file> <mode> [v3|v2]
// The second argument picks the listener (default v3). v2 (review WR-21) is described at main2.
//
// The finding: src has no unhandledRejection handler and calls async handlers without await or
// .catch, so one rejection ends the process. The concrete trigger exercised here: the real V3
// WebSocket listener in src/bot.ts startDexListener calls handleNewV3PoolForChain un-awaited. This
// file never calls handleNewV3PoolForChain: it only pushes a real-encoded PoolCreated log to the
// listener's own subscription.
//
// What runs: the real startDexListener(ctx, dex) on the registry's first V3 dex over the
// bot's real WebSocketProvider (createChainContext on the loopback WebSocket port). The chain
// pushes PoolCreated(WETH, token, 3000, 60, pool) in block 100, and eth_getLogs answers one
// real-encoded Mint on that pool in the same block, so on the healthy path the real
// waitForLiquidity passes (its log "Mint found in same block as PoolCreated" is the path marker).
// ETH_MIN_LIQUIDITY is the valid 0.5 in every mode.
//   fault      the trigger (Phase 24 plan 24-06, re-targeted; it was ETH_MIN_LIQUIDITY=abc, which
//              24-09's shared parser turns into a boot refusal): the bot's own closeDb()
//              (src/utils/db.ts, the call the real shutdown makes) before the first push, so the
//              handler's first statement, isTokenSniped.get, throws "The database connection is not
//              open", the un-awaited handler rejects, the process exits. A database error is a
//              fault that exists before and after every Phase 24 fix, on this exact call.
//   healthy    the database stays open; the QuoterV2 eth_call reverts (a thin pool), so the real
//              below-minimum branch returns with no buy.
//   contained  fault, with process handlers registered first.
//
// Work under test: the pool listener's dispatch. handleNewV3PoolForChain is called by src and
// cannot be awaited from outside, so the observable result is that the listener is still handing
// pools to the handler after the first pool's handling ended: 3 s after the first push the chain
// pushes a second pool (another token). healthy: WORK_SETTLED once the bot's Mint query for that
// second pool arrives (WORK_PENDING if it has not by the end of the window). fault and contained
// (the database is closed, so no handler reaches the Mint query): WORK_SETTLED when the second push
// still reached the listener's subscription, as on the V2 path; the parent reads each pool's own
// handling from the child's log lines. Survival window: WINDOW_MS of real time after the first push.
// At the first push the child prints UNHANDLED_LISTENERS <n>, the number of process
// 'unhandledRejection' listeners (AC-19: 0 outside contained mode).

import { Interface, getAddress, keccak256, toUtf8Bytes } from 'ethers';
import {
    abi,
    addressTopic,
    finishAlive,
    installContainment,
    makeLog,
    mark,
    parseMode,
    runFixture,
    setupError,
    sleep,
    startLoopbackChain,
    startTicker,
    until,
    type LogJson,
    type Mode,
    START_HEAD,
} from './loopbackChain.ts';
import { loadBotModules } from '../../../helpers/botModules.ts';
import { initChildBotConfigs, initChildDb, initChildLogger } from '../../../rails/initChild.ts';
import { must } from '../../../helpers/must.ts';
import { readNow } from '../../../../src/infra/guardReads.ts';

const WINDOW_MS = 8_000;
const SECOND_PUSH_AFTER_MS = 3_000;

// Uniswap V3's own event signatures (written here, not taken from the bot's ABI file).
const V3 = new Interface([
    'event PoolCreated(address indexed token0, address indexed token1, uint24 indexed fee, int24 tickSpacing, address pool)',
    'event Mint(address sender, address indexed owner, int24 indexed tickLower, int24 indexed tickUpper, uint128 amount, uint256 amount0, uint256 amount1)',
]);
const POOL_CREATED = must(V3.getEvent('PoolCreated'), "V3.getEvent('PoolCreated')").topicHash;
const MINT = must(V3.getEvent('Mint'), "V3.getEvent('Mint')").topicHash;
const NPM = '0xc36442b4a4522e871399cd717abdd847ab11fe88'; // the Uniswap V3 position manager mints for LPs

function addr(label: string): string {
    return getAddress('0x' + keccak256(toUtf8Bytes(label)).slice(26));
}

interface Launch {
    token: string;
    pool: string;
}

async function main(): Promise<void> {
    const mode = parseMode(process.argv[2]);
    const path = process.argv[3] ?? 'v3';
    if (path !== 'v3' && path !== 'v2') return setupError(`unknown listener ${JSON.stringify(path)} (v3 or v2)`);
    if (mode === 'contained') installContainment();
    if (path === 'v2') return mainV2(mode);

    const block = START_HEAD;
    const launches: Launch[] = [
        { token: addr('aud-buy-005-token-a'), pool: addr('aud-buy-005-pool-a') },
        { token: addr('aud-buy-005-token-b'), pool: addr('aud-buy-005-pool-b') },
    ];
    const mintLogs = new Map<string, LogJson>();
    const mintQueried = new Set<string>();
    let quoterAddress = '';

    const chain = await startLoopbackChain({
        logs: (filter) => {
            // eslint-disable-next-line @typescript-eslint/no-base-to-string -- a JSON-RPC filter field of any type, compared as text
            const address = String(filter.address ?? '').toLowerCase();
            const topics = (filter.topics ?? []) as unknown[];
            const log = mintLogs.get(address);
            if (!log || String(topics[0]).toLowerCase() !== MINT.toLowerCase()) return [];
            if (Number(BigInt(String(filter.fromBlock))) > block || Number(BigInt(String(filter.toBlock))) < block) return [];
            mintQueried.add(address);
            mark(`MINT_QUERIED ${address === must(launches[0], 'launches[0]').pool.toLowerCase() ? 'pool-a' : 'pool-b'}`);
            return [log];
        },
        ethCall: ({ to }) => {
            // QuoterV2 on a pool too thin for the quote: geth's revert with no data.
            if (quoterAddress !== '' && to === quoterAddress) {
                mark('QUOTER_CALLED');
                return { error: { code: -32000, message: 'execution reverted' } };
            }
            return undefined;
        },
    });
    process.env.ETH_RPC_URL = chain.httpUrl;
    process.env.ETH_WS_URL = chain.wsUrl;
    process.env.DB_PATH = ':memory:';
    process.env.ETH_MIN_LIQUIDITY = '0.5';

    await import('../../../../src/app/main.ts');
    await initChildLogger();
    const bot = await loadBotModules();
    await initChildBotConfigs();
    await initChildDb();
    const reg = await import('../../../../src/chain/index.ts');
    const dbm = await import('../../../../src/infra/db/index.ts');
    const registry = reg.buildChainRegistry();
    const cfg = registry.get('eth');
    if (!cfg) return setupError('the real registry has no eth chain');
    const dex = cfg.dexes.find(reg.isDexV3);
    if (!dex) return setupError('the real registry has no V3 dex on eth');
    quoterAddress = dex.quoterAddress.toLowerCase();
    const ctx = reg.createChainContext(cfg);
    await until(() => chain.wsConnectedAfter(0), 10_000, 'the bot WebSocket to connect');

    await bot.startDexListener(ctx, dex);
    await until(() => chain.logSubscriptions >= 1, 10_000, "the V3 listener's eth_subscribe");
    mark('ARMED dex-v3');
    if (mode !== 'healthy') {
        dbm.closeDb();
        mark('DB_CLOSED');
    }

    const poolCreated = (l: Launch, logIndex: number): LogJson =>
        makeLog(
            dex.factoryAddress,
            [POOL_CREATED, addressTopic(cfg.wethAddress), addressTopic(l.token), abi.encode(['uint24'], [3000])],
            abi.encode(['int24', 'address'], [60, l.pool]),
            block,
            logIndex,
        );
    for (const [i, l] of launches.entries()) {
        mintLogs.set(
            l.pool.toLowerCase(),
            makeLog(
                l.pool,
                [MINT, addressTopic(NPM), abi.encode(['int24'], [-887220]), abi.encode(['int24'], [887220])],
                abi.encode(['address', 'uint128', 'uint256', 'uint256'], [NPM, 10n ** 15n, 10n ** 18n, 10n ** 21n]),
                block,
                10 + i,
            ),
        );
    }

    const ticker = startTicker();
    mark(`UNHANDLED_LISTENERS ${process.listenerCount('unhandledRejection')}`);
    const delivered = chain.pushLog(poolCreated(must(launches[0], 'launches[0]'), 1));
    if (delivered !== 1) return setupError(`the first PoolCreated reached ${delivered} subscriptions, not 1`);
    mark('POOL_PUSHED pool-a');
    const start = Date.now();
    await sleep(SECOND_PUSH_AFTER_MS);
    const second = chain.pushLog(poolCreated(must(launches[1], 'launches[1]'), 2));
    if (second !== 1) return setupError(`the second PoolCreated reached ${second} subscriptions, not 1`);
    mark('POOL_PUSHED pool-b');
    await sleep(Math.max(0, WINDOW_MS - (Date.now() - start)));
    await finishAlive(
        ticker,
        () => ctx.httpProvider.getBlockNumber(),
        mode === 'healthy' ? mintQueried.has(must(launches[1], 'launches[1]').pool.toLowerCase()) : readNow(() => second) === 1,
    );
}

// Uniswap V2's own event signature (written here, not taken from the bot's ABI file).
const V2 = new Interface(['event PairCreated(address indexed token0, address indexed token1, address pair, uint256)']);
const PAIR_CREATED = must(V2.getEvent('PairCreated'), "V2.getEvent('PairCreated')").topicHash;

/**
 * The V2 WebSocket listener (review WR-21): src/bot.ts startDexListener's V2 listener calls
 * handleNewPairForChain without await or .catch, the same shape as the V3 call above, so a fix
 * placed at the V3 call alone must not read as the finding fixed. The trigger is a rejection
 * before the handler's own try: its first statement, isTokenSniped.get (a SQLite read), runs on a
 * database connection the bot's own closeDb() (src/utils/db.ts, the call the real shutdown makes)
 * has closed, so better-sqlite3 throws "The database connection is not open", the handler's
 * promise rejects, and nothing catches it. A database error is the realistic family for that
 * statement (AUD-BUY-002 sub_claim 2 names SQLite errors in the same handler); closing the
 * connection makes it deterministic. The fixture never calls the handler: it pushes a real-encoded
 * PairCreated to the listener's own subscription.
 *   fault      closeDb() before the first push.
 *   healthy    the database stays open, and both tokens already have a trades row (the real
 *              insertTrade), so the handler's first statement answers "Already sniped token,
 *              skipping" for both pairs (the same statement, read successfully) and returns.
 *   contained  fault, with process handlers registered first: both pairs' rejections reach them.
 * WORK_SETTLED here means the second push still reached the listener's subscription (the loopback
 * chain answers no eth_getCode, so the handler's later reads cannot be the signal); the parent
 * reads each pair's own handling from the child's log lines.
 */
async function mainV2(mode: Mode): Promise<void> {
    const block = START_HEAD;
    const launches: Launch[] = [
        { token: addr('aud-buy-005-v2-token-a'), pool: addr('aud-buy-005-v2-pair-a') },
        { token: addr('aud-buy-005-v2-token-b'), pool: addr('aud-buy-005-v2-pair-b') },
    ];
    const chain = await startLoopbackChain({ logs: () => [], ethCall: () => undefined });
    process.env.ETH_RPC_URL = chain.httpUrl;
    process.env.ETH_WS_URL = chain.wsUrl;
    process.env.DB_PATH = ':memory:';

    await import('../../../../src/app/main.ts');
    await initChildLogger();
    const bot = await loadBotModules();
    await initChildBotConfigs();
    await initChildDb();
    const reg = await import('../../../../src/chain/index.ts');
    const dbm = await import('../../../../src/infra/db/index.ts');
    const registry = reg.buildChainRegistry();
    const cfg = registry.get('eth');
    if (!cfg) return setupError('the real registry has no eth chain');
    const dex = cfg.dexes.find(reg.isDexV2);
    if (!dex) return setupError('the real registry has no V2 dex on eth');
    const ctx = reg.createChainContext(cfg);
    await until(() => chain.wsConnectedAfter(0), 10_000, 'the bot WebSocket to connect');

    await bot.startDexListener(ctx, dex);
    await until(() => chain.logSubscriptions >= 1, 10_000, "the V2 listener's eth_subscribe");
    mark('ARMED dex-v2');

    if (mode === 'healthy') {
        for (const l of launches) {
            dbm.insertTrade.run({
                token: l.token.toLowerCase(),
                chain: 'eth',
                action: 'buy',
                txHash: '0x' + '11'.repeat(32),
                block: null,
                timestamp: Math.floor(Date.now() / 1000),
                amountIn: '0.01',
                amountOut: null,
                gasCost: null,
                priceAtAction: null,
                status: 'pending',
                poolType: 'v2',
                feeTier: null,
                dexName: dex.name,
            });
        }
        mark('ROWS_INSERTED 2');
    } else {
        dbm.closeDb();
        mark('DB_CLOSED');
    }

    const pairCreated = (l: Launch, logIndex: number): LogJson =>
        makeLog(
            dex.factoryAddress,
            [PAIR_CREATED, addressTopic(cfg.wethAddress), addressTopic(l.token)],
            abi.encode(['address', 'uint256'], [l.pool, 1n]),
            block,
            logIndex,
        );
    const ticker = startTicker();
    mark(`UNHANDLED_LISTENERS ${process.listenerCount('unhandledRejection')}`);
    const delivered = chain.pushLog(pairCreated(must(launches[0], 'launches[0]'), 1));
    if (delivered !== 1) return setupError(`the first PairCreated reached ${delivered} subscriptions, not 1`);
    mark('PAIR_PUSHED pair-a');
    const start = Date.now();
    await sleep(SECOND_PUSH_AFTER_MS);
    const second = chain.pushLog(pairCreated(must(launches[1], 'launches[1]'), 2));
    if (second !== 1) return setupError(`the second PairCreated reached ${second} subscriptions, not 1`);
    mark('PAIR_PUSHED pair-b');
    await sleep(Math.max(0, WINDOW_MS - (Date.now() - start)));
    await finishAlive(ticker, () => ctx.httpProvider.getBlockNumber(), readNow(() => second) === 1);
}

runFixture(main);
