// src/infra/contractRead.ts
//
// Plan 28-05 (QUAL-03, D-04): every contract read in src/ goes through readContract, which takes the
// read's result type from the ABI text (src/infra/abis.ts, `as const`) through abitype, a types-only
// dependency. readContract builds the same Contract as the call sites did and calls
// getFunction(fn).staticCall(...args), which sends the same eth_call as `contract.fn(...args)`
// (ethers runs a view function through staticCall too), so no request changes.
//
// A failed read throws into the caller's own catch exactly as before. Plan 28-08 (OD-20, AC-41, D-03 to
// D-06): every read, decode and revert parse goes through a cached CheckedInterface, so an answer outside
// its declared type is a failed read (ContractResultError, code BAD_DATA, rethrown to the caller's catch).
// Such an answer, and an answer ethers itself cannot decode, is logged (op contract-read.bad-result) and,
// for a held, buying or shared read, alerted once per chain, contract and function until that read
// answers correctly again (D-05). A candidate is logged only; an optional probe is silent on an empty
// answer and never alerts (D-06).
//
// Placement (27-PLACEMENT): infra imports infra, config and chain types only. The caller passes its
// D-06 role, so this module imports nothing from exit or execution.
//
// Plan 28-07 (QUAL-03, AC-8): decodeResult types a raw eth_call answer (the L1 fee oracle's) and
// parseRevert a custom-error revert (the honeypot checker's results) from the ABI text the same way.
// Their declared signatures are the typed boundary, as ethers' getFunction generic is readContract's;
// 28-08's check of the raw answer makes all three true at run time.

import {
    AbiCoder,
    Contract,
    getBytes,
    hexlify,
    Interface,
    isError,
    type BaseContractMethod,
    type BytesLike,
    type ContractRunner,
    type ErrorDescription,
    type FunctionFragment,
    type Overrides,
    type ParamType,
    type Result,
} from 'ethers';
import type {
    AbiFunction,
    AbiParametersToPrimitiveTypes,
    AbiParameterToPrimitiveType,
    ExtractAbiError,
    ExtractAbiErrorNames,
    ExtractAbiFunction,
    ExtractAbiFunctionNames,
    ParseAbi,
} from 'abitype';
import { sendChainAlert } from './notifier.ts';

declare module 'abitype' {
    // ethers returns every integer as a bigint (uint8 included) and every address as a plain string.
    // Without addressType every string address argument fails to compile against `0x${string}`.
    interface Register {
        intType: bigint;
        bigIntType: bigint;
        addressType: string;
    }
}

/**
 * Plan 28-08 (OD-20, D-03): a contract answer outside its declared type. ethers 6.17.0 cuts an
 * over-range number to its declared size with no error (a uint8 answer of 274 decodes to 18), so the
 * check compares the raw answer with the re-encoding of what ethers decoded. `code` is 'BAD_DATA', the
 * code ethers gives an answer it cannot decode, so every caller that branches on that code treats both
 * alike.
 */
export class ContractResultError extends Error {
    readonly code = 'BAD_DATA';
    /** The function (or, for a revert result, the error) whose answer was refused. */
    readonly fn: string;
    /** The raw answer, hex. */
    readonly raw: string;
    /** Why it was refused. */
    readonly why: string;

    constructor(fn: string, raw: string, why: string, cause?: unknown) {
        super(`the answer of ${fn} is ${why}`, cause === undefined ? undefined : { cause });
        this.name = 'ContractResultError';
        this.fn = fn;
        this.raw = raw;
        this.why = why;
    }
}

const coder = AbiCoder.defaultAbiCoder();

/** A string or bytes value anywhere in the type (D-03: text answers are not range-checked). */
function holdsText(p: ParamType): boolean {
    if (p.baseType === 'string' || p.baseType === 'bytes') return true;
    if (p.arrayChildren !== null && holdsText(p.arrayChildren)) return true;
    return p.components !== null && p.components.some(holdsText);
}

