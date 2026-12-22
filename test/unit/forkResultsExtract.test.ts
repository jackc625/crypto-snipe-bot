// test/unit/forkResultsExtract.test.ts
// Phase 24 plan 24-04 Task 7 (Pitfall 9, AC-75 for the fork key) — the output secret scan that every
// write of operator fork output passes (scripts/fork-results-extract.ts scanForSecrets, used by the
// extractor and by scripts/fork-capture.ts before it prints or writes anything).
//
// Two directions, both pinned:
//   - the scripts' own fixed vocabulary is not a secret: the capture's first real run refused to write
//     because the V3 fixture field bugPattern 'v3-decrease-liquidity-then-collect' (34 characters of
//     [A-Za-z0-9_-]) matched the 32+ base64url backstop;
//   - a real key is still refused, and the exact fork URL, its path key, query values, userinfo and
//     their percent-encoded forms are refused at ANY length when the URL is known (the operator's key
//     part is 21 characters, below the 32+ backstop). A refusal names only the JSON path.
//
// Every URL and key below is a sentinel on a reserved test domain; none is a real key.

import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { refusalReason, scanForSecrets, checkFilesForForkSecret, parseArgs } from '../../scripts/fork-results-extract.ts';

const VOCAB = 'v3-decrease-liquidity-then-collect';
// A 21-character key part, like the operator's real one (below the 32+ backstop).
const KEY21 = 'Ab3dEf9hIjKlMnOpQrStU';
const URL21 = `https://eth-mainnet.example.test/v2/${KEY21}`;

describe("output secret scan: the scripts' own vocabulary", () => {
    it('the V3 fixture bugPattern value is not refused', () => {
        expect(refusalReason(VOCAB)).toBeNull();
    });

    it('a capture output holding the V3 fixture field set is not refused', () => {
        const doc = {
            v3Rugs: [
                { tx: '0x' + 'ab'.repeat(32), fixture: { slug: 'eth-v3-rugtkn', bugPattern: VOCAB, poolAddress: '0x' + 'cd'.repeat(20), removedBps: 9800 } },
            ],
        };
        expect(scanForSecrets(doc)).toEqual([]);
    });
});

describe('output secret scan: real keys are still refused', () => {
    const refused = (s: string) => {
        expect(refusalReason(s), s.slice(0, 6)).not.toBeNull();
    };

    it('a mixed-case 32-character base64url key is refused', () => {
        refused('Zx9_aQ3kLm0PqRsTuVwXyZ12345678ab');
    });
    it('a lower-case 32-character key with no hyphen is refused', () => {
        refused('abcdefghijklmnopqrstuvwxyz012345');
    });
    it('a UUID-shaped key is refused', () => {
        refused('3f2a9c1e-7b4d-4e8f-9a1b-2c3d4e5f6a7b');
    });
    it('a UUID-shaped key that starts with a letter is refused', () => {
        refused('fa2a9c1e-7b4d-4e8f-9a1b-2c3d4e5f6a7b');
    });
    it('hyphen-joined hex groups are refused', () => {
        refused('deadbeef-cafebabe-deadbeef-cafe1234');
    });
    it('the vocabulary glued to a key is refused', () => {
        refused(`${VOCAB}Zx9QaQ3kLm0PqRsTuVwXyZ12345678ab`);
    });
    it('a key glued to the vocabulary with a hyphen is refused', () => {
        refused(`Zx9QaQ3kLm0PqRsTuVwXyZ12345678ab-${VOCAB}`);
    });
    it('a URL is still refused', () => {
        refused('https://rpc.example.test/v2/x');
    });
});

describe('output secret scan: the exact fork URL and its parts at any length', () => {
    it('the 21-character path key is refused when the URL is known', () => {
        const bad = scanForSecrets({ detail: `401 for key ${KEY21}` }, { url: URL21 });
        expect(bad).toHaveLength(1);
        expect(bad[0]).toMatch(/^\$\.detail holds the fork URL or a part of it$/);
    });

    it('the percent-encoded path key is refused when the URL is known', () => {
        const key = 'Ab3dEf9h+IjKlMnOpQrStU';
        const bad = scanForSecrets({ detail: `x ${encodeURIComponent(key)} y` }, { url: `https://eth-mainnet.example.test/v2/${key}` });
        expect(bad).toEqual(['$.detail holds the fork URL or a part of it']);
    });

    it('a query value and the userinfo password are refused when the URL is known', () => {
        const url = 'https://user:SENTPASS99@rpc.example.test/v2/x?apikey=SENTQV77';
        expect(scanForSecrets({ a: 'q SENTQV77' }, { url })).toEqual(['$.a holds the fork URL or a part of it']);
        expect(scanForSecrets({ b: 'p SENTPASS99' }, { url })).toEqual(['$.b holds the fork URL or a part of it']);
    });

    it('a refusal never holds the key', () => {
        const bad = scanForSecrets({ v3Rugs: [{ fixture: { tokenSymbol: KEY21 } }] }, { url: URL21 });
        expect(bad).toEqual(['$.v3Rugs[0].fixture.tokenSymbol holds the fork URL or a part of it']);
        expect(bad.join('\n')).not.toContain(KEY21);
    });

    it('clean output passes when the URL is known', () => {
        expect(scanForSecrets({ fixture: { bugPattern: VOCAB, block: 17216118 } }, { url: URL21 })).toEqual([]);
    });
});

