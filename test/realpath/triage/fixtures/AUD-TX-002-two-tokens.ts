// test/realpath/triage/fixtures/AUD-TX-002-two-tokens.ts
// Phase 24 plan 24-12 Task 10 (AUD-TX-002, D-57, D-58): two tokens on one wallet of a public-route
// (passthrough) chain, for the takeover claims of test/realpath/triage/AUD-TX-002.test.ts: a held
// position of the scenario's own V3 token T, plus a snipe of a second token U launched on the
// chain's V2 DEX. Lives beside its tests (a triage fixture, not the harness); the ETH-only
// fixtures/AUD-TX-003-second-launch.ts is its model (same reads, same answers), widened to the
// chains the takeover claims run on.
//
// secondV2Launch(sc) needs a V3 scenario on base or bsc. Token U is launched on the chain's first
// V2 DEX (base uniswap-v2, bsc pancakeswap-v2): its own factory, router and CREATE2 pair, so U's
// router answers never collide with the scenario's V3 router and quoter. Everything goes through
// the public FakeNode API (setCode, setRead), answered the way the scenario answers its own token
// (world.ts createScenario):
//   - token U: the plain ERC-20 runtime code, name/symbol/decimals/totalSupply/tradingEnabled, the
//     limit functions revert as on a token without them, balanceOf (the pair holds U's reserve, the
//     wallet holds what its mined buys through U's router bought at U's reserves);
//   - pair U: token0/token1/getReserves/totalSupply, and balanceOf (the whole LP with the scenario's
//     lock custodian, plan 24-11);
//   - U's router: getAmountsOut and swapExactETHForTokens, constant product on U's reserves;
//   - a minimal sell side, for a test that exits a position of U: allowance(wallet, spender) from the
//     wallet's last mined approve of U, the wallet's balance less its mined sells, the router's two sell
//     simulations, and each mined sell's receipt WETH Withdrawal(router, out) log;
//   - the HoneypotChecker (read on chains whose honeypot method is the on-chain contract): checkV2 answers U's clean round trip
//     (RoundtripResult status 0x07, 0 bps) and BuyFailed for any other token;
//   - the safety APIs the chain template names: the scenario's own GoPlus, Mudra and Unicrypt route
//     handlers are wrapped (as AUD-TX-003-second-launch.ts wraps Unicrypt): U and pair U get the
//     answers the scenario gives its own token and pair, everything else goes to the scenario's
//     handler unchanged.
// fire() mines U's launch, the deployer's real addLiquidityETH on U's router, with the factory's
// real PairCreated log (D-06). listen() starts the bot's real listener for U's DEX.

import { Interface, Wallet, ethers, formatUnits, getAddress, getCreate2Address, parseEther, solidityPackedKeccak256 } from 'ethers';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REVERT_EMPTY, encodeResult, harnessState, labelAddress, revertReason, revertWith, type FakeLog, type HttpHandler } from '../../harness/chain.ts';
import { stepUntilTrue, v2AmountOut, type Scenario } from '../../harness/world.ts';
import { decodeSellRaw } from './AUD-EXIT-001-sell-path.ts';
import { subscribedTo } from './AUD-EXIT-002-position.ts';
import { must } from '../../../helpers/must.ts';
import { asUnknown } from '../../../../src/infra/guardReads.ts';