/**
 * Throw ContractResultError unless the raw answer starts with the re-encoding of what ethers decoded
 * from it: an over-range number, an int not sign-extended, a bool other than 0 or 1 and an address with
 * high bytes set all re-encode differently. Extra trailing bytes stay accepted (D-03), as today.
 */
function checkRaw(outputs: readonly ParamType[], data: BytesLike, decoded: Result, fn: string, skip = 0): void {
    if (outputs.some(holdsText)) return;
    const raw = getBytes(data).subarray(skip);
    let again: Uint8Array;
    try {
        // toArray(true) throws a value ethers could not decode (a deferred decode error).
        again = getBytes(coder.encode(outputs, decoded.toArray(true)));
    } catch (e) {
        throw new ContractResultError(fn, hexlify(data), 'not decodable as its declared type', e);
    }
    if (raw.length < again.length || again.some((b, i) => b !== raw[i])) {
        throw new ContractResultError(fn, hexlify(data), 'outside its declared type');
    }
}

/**
 * Plan 28-08 (OD-20, D-03): an ethers Interface that refuses a contract answer outside its declared
 * type. `new Contract(address, checked, runner)` keeps the instance (Interface.from returns an
 * Interface it is given) and connect() passes it on, so every read and staticCall through it is
 * checked and the requests are unchanged. parseError checks a custom-error revert's arguments the same
 * way (the honeypot checker answers through reverts).
 */
export class CheckedInterface extends Interface {
    override decodeFunctionResult(fragment: FunctionFragment | string, data: BytesLike): Result {
        const result = super.decodeFunctionResult(fragment, data);
        const f = typeof fragment === 'string' ? this.getFunction(fragment) : fragment;
        if (f !== null) checkRaw(f.outputs, data, result, f.name);
        return result;
    }

    override parseError(data: BytesLike): ErrorDescription | null {
        let parsed: ErrorDescription | null;
        try {
            parsed = super.parseError(data);
        } catch (e) {
            // The selector is one of the ABI's errors and its arguments cannot be decoded (cut short): ethers throws
            // BUFFER_OVERRUN here, not the BAD_DATA it gives an undecodable function answer (28-REVIEW IN-01).
            const raw = hexlify(data);
            throw new ContractResultError(this.getError(raw.slice(0, 10))?.name ?? 'an error result', raw, 'not decodable as its declared type', e);
        }
        if (parsed !== null) checkRaw(parsed.fragment.inputs, data, parsed.args, parsed.name, 4);
        return parsed;
    }
}

/**
 * The D-06 class of a read, passed by the call site:
 * - held: a token or pool the wallet holds (balanceOf, allowance, decimals of a held token);
 * - buying: a read the buy being made depends on;
 * - shared: a router, quoter or factory read that serves both buys and holds;
 * - candidate: a token being evaluated before any buy;
 * - optional: a method some tokens do not have (a missing answer is expected).
 */
export type ReadRole = 'held' | 'buying' | 'shared' | 'candidate' | 'optional';

/**
 * The ABI text parsed by abitype. ParseAbi is the one reference to abitype's human-readable parser, which
 * 1.3.0 marks deprecated in favour of ox (not a project dependency; D-04 pins abitype 1.3.0). The ESLint
 * exception for it is in eslint.config.mjs.
 */
type Parsed<A extends readonly string[]> = ParseAbi<A>;

/** The names of the functions in ABI text `A`. */
export type ReadFnName<A extends readonly string[]> = ExtractAbiFunctionNames<Parsed<A>>;

type Fn<A extends readonly string[], N extends string> = ExtractAbiFunction<Parsed<A>, N & ReadFnName<A>>;

/** One output: ethers returns the value itself. Several: the tuple (an ethers Result). */
type Out<F extends AbiFunction> = F['outputs'] extends readonly [infer O extends F['outputs'][number]]
    ? AbiParameterToPrimitiveType<O>
    : AbiParametersToPrimitiveTypes<F['outputs'], 'outputs'>;

