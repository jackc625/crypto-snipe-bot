// test/realpath/triage/AUD-DB-051.test.ts
// Phase 27 re-review (operator ruling D-60, card OD-95): AUD-DB-051, the sibling AUD-DB-050 left open. A whitespace-only
// TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID counts as set.
//
// The sites: src/infra/notifier.ts (sendTelegramAlert, sendCtxAlert) and src/ops/preflight/checks/crossEnv.ts (rule 3)
// test `!readEnvText(key)`, and '   ' is truthy. D-19: blank means unset. The preflight then reports nothing, and the
// sender posts to an unusable address instead of logging that the alert was skipped.
//
// Proof on the real functions, as AUD-DB-050 does: with each key set to spaces both behave exactly as with the key unset.
// The harness replaces the notifier, so the real one is loaded with importActual; under Vitest it refuses before any
// request, and a send it does not skip shows as its "Telegram alert error" log line. Nothing here touches the network.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordedLogs } from '../harness/capture.ts';
import { createScenario, type Scenario } from '../harness/world.ts';
import { validateCrossEnvRules } from '../../../src/ops/preflight/index.ts';

type NotifierModule = typeof import('../../../src/infra/notifier.ts');

const BASE: Record<string, string> = {
    TELEGRAM_API_ID: '12345',
    TELEGRAM_API_HASH: 'hash-text',
    TELEGRAM_SESSION: 'session-text',
    TELEGRAM_BOT_TOKEN: 'token-text',
    TELEGRAM_CHAT_ID: '-100123',
};

function preflightReasons(): string[] {
    return validateCrossEnvRules()
        .filter((r) => (r.details as { rule?: string } | undefined)?.rule === 'telegram-5-tuple')
        .map((r) => String(r.reason));
}

/** What both senders log for one alert each. */
async function senderLogs(ctx: Scenario['ctx']): Promise<string[]> {
    const notifier = await vi.importActual<NotifierModule>('../../../src/infra/notifier.ts');
    const from = recordedLogs().length;
    await notifier.sendTelegramAlert('AUD-DB-051 probe');
    await notifier.sendCtxAlert(ctx, 'AUD-DB-051 probe');
    return recordedLogs()
        .slice(from)
        .map((l) => String(l.msg));
}

describe('AUD-DB-051: a whitespace-only Telegram token or chat ID is unset (OD-95)', () => {
    const saved = new Map<string, string | undefined>();
    beforeEach(() => {
        for (const [k, v] of Object.entries(BASE)) {
            saved.set(k, process.env[k]);
            process.env[k] = v;
        }
    });
    afterEach(() => {
        for (const [k, v] of saved) {
            if (v === undefined) Reflect.deleteProperty(process.env, k);
            else process.env[k] = v;
        }
    });

    it.each(['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'])('%s set to spaces: the preflight reports it and the sender skips, as unset does', async (key) => {
        // A real chain context for sendCtxAlert (it reads the chain's name and display name).
        const { ctx } = await createScenario({ chain: 'eth', dexType: 'v2' });
        Reflect.deleteProperty(process.env, key);
        const unset = { preflight: preflightReasons(), sender: await senderLogs(ctx) };
        expect(unset.preflight).toEqual([`TELEGRAM_API_ID is set but the 5-tuple is incomplete: missing ${key}`]);
        expect(unset.sender).toEqual(Array(2).fill('Telegram alert skipped: missing chat ID or bot token'));

        process.env[key] = '   ';
        expect({ preflight: preflightReasons(), sender: await senderLogs(ctx) }).toEqual(unset);
    });

    it('both set: the preflight reports nothing and the sender does not skip', async () => {
        const { ctx } = await createScenario({ chain: 'eth', dexType: 'v2' });
        expect(preflightReasons()).toEqual([]);
        expect(await senderLogs(ctx)).not.toContain('Telegram alert skipped: missing chat ID or bot token');
    });
});
