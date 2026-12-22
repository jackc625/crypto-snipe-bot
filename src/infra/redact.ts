// src/utils/redact.ts
//
// Phase 24 plan 24-14 (R13, D-50, OD-57; AUD-DB-009, AUD-DB-010): secret redaction for text that
// goes to a log line or a Telegram message on the operator's path (a failed alert, a failed
// preflight check). Logger-level redaction, the log audit and key rotation are Phase 29's (D-50);
// this module is what the two sites call. It imports only the config readers (no logger, no env
// loading), so the preflight settings stage can load it before any runtime module. Its default env
// map is the live process environment, from the config module (plan 27-16, AC-26), read per call.
//
//   redactUrl(text)            every URL found in the text loses its userinfo, and every path
//                              segment, query value and fragment that is not a known non-secret
//                              word (v1, v2, v3, rpc, ws, mainnet, chain names, sendMessage)
//                              becomes ***. Scheme, host and port stay, so the operator can still
//                              see which endpoint failed. Text with no URL is returned unchanged.
//   redactKnownSecrets(text)   every configured secret value found anywhere in the text becomes
//                              ***, in its raw, percent-encoded and percent-decoded forms, matched
//                              case-insensitively. A URL-valued secret (each <PREFIX>_RPC_URL and
//                              _WS_URL, ALCHEMY_URL) registers the whole URL and also its parts on
//                              their own (userinfo user and password, every path segment and query
//                              value not on the allow list), so a provider error that quotes only
//                              the bare key ("invalid project id <key>") is redacted too.
//
// Both functions never throw: a URL that cannot be split is replaced whole after its host.

import { settingsEnv } from '../config/envNumber.ts';

const MASK = '***';

/** Path segments and query values that are never secrets (compared lower-case, decoded). */
const ALLOWED_WORDS: ReadonlySet<string> = new Set([
    'v1',
    'v2',
    'v3',
    'rpc',
    'ws',
    'wss',
    'mainnet',
    'eth',
    'ethereum',
    'bsc',
    'base',
    'arb',
    'arbitrum',
    'sepolia',
    'sendmessage',
]);

/**
 * The env keys whose values are secrets. The named keys of R13 and OD-57, the signing keys, the
 * Telegram session secrets, and every URL key whose value can carry a provider key.
 */
const SECRET_KEYS: readonly string[] = [
    'TELEGRAM_BOT_TOKEN',
    'TELEGRAM_API_HASH',
    'TELEGRAM_SESSION',
    'FLASHBOTS_AUTH_KEY',
    'DASHBOARD_API_KEY',
    'BLOXROUTE_AUTH_HEADER',
    'ALCHEMY_URL',
    'PRIVATE_KEY',
    'DEPLOY_PRIVATE_KEY',
    'TEST_WALLET_PRIVATE_KEY',
];

/** <PREFIX>_RPC_URL and <PREFIX>_WS_URL (ETH_RPC_URL, ETH_FORK_RPC_URL, SEPOLIA_RPC_URL, ...). */
const URL_KEY_RE = /^[A-Z0-9_]+_(?:RPC|WS)_URL$/;

/**
 * Whether an env key's value must never be printed: the keys above, every URL key that can carry a
 * provider key, and any key whose name says it holds a credential. Preflight prints such a key
 * only as set or unset.
 */
export function isSecretEnvName(name: string): boolean {
    if (SECRET_KEYS.includes(name) || URL_KEY_RE.test(name)) return true;
    return /(?:^|_)(?:KEY|TOKEN|SECRET|PASSWORD|PASSPHRASE|SESSION|HASH|AUTH|AUTH_HEADER|MNEMONIC)(?:_|$)/.test(name) || /_URL$/.test(name);
}

/** A part of a URL value shorter than this is not registered as a bare fragment (see secretParts). */
const MIN_PART_LENGTH = 4;

