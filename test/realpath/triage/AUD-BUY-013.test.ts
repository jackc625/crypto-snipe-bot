// test/realpath/triage/AUD-BUY-013.test.ts
// Phase 24 plan 24-11 Task 12 (RED first, 24-FIX-PROTOCOL.md section 3 step 2): AUD-BUY-013 (S2,
// card OD-30, ruling D-14), two token-screening gates that can never fire:
//   - the anti-bot selector scan (src/utils/tokenSafety.ts isBlacklistedTokenForChain) tests
//     bytecode.includes("0xdd62ed3e") and two more "0x"-prefixed selectors; a bytecode string has
//     one "0x", at its start, so the test is false for every real token (true only on an RPC error),
//     and 0xdd62ed3e is allowance(address,address), which every ERC-20 has, so stripping the prefix
//     would block every token. The New Token alert still prints its result, "Blacklist Function: No";
//   - the blocklist (src/utils/blocklist.ts BLOCKLIST) is two empty Sets nothing in src adds to, read
//     by both snipe handlers and isKnownBadTokenForChain: a check that always passes, silently.
// D-14 removes both gates: the alerts and logs say "not checked" where they were.
//
// Real path: an ordinary ETH V2 launch through the real listener and the real safety bank. The
// scenario token's runtime code holds the PUSH4 operand of allowance(address,address), 0xdd62ed3e,
// one of the scan's own listed selectors (asserted from the node), so a working scan would see it.
// Measured, each claim in its own test:
//   antibot-scan-never-fires: whether the graph's tokenSafety module still exports the scan, and
//     the New Token alert's anti-bot line;
//   blocklist-always-empty: which src modules import src/utils/blocklist.ts (the TypeScript program
//     of src/, test/helpers/sourceGraph.ts), and the New Token alert's blocklist line.
// The bank passes either way (no working gate refuses this token), so each test lands and arms the
// buy before its claim, and nothing is left running at teardown.
//
// Fixed by plan 24-11 Task 12 (OD-30, D-14): isBlacklistedTokenForChain (and its legacy twin) and
// src/utils/blocklist.ts are deleted with every read of BLOCKLIST; the New Token alerts (V2 and V3)
// print "Antibot: not checked" and "Blocklist: not checked" where the gates' results were, and the
// skip lines carry antibot: 'not checked', blocklist: 'not checked'. Both claims are fixedBug calls
// (correct unchanged).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { recordedAlerts, recordedLogs } from '../harness/capture.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, stepFor, stepUntilTrue, type Scenario } from '../harness/world.ts';
import { loadRepoModules } from '../../helpers/sourceGraph.ts';
import { must } from '../../helpers/must.ts';

/** The New Token alert's lines (V2), or [] when none was sent. */
function newTokenAlertLines(): string[] {
    const alert = recordedAlerts().find((a) => a.via === 'ctx' && typeof a.message === 'string' && a.message.startsWith('*New Token Detected!*'));
    return alert ? alert.message.split('\n') : [];
}

async function launchAndBuy(sc: Scenario<'v2'>): Promise<void> {
    const { node, dex, graph } = sc;
    await graph.bot.startDexListener(sc.ctx, dex);
    await stepUntilTrue(
        () =>
            node.subscriptions.some(
                (s) => s.kind === 'logs' && String((s.filter as { address?: string }).address).toLowerCase() === dex.factoryAddress.toLowerCase(),
            ),
        { what: 'the factory subscription' },
    );
    await sc.fireNewPair();
    await stepUntilTrue(() => node.submitted.length === 1, { what: 'the bot sending its buy', maxSteps: 20_000 });
    await stepFor(12_000);
    node.mine({ include: [must(node.submitted[0], 'node.submitted[0]').hash] });
    await stepUntilTrue(() => graph.db.prepare('SELECT 1 FROM trades').get() !== undefined, { what: 'the trades row', maxSteps: 20_000 });
    const cursor = (): number | undefined =>
        (graph.db.prepare('SELECT last_seen_block AS b FROM chain_state WHERE chain = ?').get(sc.chain) as { b: number } | undefined)?.b;
    await stepUntilTrue(
        () =>
            recordedLogs().some((l) => l.obj?.op === 'exit.monitor.started') &&
            node.subscriptions.some((s) => s.kind === 'logs' && JSON.stringify(s.filter).toLowerCase().includes(sc.pair.toLowerCase())) &&
            cursor() === node.head,
        { what: 'the position being armed', maxSteps: 20_000 },
    );
}

describe('AUD-BUY-013: the anti-bot selector scan and the blocklist can never fire', () => {
    it('antibot-scan-never-fires: on ETH, a token whose bytecode holds a listed anti-bot selector passes the scan and the alert reports "Blacklist Function: No"', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        // The token's runtime code holds PUSH4 0xdd62ed3e (allowance), one of the scan's listed selectors.
        const code = (await sc.node.handle({ jsonrpc: '2.0', id: 1, method: 'eth_getCode', params: [sc.token, 'latest'] })) as { result: string };
        expect(code.result.toLowerCase()).toContain('63dd62ed3e');
        await launchAndBuy(sc);
        const tokenSafety = (await import('../../../src/safety/tokenSafety.ts')) as unknown as Record<string, unknown>;
        const antibotLine = newTokenAlertLines().find((l) => /^(Blacklist Function|Antibot):/.test(l)) ?? null;
        // closes-finding: AUD-BUY-013
        fixedBug(ctx, 'AUD-BUY-013', {
            claim: 'antibot-scan-never-fires',
            correct: { scanExported: false, antibotLine: 'Antibot: `not checked`' },
            actual: { scanExported: typeof tokenSafety.isBlacklistedTokenForChain === 'function', antibotLine },
        });
        // No "Blacklist Function" line is printed any more.
        expect(newTokenAlertLines().some((l) => l.startsWith('Blacklist Function:'))).toBe(false);
    });

    it('blocklist-always-empty: the always-empty blocklist is still imported by the buy path and passes every token with no line in the alert', async (ctx) => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        await launchAndBuy(sc);
        const importers = [...loadRepoModules(['src']).values()]
            .filter((m) => m.imports.includes('src/utils/blocklist.ts'))
            .map((m) => m.file)
            .sort();
        const blocklistLine = newTokenAlertLines().find((l) => /^Blocklist:/.test(l)) ?? null;
        // closes-finding: AUD-BUY-013
        fixedBug(ctx, 'AUD-BUY-013', {
            claim: 'blocklist-always-empty',
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- fixedBug proof text: an edit here changes the recorded proof hash (PROTOCOL.md section 10)
            correct: { blocklistImportedBy: [] as string[], blocklistLine: 'Blocklist: `not checked`' as string | null },
            actual: { blocklistImportedBy: importers, blocklistLine },
        });
    });
});
