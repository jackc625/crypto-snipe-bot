// test/realpath/modules/buy/snipeInLock.test.ts
// Phase 28 plan 28-52 (TEST-10): a snipe between its gates and its settled outcome (src/execution/submitBuy.ts,
// buyState.ts, snipeOutcome.ts): what changed while it waited for the wallet lock is checked again inside it, and a signed
// buy that fails keeps the lock while it can still land.
//
// Each case runs the real listener and handler on a real launch. A snipe that waits is behind an operation holding the
// graph's own wallet lock. The Stop, the pause and a shutdown inside the lock are triage/AUD-BUY-011 and AUD-BUY-045.
//
// Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../../harness/capture.ts';
import { labelAddress, type Submitted } from '../../harness/chain.ts';
import { createScenario, stepFor, stepUntil, stepUntilTrue, type Scenario } from '../../harness/world.ts';
import { listen, opEntries, opLogged } from '../../triage/fixtures/AUD-EXIT-002-position.ts';
import { graphWithNonceLock } from '../../triage/fixtures/AUD-TX-002-lock.ts';
import { secondV2Launch } from '../../triage/fixtures/AUD-TX-002-two-tokens.ts';
import { TAKEOVER_WINDOW_MS, dispatchExit, driveWallet, heldT, senderOf, uBuySends } from '../../triage/fixtures/AUD-TX-036-takeover.ts';
import { must } from '../../../helpers/must.ts';
import { alertsSince, allowanceInPlace, oneOp } from '../exit/exitWorld.ts';
import { tradeLines } from './buyWorld.ts';

const TIMEOUT_MS = 120_000;

/** A snipe of the scenario's launch, past its gates and waiting for the wallet lock; `free` lets it in. */
async function waitingSnipe(overrides: Record<string, string> = {}): Promise<{ sc: Scenario<'v2'>; free: () => Promise<void>; fromLog: number }> {
    const sc = await createScenario({ chain: 'eth', dexType: 'v2', overrides });
    await listen(sc);
    const withNonceLock = await graphWithNonceLock();
    let open!: () => void;
    const busy = withNonceLock(sc.chain, sc.wallet.address, () => new Promise<void>((resolve) => (open = resolve)), { op: 'exit.sell' });
    await sc.fireNewPair();
    await stepUntilTrue(() => floorTaken(sc), { what: 'the snipe reaching the wallet lock', maxSteps: 5_000 });
    await stepFor(2_000, 50);
    expect(sc.node.submitted).toEqual([]);
    return {
        sc,
        fromLog: recordedLogs().length,
        free: async () => {
            open();
            await stepUntil(busy);
        },
    };
}

/** The snipe took its price floor: its last read before the lock. */
function floorTaken(sc: Scenario<'v2'>): boolean {
    return sc.node.callLog.some((c) => c.to === sc.dex.routerAddress.toLowerCase() && c.selector === '0xd06ca61f');
}

/** A buy row another path of the bot wrote meanwhile. */
function writeBuyRow(sc: Scenario, token: string): void {
    sc.graph.db
        .prepare(
            "INSERT INTO trades (token, chain, action, tx_hash, timestamp, amount_in, status, pool_type, dex_name) VALUES (?, 'eth', 'buy', '0x01', ?, '10000000000000000', 'pending', 'v2', 'uniswap-v2')",
        )
        .run(token.toLowerCase(), Math.floor(Date.now() / 1000));
}

function intents(sc: Scenario): number {
    return (sc.graph.db.prepare('SELECT COUNT(*) AS n FROM buy_intents').get() as { n: number }).n;
}

