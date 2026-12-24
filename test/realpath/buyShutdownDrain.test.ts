// test/realpath/buyShutdownDrain.test.ts
// Phase 24 plan 24-10 Task 3(c) (D-12, OD-18; AUD-DB-004): the first shutdown signal waits up to
// SIGINT_GRACE_MS for an in-flight buy to write its trades row and arm the position before the
// database closes (registerShutdownDrain 'in-flight-buys').
//
// The bot is a railed child (fixtures/buyKillChild.ts, mode drain): it boots the REAL
// startMultiChainBot on the parent's temp-file database and the parent's eth chain (served on real
// loopback ports, with the relay and Unicrypt forwarded to this process as in
// buyIntentKillPoints.test.ts), then calls the bot's own V2 buy handler. This process mines the
// bundle once the relay accepted it and HOLDS the child's receipt read of it, so the buy is in flight
// after its broadcast and before its trades row. Then the child sends itself the first SIGINT in
// process (process.emit: an external SIGINT to a child on Windows kills it outright, without running
// handlers), and this process releases the held read, so the buy can finish while the shutdown runs.
// Correct: the trades row (pending, the landed hash) and the arming records (exit_state, lp_baseline)
// are written before the database closes, the intent is landed with that trade id, and the process
// exits through its controlled shutdown within SIGINT_GRACE_MS (8000 ms, test/.env.test) of the
// signal. Before plan 24-10 the cleanup closed the database at once, so the buy that landed was
// never recorded (its RED run is in the 24-10 SUMMARY).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { harnessState } from './harness/chain.ts';
import { serveLoopback } from './harness/loopback.ts';
import { createScenario, createTempDbFile, type Scenario } from './harness/world.ts';
import { expectRailedLoopbackOnly, newCaseId } from './triage/fixtures/crashRun.ts';
import { childMarker, realNowMs, serveThirdParty, startBuyChild, untilReal } from './fixtures/buyKillParent.ts';
import { must } from '../helpers/must.ts';

const DEAD = '0x000000000000000000000000000000000000dead';
const CONTRACT_CODE = '0x608060405234801561001057600080fd5b50600436106100365760003560e01c8063';
/** SIGINT_GRACE_MS in test/.env.test (the default 8000). */
const GRACE_MS = 8_000;
const TARGET_BLOCKS = 3;

function deployContracts(sc: Scenario): void {
    sc.node.setCode(sc.checker, CONTRACT_CODE);
    for (const e of [...sc.ctx.chain.antiRug.allowlistV2, ...sc.ctx.chain.antiRug.allowlistV3])
        if (e.address.toLowerCase() !== DEAD) sc.node.setCode(e.address, CONTRACT_CODE);
}

/** A signal file path inside a fresh temp folder, removed after the test. */
function signalFilePath(): string {
    const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'csb-buy-drain-'));
    harnessState().disposers.push(async () => {
        fs.rmSync(dir, { recursive: true, force: true });
    });
    return path.join(dir, 'signal');
}

