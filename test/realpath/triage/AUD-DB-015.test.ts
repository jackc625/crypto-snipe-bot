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
//
// Fixed by Phase 24 plan 24-06 (OD-59, D-08): schema version 8 adds db_meta(owner_wallet), and the
// boot step src/utils/db.ts claimOrCheckDbOwner(wallet), which startMultiChainBot runs before
// preflight and before the resume, claims an unclaimed database for this bot's wallet and refuses a
// database another wallet owns (DB_REFUSED_OTHER_WALLET, naming both). Both wallets in the claim
// test go through that boot step, as their starts would: wallet A's start claims the database before
// its snipe, and the child (wallet B) runs it before its resume. The claim is a fixedBug call
// (correct unchanged); after it, wallet A's whole row is unchanged, wallet B's refusal names both
// wallets, and B's resume asked the chain nothing. A plain case starts the REAL startMultiChainBot
// in a railed child (fixtures/AUD-DB-015-bootChild.ts) on a database another wallet owns: the boot
// is refused before preflight and before the resume, uses no network, and leaves the position open.

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Interface, Wallet, ethers, getAddress } from 'ethers';
import { harnessState } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { runRailedChildToEnd, serveLoopback, type ChildRun } from '../harness/loopback.ts';
import { createScenario, createTempDbFile } from '../harness/world.ts';
import { buyAndMine, buyRow, listen, waitAntiRugArmed } from './fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

const CHILD_TIMEOUT_MS = 110_000;
const TEST_TIMEOUT_MS = 120_000;
const LEDGER_ROOT = path.join(os.tmpdir(), 'crypto-snipe-bot-rail-ledger');
const ERC20 = new Interface(['function balanceOf(address) view returns (uint256)']);
const BALANCE_OF = must(ERC20.getFunction('balanceOf'), "ERC20.getFunction('balanceOf')").selector;

/** A second fixed test key (never a real wallet). */
const WALLET_B = new Wallet(ethers.id('realpath.AUD-DB-015.wallet-b'));

let caseCounter = 0;
function newCaseId(label: string): string {
    caseCounter += 1;
    const id = `case-realpath-aud-db-015-${label}-${process.pid}-${caseCounter}-${Math.random().toString(36).slice(2, 10)}`;
    harnessState().disposers.push(async () => {
        fs.rmSync(path.join(LEDGER_ROOT, id), { recursive: true, force: true });
    });
    return id;
}

interface LedgerEntry {
    kind: string;
    target?: { class?: string } | string | null;
}

/**
 * The child ran railed, reached the network only on loopback, and was denied nothing. With
 * `used: false` (a child refused before it asked the chain anything) it reached no network at all.
 */
function expectLoopbackOnly(runId: string, used = true): void {
    const dir = path.join(LEDGER_ROOT, runId);
    const entries: LedgerEntry[] = [];
    for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith('.jsonl')) continue;
        for (const line of fs.readFileSync(path.join(dir, name), 'utf8').split('\n')) if (line.trim() !== '') entries.push(JSON.parse(line) as LedgerEntry);
    }
    expect(
        entries.some((e) => e.kind === 'worker-start'),
        'the child ran with the rails',
    ).toBe(true);
    const allowed = entries.filter((e) => e.kind === 'net-allow');
    if (used) expect(allowed.length, 'the child used the loopback chain').toBeGreaterThan(0);
    else expect(allowed, 'the refused child used no network').toEqual([]);
    expect(allowed.filter((e) => typeof e.target !== 'object' || e.target === null || e.target.class !== 'loopback')).toEqual([]);
    expect(entries.filter((e) => /deny|blocked|tripwire/.test(e.kind))).toEqual([]);
}

function describeRun(r: ChildRun): string {
    return `status ${String(r.status)} signal ${String(r.signal)}\nstdout (tail):\n${r.stdout.slice(-3000)}\nstderr (tail):\n${r.stderr.slice(-3000)}`;
}

function lineValue(r: ChildRun, marker: string): string | undefined {
    return r.stdout
        .split(/\r?\n/)
        .find((l) => l.startsWith(`${marker} `))
        ?.slice(marker.length + 1);
}