describe('a snipe checked again once it has the wallet lock (submitBuyTx)', () => {
    it('its token got a trades row while it waited: skipped, nothing signed', { timeout: TIMEOUT_MS }, async () => {
        const { sc, free, fromLog } = await waitingSnipe();
        writeBuyRow(sc, sc.token);
        await free();
        await stepUntilTrue(() => opLogged('buy.skip.sniped', fromLog), { what: 'the snipe being skipped' });
        expect(oneOp('buy.skip.sniped', fromLog)).toMatchObject({ signedBefore: false });
        expect(sc.node.submitted).toEqual([]);
        expect(intents(sc)).toBe(0);
        expect(tradeLines(sc)).toHaveLength(1);
        expect(sc.graph.bot.buyClaims.size).toBe(0);
    });

    it('another buy took the last open-position slot while it waited: skipped by the risk re-check, nothing signed', { timeout: TIMEOUT_MS }, async () => {
        const { sc, free, fromLog } = await waitingSnipe({ MAX_OPEN_POSITIONS: '1' });
        writeBuyRow(sc, labelAddress('28-52.other-token'));
        await free();
        await stepUntilTrue(() => opLogged('buy.skip.risk', fromLog), { what: 'the snipe being skipped' });
        expect(String(oneOp('buy.skip.risk', fromLog).reason)).toMatch(/^the risk re-check inside the wallet lock refused the buy \(max_positions: /);
        expect(sc.node.submitted).toEqual([]);
        expect(intents(sc)).toBe(0);
        expect(tradeLines(sc)).toEqual([]);
        expect(sc.graph.bot.buyClaims.size).toBe(0);
    });

    it('the head read before its intent row fails: a clean failure with 0 attempts, no intent and no trades row', { timeout: TIMEOUT_MS }, async () => {
        const { sc, free, fromLog } = await waitingSnipe();
        const fromAlert = recordedAlerts().length;
        const fault = sc.node.failNext('eth_blockNumber');
        await free();
        await stepUntilTrue(() => opLogged('buy.snipe.fail-clean', fromLog), { what: 'the snipe failing' });
        expect(fault.fired).toBe(1);
        expect(oneOp('buy.snipe.fail-clean', fromLog)).toMatchObject({ attempts: 0 });
        expect(alertsSince(fromAlert).filter((m) => m.startsWith('*TX failed*'))).toHaveLength(1);
        expect(intents(sc)).toBe(0);
        expect(sc.node.submitted).toEqual([]);
        expect(tradeLines(sc)).toEqual([]);
    });
});

describe('a signed buy that throws while its swap deadline is ahead (holdWhileBuyCanLand)', () => {
    it('keeps the wallet lock until the deadline passed with the nonce unused, then fails clean', { timeout: TIMEOUT_MS }, async () => {
        const sc = await createScenario({ chain: 'base', dexType: 'v2' });
        const { nonceLockHolderOp } = await import('../../../../src/infra/concurrency/nonceAuthority.ts');
        await listen(sc);
        sc.node.failNext('eth_sendRawTransaction', { times: 1 });
        const signedAt = Date.now();
        await sc.fireNewPair();
        await stepUntilTrue(() => opLogged('buy.outcome.holding-lock'), { what: 'the buy holding the lock', maxSteps: 10_000 });
        const until = Number(oneOp('buy.outcome.holding-lock', 0).validUntilTs) * 1000;
        expect(until).toBeGreaterThan(signedAt + 50_000);
        expect(oneOp('buy.outcome.holding-lock', 0).validUntilBlock).toBeNull();
        while (Date.now() < until - 2_000) {
            await stepFor(2_000, 100);
            sc.node.mine({ include: [] });
            expect(nonceLockHolderOp(sc.chain, sc.wallet.address)).toBe('buy.snipe');
        }
        for (let i = 0; i < 5; i++) {
            await stepFor(2_000, 100);
            sc.node.mine({ include: [] });
        }
        await stepFor(2_000, 100);
        expect(nonceLockHolderOp(sc.chain, sc.wallet.address)).toBeNull();
        expect(opEntries('buy.snipe.fail-clean')).toMatchObject([{ attempts: 1 }]);
        expect(sc.graph.db.prepare('SELECT state, resolution_reason FROM buy_intents').all()).toEqual([
            { state: 'not-landed', resolution_reason: 'window-passed' },
        ]);
        expect(tradeLines(sc)).toEqual([]);
    });
});

describe('a snipe whose nonce an anti-rug exit takes over with two transactions (takeoverAppendFailed)', () => {
    it('the database refuses both records: each is logged, the operator is alerted once, and the anti-rug exit still sells', { timeout: 300_000 }, async () => {
        const { sc, tradeId } = await heldT('bsc');
        allowanceInPlace(sc);
        const u = secondV2Launch(sc);
        await u.listen();
        // Past SNIPE_COOLDOWN_MS (30 s in test/.env.test).
        await driveWallet(sc, { forMs: 31_000, held: new Set() });
        const from = sc.node.submitted.length;
        await u.fire();
        await stepUntilTrue(() => uBuySends(sc, u, from).length >= 1, { what: 'the bot relaying its snipe of U', maxSteps: 20_000 });
        sc.graph.db.exec(
            `CREATE TRIGGER csb_test_takeover_fault BEFORE UPDATE OF signed_hashes ON buy_intents WHEN NEW.signed_hashes LIKE '%"takeover"%' BEGIN SELECT RAISE(ABORT, 'test: takeover record fault'); END;`,
        );
        const wallet = sc.wallet.address.toLowerCase();
        const router = u.dex.routerAddress.toLowerCase();
        // No relayed transaction of the wallet and no nonce cancel is mined: the taker's private sell misses, its public one lands.
        const holdIf = (s: Submitted): boolean =>
            senderOf(s) === wallet && (s.route === 'bloxroute' || (s.tx.to ?? '').toLowerCase() === router || (s.tx.to ?? '').toLowerCase() === wallet);
        const held = new Set<string>([must(uBuySends(sc, u, from)[0], "U's buy").hash]);
        const fromLog = recordedLogs().length;
        const fromAlert = recordedAlerts().length;
        await driveWallet(sc, { forMs: 8 * 60_000, held, holdIf, until: () => opLogged('bloxroute.cancel.start', fromLog) });
        const rug = await dispatchExit(sc, sc.dex, sc.token, sc.feeTier, tradeId);
        await driveWallet(sc, { forMs: TAKEOVER_WINDOW_MS, held, holdIf, until: () => rug.settled() });
        expect(rug.result()).toBe(true);
        const refused = opEntries('tx.takeover.record-failed', fromLog).filter((e) => e.where === 'buy-intent');
        expect(refused.length).toBeGreaterThanOrEqual(2);
        expect(new Set(refused.map((e) => e.hash)).size).toBe(refused.length);
        expect(refused.every((e) => e.lenderOp === 'buy.snipe')).toBe(true);
        expect(alertsSince(fromAlert).filter((m) => m.startsWith('*[TAKEOVER NOT RECORDED]*'))).toEqual([
            expect.stringContaining(String(must(refused[0], 'the first').hash)),
        ]);
    });
});
