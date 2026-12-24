// test/integration/fixtures/cliDefaultUrl.ts
//
// The 20-09 default-URL case of the pause and resume CLIs (scripts/pause.ts, scripts/resume.ts), shared by
// test/integration/pauseCli.test.ts and test/realpath/triage/AUD-TESTI-039.test.ts. With DASHBOARD_URL,
// DASHBOARD_HOST and DASHBOARD_PORT all empty, each script must build its target from the server bind's
// defaults (http://127.0.0.1:8080), never the old hardcoded http://localhost:3000.
//
// Each script runs as a railed child (test/rails/spawnRailedChild.ts) and the case reads the address it
// reports from its connection-error message, which names the URL it dialed.
//
// AUD-TESTI-039 (plan 24-28): the case used to run the script against whatever listens on the host's
// 127.0.0.1:8080, so with another program there (Docker Desktop on the operator's machine) the script reached it,
// its login was answered and the script exited 1 instead of 2: the verdict depended on the host. The case now runs
// the unchanged script through test/integration/fixtures/cliDialProbe.ts, which records every connection the
// script's HTTP stack opens (the host and port it asked for) and sends it to a loopback port this case proved
// closed. The case then sees the script's real "could not reach" path whatever listens on 8080, and it also reads
// the address the script dialed from the HTTP stack itself, not only from the script's message.

import * as net from 'node:net';
import { spawnRailedChildAsync } from '../../rails/spawnRailedChild.ts';
import { must } from '../../helpers/must.ts';

export type CliScript = 'pause.ts' | 'resume.ts';

// Each child is one cold node start of a TypeScript script (under 1 s alone); the limits leave room
// for the full parallel run.
const CLI_CHILD_LIMIT_MS = 110_000;
export const CLI_TEST_TIMEOUT_MS = 120_000;

export interface CliRun {
    status: number | null;
    output: string;
}

/** Run one CLI script as a railed child (node <script>.ts), both output streams joined. */
export function runCliScript(script: CliScript, envOverrides: Record<string, string>, extraArgs: string[] = []): Promise<CliRun> {
    const child = spawnRailedChildAsync(process.execPath, [`scripts/${script}`, ...extraArgs], {
        envOverrides,
        timeoutMs: CLI_CHILD_LIMIT_MS,
    });
    let output = '';
    child.stdout?.on('data', (c: Buffer) => {
        output += c.toString('utf8');
    });
    child.stderr?.on('data', (c: Buffer) => {
        output += c.toString('utf8');
    });
    return new Promise((resolve) => {
        child.once('close', (status) => {
            resolve({ status, output });
        });
    });
}

/** The URL a script names in its "could not reach" message, or null. */
export function dialed(output: string): string | null {
    const m = /Could not reach the dashboard API at (\S+) \(/.exec(output);
    return m ? must(m[1], 'the URL in the could-not-reach message') : null;
}

/** A loopback port with nothing listening on it (bound, read, closed). */
export async function closedPort(): Promise<number> {
    const srv = net.createServer();
    await new Promise<void>((resolve) => {
        srv.listen(0, '127.0.0.1', () => {
            resolve();
        });
    });
    const { port } = srv.address() as net.AddressInfo;
    await new Promise<void>((resolve) => {
        srv.close(() => {
            resolve();
        });
    });
    return port;
}

/** The targets the dial probe recorded, in order (host:port as the script's HTTP agent asked for them). */
function probeDials(output: string): string[] {
    return [...output.matchAll(/^cliDialProbe: dial (\S+)$/gm)].map((m) => must(m[1], 'the dial target'));
}

export interface DefaultUrlRun extends CliRun {
    /** The URL the script names in its "could not reach" message, or null. */
    dialed: string | null;
    /** Every connection the script's HTTP stack opened, as host:port it asked for. */
    sockets: string[];
}

const DIAL_PROBE = 'test/integration/fixtures/cliDialProbe.ts';

/**
 * The default-URL case: DASHBOARD_URL, DASHBOARD_HOST and DASHBOARD_PORT all empty, run through the dial probe so
 * no program on the real target can answer (AUD-TESTI-039).
 */
export async function runDefaultUrlCase(script: CliScript): Promise<DefaultUrlRun> {
    const port = await closedPort();
    const child = spawnRailedChildAsync(process.execPath, [DIAL_PROBE, String(port), script], {
        envOverrides: { DASHBOARD_URL: '', DASHBOARD_HOST: '', DASHBOARD_PORT: '' },
        timeoutMs: CLI_CHILD_LIMIT_MS,
    });
    let output = '';
    child.stdout?.on('data', (c: Buffer) => {
        output += c.toString('utf8');
    });
    child.stderr?.on('data', (c: Buffer) => {
        output += c.toString('utf8');
    });
    const status = await new Promise<number | null>((resolve) => {
        child.once('close', (code) => {
            resolve(code);
        });
    });
    return { status, output, dialed: dialed(output), sockets: probeDials(output) };
}
