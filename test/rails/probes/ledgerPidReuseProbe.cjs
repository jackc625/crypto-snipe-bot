'use strict';
// test/rails/probes/ledgerPidReuseProbe.cjs
// Phase 24 (orchestrator fix between 24-01 and 24-02, AUD-TESTI-030) — SAFE-02 rail-ledger
// PID-reuse probe. Run ONLY as a railed child (through test/rails/spawnRailedChild.ts with
// its own `ledgerRunId`, so nothing planted here reaches a real run's summary).
//
// Windows reuses process ids, so a later process can get the pid of a dead one in the same
// run. This probe plays the dead process: it plants a foreign entry (another ppid, the kind
// `planted-foreign`) in the file the old pid-only naming used for this pid
// (<run>/<pid>.jsonl) and in a sibling file of the same pid with another nonce
// (<run>/<pid>-<other nonce>.jsonl). Then it appends its own entry, re-installs the rails, and
// reports what readLedger() returns. It touches only the temp ledger folder of its own run.
//
// Prints ONE JSON line:
//   { pid, ledgerName, ledgerPathAfterReinstall, plantedFiles, kinds, plantedSeen, ownSeen,
//     explicitRunIdKinds, ownPidKinds, foreignPid }

/* eslint-disable @typescript-eslint/no-require-imports -- a CommonJS rail file loads its modules with require() */
const fs = require('fs');
const path = require('path');

const core = require('../core.cjs');

const PLANTED_KIND = 'planted-foreign';
const OWN_KIND = 'ledger-reuse-own';

function plantedLine(runId, where) {
    return (
        JSON.stringify({
            ts: '2026-11-14T00:00:00.000Z',
            runId,
            pid: process.pid,
            ppid: 1,
            project: 'none',
            kind: PLANTED_KIND,
            target: where,
            stack: [],
        }) + '\n'
    );
}

function main() {
    const st = core.railsStatus();
    if (!st.installed) throw new Error('rails are not installed in this child');
    const runDir = path.dirname(st.ledgerPath);
    const ownName = path.basename(st.ledgerPath);

    // The old naming's file for this pid, and a sibling of the same pid with another nonce.
    const oldName = process.pid + '.jsonl';
    let otherNonce = 'f'.repeat(16);
    if (ownName === process.pid + '-' + otherNonce + '.jsonl') otherNonce = 'e'.repeat(16);
    const siblingName = process.pid + '-' + otherNonce + '.jsonl';
    fs.mkdirSync(runDir, { recursive: true });
    fs.appendFileSync(path.join(runDir, oldName), plantedLine(st.runId, 'old-name'), 'utf8');
    fs.appendFileSync(path.join(runDir, siblingName), plantedLine(st.runId, 'sibling-nonce'), 'utf8');

    core.ledgerAppend({ kind: OWN_KIND, target: 'own' });
    core.installRails({ mode: 'full' });
    const after = core.railsStatus();

    const ledger = core.readLedger();
    const explicit = core.readLedger({ runId: st.runId });
    const ownPid = core.readLedger({ pid: process.pid });
    let foreignPid;
    try {
        const r = core.readLedger({ pid: process.pid + 1 });
        foreignPid = 'returned ' + r.length + ' entries';
    } catch (err) {
        foreignPid = (err && err.name) + ': ' + (err && err.message);
    }

    const out = {
        pid: process.pid,
        ledgerName: ownName,
        ledgerPathAfterReinstall: after.ledgerPath === st.ledgerPath ? 'unchanged' : 'moved',
        plantedFiles: [oldName, siblingName],
        kinds: ledger.map((e) => e.kind),
        plantedSeen: ledger.filter((e) => e.kind === PLANTED_KIND).map((e) => e.target),
        ownSeen: ledger.some((e) => e.kind === OWN_KIND),
        explicitRunIdKinds: explicit.map((e) => e.kind),
        ownPidKinds: ownPid.map((e) => e.kind),
        foreignPid,
    };
    process.stdout.write(JSON.stringify(out) + '\n');
}

try {
    main();
} catch (err) {
    process.stderr.write('ledgerPidReuseProbe failed: ' + (err && err.stack ? err.stack : String(err)) + '\n');
    process.exit(1);
}