const V2_ROUTER = new Interface([
    'function addLiquidityETH(address token, uint256 amountTokenDesired, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline) payable returns (uint256 amountToken, uint256 amountETH, uint256 liquidity)',
]);
const V2_FACTORY = new Interface(['event PairCreated(address indexed token0, address indexed token1, address pair, uint256)']);
/** CREATE2 pair init code hashes of the real factories (the same values world.ts uses). */
const V2_INIT_CODE_HASH: Record<string, string> = {
    'base/uniswap-v2': '0x96e8ac4277198ff8b6f785478aa9a39f403cb768dd02cbee326c3e7da348845f',
    'bsc/pancakeswap-v2': '0x00fb7f630766e6a796048ea87d01acd3068e8ff67d078148a3fa3f4a84f69bd5',
};
const UNICRYPT_PREFIX = 'https://api.unicrypt.network/api/v2/locker/pair/';
const MUDRA_PREFIX = 'https://api.mudra.website/api/v1/locker/pair/';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const ERC20_SELECTORS = ['06fdde03', '95d89b41', '313ce567', '18160ddd', '70a08231', 'a9059cbb', '095ea7b3', 'dd62ed3e', '23b872dd'];
const ERC20_CODE = '0x608060405234801561001057600080fd5b50600436106100a95760003560e01c' + ERC20_SELECTORS.map((s) => `8063${s}14`).join('');
const PAIR_CODE = '0x608060405234801561001057600080fd5b50600436106101b05760003560e01c80630902f1ac14';

function checkerInterface(): Interface {
    const file = path.join(REPO_ROOT, 'contracts', 'ignition', 'deployments', 'chain-1', 'artifacts', 'HoneypotCheckerModule#HoneypotChecker.json');
    return new Interface((JSON.parse(fs.readFileSync(file, 'utf8')) as { abi: ethers.InterfaceAbi }).abi);
}

function isqrt(n: bigint): bigint {
    if (n < 2n) return n;
    let x = n;
    let y = (x + 1n) / 2n;
    while (y < x) {
        x = y;
        y = (x + n / x) / 2n;
    }
    return x;
}

/** Wrap the scenario's route handler for `prefix` (when the chain registered one). */
function wrapRoute(prefix: string, mine: (url: string, req: Parameters<HttpHandler>[0]) => ReturnType<HttpHandler> | undefined): void {
    const route = harnessState().httpRoutes.find((r) => r.prefix === prefix);
    if (!route) return;
    const scenarioHandler: HttpHandler = route.handler;
    route.handler = (req) => mine(req.url, req) ?? scenarioHandler(req);
}

export interface SecondV2Launch {
    /** The chain's V2 DEX config (the bot's own registry entry) U is launched on. */
    dex: Extract<Scenario['ctx']['chain']['dexes'][number], { dexType: 'v2' }>;
    token: string;
    pair: string;
    token0: string;
    token1: string;
    reserves: { weth: bigint; token: bigint };
    /** Start the bot's real listener for U's DEX and wait for its factory subscription. */
    listen(): Promise<void>;
    /** Mine U's launch and deliver its real PairCreated log. */
    fire(): Promise<{ block: number; log: FakeLog }>;
}

