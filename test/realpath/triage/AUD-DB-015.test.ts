// test/realpath/triage/AUD-DB-015.test.ts
// Phase 24 plan 24-03 Task 1 (R3, AC-16; decides D-08 / card OD-59): AUD-DB-015, two bots with
// different wallets can share one database, and the second bot's start marks the first bot's
// open positions failed.
//
// The sites (re-read at HEAD): nothing records a wallet on a trade (src/utils/dbSchema.ts trades
// columns; src/utils/db.ts insertTrade has no wallet field) and DB_PATH alone picks the file. At
// start, src/bot.ts resumeMultiChainMonitoring reads every resumable buy row regardless of who
// bought it (db.ts getResumeExitMonitorTrades), asks balanceOf(<this bot's wallet>) and, on 0, runs
// updateTradeStatus('failed', token, chain), whose SQL updates every 'pending' row of that token
// on that chain (db.ts updateTradeStatus). The process lock (22-13) is keyed by wallet, so it does
// not see a bot on another wallet.
//
// Proof on the real path, two OS processes on one temp-file database and one chain:
//   - wallet A, the bot under test in this process (the rails sentinel key), snipes a real ETH V2
//     launch through the real listener; its bundle lands and the position is armed (a 'pending' buy
//     row written by the real insertTrade, an exit monitor, anti-rug);
//   - wallet B (a second fixed test key, passed to the child as a function parameter, never env:
//     the rails pin PRIVATE_KEY to the sentinel in every child) starts as a second bot on the same
//     DB_PATH and the same chain (served on real loopback ports) and runs the real
//     resumeMultiChainMonitoring (fixtures/AUD-DB-015-resumeChild.ts). The node answers
//     balanceOf(<wallet B>) with 0, as the chain would: wallet B holds none of wallet A's token.
// The child's wallet is read from its own `WALLET <address>` line (from the context the resume ran
// with), never assumed. Its rail ledger shows loopback only.
//
// Correct: wallet B refuses a database owned by another wallet, or leaves wallet A's row alone;
// either way wallet A's position is still 'pending' (open) afterwards. Today: the row is 'failed',
// so wallet A's bot drops the position from monitoring at its own next restart (the resume reads
// only 'pending' buys and exit_failed_held rows).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Interface, Wallet, ethers, getAddress } from 'ethers';
import { harnessState } from '../harness/chain';
import { knownBug } from '../harness/knownBug';
import { runRailedChildToEnd, serveLoopback, type ChildRun } from '../harness/loopback';
import { createScenario, createTempDbFile } from '../harness/world';
import { buyAndMine, buyRow, listen, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position';

const CHILD_TIMEOUT_MS = 110_000;
const TEST_TIMEOUT_MS = 120_000;
const TS_NODE = ['-r', 'ts-node/register/transpile-only'];
const LEDGER_ROOT = path.join(os.tmpdir(), 'crypto-snipe-bot-rail-ledger');
const ERC20 = new Interface(['function balanceOf(address) view returns (uint256)']);
const BALANCE_OF = ERC20.getFunction('balanceOf')!.selector;

/** A second fixed test key (never a real wallet). */
const WALLET_B = new Wallet(ethers.id('realpath.AUD-DB-015.wallet-b'));

let caseCounter = 0;
function newCaseId(label: string): string {
    caseCounter += 1;
    const id = `case-realpath-aud-db-015-${label}-${process.pid}-${caseCounter}-${Math.random().toString(36).slice(2, 10)}`;
    harnessState().disposers.push(async () => fs.rmSync(path.join(LEDGER_ROOT, id), { recursive: true, force: true }));
    return id;
}

interface LedgerEntry {
    kind: string;
    target?: { class?: string } | string | null;
}

/** The child ran railed, reached the network only on loopback, and was denied nothing. */
function expectLoopbackOnly(runId: string): void {
    const dir = path.join(LEDGER_ROOT, runId);
    const entries: LedgerEntry[] = [];
    for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith('.jsonl')) continue;
        for (const line of fs.readFileSync(path.join(dir, name), 'utf8').split('\n')) if (line.trim() !== '') entries.push(JSON.parse(line) as LedgerEntry);
    }
    expect(entries.some((e) => e.kind === 'worker-start'), 'the child ran with the rails').toBe(true);
    const allowed = entries.filter((e) => e.kind === 'net-allow');
    expect(allowed.length, 'the child used the loopback chain').toBeGreaterThan(0);
    expect(allowed.filter((e) => typeof e.target !== 'object' || e.target === null || e.target.class !== 'loopback')).toEqual([]);
    expect(entries.filter((e) => /deny|blocked|tripwire/.test(e.kind))).toEqual([]);
}

