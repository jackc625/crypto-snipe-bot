// test/integration/fixtures/cliDialProbe.ts
//
// AUD-TESTI-039 (plan 24-28): runs one dashboard CLI (scripts/pause.ts or scripts/resume.ts, unchanged) with every
// HTTP connection it opens recorded and sent to a loopback port the test proved closed, so what the script dials
// is read from the HTTP stack itself and no program listening on the real target (Docker Desktop on
// 127.0.0.1:8080, for one) can answer it.
//
// Usage (always through test/rails/spawnRailedChild.ts):
//   node -r ts-node/register/transpile-only test/integration/fixtures/cliDialProbe.ts <closedPort> <script>
//     <closedPort>  a loopback port the test bound, read and closed (nothing listens on it);
//     <script>      pause.ts or resume.ts (exit 3 otherwise).
//
// For every connection the script's HTTP agent opens, the probe writes one line to stderr,
//   cliDialProbe: dial <host>:<port>
// naming the host and port the script asked for, and connects to 127.0.0.1:<closedPort> instead. The OS refuses
// that connection, so the script takes its own "could not reach" path (exit 2), the one it takes when nothing
// listens on its target. The hook sits on http.Agent.prototype.createConnection, above the rails' choke point at
// net.Socket.prototype.connect, which still judges the real (loopback) connect. Nothing else is changed.

import * as http from 'node:http';

const [portArg, script, ...rest] = process.argv.slice(2);
const closedPort = Number(portArg);
if (!Number.isInteger(closedPort) || closedPort <= 0 || closedPort > 65_535 || (script !== 'pause.ts' && script !== 'resume.ts') || rest.length > 0) {
    process.stderr.write('cliDialProbe: usage <closedPort> <pause.ts|resume.ts>\n');
    process.exit(3);
}

type CreateConnection = (options: Record<string, unknown>, cb?: unknown) => unknown;
const agentProto = http.Agent.prototype as unknown as { createConnection: CreateConnection };
const original = agentProto.createConnection;
agentProto.createConnection = function (this: unknown, options: Record<string, unknown>, cb?: unknown): unknown {
    process.stderr.write(`cliDialProbe: dial ${String(options.host)}:${String(options.port)}\n`);
    return original.call(this, { ...options, host: '127.0.0.1', port: closedPort }, cb);
};

// The script reads process.argv only for --reason; the probe's own two arguments carry none. Literal specifiers only
// (the spawn-site gate, test/unit/rails/spawnSites.test.ts, reads every require under test/).
const cli =
    script === 'pause.ts'
        ? (require('../../../scripts/pause') as typeof import('../../../scripts/pause'))
        : (require('../../../scripts/resume') as typeof import('../../../scripts/resume'));
cli.runCli();