/** The bot passes numbers for small integers (fee tiers, deadlines, 0); ethers encodes number and bigint to the same bytes. */
type Loose<T> = T extends bigint ? bigint | number : T extends readonly unknown[] | object ? { [K in keyof T]: Loose<T[K]> } : T;

/** The result type of function `N` of ABI text `A`. */
export type ReadResult<A extends readonly string[], N extends string> = Out<Fn<A, N>>;

/** The argument list of function `N` of ABI text `A` (bigint arguments also take a number). */
export type ReadArgs<A extends readonly string[], N extends string> = Loose<AbiParametersToPrimitiveTypes<Fn<A, N>['inputs'], 'inputs'>>;

/**
 * What readContract needs of its caller's context. ChainContext satisfies it; a narrow context such as
 * gasMath's `{ chain, httpProvider }` can supply it with its own logger and alert sender.
 */
export interface ReadContext {
    /** The chain the read goes to (displayName, when present, prefixes the alert as sendCtxAlert does). */
    readonly chain: { readonly name: string; readonly displayName?: string };
    /** The logger a refused answer is logged through. */
    readonly log: { readonly error: (fields: Record<string, unknown>, msg: string) => void };
    /** The operator-alert sender, when the context carries its own. */
    readonly alert?: (message: string) => Promise<void>;
}

/** One read: the contract, the function and its arguments, the runner it goes through, and the caller's D-06 role. */
export interface ReadRequest<A extends readonly string[], N extends ReadFnName<A>> {
    readonly address: string;
    readonly abi: A;
    readonly fn: N;
    /** The function's arguments (always a list; the intersection lets the generic body spread it). */
    readonly args: ReadArgs<A, N> & readonly unknown[];
    /** As `new Contract` takes it: a runner with call(), or null (the read then throws, as a Contract with no runner does). */
    readonly runner: ContractRunner | null;
    readonly role: ReadRole;
    readonly overrides?: Overrides;
}

/** One CheckedInterface per ABI array (every ABI is a module constant). */
const checkedByAbi = new WeakMap<readonly string[], CheckedInterface>();

/** The cached CheckedInterface of ABI text `abi`. */
export function checkedInterface(abi: readonly string[]): CheckedInterface {
    let iface = checkedByAbi.get(abi);
    if (iface === undefined) {
        iface = new CheckedInterface(abi);
        checkedByAbi.set(abi, iface);
    }
    return iface;
}

/** The read a bad answer came from, as the report names it. */
interface BadRead {
    readonly address: string;
    readonly fn: string;
    readonly role: ReadRole;
}

/** The log op of a refused contract answer (AC-11). */
export const BAD_RESULT_OP = 'contract-read.bad-result';

/** The most hex characters of a raw answer the log carries (the alert carries none). */
const RAW_HEX_LOG_MAX = 2 + 2 * 256;

/** Reads (chain:address:fn) whose bad answer has been alerted; deleted when that read answers correctly (D-05). */
const badResultAlerted = new Set<string>();

function badResultKey(ctx: ReadContext, address: string, fn: string): string {
    return `${ctx.chain.name}:${address.toLowerCase()}:${fn}`;
}

/** Test seam (27-PLACEMENT section 3): forget every alerted bad read. */
export function _resetContractReadAlertsForTesting(): void {
    badResultAlerted.clear();
}

/** A good answer re-arms the read's alert (D-05). */
function goodResult(ctx: ReadContext, address: string, fn: string): void {
    badResultAlerted.delete(badResultKey(ctx, address, fn));
}

/** The raw answer a bad-answer error carries: ContractResultError's, or the `value` of ethers' BAD_DATA. */
function rawAnswer(err: ContractResultError | { readonly value?: unknown }): string {
    if (err instanceof ContractResultError) return err.raw;
    return typeof err.value === 'string' ? err.value : '';
}

