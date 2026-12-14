// test/realpath/triage/AUD-BUY-032.test.ts
// Phase 24 plan 24-11 Task 12 (RED first, 24-FIX-PROTOCOL.md section 3 step 2): AUD-BUY-032 (S4,
// card OD-30, ruling D-14), unused honeypot adapters read a partial API response as safe:
//   - src/utils/safetyProviders/goplus.ts goplusHoneypotCheck returned result.is_honeypot === '1', so
//     an answer with no is_honeypot field read "not a honeypot";
//   - src/utils/safetyProviders/honeypotIs.ts honeypotIsCheck returned isHoneypot === true, so an
//     answer with neither honeypotResult nor isHoneypot read "not a honeypot";
//   - the legacy single-chain src/utils/tokenSafety.ts checkHoneypot (the finding's sibling site, "the
//     same shape") returned data.isHoneypot as is, so an answer with no verdict read as safe.
// The first two sat behind src/utils/tokenSafety.ts checkHoneypotForChain, which no buy path called
// (the on-chain HoneypotChecker round trip is the honeypot gate, plan 18-CR-01b); nothing called the
// legacy one. D-14 removes the unused honeypot adapters.
//
// Real path: the real adapters from the graph's own modules, called for an ETH scenario token,
// with the providers' routes answering a partial body: GoPlus token_security an entry for the token
// with no is_honeypot field (the scenario's own GoPlus route, re-answered), honeypot.is (v2
// IsHoneypot and the legacy v1 TokenInfo) a body with no verdict field (routes this test adds; no buy
// path asks honeypot.is). Measured, per adapter: "absent" when the module does not export it (or the
// module is gone; for honeypot.is, the module file's absence since plan 25-20), else what it answers
// on the partial body ("safe-on-partial" when the answer is falsy, which every caller read as "not a
// honeypot", else "blocked-on-partial").
//
// Fixed by plan 24-11 Task 12 (OD-30, D-14): goplusHoneypotCheck, honeypotIs.ts, checkHoneypotForChain
// and the legacy checkHoneypot are deleted. The claim is a fixedBug call whose correct is the
// knownBug's made stricter (AC-68): it also requires the legacy checkHoneypot to be absent.
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { harnessState, type HttpReply, type HttpRequestInfo } from '../harness/chain.ts';
import { fixedBug } from '../harness/fixedBug.ts';
import { createScenario, routeHttp, stepUntil, type Scenario } from '../harness/world.ts';

type Adapter = (...args: unknown[]) => Promise<unknown>;

describe('AUD-BUY-032: the unused honeypot adapters read a partial API response as safe', () => {
    it('partial-honeypot-response-read-as-safe: the GoPlus and honeypot.is honeypot adapters still exist and answer "not a honeypot" on a body with no verdict', async (ctx) => {
        const sc = (await createScenario({ chain: 'eth', dexType: 'v2' })) as Scenario<'v2'>;
        // GoPlus: the token's entry with no is_honeypot field.
        const goplusRoute = harnessState().httpRoutes.find((r) => r.prefix.startsWith('https://api.gopluslabs.io/api/v1/token_security/'));
        if (!goplusRoute) throw new Error('the scenario has no GoPlus route');
        goplusRoute.handler = (_req: HttpRequestInfo): HttpReply => ({
            data: { code: 1, message: 'OK', result: { [sc.token.toLowerCase()]: { token_name: 'Realpath Launch Token' } } },
        });
        // honeypot.is (v2 IsHoneypot and the legacy v1 TokenInfo): a body with no verdict.
        routeHttp('https://api.honeypot.is/v2/IsHoneypot', () => ({ data: { simulationSuccess: true, token: { address: sc.token } } }));
        routeHttp('https://api.honeypot.is/v1/TokenInfo/', () => ({ data: { token: { address: sc.token } } }));

        const goplus = (await import('../../../src/utils/safetyProviders/goplus.ts')) as unknown as Record<string, unknown>;
        const tokenSafety = (await import('../../../src/utils/tokenSafety.ts')) as unknown as Record<string, unknown>;
        // honeypot.is: D-14 deleted the whole module, so its adapter is measured as the module's absence
        // on disk (every file the TypeScript/Node resolution of the old import would have loaded). A
        // file there again is measured 'module-present', which fails the claim like 'safe-on-partial'
        // would; plan 25-20 replaced the dynamic import of the deleted module with this check (knip:
        // no unresolved import).
        const honeypotIsBase = path.resolve(import.meta.dirname, '../../../src/utils/safetyProviders/honeypotIs');
        // 25-REVIEW WR-90: every extension the old dynamic import could resolve (Vite's default
        // resolve.extensions), as a file or as an index file in a folder of that name.
        const RESOLVE_EXTS = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json'];
        const honeypotIsPresent = RESOLVE_EXTS.some((ext) => fs.existsSync(honeypotIsBase + ext) || fs.existsSync(path.join(honeypotIsBase, `index${ext}`)));
        const verdict = async (fn: unknown, ...args: unknown[]): Promise<string> => {
            if (typeof fn !== 'function') return 'absent';
            return (await stepUntil((fn as Adapter)(...args))) ? 'blocked-on-partial' : 'safe-on-partial';
        };
        const actual = {
            goplusHoneypotAdapter: await verdict(goplus.goplusHoneypotCheck, sc.ctx, sc.token),
            honeypotIsAdapter: honeypotIsPresent ? 'module-present' : 'absent',
            legacyHoneypotCheck: await verdict(tokenSafety.checkHoneypot, sc.token),
        };
        // closes-finding: AUD-BUY-032
        fixedBug(ctx, 'AUD-BUY-032', {
            claim: 'partial-honeypot-response-read-as-safe',
            correct: { goplusHoneypotAdapter: 'absent', honeypotIsAdapter: 'absent', legacyHoneypotCheck: 'absent' },
            actual,
        });
        // Nor does the chain-aware dispatcher that called them remain.
        expect(typeof tokenSafety.checkHoneypotForChain).toBe('undefined');
    });
});
