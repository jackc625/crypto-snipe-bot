// @vitest-environment jsdom
// test/unit/dashboard/pauseBanner.test.ts
// Phase 20 / Plan 20-06 — PauseBanner.tsx (D-PAUSE-UI), rendered.
//
// Plan 28-32 (D-20, AUD-TESTU-022): these were source-text checks; they now render the banner inside the real
// WebSocketProvider with @testing-library/react, against a test HTTP and WebSocket server on 127.0.0.1
// (test/helpers/dashboardServer.ts), and check what the screen shows and what a press does.
//
// Six behavioral contracts:
//   Test 1: paused=false → component returns null
//   Test 2: paused=true → renders BOT PAUSED + pausedBy + reason + Resume button
//   Test 3: pausedAt unix-second formatting (toLocaleString())
//   Test 4: Resume button POSTs /api/controls/resume with credentials: 'include'; the WS push, not the answer,
//           hides the banner
//   Test 5: useWs().pauseState === null → component returns null (initial state)
//   Test 6: card-idiom red-alert classes (bg-surface-light border-loss border-l-4 rounded-lg) — NOT full-bleed
//           (per 20-10 cosmetic restyle)

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WebSocketProvider } from '../../../dashboard/src/hooks/WebSocketContext.tsx';
import { PauseBanner } from '../../../dashboard/src/components/PauseBanner.tsx';
import { pointPageAt, startDashboardServer, type Answer, type DashboardServer } from '../../helpers/dashboardServer.ts';
import { must } from '../../helpers/must.ts';

const PAUSED = { paused: true, pausedAt: 1_767_225_600, pausedBy: 'dashboard', reason: 'operator break' };
const RESUMED = { paused: false, pausedAt: null, pausedBy: null, reason: null };

let server: DashboardServer;
let restorePage: () => void;

beforeEach(async () => {
    server = await startDashboardServer();
    restorePage = pointPageAt(server.url);
});

afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    restorePage();
    await server.close();
});

function renderBanner() {
    return render(createElement(WebSocketProvider, { children: createElement(PauseBanner) }));
}

function served(method: string, path: string): number {
    return server.requests.filter((r) => r.method === method && r.path === path).length;
}

describe('Phase 20 — PauseBanner.tsx', () => {
    it('Test 5: renders nothing while the pause state is unknown (null), then the banner once GET /api/controls/pause says paused', async () => {
        let release: ((a: Answer) => void) | undefined;
        server.answer('GET', '/api/controls/pause', () => new Promise<Answer>((resolve) => (release = resolve)));
        const { container } = renderBanner();
        await waitFor(() => {
            expect(served('GET', '/api/controls/pause')).toBe(1);
        });
        expect(container.innerHTML).toBe('');
        must(release, 'the held GET /api/controls/pause answer')({ status: 200, body: PAUSED });
        expect(await screen.findByText(/BOT PAUSED/)).toBeTruthy();
    });

    it('Test 1: renders nothing when paused is false', async () => {
        server.answer('GET', '/api/controls/pause', { status: 200, body: PAUSED });
        const { container } = renderBanner();
        await screen.findByText(/BOT PAUSED/);
        server.push('pause_state_change', RESUMED);
        await waitFor(() => {
            expect(container.innerHTML).toBe('');
        });
    });

    it('Test 2: shows BOT PAUSED with who paused it, the reason and a Resume button', async () => {
        server.answer('GET', '/api/controls/pause', { status: 200, body: PAUSED });
        renderBanner();
        const heading = await screen.findByRole('heading', { name: /BOT PAUSED/ });
        expect(heading.textContent).toMatch(/ by dashboard$/);
        expect(screen.getByText('operator break')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy();
    });

    it('Test 3: shows pausedAt (unix seconds) as new Date(ts * 1000).toLocaleString()', async () => {
        server.answer('GET', '/api/controls/pause', { status: 200, body: PAUSED });
        renderBanner();
        const heading = await screen.findByRole('heading', { name: /BOT PAUSED/ });
        expect(heading.textContent).toContain(`since ${new Date(PAUSED.pausedAt * 1000).toLocaleString()} by`);
    });

    it('Test 4: Resume POSTs /api/controls/resume with credentials include; the answer leaves the banner up and the WS push hides it', async () => {
        const fetchCalls = vi.spyOn(globalThis, 'fetch');
        server.answer('GET', '/api/controls/pause', { status: 200, body: PAUSED });
        server.answer('POST', '/api/controls/resume', { status: 200, body: { ok: true } });
        const user = userEvent.setup();
        renderBanner();
        await user.click(await screen.findByRole('button', { name: 'Resume' }));
        await waitFor(() => {
            expect(served('POST', '/api/controls/resume')).toBe(1);
        });
        expect(fetchCalls).toHaveBeenCalledWith('/api/controls/resume', expect.objectContaining({ method: 'POST', credentials: 'include' }));
        // The 200 is taken (the button is enabled again) and the banner stays: the component does not clear the
        // pause itself.
        await waitFor(() => {
            expect(screen.getByRole('button', { name: 'Resume' }).hasAttribute('disabled')).toBe(false);
        });
        expect(screen.getByText(/BOT PAUSED/)).toBeTruthy();
        server.push('pause_state_change', RESUMED);
        await waitFor(() => {
            expect(screen.queryByText(/BOT PAUSED/)).toBeNull();
        });
    });

    it('Test 6: a card-idiom red alert (not full-bleed) with a solid accent Resume button and a lucide pause icon', async () => {
        server.answer('GET', '/api/controls/pause', { status: 200, body: PAUSED });
        const { container } = renderBanner();
        await screen.findByText(/BOT PAUSED/);
        const card = must(container.firstElementChild, 'the banner card');
        for (const cls of ['bg-surface-light', 'border-loss', 'border-l-4', 'rounded-lg']) expect(card.classList.contains(cls)).toBe(true);
        expect(card.className).not.toMatch(/-mx-4|sm:-mx-6|lg:-mx-8/);
        const resume = screen.getByRole('button', { name: 'Resume' });
        expect(resume.classList.contains('bg-accent')).toBe(true);
        expect(resume.classList.contains('text-white')).toBe(true);
        expect(card.querySelector('svg.lucide[class*="pause"]')).not.toBeNull();
    });
});
