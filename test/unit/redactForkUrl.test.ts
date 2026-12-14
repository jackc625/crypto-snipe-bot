// test/unit/redactForkUrl.test.ts
// Phase 24 plan 24-04 Task 2 (Pitfall 9, AC-75 for the fork key): the one redactor for fork output.
//
// The sentinel URL below points at a reserved test domain and holds no real key. Every case asserts
// that the output holds no "SENTINEL", whatever form the URL or one of its parts takes.

import { describe, it, expect } from 'vitest';
import { redactForkSecret, redactForkError, createForkRedactor } from '../fork/helpers/redactForkUrl.ts';

const URL_ = 'https://user:SENTINELPASS@rpc.example.test/v2/SENTINELKEY0123456789?apikey=SENTINELQ&x=1';
const KEY = 'SENTINELKEY0123456789';

function streamThrough(url: string, chunks: string[]): string {
    const r = createForkRedactor(url);
    let out = '';
    for (const c of chunks) out += r.push(c);
    return out + r.flush();
}

describe('redactForkSecret', () => {
    it('removes the whole URL', () => {
        const out = redactForkSecret(`reset failed for ${URL_} at block 1`, URL_);
        expect(out).not.toContain('SENTINEL');
        expect(out).toContain('reset failed for');
        expect(out).toContain('at block 1');
    });

    it('removes the host plus path when the scheme and userinfo are gone', () => {
        const out = redactForkSecret('fetch rpc.example.test/v2/SENTINELKEY0123456789 timed out', URL_);
        expect(out).not.toContain('SENTINEL');
        expect(out).toContain('timed out');
    });

    it('removes the path key on its own', () => {
        const out = redactForkSecret(`invalid api key ${KEY} (401)`, URL_);
        expect(out).not.toContain('SENTINEL');
        expect(out).toContain('(401)');
    });

    it('removes a query value on its own', () => {
        const out = redactForkSecret('apikey SENTINELQ rejected', URL_);
        expect(out).not.toContain('SENTINEL');
        expect(out).toContain('rejected');
    });

    it('removes the userinfo, together and the password alone', () => {
        const out = redactForkSecret('auth user:SENTINELPASS refused; pass SENTINELPASS', URL_);
        expect(out).not.toContain('SENTINEL');
    });

    it('removes the percent-encoded URL and each percent-encoded part, in upper and lower case hex', () => {
        const enc = encodeURIComponent(URL_);
        const text = [enc, enc.toLowerCase(), encodeURIComponent('rpc.example.test/v2/SENTINELKEY0123456789'), encodeURIComponent('user:SENTINELPASS')].join(
            ' | ',
        );
        const out = redactForkSecret(text, URL_);
        expect(out).not.toContain('SENTINEL');
    });

    it('with no URL given, still removes any non-loopback http(s)/ws(s) URL and keeps loopback ones', () => {
        const text = `a ${URL_} b wss://ws.example.test/SENTINELWS c http://127.0.0.1:8545 d http://localhost:9 e`;
        const out = redactForkSecret(text, undefined);
        expect(out).not.toContain('SENTINEL');
        expect(out).toContain('http://127.0.0.1:8545');
        expect(out).toContain('http://localhost:9');
        const encoded = redactForkSecret(`x ${encodeURIComponent(URL_)} y`, undefined);
        expect(encoded).not.toContain('SENTINEL');
    });

    it('returns text with no URL unchanged, and treats an empty url as no url', () => {
        const text = 'Hardhat node error: EADDRINUSE 127.0.0.1:8545\nline two';
        expect(redactForkSecret(text, URL_)).toBe(text);
        expect(redactForkSecret(text, '')).toBe(text);
        expect(redactForkSecret('plain', '')).toBe('plain');
    });
});

describe('redactForkError', () => {
    it('flattens an ethers-shaped error to one redacted line', () => {
        const cause = new Error(`connect ECONNREFUSED via ${URL_}`);
        const err = Object.assign(new Error(`server response 401 Unauthorized (request={ }, info={ "requestUrl": "${URL_}" }, code=SERVER_ERROR)`), {
            shortMessage: `server response 401 from ${URL_}`,
            info: { requestUrl: URL_, responseBody: `{"error":"invalid key ${KEY}"}`, nested: { u: encodeURIComponent(URL_) } },
            error: { message: `upstream said apikey=SENTINELQ` },
            cause,
        });
        const out = redactForkError(err, URL_);
        expect(out).not.toContain('SENTINEL');
        expect(out).not.toMatch(/[\r\n]/);
        expect(out).toContain('401');
        // With no URL argument the catch-all still removes the URL itself.
        expect(redactForkError(err, undefined)).not.toContain('rpc.example.test/v2');
    });
});

describe('createForkRedactor (line-buffered stream)', () => {
    it('redacts a URL split across two chunks in the middle of the URL', () => {
        const line = `reset failed: ${URL_} end\n`;
        const cut = line.indexOf('example');
        const out = streamThrough(URL_, [line.slice(0, cut), line.slice(cut), 'next line\n']);
        expect(out).not.toContain('SENTINEL');
        expect(out.split('\n').length).toBe(3);
        expect(out).toContain('next line');
    });

    it('redacts the path key split across two chunks', () => {
        const line = `key ${KEY} refused\n`;
        const cut = line.indexOf('KEY01');
        const out = streamThrough(URL_, [line.slice(0, cut), line.slice(cut)]);
        expect(out).not.toContain('SENTINEL');
        expect(out).toContain('refused');
    });

    it('redacts a percent-encoded URL split across chunks, and a final line with no newline', () => {
        const enc = encodeURIComponent(URL_);
        const cut = Math.floor(enc.length / 2);
        const out = streamThrough(URL_, ['first\n', `x ${enc.slice(0, cut)}`, `${enc.slice(cut)} y`]);
        expect(out).not.toContain('SENTINEL');
        expect(out.startsWith('first\n')).toBe(true);
        expect(out.endsWith(' y')).toBe(true);
    });
});
