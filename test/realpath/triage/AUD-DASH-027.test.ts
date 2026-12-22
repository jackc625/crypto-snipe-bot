// test/realpath/triage/AUD-DASH-027.test.ts
// Phase 24 plan 24-28 Task 8: AUD-DASH-027 (24-REVIEW.md IN-51), the Overview's Force Sell can be submitted twice, and
// its error shows at the bottom of the page.
//
// The site (dashboard/src/pages/Overview.tsx): handleForceSell posts /api/controls/force-sell/<id> and the confirm
// dialog stays open with Confirm enabled while the request runs (a force sell has no job budget and can take long),
// so a second press sends a second request; the server's sell lock refuses it and the page shows "Force sell failed:
// sell lock held ..." while the first may succeed. The error is a banner rendered after every panel, off-screen,
// not in the dialog the operator is looking at.
//
// Proof: the page's own handleForceSell, taken from its source with the TypeScript parser and run
// (fixtures/AUD-DASH-016-dashboard-eval.ts; no renderer, the one allowed source check) on a confirmed target, pressed
// twice while the first request is still running (a fetch that answers only when released), counting the requests
// sent; and whether the page hands the force-sell error to the confirm dialog it shows.
//   Correct:  one request for two presses, and the error shown in the dialog.
//   Observed before the fix: two requests, and the error not in the dialog.
// Since the 24-28 fix the handler reads and writes the request state through dashboard/src/lib/forceSellDialog.ts
// (forceSellPressed sends only when none runs; the page's setForceSellState keeps a ref beside the React state, so a
// second press in the same frame sees the first), and the dialog gets error={forceSell.error} (Confirm reads
// "Selling…", disabled, while it runs). The claim runs the page's same handler, with the page's own setForceSellState
// on a ref, pressed twice: a fixedBug.
//
// Nothing here touches data/, .env or the network. Only the harness mocks are in use (harness/setup.ts); nothing here
// mocks anything.

import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { dashboardSource, nodesUnder, variableInit } from './fixtures/AUD-DASH-012-dashboard-source.ts';
import { evalNode } from './fixtures/AUD-DASH-016-dashboard-eval.ts';
import { FORCE_SELL_IDLE, forceSellAnswered, forceSellFailureText, forceSellPressed } from '../../../dashboard/src/lib/forceSellDialog.ts';
import { must } from '../../helpers/must.ts';

/** A fetch whose answers wait until released; it counts the requests. */
function heldFetch(): { fetch: (url: string, init?: unknown) => Promise<unknown>; urls: string[]; release: () => void } {
    const urls: string[] = [];
    const waiting: Array<() => void> = [];
    return {
        urls,
        fetch: (url: string) => {
            urls.push(url);
            return new Promise((resolve) =>
                waiting.push(() => {
                    resolve({ ok: true, status: 200, json: async () => ({ ok: true }) });
                }),
            );
        },
        release: () => {
            for (const r of waiting.splice(0)) r();
        },
    };
}

/** Press Confirm twice while the first force sell runs; the requests sent. */
async function twoPresses(scope: Record<string, unknown> = {}): Promise<string[]> {
    const page = dashboardSource('pages/Overview.tsx');
    const handler = variableInit(page, 'handleForceSell');
    expect(handler, "the page's handleForceSell").not.toBeNull();
    const f = heldFetch();
    const noop = () => undefined;
    const press = evalNode(must(handler, 'handler'), {
        forceSellTarget: { tradeId: 7, token: '0x3333333333333333333333333333333333333333', chain: 'eth' },
        setForceSellError: noop,
        setForceSellTarget: noop,
        fetch: f.fetch,
        ...scope,
    }) as () => Promise<void>;
    const first = press();
    const second = press();
    await Promise.resolve();
    f.release();
    await Promise.all([first, second]);
    return f.urls;
}

/** Whether the page passes the force-sell error to the force-sell ConfirmDialog. */
function errorInDialog(): boolean {
    const page = dashboardSource('pages/Overview.tsx');
    const dialog = nodesUnder(page.file).find(
        (n): n is ts.JsxSelfClosingElement =>
            ts.isJsxSelfClosingElement(n) && n.tagName.getText() === 'ConfirmDialog' && n.attributes.getText().includes('handleForceSell'),
    );
    expect(dialog, 'the force-sell ConfirmDialog').toBeDefined();
    return must(dialog, 'dialog').attributes.properties.some(
        (p) => ts.isJsxAttribute(p) && p.name.getText() === 'error' && (p.initializer?.getText() ?? '').includes('forceSell'),
    );
}

describe('AUD-DASH-027: the Overview Force Sell can be sent twice and its error is off-screen', () => {
    it('force-sell-double-submit: two presses while the first force sell runs send two requests, and the error is not in the dialog', async (ctx) => {
        const page = dashboardSource('pages/Overview.tsx');
        const forceSellRef = { current: FORCE_SELL_IDLE };
        const setForceSellState = evalNode(must(variableInit(page, 'setForceSellState'), "variableInit(page, 'setForceSellState')"), {
            forceSellRef,
            setForceSell: () => undefined,
        });
        const urls = await twoPresses({ forceSellRef, setForceSellState, forceSellPressed, forceSellAnswered, forceSellFailureText });
        // Setup fact: each request is the force sell of the confirmed trade.
        expect(new Set(urls)).toEqual(new Set(['/api/controls/force-sell/7']));

        // closes-finding: AUD-DASH-027
        fixedBug(ctx, 'AUD-DASH-027', {
            claim: 'force-sell-double-submit',
            correct: { requestsForTwoPresses: 1, errorShownInDialog: true },
            actual: { requestsForTwoPresses: urls.length, errorShownInDialog: errorInDialog() },
        });
    });
});
