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
// AUD-TESTI-039: this case runs the script against whatever listens on the host's 127.0.0.1:8080. With another
// program there (Docker Desktop on the operator's machine), the script reaches it, its login is answered and the
// script exits 1 instead of 2, so the case's verdict depends on the host.

import { spawnRailedChildAsync } from '../../rails/spawnRailedChild';

export type CliScript = 'pause.ts' | 'resume.ts';

// Each child is one cold transpile-only ts-node start (0.4 to 1.0 s alone); the limits leave room
// for the full parallel run.
export const CLI_CHILD_LIMIT_MS = 110_000;
export const CLI_TEST_TIMEOUT_MS = 120_000;

export interface CliRun {
    status: number | null;
    output: string;
}

/** Run one CLI script as a railed child (ts-node transpile-only), both output streams joined. */
export function runCliScript(script: CliScript, envOverrides: Record<string, string>, extraArgs: string[] = []): Promise<CliRun> {
    const child = spawnRailedChildAsync(process.execPath, ['-r', 'ts-node/register/transpile-only', `scripts/${script}`, ...extraArgs], {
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
    return new Promise((resolve) => child.once('close', (status) => resolve({ status, output })));
}

/** The URL a script names in its "could not reach" message, or null. */
export function dialed(output: string): string | null {
    const m = /Could not reach the dashboard API at (\S+) \(/.exec(output);
    return m ? m[1] : null;
}

export interface DefaultUrlRun extends CliRun {
    /** The URL the script names in its "could not reach" message, or null. */
    dialed: string | null;
}

/** The default-URL case: DASHBOARD_URL, DASHBOARD_HOST and DASHBOARD_PORT all empty. */
export async function runDefaultUrlCase(script: CliScript): Promise<DefaultUrlRun> {
    const r = await runCliScript(script, { DASHBOARD_URL: '', DASHBOARD_HOST: '', DASHBOARD_PORT: '' });
    return { ...r, dialed: dialed(r.output) };
}