const URL_IN_TEXT_RE = /[a-z][a-z0-9+.-]*:\/\/[^\s"'<>`\\]+/gi;

function safeDecode(s: string): string {
    try {
        return decodeURIComponent(s);
    } catch {
        return s;
    }
}

function allowed(part: string): boolean {
    return ALLOWED_WORDS.has(safeDecode(part).toLowerCase());
}

interface UrlParts {
    scheme: string; // "https://"
    userinfo: string | null; // without the "@"
    host: string; // host[:port]
    path: string; // "" or starting with "/"
    query: string | null; // without the "?"
    fragment: string | null; // without the "#"
}

function splitUrl(url: string): UrlParts | null {
    const m = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/is.exec(url);
    if (!m) return null;
    const [, scheme, authority, path] = m;
    if (scheme === undefined || authority === undefined || path === undefined) return null;
    const at = authority.lastIndexOf('@');
    return {
        scheme,
        userinfo: at >= 0 ? authority.slice(0, at) : null,
        host: at >= 0 ? authority.slice(at + 1) : authority,
        path,
        query: m[4] ?? null,
        fragment: m[5] ?? null,
    };
}

function redactOneUrl(url: string): string {
    const p = splitUrl(url);
    if (!p) return url.replace(/^([a-z][a-z0-9+.-]*:\/\/[^/?#@]*).*$/is, `$1/${MASK}`);
    const path = p.path
        .split('/')
        .map((seg) => (seg === '' || allowed(seg) ? seg : MASK))
        .join('/');
    let out = `${p.scheme}${p.host}${path}`;
    if (p.query !== null) {
        const q = p.query
            .split('&')
            .map((pair) => {
                if (pair === '') return pair;
                const eq = pair.indexOf('=');
                if (eq < 0) return allowed(pair) ? pair : MASK;
                const key = pair.slice(0, eq);
                const value = pair.slice(eq + 1);
                return `${key}=${value === '' || allowed(value) ? value : MASK}`;
            })
            .join('&');
        out += `?${q}`;
    }
    if (p.fragment !== null) out += p.fragment === '' ? '#' : `#${MASK}`;
    return out;
}

/**
 * Redact every URL in `text` (see the header). A text that is itself one URL is redacted the same
 * way. Never throws; non-string input is turned into a string first.
 */
export function redactUrl(text: string): string {
    const s = typeof text === 'string' ? text : String(text);
    return s.replace(URL_IN_TEXT_RE, (u) => redactOneUrl(u));
}

/** The whole value, and for a URL value its userinfo, path segments and query values on their own. */
function secretParts(value: string): string[] {
    const parts = [value];
    const p = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? splitUrl(value) : null;
    if (p) {
        if (p.userinfo) {
            parts.push(p.userinfo);
            for (const piece of p.userinfo.split(':')) parts.push(piece);
        }
        for (const seg of p.path.split('/')) if (seg !== '' && !allowed(seg)) parts.push(seg);
        if (p.query) {
            for (const pair of p.query.split('&')) {
                const eq = pair.indexOf('=');
                const v = eq < 0 ? pair : pair.slice(eq + 1);
                if (v !== '' && !allowed(v)) parts.push(v);
            }
        }
        if (p.fragment) parts.push(p.fragment);
    }
    // The whole value always counts; a URL part counts once it is long enough to be a credential
    // (a 1-3 character path segment is no provider key, and matching it everywhere would mangle
    // the message; inside a URL redactUrl masks it anyway).
    return parts.filter((x, i) => x !== '' && (i === 0 || x.length >= MIN_PART_LENGTH));
}

function escapeRegExp(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Phase 24 plan 24-23 Task 5 (AUD-DB-036, IN-28): a key that is secret only because its name says
 * so (isSecretEnvName's name rule: ETHERSCAN_API_KEY and the other explorer keys, any *_TOKEN,
 * *_SECRET, *_URL, ...) has its value registered only when it is at least this long, and so is each
 * URL part of it, so a short value such as "true" or "1" never masks ordinary words. The keys listed
 * in SECRET_KEYS and the RPC/WS URL keys are registered at any length, as before.
 */
const MIN_SECRET_VALUE_LENGTH = 8;

/** A hex value of at least 32 digits (a private key, an auth key), with or without its 0x prefix. */
const HEX_SECRET_RE = /^(?:0x)?[0-9a-f]{32,}$/i;

/** The forms of a value to register: a long hex value in both its 0x and its bare form (IN-28). */
function valueForms(value: string): string[] {
    if (!HEX_SECRET_RE.test(value)) return [value];
    const bare = value.replace(/^0x/i, '');
    return [`0x${bare}`, bare];
}

/**
 * Every string that must not appear, longest first (so a whole URL goes before its parts). Every key
 * isSecretEnvName names is registered (see MIN_SECRET_VALUE_LENGTH); a long hex value registers its
 * 0x and bare forms; each form also in its percent-encoded and percent-decoded forms.
 */
export function knownSecretValues(env: NodeJS.ProcessEnv = settingsEnv()): string[] {
    const found = new Set<string>();
    for (const [name, raw] of Object.entries(env)) {
        if (typeof raw !== 'string') continue;
        if (!isSecretEnvName(name)) continue;
        const listed = SECRET_KEYS.includes(name) || URL_KEY_RE.test(name);
        const value = raw.trim();
        if (value === '') continue;
        if (!listed && value.length < MIN_SECRET_VALUE_LENGTH) continue;
        for (const part of valueForms(value).flatMap((form) => secretParts(form))) {
            if (!listed && part.length < MIN_SECRET_VALUE_LENGTH) continue;
            found.add(part);
            found.add(encodeURIComponent(part));
            const decoded = safeDecode(part);
            found.add(decoded);
            found.add(encodeURIComponent(decoded));
        }
    }
    return [...found].filter((x) => x !== '').sort((a, b) => b.length - a.length);
}

/**
 * Replace every configured secret value (raw, percent-encoded or percent-decoded, any letter case)
 * found anywhere in `text` with ***. Never throws.
 */
export function redactKnownSecrets(text: string, env: NodeJS.ProcessEnv = settingsEnv()): string {
    let out = typeof text === 'string' ? text : String(text);
    for (const secret of knownSecretValues(env)) {
        out = out.replace(new RegExp(escapeRegExp(secret), 'gi'), MASK);
    }
    return out;
}

/** Both passes: the URL rule, then the configured secrets. What every operator-path message uses. */
export function redactText(text: string, env: NodeJS.ProcessEnv = settingsEnv()): string {
    return redactKnownSecrets(redactUrl(text), env);
}
