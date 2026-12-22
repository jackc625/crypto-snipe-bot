// test/realpath/modules/submission/cancelTakeoverRecord.test.ts
// Phase 28 plan 28-53 (TEST-10, D-57): a bloXroute send that did not land cancels its nonce; an anti-rug sell takes that
// nonce over and the send's own record of it fails (src/submission/mev/bloxrouteCancel.ts cancelOnSigned). The anti-rug
// sell must go out anyway, with one alert per cancel.
//
// The strategy is called with a handle whose record hook throws SQLite's busy error for a takeover: the bot's own two
// hooks (the buy intent, the exit attempt) contain that error themselves (triage/AUD-EXIT-049.test.ts), so this is the
// strategy's own safety net. The cancel, the lend, the taker (escalatePrivateSell) and the settles are the real ones on
// BSC's simulated relay and node.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { Interface, parseEther } from 'ethers';
import { encodeResult, labelAddress } from '../../harness/chain.ts';
import { recordedAlerts } from '../../harness/capture.ts';
import { createScenario, stepFor, type Scenario } from '../../harness/world.ts';
import { must } from '../../../helpers/must.ts';
import { alertsSince } from '../exit/exitWorld.ts';
import { graphModules, ops, track, underLock, type Run } from './sendRun.ts';

const TIMEOUT_MS = 60_000;
const TARGET = labelAddress('28-53.cancel.target');
const TAKER_TOKEN = labelAddress('28-53.cancel.taker-token');
const ERC20 = new Interface(['function approve(address,uint256)']);
const APPROVE = ERC20.encodeFunctionData('approve', [TARGET, 1n]);
const TAKER_SELL = ERC20.encodeFunctionData('approve', [TARGET, 2n]);
const BUSY = 'database is locked';

/** Step fake time with an empty block every 3 s until `until()` holds. */
async function drive(sc: Scenario, until: () => boolean, what: string, mining = true): Promise<void> {
    const end = Date.now() + 300_000;
    for (let next = Date.now() + 3_000; !until();) {
        if (Date.now() >= end) throw new Error(`drive: ${what} did not happen`);
        await stepFor(250, 50);
        if (Date.now() < next) continue;
        if (mining) sc.node.mine({ include: [] });
        next = Date.now() + 3_000;
    }
}

/** The anti-rug sells signed on the lent nonce, in the order the relay took them. */
const relayed = (sc: Scenario): string[] => sc.node.submitted.filter((s) => s.route === 'bloxroute').map((s) => s.hash);

/** A bloXroute send of `leg` that never lands and whose hook cannot record a takeover, then an anti-rug sell that takes its cancel over. */
async function cancelTakenOver(
    leg: 'buy' | 'sell',
    token: string | undefined,
    takerAttempts: number,
): Promise<{ sc: Scenario; send: Run<unknown>; take: Run<unknown>; alerts: () => string[] }> {
    const sc = await createScenario({ chain: 'bsc', dexType: 'v2' });
    sc.node.setBalance(sc.wallet.address, parseEther('10'));
    sc.node.setRead(TARGET, 'approve(address,uint256)', encodeResult(['bool'], [true]));
    const { tx, lock } = await graphModules();
    const { currentTakeover } = await import('../../../../src/submission/txSettle.ts');
    const { takeoverInput } = await import('../../../../src/exit/sellTx.ts');
    const from = recordedAlerts().length;
    const request = async () => ({ to: TARGET, value: 0n, data: APPROVE, gasLimit: 200_000n });
    const handle = {
        leg,
        ...(token === undefined ? {} : { token }),
        onSigned: (s: { hash: string; nonce: number; takeover?: { by: string } }) => {
            if (s.takeover !== undefined) throw Object.assign(new Error(BUSY), { code: 'SQLITE_BUSY' });
        },
    };
    const send = await underLock<unknown>(
        sc,
        () => tx.sendTxWithRetry(request, sc.ctx, 0, undefined, undefined, undefined, handle),
        leg === 'buy' ? 'buy.snipe' : 'exit.sell',
    );
    await drive(sc, () => ops('bloxroute.cancel.start').length > 0, 'the cancel');
    const take = track<unknown>(
        lock.withNonceLock(
            'bsc',
            sc.wallet.address,
            () => {
                const t = must(currentTakeover('bsc', sc.wallet.address) ?? undefined, 'the lent nonce');
                return tx.escalatePrivateSell(
                    async () => ({ to: TARGET, value: 0n, data: TAKER_SELL, gasLimit: 200_000n }),
                    sc.ctx,
                    takerAttempts,
                    undefined,
                    undefined,
                    undefined,
                    'antirug-sell',
                    takeoverInput(t, TAKER_TOKEN),
                );
            },
            { lane: 'priority', op: 'antirug.sell' },
        ),
    );
    return { sc, send, take, alerts: () => alertsSince(from) };
}

const notRecorded = (alerts: () => string[]): string[] => alerts().filter((m) => m.includes('[TAKEOVER NOT RECORDED]'));

describe('an anti-rug sell takes over a cancelled bloXroute send whose record of it fails', () => {
    it.each([
        ['buy', labelAddress('28-53.cancel.bought-token')],
        ['sell', undefined],
    ] as const)(
        'of a %s: the anti-rug sell is sent and lands on that nonce, the lost record is logged, and one alert names it',
        { timeout: TIMEOUT_MS },
        async (leg, token) => {
            const { sc, send, take, alerts } = await cancelTakenOver(leg, token, 1);
            await drive(sc, () => relayed(sc).length === 2, "the anti-rug sell's relay call", false);
            const hash = must(relayed(sc)[1], 'the anti-rug sell');
            sc.node.mine({ include: [hash] });
            await drive(sc, () => take.done() && send.done(), 'both ending');
            expect(take.value()).toEqual({ landed: true, txHash: hash });
            expect(send.value()).toMatchObject({ code: 'NONCE_LOCK_PREEMPTED' });
            expect(ops('tx.takeover.record-failed')).toMatchObject([{ where: 'bloxroute-cancel', leg, hash, takerOp: 'antirug.sell' }]);
            expect(notRecorded(alerts)).toHaveLength(1);
            expect(notRecorded(alerts)[0]).toContain(`the bloXroute ${leg}${token === undefined ? '' : ` of \`${token}\``} cancelled at nonce`);
            expect(notRecorded(alerts)[0]).toContain(BUSY);
        },
    );

    it(
        'whose second attempt on the lent nonce cannot be recorded either: each failure is logged, the operator is alerted once, and it lands',
        { timeout: TIMEOUT_MS },
        async () => {
            const { sc, take, alerts, send } = await cancelTakenOver('buy', undefined, 2);
            await drive(sc, () => ops('tx.takeover.record-failed').length === 2, "the anti-rug sell's second attempt");
            expect(notRecorded(alerts)).toHaveLength(1);
            const last = must(relayed(sc).at(-1), 'the last anti-rug sell');
            sc.node.mine({ include: [last] });
            await drive(sc, () => take.done() && send.done(), 'both ending');
            expect(take.value()).toMatchObject({ landed: true, txHash: last });
            expect(notRecorded(alerts)).toHaveLength(1);
        },
    );
});