/**
 * Log and, by role, alert a refused contract answer (ContractResultError, or ethers' own BAD_DATA for an
 * answer it cannot decode: empty, too short, not whole words). An optional probe's empty answer is today's
 * "the token has no such method" and is not reported; an optional probe never alerts. A candidate is
 * logged only. A held, buying or shared read alerts once until it answers correctly again (D-05). The
 * alert is not awaited (D-33) and names the chain, the contract, the function, the log op and what to
 * check; the raw answer is in the log only, capped.
 */
function reportBadResult(
    ctx: ReadContext,
    read: BadRead,
    err: ContractResultError | { readonly value?: unknown; readonly shortMessage?: unknown; readonly message?: unknown },
): void {
    const raw = rawAnswer(err);
    if (read.role === 'optional' && (raw === '0x' || raw === '')) return;
    const why = err instanceof ContractResultError ? err.why : typeof err.shortMessage === 'string' ? err.shortMessage : String(err.message);
    ctx.log.error(
        {
            op: BAD_RESULT_OP,
            chain: ctx.chain.name,
            address: read.address,
            fn: read.fn,
            role: read.role,
            why,
            raw: raw.length > RAW_HEX_LOG_MAX ? `${raw.slice(0, RAW_HEX_LOG_MAX)}...` : raw,
        },
        'A contract answer is outside its declared type or cannot be decoded: the read failed',
    );
    if (read.role === 'optional' || read.role === 'candidate') return;
    const key = badResultKey(ctx, read.address, read.fn);
    if (badResultAlerted.has(key)) return;
    badResultAlerted.add(key);
    const message =
        `*Contract answer refused* on ${ctx.chain.name}: \`${read.address}\` \`${read.fn}\` gave an answer outside its declared type or one that cannot be decoded, so the read failed ` +
        `(a buy is refused; an exit keeps its retries). Check that contract and the chain RPC. (log op ${BAD_RESULT_OP})`;
    const send = ctx.alert ?? ((m: string) => sendChainAlert(ctx.chain.displayName ?? ctx.chain.name, m));
    send(message).catch((e: unknown) => {
        ctx.log.error({ err: e, op: `${BAD_RESULT_OP}.alert-failed`, chain: ctx.chain.name }, 'The alert for a refused contract answer could not be sent');
    });
}

/**
 * Read function `fn` of the contract at `address` and return the answer typed from the ABI text.
 * `new Contract(address, checkedInterface(abi), runner).getFunction(fn).staticCall(...args)`, with
 * `overrides` appended only when given (an extra argument would change how ethers matches the function).
 * The request is the one `new Contract(address, abi, runner)` sends. A refused answer (BAD_DATA) is
 * reported (reportBadResult) and rethrown, so the caller's own catch is its failed-read path.
 */
export async function readContract<const A extends readonly string[], N extends ReadFnName<A>>(
    ctx: ReadContext,
    req: ReadRequest<A, N>,
): Promise<ReadResult<A, N>> {
    const method = new Contract(req.address, checkedInterface(req.abi), req.runner).getFunction<
        BaseContractMethod<unknown[], ReadResult<A, N>, ReadResult<A, N>>
    >(req.fn);
    const args: readonly unknown[] = req.args;
    try {
        const answer = await (req.overrides === undefined ? method.staticCall(...args) : method.staticCall(...args, req.overrides));
        goodResult(ctx, req.address, req.fn);
        return answer;
    } catch (err) {
        if (isError(err, 'BAD_DATA')) reportBadResult(ctx, req, err);
        throw err;
    }
}

/** ethers' built-in revert errors: Interface.parseError answers these two whatever the ABI holds. */
type BuiltinErrors = readonly ['error Error(string)', 'error Panic(uint256)'];

