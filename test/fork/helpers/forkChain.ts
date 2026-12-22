// test/fork/helpers/forkChain.ts
// Phase 28 plan 28-30: the ETH chain context the fork tests that drive the bot's real handlers build, typed.
//
// captureRehearsal, deliberateBuyReplay, exitStatePersistence and realLaunchReplay each built the same chain by
// hand as an untyped object (the fork folder's no-unsafe-* lint). The chain is the bot's own registry chain
// (test/.env.test), so every field the registry derives is the production one (plan 25-26); only the test's own
// choices are overridden: public sends (a local fork has no relay), a larger snipe and capital, the template's
// liquidity, gas-buffer and block-age defaults, an on-chain honeypot checker the test deploys, and anti-rug in dry
// run with no confirm-block wait and no allowlist. The logger is a real pino logger: silent, or writing each line
// to the test's own recorder.

import pino from 'pino';
import { ethers } from 'ethers';
import { must } from '../../helpers/must.ts';
import type { ChainConfig, ChainContext, DexConfigV2, DexConfigV3 } from '../../../src/chain/index.ts';

type ChainModule = typeof import('../../../src/chain/index.ts');

/** The bot's eth chain with the fork tests' overrides (see the header). */
export function forkEthChain(chainModule: ChainModule): ChainConfig {
    const eth = must(chainModule.buildChainRegistry().get('eth'), 'the eth chain of the bot registry (test/.env.test)');
    const template = must(chainModule.CHAIN_TEMPLATES.eth, 'the eth chain template');
    return {
        ...eth,
        enabled: true,
        mevStrategy: 'passthrough',
        mevConfig: { kind: 'passthrough' },
        snipeAmount: '0.05',
        maxCapital: '100',
        minLiquidityThreshold: template.defaultMinLiquidityThreshold,
        gasBuffer: template.defaultGasBuffer,
        blockAgeToleranceSec: template.defaultBlockAgeToleranceSec,
        honeypotChecker: { method: 'on-chain-contract', deployedAddress: null, maxBuyTaxBps: 10000, maxSellTaxBps: 10000 },
        antiRug: {
            ...eth.antiRug,
            liveExecute: false,
            lpRemovalPct: 50,
            confirmBlocks: 0,
            circuitBreakerTriggers: 3,
            circuitBreakerWindowHours: 1,
            gasMultiplier: 2.0,
            backfillCapBlocks: 10,
            maxBackfillBlocks: 7200,
            allowlistV2: [],
            allowlistV3: [],
        },
    };
}

/** A context on the local fork with no WebSocket (the detector and listeners take their HTTP paths). */
export function forkEthContext(chain: ChainConfig, provider: ethers.JsonRpcProvider, wallet: ethers.Wallet, log: pino.Logger): ChainContext {
    return { chain, httpProvider: provider, wsProvider: null, wallet, log };
}

/**
 * A real JSON-RPC provider on the test env's refused sentinel RPC (127.0.0.1:1) with a fixed network: it answers
 * getNetwork() without a request and is sent nothing, so a node-free fork file can hand the bot a real provider.
 */
export function offlineProvider(chainId: number): ethers.JsonRpcProvider {
    return new ethers.JsonRpcProvider('http://127.0.0.1:1', chainId, { staticNetwork: ethers.Network.from(chainId) });
}

/** A real pino logger that writes nothing. */
export function silentLogger(): pino.Logger {
    return pino({ level: 'silent' });
}

/** One line a recording logger wrote: its `op` (when the line has one) and all of its fields. */
export interface LoggedLine {
    op: string | null;
    msg: string | null;
    fields: Record<string, unknown>;
}

/**
 * A real pino logger at every level whose lines are parsed and handed to `onLine` as they are written
 * (synchronously, as pino writes them), so a test can read the bot's `op` events.
 */
export function recordingLogger(onLine: (line: LoggedLine) => void): pino.Logger {
    return pino(
        { level: 'trace', base: undefined },
        {
            write(text: string): void {
                const parsed: unknown = JSON.parse(text);
                if (typeof parsed !== 'object' || parsed === null) return;
                const fields: Record<string, unknown> = { ...parsed };
                const op = fields.op;
                const msg = fields.msg;
                onLine({ op: typeof op === 'string' ? op : null, msg: typeof msg === 'string' ? msg : null, fields });
            },
        },
    );
}

/** The chain's uniswap-v2 dex. */
export function uniswapV2Dex(chain: ChainConfig): DexConfigV2 {
    return must(
        chain.dexes.find((d): d is DexConfigV2 => d.dexType === 'v2' && d.name === 'uniswap-v2'),
        'the uniswap-v2 dex of the eth chain',
    );
}

/** The chain's uniswap-v3 dex. */
export function uniswapV3Dex(chain: ChainConfig): DexConfigV3 {
    return must(
        chain.dexes.find((d): d is DexConfigV3 => d.dexType === 'v3' && d.name === 'uniswap-v3'),
        'the uniswap-v3 dex of the eth chain',
    );
}
