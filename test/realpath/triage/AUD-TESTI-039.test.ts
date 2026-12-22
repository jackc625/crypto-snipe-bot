// test/realpath/triage/AUD-TESTI-039.test.ts
// Phase 24 plan 24-28 slice 1: AUD-TESTI-039 (S4, test hygiene; moved into Phase 24 from Phase 29).
//
// The finding: the 20-09 default-URL case of the pause and resume CLIs (test/integration/pauseCli.test.ts,
// "scripts/<script> no longer hardcodes the 'http://localhost:3000' default", run through the shared helper
// test/integration/fixtures/cliDefaultUrl.ts runDefaultUrlCase) runs each script with DASHBOARD_URL,
// DASHBOARD_HOST and DASHBOARD_PORT empty and expects exit 2 ("could not reach") naming http://127.0.0.1:8080.
// It needs nothing listening on the host's 127.0.0.1:8080 but never checks or reserves that port. On the
// operator's machine Docker Desktop (com.docker.backend.exe) listens there: the script reaches it, its login is
// answered HTTP 400, the script exits 1, and both cases fail, so the unit+integration gate fails on a host where
// port 8080 is taken.
//
// How: this test makes sure something HTTP listens on 127.0.0.1:8080 while the case runs. It binds a stand-in
// there that answers every request HTTP 400 with an empty body (what Docker Desktop answers); when the port is
// already taken, the other program holding it is the condition itself. Then it runs the shared case for both
// scripts.
//   Correct:  the case's verdict does not depend on what listens on 8080: each script exits 2 and names
//             http://127.0.0.1:8080 as the address it dialed.
//   Observed before the 24-28 fix: each script reaches the listener, its login is refused, and it exits 1
//             naming no address.
// Since the fix, the shared case runs each unchanged script through test/integration/fixtures/cliDialProbe.ts:
// the connection its HTTP stack opens is recorded (host:port as asked for) and sent to a loopback port the case
// proved closed, so nothing on 8080 can answer it. The claim below is a fixedBug, and it also pins that the one
// connection each script opened asked for 127.0.0.1:8080 and that this test's own stand-in (when it holds the
// port) was sent nothing.
//
// The listener is test-owned loopback (or the host's own program); the CLIs send only the inert sentinel key
// of test/.env.test. Nothing here touches data/, .env or any network beyond loopback. Only the harness mocks are
// in use (harness/setup.ts); nothing here mocks anything.

import * as http from 'node:http';
import { describe, expect, it } from 'vitest';
import { fixedBug } from '../harness/fixedBug.ts';
import { CLI_TEST_TIMEOUT_MS, runDefaultUrlCase } from '../../integration/fixtures/cliDefaultUrl.ts';

interface Holder {
    /** True when this test's stand-in holds the port; false when another program already did. */
    ownStandIn: boolean;
    /** Requests the stand-in was sent. */
    requests: number;
    close(): Promise<void>;
}

/** Make sure an HTTP listener is on 127.0.0.1:8080 (this test's stand-in, or the program already there). */
async function hold8080(): Promise<Holder> {
    let requests = 0;
    const srv = http.createServer((req, res) => {
        requests += 1;
        req.resume();
        req.on('end', () => {
            res.writeHead(400, { 'content-length': 0, connection: 'close' });
            res.end();
        });
    });
    const bound = await new Promise<boolean>((resolve, reject) => {
        srv.once('error', (e: NodeJS.ErrnoException) => {
            if (e.code === 'EADDRINUSE') resolve(false);
            else reject(e);
        });
        srv.listen(8080, '127.0.0.1', () => {
            resolve(true);
        });
    });
    return {
        ownStandIn: bound,
        get requests() {
            return requests;
        },
        close: () =>
            bound
                ? new Promise<void>((resolve) =>
                      srv.close(() => {
                          resolve();
                      }),
                  )
                : Promise.resolve(),
    };
}

describe('AUD-TESTI-039: the CLI default-URL case depends on what listens on the host port 8080', () => {
    it(
        'default-url-case-depends-on-port-8080: with an HTTP listener on 127.0.0.1:8080, the pause and resume default-URL case still sees each script exit 2 naming http://127.0.0.1:8080',
        async (ctx) => {
            const holder = await hold8080();
            try {
                const pause = await runDefaultUrlCase('pause.ts');
                const resume = await runDefaultUrlCase('resume.ts');
                // closes-finding: AUD-TESTI-039
                fixedBug(ctx, 'AUD-TESTI-039', {
                    claim: 'default-url-case-depends-on-port-8080',
                    correct: { pause: { status: 2, dialed: 'http://127.0.0.1:8080' }, resume: { status: 2, dialed: 'http://127.0.0.1:8080' } },
                    actual: { pause: { status: pause.status, dialed: pause.dialed }, resume: { status: resume.status, dialed: resume.dialed } },
                });
                expect({ pause: pause.sockets, resume: resume.sockets }).toEqual({ pause: ['127.0.0.1:8080'], resume: ['127.0.0.1:8080'] });
                if (holder.ownStandIn) expect(holder.requests).toBe(0);
            } finally {
                await holder.close();
            }
        },
        2 * CLI_TEST_TIMEOUT_MS,
    );
});
