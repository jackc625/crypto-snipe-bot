// src/infra/contractRead.ts
//
// Plan 28-05 (QUAL-03, D-04): every contract read in src/ goes through readContract, which takes the
// read's result type from the ABI text (src/infra/abis.ts, `as const`) through abitype, a types-only
// dependency. readContract builds the same Contract as the call sites did and calls
// getFunction(fn).staticCall(...args), which sends the same eth_call as `contract.fn(...args)`
// (ethers runs a view function through staticCall too), so no request changes.
//
// Today it returns what ethers returns and adds no catch: a failed read throws into the caller's own
// catch exactly as before. Plan 28-08 (OD-20, AC-41) adds the run-time check of the answer, its log and
// its alert, using `ctx` and `role`.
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
        const parsed = super.parseError(data);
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
    /** The chain the read goes to. */
    readonly chain: { readonly name: string };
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

/**
 * Read function `fn` of the contract at `address` and return the answer typed from the ABI text.
 * `new Contract(address, abi, runner).getFunction(fn).staticCall(...args)`, with `overrides` appended
 * only when given (an extra argument would change how ethers matches the function).
 */
export async function readContract<const A extends readonly string[], N extends ReadFnName<A>>(
    ctx: ReadContext,
    req: ReadRequest<A, N>,
): Promise<ReadResult<A, N>> {
    const method = new Contract(req.address, req.abi, req.runner).getFunction<BaseContractMethod<unknown[], ReadResult<A, N>, ReadResult<A, N>>>(req.fn);
    const args: readonly unknown[] = req.args;
    return req.overrides === undefined ? method.staticCall(...args) : method.staticCall(...args, req.overrides);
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

/**
 * Decode revert data against ABI text `A`: `new Interface(abi).parseError(data)`, returned as its error
 * name and arguments typed from the ABI. null when no error of the ABI (nor Error or Panic) matches the
 * selector; data that matches a selector but cannot be decoded throws, as parseError does.
 */
export function parseRevert<const A extends readonly string[]>(abi: A, data: string): Revert<A> | null;
export function parseRevert(abi: readonly string[], data: string): unknown {
    const parsed = new Interface(abi).parseError(data);
    return parsed === null ? null : { name: parsed.name, args: parsed.args };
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
 * readContract returns a read: `new Interface(abi).decodeFunctionResult(fn, data)`, the value itself
 * for one output and the Result for several (as ethers' staticCall). An answer ethers cannot decode
 * throws, as decodeFunctionResult does. For a read sent by hand (a narrow context's provider.call).
 */
export function decodeResult<const A extends readonly string[], N extends ReadFnName<A>>(ctx: ReadContext, req: DecodeRequest<A, N>): ReadResult<A, N>;
export function decodeResult(ctx: ReadContext, req: { readonly abi: readonly string[]; readonly fn: string; readonly data: string }): unknown {
    const result = new Interface(req.abi).decodeFunctionResult(req.fn, req.data);
    const answer: unknown = result.length === 1 ? result[0] : result;
    return answer;
}
