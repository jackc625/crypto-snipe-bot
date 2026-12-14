// test/unit/redact.test.ts
// Phase 24 plan 24-14 Task 1 (R13, D-50, OD-57): the redaction helper the failed-alert log
// (AUD-DB-009) and the preflight failure reasons (AUD-DB-010) use. Sentinel values only; no real
// .env is read (every env here is a literal object).

import { describe, expect, it } from 'vitest';
import { isSecretEnvName, knownSecretValues, redactKnownSecrets, redactText, redactUrl } from '../../src/utils/redact.ts';

const KEY = 'SENTINELKEY123';

describe('redactUrl', () => {
    it('masks a key carried as a path segment and keeps the host and the allow-listed words', () => {
        expect(redactUrl(`https://eth-mainnet.g.alchemy.com/v2/${KEY}`)).toBe('https://eth-mainnet.g.alchemy.com/v2/***');
    });

    it('masks a key carried as a query parameter value (the parameter name stays)', () => {
        expect(redactUrl(`https://rpc.example.test/rpc?apikey=${KEY}&chain=mainnet`)).toBe('https://rpc.example.test/rpc?apikey=***&chain=mainnet');
    });

    it('drops URL userinfo (user and password)', () => {
        const out = redactUrl(`https://user:${KEY}@host.example.test/`);
        expect(out).toBe('https://host.example.test/');
        expect(out).not.toContain(KEY);
        expect(out).not.toContain('user');
    });

    it('masks a percent-encoded key segment', () => {
        const out = redactUrl('https://host.example.test/v3/SENTINEL%2FKEY');
        expect(out).toBe('https://host.example.test/v3/***');
        expect(out).not.toContain('SENTINEL');
    });

    it('masks a Telegram bot token in the request URL', () => {
        const token = '123456789:AAHsentinelTOKENvalue_0123456789abcdef';
        const out = redactUrl(`POST https://api.telegram.org/bot${token}/sendMessage failed`);
        expect(out).toBe('POST https://api.telegram.org/***/sendMessage failed');
        expect(out).not.toContain(token);
        expect(out).not.toContain(encodeURIComponent(token));
    });

    it('leaves a URL with no key unchanged except for non-allow-listed words, without error', () => {
        expect(redactUrl('https://rpc.example.test/v2/mainnet')).toBe('https://rpc.example.test/v2/mainnet');
        expect(redactUrl('http://127.0.0.1:1')).toBe('http://127.0.0.1:1');
        expect(redactUrl('ws://127.0.0.1:8546/')).toBe('ws://127.0.0.1:8546/');
        expect(redactUrl('https://host.example.test/some/path')).toBe('https://host.example.test/***/***');
        expect(redactUrl('no url here at all')).toBe('no url here at all');
    });

    it('redacts every URL inside a longer error message (the ethers info.requestUrl shape)', () => {
        const msg = `server response 500 (request={ }, response={ }, error=null, info={ "requestUrl": "http://127.0.0.1:4545/v2/${KEY}", "responseStatus": "500 Internal" }, code=SERVER_ERROR)`;
        const out = redactUrl(msg);
        expect(out).not.toContain(KEY);
        expect(out).toContain('"requestUrl": "http://127.0.0.1:4545/v2/***"');
    });
});

describe('redactKnownSecrets', () => {
    it('masks a configured secret value inside non-URL text', () => {
        const env = { DASHBOARD_API_KEY: 'dashSENTINELsecret99' };
        expect(redactKnownSecrets('auth failed for dashSENTINELsecret99 at boot', env)).toBe('auth failed for *** at boot');
    });

    it('masks the bare key fragment of a configured RPC URL, raw and percent-encoded', () => {
        const env = { ETH_RPC_URL: `https://eth-mainnet.g.alchemy.com/v2/${KEY}` };
        expect(redactKnownSecrets(`invalid project id ${KEY}`, env)).toBe('invalid project id ***');
        const slashKey = { ETH_RPC_URL: 'https://eth-mainnet.g.alchemy.com/v2/SENTINEL%2FKEY99' };
        // The configured segment is percent-encoded; the decoded and the encoded spellings both go.
        expect(redactKnownSecrets('bad key SENTINEL/KEY99 and SENTINEL%2FKEY99 and sentinel%2fkey99', slashKey)).toBe('bad key *** and *** and ***');
    });

    it('masks the percent-encoded form of a configured token', () => {
        const env = { TELEGRAM_BOT_TOKEN: '123456789:AAHsentinelTOKEN' };
        expect(redactKnownSecrets('url=bot123456789%3AAAHsentinelTOKEN/sendMessage', env)).toBe('url=bot***/sendMessage');
    });

    it('masks the userinfo password of a configured URL on its own', () => {
        const env = { BSC_WS_URL: 'wss://alice:pwSENTINEL77@bsc.example.test/ws' };
        expect(redactKnownSecrets('login rejected for pwSENTINEL77', env)).toBe('login rejected for ***');
    });

    it('ignores unset, empty and non-secret keys and never throws on a keyless URL value', () => {
        const env = { ETH_RPC_URL: 'http://127.0.0.1:1', TELEGRAM_BOT_TOKEN: '', MAX_OPEN_POSITIONS: '10' };
        expect(redactKnownSecrets('limit 10 reached', env)).toBe('limit 10 reached');
        expect(knownSecretValues(env)).not.toContain('10');
        expect(() => redactText('unreachable http://127.0.0.1:1 now', env)).not.toThrow();
    });
});

describe('isSecretEnvName', () => {
    it('names the credentials and the URL keys, and not the numeric settings', () => {
        for (const k of [
            'TELEGRAM_BOT_TOKEN',
            'ETH_RPC_URL',
            'BSC_WS_URL',
            'ALCHEMY_URL',
            'FLASHBOTS_AUTH_KEY',
            'DASHBOARD_API_KEY',
            'BLOXROUTE_AUTH_HEADER',
            'PRIVATE_KEY',
            'TELEGRAM_API_HASH',
            'TELEGRAM_SESSION',
        ]) {
            expect(isSecretEnvName(k), k).toBe(true);
        }
        for (const k of ['MAX_OPEN_POSITIONS', 'ETH_MAX_GAS_PRICE_GWEI', 'TELEGRAM_ALLOW_MODE', 'SNIPE_COOLDOWN_MS', 'TRAILING_STOP_PCT']) {
            expect(isSecretEnvName(k), k).toBe(false);
        }
    });
});