export function secondV2Launch(sc: Scenario<'v3'>): SecondV2Launch {
    if (sc.chain !== 'base' && sc.chain !== 'bsc') throw new Error('secondV2Launch: needs a base or bsc scenario');
    if (asUnknown(sc.dex.dexType) !== 'v3') throw new Error('secondV2Launch: needs a V3 scenario (U is launched on the chain V2 DEX)');
    const dex = sc.ctx.chain.dexes.find((d) => d.dexType === 'v2');
    if (!dex) throw new Error(`secondV2Launch: the ${sc.chain} chain has no V2 DEX`);
    const initHash = V2_INIT_CODE_HASH[`${sc.chain}/${dex.name}`];
    if (!initHash) throw new Error(`secondV2Launch: no init code hash for ${sc.chain}/${dex.name}`);
    const { node, weth } = sc;
    const wallet = sc.wallet.address.toLowerCase();
    const token = labelAddress(`${sc.chain}.v2.token-u`);
    const [token0, token1] = token.toLowerCase() < weth.toLowerCase() ? [token, weth] : [weth, token];
    const pair = getCreate2Address(dex.factoryAddress, solidityPackedKeccak256(['address', 'address'], [token0, token1]), initHash);
    const reserves = { weth: parseEther('5'), token: parseEther('1000000') };
    const tokenSupply = parseEther('1000000000');
    const lpSupply = isqrt(reserves.weth * reserves.token);
    const router = getAddress(dex.routerAddress);
    const quote = (amountIn: bigint, tokenIn: string, tokenOut: string): bigint | undefined => {
        const a = tokenIn.toLowerCase();
        const b = tokenOut.toLowerCase();
        if (a === weth.toLowerCase() && b === token.toLowerCase()) return v2AmountOut(amountIn, reserves.weth, reserves.token);
        if (a === token.toLowerCase() && b === weth.toLowerCase()) return v2AmountOut(amountIn, reserves.token, reserves.weth);
        return undefined;
    };

    node.setCode(token, ERC20_CODE);
    node.setCode(pair, PAIR_CODE);
    node.setRead(token, 'name()', encodeResult(['string'], ['Realpath Token U']));
    node.setRead(token, 'symbol()', encodeResult(['string'], ['RPLU']));
    node.setRead(token, 'decimals()', encodeResult(['uint8'], [18]));
    node.setRead(token, 'totalSupply()', encodeResult(['uint256'], [tokenSupply]));
    node.setRead(token, 'tradingEnabled()', encodeResult(['bool'], [true]));
    for (const sig of ['maxWalletAmount()', 'maxWallet()', 'maxTxAmount()', 'maxTransactionAmount()']) node.setRead(token, sig, REVERT_EMPTY);
    const bought = (): bigint =>
        node.submitted
            .filter(
                (s) => s.status === 'mined' && s.tx.to?.toLowerCase() === router.toLowerCase() && (s.tx.from ?? '').toLowerCase() === wallet && s.tx.value > 0n,
            )
            .reduce((a, s) => a + (quote(s.tx.value, weth, token) ?? 0n), 0n);
    const sold = (): bigint =>
        node.submitted
            .filter((s) => s.status === 'mined' && (s.tx.from ?? '').toLowerCase() === wallet)
            .map((s) => decodeSellRaw(s.raw, router, token))
            .reduce((a, d) => a + (d?.amountIn ?? 0n), 0n);
    node.setRead(token, 'balanceOf(address)', ({ args }) => {
        const who = String(args[0]).toLowerCase();
        if (who === pair.toLowerCase()) return encodeResult(['uint256'], [reserves.token]);
        if (who === wallet) {
            const left = bought() - sold();
            return encodeResult(['uint256'], [left > 0n ? left : 0n]);
        }
        return encodeResult(['uint256'], [0n]);
    });
    node.setRead(pair, 'token0()', encodeResult(['address'], [token0]));
    node.setRead(pair, 'token1()', encodeResult(['address'], [token1]));
    node.setRead(pair, 'getReserves()', () => {
        const [r0, r1] = token0 === weth ? [reserves.weth, reserves.token] : [reserves.token, reserves.weth];
        return encodeResult(['uint112', 'uint112', 'uint32'], [r0, r1, Math.floor(Date.now() / 1000) - 12]);
    });
    node.setRead(pair, 'totalSupply()', encodeResult(['uint256'], [lpSupply]));
    node.setRead(pair, 'balanceOf(address)', ({ args }) =>
        encodeResult(['uint256'], [String(args[0]).toLowerCase() === sc.lpLockCustodian.toLowerCase() ? lpSupply : 0n]),
    );
    node.setRead(router, 'getAmountsOut(uint256,address[])', ({ args }) => {
        const p = (args[1] as string[]).map(String);
        if (p.length !== 2) return revertReason('UniswapV2Library: INVALID_PATH');
        const out = quote(args[0] as bigint, must(p[0], 'p[0]'), must(p[1], 'p[1]'));
        return out === undefined ? REVERT_EMPTY : encodeResult(['uint256[]'], [[args[0] as bigint, out]]);
    });
    node.setRead(router, 'swapExactETHForTokens(uint256,address[],address,uint256)', ({ args, value }) => {
        const p = (args[1] as string[]).map(String);
        if (must(p[0], 'p[0]').toLowerCase() !== weth.toLowerCase()) return revertReason('UniswapV2Router: INVALID_PATH');
        const out = quote(value, must(p[0], 'p[0]'), must(p[1], 'p[1]'));
        if (out === undefined) return REVERT_EMPTY;
        if ((args[3] as bigint) < BigInt(Math.floor(Date.now() / 1000))) return revertReason('UniswapV2Router: EXPIRED');
        if (out < (args[0] as bigint)) return revertReason('UniswapV2Router: INSUFFICIENT_OUTPUT_AMOUNT');
        return encodeResult(['uint256[]'], [[value, out]]);
    });
    // The sell side, for a test that exits a position of U: allowance(wallet, spender) is the amount
    // of the wallet's last mined approve(spender, x) of U (0 before any), and the router's sell
    // simulations answer as the real router does (the constant-product amounts; the fee-on-transfer
    // variant returns nothing).
    const approveIface = new Interface(['function approve(address spender, uint256 amount) returns (bool)']);
    node.setRead(token, 'allowance(address,address)', ({ args }) => {
        if (String(args[0]).toLowerCase() !== wallet) return encodeResult(['uint256'], [0n]);
        let allowance = 0n;
        for (const s of node.submitted
            .filter((x) => x.status === 'mined' && (x.tx.from ?? '').toLowerCase() === wallet && x.tx.to?.toLowerCase() === token.toLowerCase())
            .sort((x, y) => x.tx.nonce - y.tx.nonce)) {
            const call = approveIface.parseTransaction({ data: s.tx.data });
            if (call && String(call.args[0]).toLowerCase() === String(args[1]).toLowerCase()) allowance = call.args[1] as bigint;
        }
        return encodeResult(['uint256'], [allowance]);
    });
    node.setRead(router, 'swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)', '0x');
    // A mined sell's receipt carries the WETH Withdrawal(router, out) log the real router emits
    // (src/utils/receiptDecoder.ts reads it), out from the constant product on U's reserves.
    const weth9 = new Interface(['event Withdrawal(address indexed src, uint256 wad)']);
    const sellIface = new Interface([
        'function swapExactTokensForETH(uint256,uint256,address[],address,uint256)',
        'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)',
    ]);
    for (const name of ['swapExactTokensForETH', 'swapExactTokensForETHSupportingFeeOnTransferTokens']) {
        node.setReceiptLogs({ to: router, selector: must(sellIface.getFunction(name), 'sellIface.getFunction(name)').selector }, (tx) => {
            const d = decodeSellRaw(tx.serialized, router, token);
            if (!d) return [];
            const e = weth9.encodeEventLog('Withdrawal', [router, quote(d.amountIn, token, weth) ?? 0n]);
            return [{ address: weth, topics: e.topics, data: e.data }];
        });
    }
    node.setRead(router, 'swapExactTokensForETH(uint256,uint256,address[],address,uint256)', ({ args }) => {
        const out = quote(args[0] as bigint, token, weth) ?? 0n;
        return encodeResult(['uint256[]'], [[args[0] as bigint, out]]);
    });
    {
        const checkerAbi = checkerInterface();
        node.setRead(sc.checker, 'checkV2(address,address,uint256)', ({ args }) => {
            if (String(args[1]).toLowerCase() !== token.toLowerCase()) return revertWith(checkerAbi.encodeErrorResult('BuyFailed', ['no liquidity']));
            return revertWith(checkerAbi.encodeErrorResult('RoundtripResult', [0n, 0n, 7]));
        });
    }

    const lockUntil = (): number => Math.floor(Date.now() / 1000) + 30 * 86_400;
    const lpTokens = formatUnits(lpSupply, 18);
    wrapRoute(UNICRYPT_PREFIX, (url) =>
        url.toLowerCase().startsWith(`${UNICRYPT_PREFIX}${pair.toLowerCase()}?`)
            ? { data: { locks: [{ unlock_date: lockUntil(), amount: lpSupply.toString() }] } }
            : undefined,
    );
    wrapRoute(MUDRA_PREFIX, (url) =>
        url.toLowerCase() === `${MUDRA_PREFIX}${pair.toLowerCase()}`
            ? { data: { data: { locks: [{ unlockDate: lockUntil(), amount: lpSupply.toString() }] } } }
            : undefined,
    );
    const goplus = `https://api.gopluslabs.io/api/v1/token_security/${node.chainId}`;
    wrapRoute(goplus, (url, req) => {
        if (url !== goplus) return undefined;
        const asked = ((req.config as { params?: Record<string, string> } | undefined)?.params?.contract_addresses ?? '').toLowerCase();
        const base = {
            is_honeypot: '0',
            buy_tax: '0',
            sell_tax: '0',
            is_open_source: '1',
            is_proxy: '0',
            is_mintable: '0',
            owner_address: '',
            total_supply: '',
        };
        if (asked === token.toLowerCase()) {
            const lpHolder = {
                address: sc.lpLockCustodian.toLowerCase(),
                tag: 'locker',
                is_contract: 1,
                balance: lpTokens,
                percent: '1',
                is_locked: 1,
                locked_detail: [{ amount: lpTokens, end_time: String(lockUntil()), opt_time: String(Math.floor(Date.now() / 1000)) }],
            };
            return {
                data: {
                    code: 1,
                    message: 'OK',
                    result: {
                        [asked]: {
                            ...base,
                            token_name: 'Realpath Token U',
                            token_symbol: 'RPLU',
                            total_supply: (tokenSupply / 10n ** 18n).toString(),
                            is_in_dex: '1',
                            lp_holder_count: '1',
                            lp_total_supply: lpTokens,
                            lp_holders: [lpHolder],
                            dex: [{ liquidity_type: 'UniV2', name: dex.name, pair: pair.toLowerCase() }],
                        },
                    },
                },
            };
        }
        if (asked === pair.toLowerCase())
            return {
                data: {
                    code: 1,
                    message: 'OK',
                    result: {
                        [asked]: {
                            ...base,
                            token_name: 'Uniswap V2',
                            token_symbol: 'UNI-V2',
                            total_supply: (lpSupply / 10n ** 18n).toString(),
                            is_in_dex: '0',
                            dex: [],
                        },
                    },
                },
            };
        return undefined;
    });

    const deployer = new Wallet(ethers.id(`realpath.deployer.${sc.chain}.token-u`));
    node.setBalance(deployer.address, reserves.weth * 4n);
    let fired = false;
    return {
        dex,
        token,
        pair,
        token0,
        token1,
        reserves,
        async listen() {
            await sc.graph.bot.startDexListener(sc.ctx, dex);
            await stepUntilTrue(() => subscribedTo(sc, dex.factoryAddress), { what: `the listener subscribing to the ${dex.name} factory` });
        },
        async fire() {
            if (fired) throw new Error('secondV2Launch.fire: token U already launched');
            fired = true;
            const data = V2_ROUTER.encodeFunctionData('addLiquidityETH', [
                token,
                reserves.token,
                reserves.token,
                reserves.weth,
                deployer.address,
                Math.floor(Date.now() / 1000) + 600,
            ]);
            const common = { chainId: node.chainId, nonce: node.minedCount(deployer.address), to: router, value: reserves.weth, gasLimit: 4_000_000n, data };
            const raw =
                sc.chain === 'bsc'
                    ? await deployer.signTransaction({ ...common, type: 0, gasPrice: 3_000_000_000n })
                    : await deployer.signTransaction({ ...common, type: 2, maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 1_000_000n });
            const hash = node.addForeignTransaction(raw);
            const e = V2_FACTORY.encodeEventLog('PairCreated', [token0, token1, pair, 2n]);
            const block = node.mine({ include: [hash], logs: [{ address: dex.factoryAddress, topics: e.topics, data: e.data, transactionHash: hash }] });
            const log = must(
                node.logs.find((l) => l.transactionHash === hash && l.address === dex.factoryAddress.toLowerCase()),
                'node.logs.find((l) => l.transactionHash === hash && l.address === dex.factoryAddress.toLowerCase())',
            );
            return { block, log };
        },
    };
}
