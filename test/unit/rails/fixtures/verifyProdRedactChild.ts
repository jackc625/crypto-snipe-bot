// test/unit/rails/fixtures/verifyProdRedactChild.ts
// Phase 24 plan 24-04 Task 2 — railed-child fixture for test/unit/rails/verifyProdRedact.test.ts.
//
// It runs the REAL runWrappedRedacted from scripts/verify-prod-untouched.ts on a fresh temporary
// data folder (three small files under os.tmpdir(), passed as dataDir: the CLI's fixed <repo>/data
// is never read, and a railed process may not read it anyway), with the sentinel URL as redactUrl and
// in-memory sinks for the child's stdout and stderr. The wrapped command is a `node -e` grandchild
// (the wrapper's own spawn; it inherits this railed child's NODE_OPTIONS preload, so it is railed
// too).
//
//   argv[2] = 'stream' (default): the grandchild writes, to BOTH streams, the sentinel URL in two
//       separate writes split inside the path key, the key alone, the percent-encoded URL, an
//       ethers-shaped error line holding the URL in info.requestUrl, then 30000 numbered filler
//       lines of 80 characters (about 2.4 MiB per stream, above spawnSync's 1 MiB default buffer),
//       and exits 3.
//   argv[2] = 'append': the grandchild appends one byte to a file of the temp data folder and
//       exits 0, so the streamed path must still report the folder touched.
//
// Prints ONE JSON line: { exitCode, childStatus, untouched, sentinelCount, sentinelCountOut,
// sentinelCountErr, stdoutLines, stderrLines, lastFillerOut, lastFillerErr, fillerInOrderOut,
// fillerInOrderErr }. The sentinel holds no real key (a reserved test domain).

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Writable } from 'stream';
import { runWrappedRedacted, newRunId } from '../../../../scripts/verify-prod-untouched.ts';

const SENTINEL_URL = 'https://user:SENTINELPASS@rpc.example.test/v2/SENTINELKEY0123456789?apikey=SENTINELQ&x=1';
const FILLER_LINES = 30000;

class Sink extends Writable {
    text = '';
    _write(chunk: Buffer | string, _enc: BufferEncoding, cb: (e?: Error | null) => void): void {
        this.text += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
        cb();
    }
}

function streamScript(): string {
    const url = JSON.stringify(SENTINEL_URL);
    return `
const url = ${url};
const cut = url.indexOf('KEY0123');
const enc = encodeURIComponent(url);
const ethersLine = 'Error: server response 401 Unauthorized (request={  }, response={  }, error=null, info={ "requestUrl": "' + url + '", "responseBody": "invalid" }, code=SERVER_ERROR, version=6.16.0)';
function filler(stream, done) {
  let i = 1;
  const step = () => {
    let buf = '';
    for (let n = 0; n < 1000 && i <= ${FILLER_LINES}; n++, i++) buf += ('filler ' + String(i).padStart(5, '0') + ' ').padEnd(79, 'x') + '\\n';
    const ok = stream.write(buf);
    if (i > ${FILLER_LINES}) return stream.write('', done);
    if (ok) setImmediate(step); else stream.once('drain', step);
  };
  step();
}
function marks(stream, done) {
  stream.write('split ' + url.slice(0, cut));
  setTimeout(() => {
    stream.write(url.slice(cut) + ' end\\n');
    stream.write('key ' + url.slice(url.indexOf('SENTINELKEY'), url.indexOf('?')) + '\\n');
    stream.write('encoded ' + enc + '\\n');
    stream.write(ethersLine + '\\n');
    filler(stream, done);
  }, 50);
}
let left = 2;
const finish = () => { if (--left === 0) process.exitCode = 3; };
marks(process.stdout, finish);
marks(process.stderr, finish);
`;
}

function count(text: string, needle: string): number {
    return text.split(needle).length - 1;
}

function fillerFacts(text: string): { last: number; inOrder: boolean; lines: number } {
    const lines = text.split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    let expected = 1;
    let inOrder = true;
    for (const l of lines) {
        const m = /^filler (\d{5}) x+$/.exec(l);
        if (!m) continue;
        if (Number(m[1]) !== expected || l.length !== 79) inOrder = false;
        expected++;
    }
    return { last: expected - 1, inOrder, lines: lines.length };
}

async function main(): Promise<void> {
    const mode = process.argv[2] ?? 'stream';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-vpu-redact-'));
    try {
        const dataDir = path.join(dir, 'data');
        fs.mkdirSync(dataDir);
        fs.writeFileSync(path.join(dataDir, 'bot.db'), 'fake-db');
        fs.writeFileSync(path.join(dataDir, 'bot.db-wal'), 'fake-wal');
        fs.writeFileSync(path.join(dataDir, 'bot.db-shm'), 'fake-shm');
        const target = path.join(dataDir, 'bot.db').replace(/\\/g, '/');
        const script = mode === 'append' ? `require('fs').appendFileSync(${JSON.stringify(target)}, 'x')` : streamScript();
        const out = new Sink();
        const err = new Sink();
        const runId = process.env.CSB_RAIL_RUN_ID && /^vpu-/.test(process.env.CSB_RAIL_RUN_ID) ? process.env.CSB_RAIL_RUN_ID : newRunId();
        const r = await runWrappedRedacted({ dataDir, command: [process.execPath, '-e', script], runId, quiet: true, redactUrl: SENTINEL_URL, out, err });
        const fo = fillerFacts(out.text);
        const fe = fillerFacts(err.text);
        process.stdout.write(
            JSON.stringify({
                exitCode: r.exitCode,
                childStatus: r.childStatus,
                untouched: r.untouched,
                sentinelCount: count(out.text, 'SENTINEL') + count(err.text, 'SENTINEL'),
                sentinelCountOut: count(out.text, 'SENTINEL'),
                sentinelCountErr: count(err.text, 'SENTINEL'),
                stdoutLines: fo.lines,
                stderrLines: fe.lines,
                lastFillerOut: fo.last,
                lastFillerErr: fe.last,
                fillerInOrderOut: fo.inOrder,
                fillerInOrderErr: fe.inOrder,
            }) + '\n',
        );
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

main().catch((e: unknown) => {
    process.stdout.write(JSON.stringify({ fixtureError: String((e as { message?: unknown } | null)?.message ?? e).replace(/SENTINEL/g, '<s>') }) + '\n');
    process.exitCode = 1;
});