function describeRun(r: ChildRun): string {
    return `status ${r.status} signal ${r.signal}\nstdout (tail):\n${r.stdout.slice(-3000)}\nstderr (tail):\n${r.stderr.slice(-3000)}`;
}

function lineValue(r: ChildRun, marker: string): string | undefined {
    return r.stdout.split(/\r?\n/).find((l) => l.startsWith(`${marker} `))?.slice(marker.length + 1);
}

describe('AUD-DB-015: two wallets share one database', () => {
    it(
        'other-wallet-positions-marked-failed: a second bot on another wallet resumes on the same database and marks the first wallet\'s open position failed',
        async (ctx) => {
            const file = createTempDbFile();
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file } });
            await listen(sc);
            await buyAndMine(sc);
            await waitAntiRugArmed(sc);
            const before = buyRow(sc);
            expect(before?.status).toBe('pending');
            // Two different wallets: the bot in this process and the child's key.
            expect(getAddress(WALLET_B.address)).not.toBe(getAddress(sc.wallet.address));

            const lb = await serveLoopback(sc.node);
            const fromCall = sc.node.callLog.length;
            const ledgerRunId = newCaseId('resume');
            const run = await runRailedChildToEnd('node', [...TS_NODE, 'test/realpath/triage/fixtures/AUD-DB-015-resumeChild.ts', WALLET_B.privateKey], {
                envOverrides: { DB_PATH: file, ETH_RPC_URL: lb.httpUrl, ETH_WS_URL: '' },
                timeoutMs: CHILD_TIMEOUT_MS,
                ledgerRunId,
            });
            expect(run.status, describeRun(run)).toBe(0);
            expect(lineValue(run, 'CHILD_ERROR'), describeRun(run)).toBeUndefined();
            // The child really ran as wallet B: the key's own address, and the context the resume
            // ran with (when it got that far).
            expect(lineValue(run, 'KEY_WALLET'), describeRun(run)).toBe(WALLET_B.address);
            const ctxWallet = lineValue(run, 'WALLET');
            if (ctxWallet !== undefined) expect(ctxWallet).toBe(WALLET_B.address);
            const refused = lineValue(run, 'RESUME_REFUSED');
            if (refused === undefined) {
                // Reachability: the child's resume asked the shared chain for wallet B's balance of
                // wallet A's token, over the loopback port.
                const asked = sc.node.callLog
                    .slice(fromCall)
                    .filter((c) => c.url === lb.httpUrl && c.method === 'eth_call' && c.selector === BALANCE_OF && c.to === sc.token.toLowerCase())
                    .map((c) => getAddress(ERC20.decodeFunctionData('balanceOf', c.data!)[0] as string));
                expect(asked.length, describeRun(run)).toBeGreaterThanOrEqual(1);
                expect(new Set(asked)).toEqual(new Set([WALLET_B.address]));
                expect(lineValue(run, 'RESUME_SETTLED'), describeRun(run)).toBeDefined();
            }
            expectLoopbackOnly(ledgerRunId);
            const after = buyRow(sc);

            knownBug(ctx, 'AUD-DB-015', {
                claim: 'other-wallet-positions-marked-failed',
                correct: { walletAPositionStillOpen: true },
                observed: { walletAPositionStillOpen: false },
                actual: { walletAPositionStillOpen: after?.status === 'pending' },
                expectedPlain: 'A second bot started on another wallet either refuses the database the first wallet owns or leaves the first wallet\'s open positions untouched, so they stay open and monitored.',
                actualPlain: 'The second bot on wallet B resumed on the same database, read a zero balance of wallet A\'s token for its own wallet and marked wallet A\'s open buy row failed; wallet A\'s next restart would no longer monitor that position.',
            });
            // Bug detail, after the marker: the whole row of wallet A, by id, is now 'failed'.
            expect(after).toEqual({ ...before!, status: 'failed' });
            expect(refused).toBeUndefined();
        },
        TEST_TIMEOUT_MS,
    );
});
