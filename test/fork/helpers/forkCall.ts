// test/fork/helpers/forkCall.ts
// Phase 28 plan 28-30: typed contract sends and reads for the fork tests, on the local Hardhat fork only.
//
// An ethers Contract method returns `any`, so every fork test that called one carried unchecked values
// (the fork folder's no-unsafe-* lint). These helpers encode the call with the ABI, send or read it, and
// return a checked value: a mined receipt, or a bigint / address / boolean whose type is checked before it
// is returned. A value of another type throws, naming the call.

import * as fs from 'fs';
import { ethers } from 'ethers';
import { must } from '../../helpers/must.ts';

/** A compiled Hardhat artifact: its ABI and creation bytecode. */
export interface Artifact {
    abi: ethers.InterfaceAbi;
    bytecode: string;
}

/** Read a compiled Hardhat artifact; a missing file or a file without abi and bytecode throws, naming the path. */
export function loadArtifact(file: string): Artifact {
    if (!fs.existsSync(file)) throw new Error(`compiled artifact missing: ${file} (test/fork/setup.ts compiles before the run)`);
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf-8'));
    if (typeof parsed !== 'object' || parsed === null) throw new Error(`artifact ${file} is not a JSON object`);
    const abi: unknown = Reflect.get(parsed, 'abi');
    const bytecode: unknown = Reflect.get(parsed, 'bytecode');
    if (!Array.isArray(abi) || typeof bytecode !== 'string' || !bytecode.startsWith('0x') || bytecode.length <= 2) {
        throw new Error(`artifact ${file} has no abi array or no creation bytecode`);
    }
    // The ABI as the JSON text ethers parses (InterfaceAbi takes a JSON string), so no unchecked value is passed on.
    return { abi: ethers.Interface.from(JSON.stringify(abi)).fragments, bytecode };
}

/** Deploy `artifact` from `signer` with the constructor arguments; returns the deployed address. */
export async function deployArtifact(signer: ethers.Signer, artifact: Artifact, args: readonly unknown[]): Promise<string> {
    const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, signer);
    const contract = await factory.deploy(...args);
    await contract.waitForDeployment();
    return contract.getAddress();
}

/** Send `fn(args)` to `to` from `signer` (with `value` wei) and return the mined receipt; a revert throws. */
export async function sendCall(
    signer: ethers.Signer,
    to: string,
    abi: readonly string[],
    fn: string,
    args: readonly unknown[],
    value = 0n,
): Promise<ethers.TransactionReceipt> {
    const data = new ethers.Interface(abi).encodeFunctionData(fn, args);
    const tx = await signer.sendTransaction({ to, data, value });
    const receipt = must(await tx.wait(), `the receipt of ${fn} on ${to}`);
    if (receipt.status !== 1) throw new Error(`${fn} on ${to} reverted (status ${String(receipt.status)})`);
    return receipt;
}

/** Call `fn(args)` on `to` read-only (eth_call) and return every decoded output, unchecked. */
export async function readCall(runner: ethers.Provider, to: string, abi: readonly string[], fn: string, args: readonly unknown[] = []): Promise<unknown[]> {
    const iface = new ethers.Interface(abi);
    const raw = await runner.call({ to, data: iface.encodeFunctionData(fn, args) });
    const out: unknown[] = iface.decodeFunctionResult(fn, raw).toArray();
    return out;
}

/** Output `index` of a read-only call, which must be a bigint (a uint or int output). */
export async function readBigint(
    runner: ethers.Provider,
    to: string,
    abi: readonly string[],
    fn: string,
    args: readonly unknown[] = [],
    index = 0,
): Promise<bigint> {
    const v = (await readCall(runner, to, abi, fn, args))[index];
    if (typeof v !== 'bigint') throw new Error(`${fn} on ${to}: output ${String(index)} is not a bigint (${typeof v})`);
    return v;
}

/** Output `index` of a read-only call, which must be an address. */
export async function readAddress(
    runner: ethers.Provider,
    to: string,
    abi: readonly string[],
    fn: string,
    args: readonly unknown[] = [],
    index = 0,
): Promise<string> {
    const v = (await readCall(runner, to, abi, fn, args))[index];
    if (typeof v !== 'string' || !ethers.isAddress(v)) throw new Error(`${fn} on ${to}: output ${String(index)} is not an address`);
    return v;
}

/**
 * Wait until `check` returns a value other than undefined or null, polling every `stepMs`; throws when
 * `timeoutMs` passes first, naming `what` was awaited.
 */
export async function waitFor<T>(what: string, check: () => T | null | undefined | Promise<T | null | undefined>, timeoutMs: number, stepMs = 250): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const v = await check();
        if (v !== undefined && v !== null) return v;
        if (Date.now() >= deadline) throw new Error(`waitFor: ${what} did not happen within ${String(timeoutMs)} ms`);
        await new Promise((r) => setTimeout(r, stepMs));
    }
}
