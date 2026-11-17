// test/realpath/triage/AUD-BUY-032.test.ts
// Phase 24 plan 24-11 Task 12 (RED first, 24-FIX-PROTOCOL.md section 3 step 2): AUD-BUY-032 (S4,
// card OD-30, ruling D-14), unused honeypot adapters read a partial API response as safe:
//   - src/utils/safetyProviders/goplus.ts goplusHoneypotCheck returns result.is_honeypot === '1', so
//     an answer with no is_honeypot field reads "not a honeypot";
//   - src/utils/safetyProviders/honeypotIs.ts honeypotIsCheck returns isHoneypot === true, so an
//     answer with neither honeypotResult nor isHoneypot reads "not a honeypot".
// Both sit behind src/utils/tokenSafety.ts checkHoneypotForChain, which no buy path calls (the
// on-chain HoneypotChecker round trip is the honeypot gate, plan 18-CR-01b). D-14 removes them.
//
// Real path: the real adapters from the graph's own modules, called for an ETH scenario token,
// with the providers' routes answering a partial body: GoPlus token_security an entry for the token
// with no is_honeypot field (the scenario's own GoPlus route, wrapped), honeypot.is a body with no
// verdict field (a route this test adds; the scenario names honeypot.is for ETH but no buy path asks
// it). Measured, per adapter: "absent" when the module does not export it (or the module is gone),
// else what it answers on the partial body ("safe-on-partial" or "blocked-on-partial").
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { harnessState, type HttpReply, type HttpRequestInfo } from '../harness/chain';
import { knownBug } from '../harness/knownBug';
import { createScenario, routeHttp, stepUntil, type Scenario } from '../harness/world';

type Adapter = (ctx: unknown, token: string) => Promise<boolean>;

describe('AUD-BUY-032: the unused honeypot adapters read a partial API response as safe', () => {
    it('partial-honeypot-response-read-as-safe: the GoPlus and honeypot.is honeypot adapters still exist and answer "not a honeypot" on a body with no verdict', async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2' })) as Scenario<'v2'>;
        // GoPlus: the token's entry with no is_honeypot field.
        const goplusRoute = harnessState().httpRoutes.find((r) => r.prefix.startsWith('https://api.gopluslabs.io/api/v1/token_security/'));
        if (!goplusRoute) throw new Error('the scenario has no GoPlus route');
        goplusRoute.handler = (_req: HttpRequestInfo): HttpReply => ({ data: { code: 1, message: 'OK', result: { [sc.token.toLowerCase()]: { token_name: 'Realpath Launch Token' } } } });
        // honeypot.is: a body with neither honeypotResult nor isHoneypot.
        let honeypotIsAsked = 0;
        routeHttp('https://api.honeypot.is/v2/IsHoneypot', () => {
            honeypotIsAsked += 1;
            return { data: { simulationSuccess: true, token: { address: sc.token } } };
        });

        const goplus = (await import('../../../src/utils/safetyProviders/goplus')) as unknown as Record<string, unknown>;
        let honeypotIs: Record<string, unknown> | null;
        try {
            honeypotIs = (await import('../../../src/utils/safetyProviders/honeypotIs')) as unknown as Record<string, unknown>;
        } catch {
            honeypotIs = null;
        }
        const verdict = async (fn: unknown): Promise<string> => {
            if (typeof fn !== 'function') return 'absent';
            return (await stepUntil((fn as Adapter)(sc.ctx, sc.token))) === false ? 'safe-on-partial' : 'blocked-on-partial';
        };
        const actual = { goplusHoneypotAdapter: await verdict(goplus.goplusHoneypotCheck), honeypotIsAdapter: await verdict(honeypotIs?.honeypotIsCheck) };
        knownBug(ctx, 'AUD-BUY-032', {
            claim: 'partial-honeypot-response-read-as-safe',
            correct: { goplusHoneypotAdapter: 'absent', honeypotIsAdapter: 'absent' },
            observed: { goplusHoneypotAdapter: 'safe-on-partial', honeypotIsAdapter: 'safe-on-partial' },
            actual,
            expectedPlain: 'The unused third-party honeypot adapters are gone (the on-chain HoneypotChecker is the honeypot gate), so nothing can read a verdict-less answer as safe.',
            actualPlain: 'Both adapters still exist, and each reads an answer with no honeypot verdict as "not a honeypot".',
        });
        // The honeypot.is adapter really asked its API (the partial body was what it judged).
        expect(honeypotIsAsked).toBeGreaterThan(0);
    });
});
