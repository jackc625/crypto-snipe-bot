// test/realpath/triage/AUD-TX-073.test.ts
// Phase 27 re-review (operator ruling D-58, card OD-93): AUD-TX-073. A public send whose broadcast got no answer and never
// reached a node is never sent again. The settle only signs replacements at least 12.5% higher, so when none fits under the
// ceiling the transaction is in no mempool, nothing is sent, and the wallet lock is held until a restart. The stuck alert
// says the bot "recovers by itself when it mines", which it cannot.
//
// The fix of 1a3158f2 (the settle re-sent the same signed bytes) was undone by the operator's ruling D-62 (2026-12-20):
// Phase 29 fixes it, before any live start. Today the one public send that settles an unanswered broadcast with the lock
// held is the passthrough strategy (AUD-TX-039; the fallback sells and the deliberate buy release the lock instead,
// AUD-TX-070), so the proof is a Base buy through it. It is a knownBug proof of today's behavior (D-43 convention); a fix
// turns it red.
//
// The buy goes through the bot's passthrough strategy inside the graph's real wallet lock (fixtures/AUD-TX-072-sends.ts
// passthroughBuy), with a second op of the wallet queued behind it. The gateway answers the buy's broadcast with a 502 and
// the node never gets it; ethers' own code makes the error. The base fee (3 gwei) puts the buy's fee cap at the ceiling
// (BASE_MAX_GAS_PRICE_GWEI, 5), so no 12.5% higher replacement fits. Only the harness mocks are in use (harness/setup.ts).

import { describe, expect, it } from 'vitest';
import { recordedLogs } from '../harness/capture.ts';
import { knownBug } from '../harness/knownBug.ts';
import { createScenario, stepUntilTrue } from '../harness/world.ts';
import { opLogged } from './fixtures/AUD-EXIT-002-position.ts';
import { probeWalletLock } from './fixtures/AUD-TX-002-lock.ts';
import { alertsMatching, answerSends, blocksUntil, GWEI, passthroughBuy, type SendFate } from './fixtures/AUD-TX-072-sends.ts';
import { must } from '../../helpers/must.ts';

const NEVER_ARRIVED: SendFate = { taken: false, lost: '502' };

describe('AUD-TX-073: a send whose broadcast got no answer is never sent again', () => {
    it('Base buy: a 502 that never reached the node, no bump fits; nothing is in any pool and the lock stays held', { timeout: 120_000 }, async (ctx) => {
        const sc = await createScenario({ chain: 'base', dexType: 'v2' });
        sc.node.mine({ include: [], baseFeePerGas: 3n * GWEI });
        const sends = answerSends(sc, (_raw, i) => (i === 0 ? NEVER_ARRIVED : 'pass'));
        const fromLog = recordedLogs().length;
        const run = await passthroughBuy(sc);
        await stepUntilTrue(() => opLogged('passthrough.send.unconfirmed', fromLog), { what: 'the buy settling its unanswered send', maxSteps: 20_000 });
        const { hash } = must(sends[0], 'the first send');
        const probe = await probeWalletLock(sc);
        // Past the wait bound (PUBLIC_TX_WAIT_MS, 60 s): the settle tries a replacement, none fits, and the wallet is marked stuck.
        await blocksUntil(sc, () => false, 150_000, 3n);
        expect(opLogged('tx.stuck.ceiling', fromLog)).toBe(true);
        const stuck = alertsMatching(/WALLET STUCK/);
        knownBug(ctx, 'AUD-TX-073', {
            claim: 'unanswered-send-never-sent-again',
            correct: { sentAgain: true, inPool: true, lockHeld: true, alertPromisesRecovery: false },
            observed: { sentAgain: false, inPool: false, lockHeld: true, alertPromisesRecovery: true },
            actual: {
                sentAgain: sends.length > 1,
                inPool: sc.node.statusOf(hash) !== undefined,
                lockHeld: !probe.started() && !run.done(),
                alertPromisesRecovery: stuck.length > 0 && stuck.every((m) => m.includes('recovers by itself')),
            },
            expectedPlain:
                'While the nonce is pending, the settle sends the same signed buy again until it lands or a replacement takes its place, and the stuck alert says so',
            actualPlain:
                'The settle only signs replacements 12.5% higher; none fits under the ceiling, so the buy is in no pool, nothing is sent, the lock stays held, and the alert says the bot recovers by itself',
        });
    });
});
