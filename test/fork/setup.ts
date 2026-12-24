import { spawn, execSync, ChildProcess } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { ethers } from 'ethers';
import { requireRealMainnetGate } from './helpers/realMainnetGate.ts';
import { resolveForkRpcUrl } from './helpers/forkRpcUrl.ts';
import { buildHardhatChildEnv } from './helpers/hardhatChildEnv.ts';
import { redactForkError, redactForkSecret } from './helpers/redactForkUrl.ts';

export { resolveForkRpcUrl } from './helpers/forkRpcUrl.ts';

let hardhatProcess: ChildProcess;

export async function setup() {
    // Plan 25-06 (R10, AC-28): a missing ETH_FORK_RPC_URL fails the run here, with an Error naming
    // the variable, before any Hardhat process (compile or node) is started. `npm run test:fork`
    // (scripts/run-fork-suite.ts) passes that non-zero Vitest exit through.
    const rpcUrl = resolveForkRpcUrl();

    // Compile contracts so contracts/artifacts/ exists for deployment. Plan 25-10 (R11, HH-01): Hardhat
    // lives in the contracts/ package, so both launches run with cwd contracts/ (its config, its
    // node_modules, its artifacts/); the env stays buildHardhatChildEnv.
    // Plan 24-04 (Pitfall 9): a compile failure's text (its captured stdout and stderr included) is
    // redacted before it can reach the operator.
    try {
        execSync('npx hardhat compile --quiet', {
            stdio: 'pipe',
            cwd: path.resolve(import.meta.dirname, '..', '..', 'contracts'),
            env: buildHardhatChildEnv(process.env),
        });
    } catch (err) {
        throw new Error(`Hardhat compile error: ${redactForkError(err, rpcUrl)}`);
    }

    // 25-REVIEW PRE-D2: Hardhat's own CLI under this Node, with no shell and no --fork argument. The
    // archive URL (API key included) stays off the command line, so it is not in the OS process list
    // and a shell metacharacter in it (an & in a query string) cannot break or inject on cmd.exe. The
    // node forks from ETH_FORK_RPC_URL, which buildHardhatChildEnv carries from the shell and
    // contracts/hardhat.config.ts reads (networks.hardhat.forking), the same URL resolveForkRpcUrl
    // returned above.
    const hardhatPkgDir = path.resolve(import.meta.dirname, '..', '..', 'contracts', 'node_modules', 'hardhat');
    const hardhatBin = (JSON.parse(fs.readFileSync(path.join(hardhatPkgDir, 'package.json'), 'utf8')) as { bin: { hardhat: string } }).bin.hardhat;
    hardhatProcess = spawn(process.execPath, [path.join(hardhatPkgDir, hardhatBin), 'node', '--port', '8545'], {
        stdio: 'pipe',
        shell: false,
        windowsHide: true,
        cwd: path.resolve(import.meta.dirname, '..', '..', 'contracts'),
        env: buildHardhatChildEnv(process.env),
    });

    await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
            reject(new Error('Hardhat node startup timeout (30s)'));
        }, 30000);
        hardhatProcess.stdout?.on('data', (data: Buffer) => {
            if (data.toString().includes('Started HTTP')) {
                clearTimeout(timeout);
                resolve();
            }
        });
        hardhatProcess.stderr?.on('data', (data: Buffer) => {
            const msg = data.toString();
            if (msg.includes('Error') || msg.includes('EADDRINUSE')) {
                clearTimeout(timeout);
                reject(new Error(`Hardhat node error: ${redactForkSecret(msg, rpcUrl)}`));
            }
        });
    });

    // EXIT-LIVE-08 global layer (D-GATE-BOTH-LAYERS layer a), as re-documented by plan 25-06
    // (R10, AC-29; AUD-TESTI-024). What this layer checks: the node THIS run spawned, through
    // requireRealMainnetGate (the single source of truth, which throws when tripped). A local
    // `hardhat node --fork` reports chainId 31337 whatever it forks, so for the node spawned here
    // this check passes; it is not what catches a stray node. The stray-node cases are covered as
    // follows:
    //   - a node already listening on 127.0.0.1:8545 makes the spawn above fail with EADDRINUSE,
    //     which rejects this setup, so no test runs; and
    //   - every fork file that talks to the node calls requireRealMainnetGate itself (directly or
    //     through prepareFork, awaited, outside any try-with-catch; most in a before-hook, a few
    //     phase-24 files inside each test), so a node answering chainId 1 without
    //     ALLOW_REAL_MAINNET=1 throws in that file. test/unit/forkHarnessGuards.test.ts checks that
    //     each such file holds one such call, not where it sits (25-REVIEW IN-50; see
    //     helpers/realMainnetGate.ts), and tests the gate against a loopback chainId-1 node.
    const provider = new ethers.JsonRpcProvider('http://127.0.0.1:8545');
    try {
        await requireRealMainnetGate(provider);
    } catch (err) {
        // Mirror the existing fail-fast throw shape (setup.ts rpc-url check above):
        // surface the violation and abort globalSetup so no test runs.
        throw new Error(
            `Fork globalSetup aborted: the fork node reports real-mainnet chainId 1 ` +
                `without ALLOW_REAL_MAINNET=1 — every fork test is blocked to protect the ` +
                `prod wallet. ${(err as Error).message}`,
        );
    } finally {
        provider.destroy();
    }
}

export async function teardown() {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- teardown runs even when setup failed before the spawn, so hardhatProcess can be unset; the fork config closure may not reach src/ (forkShellOnly AC-17), so no guardReads import
    if (!hardhatProcess || hardhatProcess.pid === undefined) return;
    const pid = hardhatProcess.pid;

    if (process.platform === 'win32') {
        // spawn(..., { shell: true }) wraps `hardhat node` in a cmd.exe shell, so
        // hardhatProcess.pid is the shell — a plain hardhatProcess.kill() sends
        // SIGTERM to the shell and leaves the real node child alive, holding port
        // 8545 and polluting the NEXT fork run (EADDRINUSE / stale fork state).
        // `taskkill /T` kills the entire process tree (shell + node child).
        try {
            execSync(`taskkill /F /T /PID ${pid}`, { stdio: 'ignore' });
        } catch {
            // Process already exited / not found — best-effort cleanup.
        }
    } else {
        hardhatProcess.kill('SIGTERM');
    }

    // Wait for the process handle to close (bounded fallback so teardown can't hang).
    await new Promise<void>((resolve) => {
        hardhatProcess.on('close', () => {
            resolve();
        });
        setTimeout(resolve, 2000);
    });
}