describe('checkFilesForForkSecret (the operator-shell check of raw fork output files)', () => {
    function withFiles(files: Record<string, string>, run: (dir: string) => void): void {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-secret-check-'));
        try {
            for (const [n, c] of Object.entries(files)) fs.writeFileSync(path.join(dir, n), c);
            run(dir);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }

    it('reports each file clean or refused, naming JSON paths only', () => {
        withFiles(
            {
                'clean.json': JSON.stringify({ testResults: [{ assertionResults: [{ failureMessages: ['reset failed: <redacted-fork-url>'] }] }] }),
                'dirty.json': JSON.stringify({ testResults: [{ assertionResults: [{ failureMessages: [`reset failed for ${URL21}`] }] }] }),
                'escaped.json': JSON.stringify({ m: `key ${KEY21}` }).replace(KEY21.slice(0, 1), '\\u0041'),
                'text.log': `line one\nkey ${KEY21}\n`,
            },
            (dir) => {
                const lines: string[] = [];
                const code = checkFilesForForkSecret(
                    ['clean.json', 'dirty.json', 'escaped.json', 'text.log'].map((f) => path.join(dir, f)),
                    URL21,
                    (l) => lines.push(l),
                );
                expect(code).toBe(1);
                const joined = lines.join('\n');
                expect(joined).not.toContain(KEY21);
                expect(joined).toMatch(/clean\.json: clean/);
                expect(joined).toMatch(/dirty\.json: REFUSED\b.*\$\.testResults\[0\]\.assertionResults\[0\]\.failureMessages\[0\]/);
                expect(joined).toMatch(/escaped\.json: REFUSED\b.*\$\.m/);
                expect(joined).toMatch(/text\.log: REFUSED/);
            },
        );
    });

    it('exits 0 when every file is clean', () => {
        withFiles({ 'a.json': JSON.stringify({ x: VOCAB }) }, (dir) => {
            const lines: string[] = [];
            expect(checkFilesForForkSecret([path.join(dir, 'a.json')], URL21, (l) => lines.push(l))).toBe(0);
            expect(lines.join('\n')).toMatch(/a\.json: clean/);
        });
    });

    it('a missing file fails by name', () => {
        const lines: string[] = [];
        expect(checkFilesForForkSecret([path.join(os.tmpdir(), 'csb-no-such-file-24-04.json')], URL21, (l) => lines.push(l))).toBe(1);
        expect(lines.join('\n')).toMatch(/csb-no-such-file-24-04\.json: MISSING/);
    });
});

// Plan 24-04 Task 9 (hand-off gap (c)): Task 10's operator line ends with ONE --check-secrets call over
// the four Vitest JSON reports of the fork run, in the operator's shell while ETH_FORK_RPC_URL is still
// set, so 24-FORK-RESULTS.json is built only from reports already checked against the exact URL.
describe('--check-secrets over the four Task 10 fork reports', () => {
    const REPORTS = ['rails.json', 'phase24-run1.json', 'phase24-run2.json', 'phase22-files.json'];

    it('the command line takes all four report files in one call', () => {
        const files = REPORTS.map((f) => `/home/op/csb-fork-run/${f}`);
        expect(parseArgs(['--check-secrets', ...files]).checkSecrets).toEqual(files);
    });

    it('--check-secrets with no file, or a flag where a file belongs, is a usage error', () => {
        expect(() => parseArgs(['--check-secrets'])).toThrow(/usage: --check-secrets <file>/);
        expect(() => parseArgs(['--check-secrets', 'rails.json', '--out', 'x.json'])).toThrow(/usage: --check-secrets <file>/);
    });

    it('all four clean passes; one dirty or missing report fails the whole call, each file named', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csb-fork-run-check-'));
        try {
            for (const f of REPORTS) fs.writeFileSync(path.join(dir, f), JSON.stringify({ testResults: [{ name: f, assertionResults: [] }] }));
            const all = REPORTS.map((f) => path.join(dir, f));
            const clean: string[] = [];
            expect(checkFilesForForkSecret(all, URL21, (l) => clean.push(l))).toBe(0);
            expect(clean).toHaveLength(4);
            for (const f of REPORTS) expect(clean.join('\n')).toContain(`${f}: clean`);

            fs.writeFileSync(
                path.join(dir, 'phase24-run2.json'),
                JSON.stringify({ testResults: [{ assertionResults: [{ failureMessages: [`reset failed: ${URL21}`] }] }] }),
            );
            fs.rmSync(path.join(dir, 'phase22-files.json'));
            const mixed: string[] = [];
            expect(checkFilesForForkSecret(all, URL21, (l) => mixed.push(l))).toBe(1);
            const joined = mixed.join('\n');
            expect(joined).toContain('rails.json: clean');
            expect(joined).toContain('phase24-run1.json: clean');
            expect(joined).toMatch(/phase24-run2\.json: REFUSED/);
            expect(joined).toContain('phase22-files.json: MISSING');
            expect(joined).not.toContain(KEY21);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});