describe('D-12: the first shutdown signal waits for an in-flight buy to write its row and arm it', () => {
    it('a buy in flight after its broadcast when SIGINT arrives writes its trades row and arming records before the database closes, and the bot exits within SIGINT_GRACE_MS', async () => {
        const file = createTempDbFile();
        const sc = await createScenario({ chain: 'eth', dexType: 'v2', db: { file } });
        deployContracts(sc);
        vi.setSystemTime(realNowMs());
        await sc.fireNewPair();
        const third = await serveThirdParty(sc);
        const lb = await serveLoopback(sc.node);
        const runId = newCaseId('AUD-DB-004', 'drain');
        const signal = signalFilePath();
        const child = startBuyChild(
            [
                'kind=v2',
                'mode=drain',
                `third=${third.url}`,
                `dex=${sc.dex.name}`,
                `token0=${sc.token}`,
                `token1=${sc.weth}`,
                `pair=${sc.pair}`,
                `signal=${signal}`,
            ],
            { DB_PATH: file, ENABLED_CHAINS: 'eth', ETH_RPC_URL: lb.httpUrl, ETH_WS_URL: lb.wsUrl, ETH_HONEYPOT_CHECKER_ADDRESS: sc.checker },
            runId,
            150_000,
        );
        const wallet = sc.wallet.address.toLowerCase();
        const buys = (): Array<{ hash: string }> => sc.node.submitted.filter((s) => (s.tx.from ?? '').toLowerCase() === wallet);
        await untilReal(
            () => childMarker(child, 'BOOTED') !== undefined && childMarker(child, 'CHILD_READY') !== undefined,
            90_000,
            'the child booting and calling the handler',
            child,
        );
        await untilReal(
            () => sc.node.relay.filter((r) => r.method === 'eth_sendBundle').length >= 1 + TARGET_BLOCKS && buys().length === 1,
            90_000,
            'the relay accepting the bundle',
            child,
        );
        const hash = must(buys()[0], 'buys()[0]').hash;
        const hold = sc.node.hold('eth_getTransactionReceipt', { after: () => sc.node.isMined(hash) });
        sc.node.mine({ include: [hash] });
        await untilReal(() => hold.parkedNow === 1, 90_000, "the child reading its landed buy's receipt", child);
        expect(sc.node.succeeded(hash)).toBe(true);
        // The buy is in flight after its broadcast: the signal now, then the held read is answered.
        fs.writeFileSync(signal, 'go');
        await untilReal(() => childMarker(child, 'SIGNAL_EMITTED') !== undefined, 30_000, 'the child sending itself SIGINT', child);
        hold.release();
        const end = await child.ended;
        const out = child.out();
        expectRailedLoopbackOnly(runId);
        const exitLine = childMarker(child, 'EXIT_STATE');
        expect(exitLine, out.slice(-6000)).toBeDefined();
        const exit = JSON.parse(must(exitLine, 'exitLine').slice('EXIT_STATE '.length)) as { code: number; dbOpen: boolean; atMs: number; signalAtMs: number };
        const row = sc.graph.db.prepare("SELECT id, status, tx_hash FROM trades WHERE token = ? AND action = 'buy'").get(sc.token.toLowerCase()) as
            { id: number; status: string; tx_hash: string } | undefined;
        const intent = sc.graph.db.prepare('SELECT state, trade_id FROM buy_intents').get() as { state: string; trade_id: number | null } | undefined;
        const exitState = row ? sc.graph.db.prepare('SELECT trade_id FROM exit_state WHERE trade_id = ?').get(row.id) : undefined;
        const baseline = row ? sc.graph.db.prepare('SELECT trade_id FROM lp_baseline WHERE trade_id = ?').get(row.id) : undefined;
        expect(
            {
                tradeRow: row ? { status: row.status, txHash: row.tx_hash } : null,
                intent: intent ?? null,
                exitStateWritten: exitState !== undefined,
                lpBaselineWritten: baseline !== undefined,
                controlledExit: { code: exit.code, dbOpenAtExit: exit.dbOpen, status: end.status },
                exitedWithinGraceMs: exit.atMs - exit.signalAtMs <= GRACE_MS,
            },
            out.slice(-6000),
        ).toEqual({
            tradeRow: { status: 'pending', txHash: hash },
            intent: { state: 'landed', trade_id: row?.id ?? -1 },
            exitStateWritten: true,
            lpBaselineWritten: true,
            controlledExit: { code: 0, dbOpenAtExit: false, status: 0 },
            exitedWithinGraceMs: true,
        });
        // The drain waited for the buy, named it, and did not reach its deadline.
        expect(out).toContain('"op":"shutdown.drain.in-flight-buys"');
        expect(out).not.toContain('"op":"shutdown.drain.in-flight-buys-left"');
        expect(out).toContain('"op":"shutdown.complete"');
    }, 180_000);
});