describe('AUD-DB-015: two wallets share one database', () => {
    it(
        "other-wallet-positions-marked-failed: a second bot on another wallet resumes on the same database and marks the first wallet's open position failed",
        async (ctx) => {
            const file = createTempDbFile();
            const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file } });
            // Wallet A's start: the boot step that claims an unclaimed database for its wallet.
            sc.graph.dbModule.claimOrCheckDbOwner(sc.wallet.address);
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
            const run = await runRailedChildToEnd(process.execPath, ['test/realpath/triage/fixtures/AUD-DB-015-resumeChild.ts', WALLET_B.privateKey], {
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
            const asked = sc.node.callLog
                .slice(fromCall)
                .filter((c) => c.url === lb.httpUrl && c.method === 'eth_call' && c.selector === BALANCE_OF && c.to === sc.token.toLowerCase())
                .map((c) => getAddress(ERC20.decodeFunctionData('balanceOf', must(c.data, 'c.data'))[0] as string));
            if (refused === undefined) {
                // Reachability: the child's resume asked the shared chain for wallet B's balance of
                // wallet A's token, over the loopback port.
                expect(asked.length, describeRun(run)).toBeGreaterThanOrEqual(1);
                expect(new Set(asked)).toEqual(new Set([WALLET_B.address]));
                expect(lineValue(run, 'RESUME_SETTLED'), describeRun(run)).toBeDefined();
            }
            expectLoopbackOnly(ledgerRunId, refused === undefined);
            const after = buyRow(sc);

            // closes-finding: AUD-DB-015
            fixedBug(ctx, 'AUD-DB-015', {
                claim: 'other-wallet-positions-marked-failed',
                correct: { walletAPositionStillOpen: true },
                actual: { walletAPositionStillOpen: after?.status === 'pending' },
            });
            // Old -> new (24-06, D-08): "the whole row of wallet A, by id, is now 'failed'" and "no
            // refusal" -> wallet A's whole row is unchanged; wallet B's boot step refused the database
            // with DB_REFUSED_OTHER_WALLET naming both wallets, before its resume asked the chain
            // anything; the database still names wallet A as its owner.
            expect(after).toEqual(before);
            expect(refused, describeRun(run)).toContain('DB_REFUSED_OTHER_WALLET');
            expect(refused).toContain(sc.wallet.address.toLowerCase());
            expect(refused).toContain(WALLET_B.address.toLowerCase());
            expect(lineValue(run, 'OWNER_CHECK')).toBeUndefined();
            expect(asked).toEqual([]);
            expect(sc.graph.db.prepare('SELECT owner_wallet FROM db_meta WHERE id = 1').get()).toEqual({ owner_wallet: sc.wallet.address.toLowerCase() });
        },
        TEST_TIMEOUT_MS,
    );

    it(
        'the real boot refuses a database another wallet owns, before preflight and the resume, with no network use, and the position stays open',
        async () => {
            const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
            const lb = await serveLoopback(sc.node);
            const file = createTempDbFile();
            const ledgerRunId = newCaseId('boot');
            const run = await runRailedChildToEnd(process.execPath, ['test/realpath/triage/fixtures/AUD-DB-015-bootChild.ts', WALLET_B.address], {
                envOverrides: { DB_PATH: file, ETH_RPC_URL: lb.httpUrl, ETH_WS_URL: lb.wsUrl },
                timeoutMs: CHILD_TIMEOUT_MS,
                ledgerRunId,
            });
            const walletA = sc.wallet.address.toLowerCase();
            const walletB = WALLET_B.address.toLowerCase();
            expect(run.status, describeRun(run)).toBe(0);
            expect(lineValue(run, 'CHILD_ERROR'), describeRun(run)).toBeUndefined();
            // The database belonged to wallet B before the boot; the boot ran as wallet A.
            expect(lineValue(run, 'OWNER_SET')).toBe(`${walletB} true`);
            expect(lineValue(run, 'BOOT_WALLET')).toBe(walletA);
            // The boot was refused, naming both wallets.
            const rejected = lineValue(run, 'BOOT_REJECTED') ?? '';
            expect(rejected.split(' ')[0], describeRun(run)).toBe('DB_REFUSED_OTHER_WALLET');
            expect(rejected).toContain(walletA);
            expect(rejected).toContain(walletB);
            expect(run.stdout).toContain('"op":"db.owner.refused"');
            // Before preflight and before the resume: neither ran, the chain was never asked anything
            // (no network use at all), and the position is still open, the database still B's.
            expect(run.stdout).not.toContain('Preflight passed');
            expect(run.stdout).not.toContain('"op":"exit.monitor.resumed"');
            expect(JSON.parse(lineValue(run, 'ROWS') ?? '[]')).toEqual([
                { id: 1, token: '0x00000000000000000000000000000000000d0015', action: 'buy', status: 'pending' },
            ]);
            expect(lineValue(run, 'OWNER_AFTER')).toBe(walletB);
            const kinds: string[] = [];
            for (const name of fs.readdirSync(path.join(LEDGER_ROOT, ledgerRunId))) {
                if (!name.endsWith('.jsonl')) continue;
                for (const line of fs.readFileSync(path.join(LEDGER_ROOT, ledgerRunId, name), 'utf8').split('\n'))
                    if (line.trim() !== '') kinds.push((JSON.parse(line) as LedgerEntry).kind);
            }
            expect(kinds, 'the child ran with the rails').toContain('worker-start');
            expect(
                kinds.filter((k) => k === 'net-allow' || /deny|blocked|tripwire/.test(k)),
                'no network use at all',
            ).toEqual([]);
        },
        TEST_TIMEOUT_MS,
    );
});