type WithBuiltins<A extends readonly string[]> = readonly [...A, ...BuiltinErrors];

/** The names of the errors a revert of ABI text `A` can decode to: its custom errors plus Error and Panic. */
export type RevertName<A extends readonly string[]> = ExtractAbiErrorNames<Parsed<WithBuiltins<A>>>;

/** The arguments of error `N` of ABI text `A`, as ethers decodes them (every integer a bigint). */
export type RevertArgs<A extends readonly string[], N extends string> = AbiParametersToPrimitiveTypes<
    ExtractAbiError<Parsed<WithBuiltins<A>>, N & RevertName<A>>['inputs'],
    'inputs'
>;

/** A decoded revert of ABI text `A`: one member per error, so checking `name` gives that error's typed `args`. */
export type Revert<A extends readonly string[]> = { [N in RevertName<A>]: { readonly name: N; readonly args: RevertArgs<A, N> } }[RevertName<A>];

/** Where a revert came from, for the bad-answer report: the caller's context, the contract and its D-06 role. */
export interface RevertSource {
    readonly ctx: ReadContext;
    readonly address: string;
    readonly role: ReadRole;
}

/**
 * Decode revert data against ABI text `A`: `checkedInterface(abi).parseError(data)`, returned as its error
 * name and arguments typed from the ABI. null when no error of the ABI (nor Error or Panic) matches the
 * selector; data that matches a selector but cannot be decoded, or whose arguments are outside their
 * declared types (ContractResultError), throws. With `source`, a refused answer is reported
 * (reportBadResult, keyed by the error's name) and a good one re-arms that report.
 */
export function parseRevert<const A extends readonly string[]>(abi: A, data: string, source?: RevertSource): Revert<A> | null;
export function parseRevert(abi: readonly string[], data: string, source?: RevertSource): unknown {
    let parsed: ErrorDescription | null;
    try {
        parsed = checkedInterface(abi).parseError(data);
    } catch (err) {
        if (source !== undefined && err instanceof ContractResultError)
            reportBadResult(source.ctx, { address: source.address, fn: err.fn, role: source.role }, err);
        throw err;
    }
    if (parsed === null) return null;
    if (source !== undefined) goodResult(source.ctx, source.address, parsed.name);
    return { name: parsed.name, args: parsed.args };
}

/** One raw answer to decode: the contract, the ABI text, the function, the eth_call answer and the caller's D-06 role. */
export interface DecodeRequest<A extends readonly string[], N extends ReadFnName<A>> {
    /** The contract the answer came from. */
    readonly address: string;
    readonly abi: A;
    readonly fn: N;
    /** The raw eth_call answer (hex). */
    readonly data: string;
    readonly role: ReadRole;
}

/**
 * Decode the raw answer of function `fn` of ABI text `abi` and return it typed from the ABI, as
 * readContract returns a read: `checkedInterface(abi).decodeFunctionResult(fn, data)`, the value itself
 * for one output and the Result for several (as ethers' staticCall). An answer ethers cannot decode or
 * one outside its declared type throws after it is reported (reportBadResult), as readContract's. For a
 * read sent by hand (a narrow context's provider.call).
 */
export function decodeResult<const A extends readonly string[], N extends ReadFnName<A>>(ctx: ReadContext, req: DecodeRequest<A, N>): ReadResult<A, N>;
export function decodeResult(
    ctx: ReadContext,
    req: { readonly address: string; readonly abi: readonly string[]; readonly fn: string; readonly data: string; readonly role: ReadRole },
): unknown {
    let result: Result;
    try {
        result = checkedInterface(req.abi).decodeFunctionResult(req.fn, req.data);
    } catch (err) {
        if (isError(err, 'BAD_DATA')) reportBadResult(ctx, req, err);
        throw err;
    }
    goodResult(ctx, req.address, req.fn);
    const answer: unknown = result.length === 1 ? result[0] : result;
    return answer;
}
