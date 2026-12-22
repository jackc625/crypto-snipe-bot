// test/fork/helpers/redactForkUrl.ts
// Phase 24 plan 24-04 (Pitfall 9) — the one redactor for fork failure text.
//
// The archive RPC URL in ETH_FORK_RPC_URL holds an API key. Every failure text an operator may be
// asked to paste into the chat passes through this module first:
//   - pinFork's FORK_PIN_FAILED reason (test/fork/phase24/forkResults.ts),
//   - the fork globalSetup's Hardhat compile and startup errors (test/fork/setup.ts),
//   - the HORSE replay's reset failure (test/fork/antiRugDetector.fork.test.ts),
//   - the capture script's top-level handler (scripts/fork-capture.ts),
//   - and, as the catch-all, every line a wrapped fork command prints:
//     scripts/verify-prod-untouched.ts --redact-fork-url pipes the child's stdout and stderr through
//     createForkRedactor line by line.
// forkUrlSecrets / containsForkSecret expose the same derived list to the output secret scan of
// scripts/fork-results-extract.ts (plan 24-04 Task 7), so a write of operator fork output is refused
// when it holds the key at any length, not only when a key-like run is 32+ characters.
//
// What is removed, each replaced by <redacted-fork-url>, longest first: the full URL; host plus
// path; every path segment of 8 or more characters; every query value and the userinfo parts
// (user:pass, user, pass) of 6 or more characters (the combined user:pass always); and
// encodeURIComponent of each, in upper- and lower-case hex. Then any remaining http(s)/ws(s) URL,
// plain or percent-encoded, whose host is not 127.0.0.1, localhost or ::1 (a URL from an
// unexpected source) is removed too, so a call with no URL still redacts.
//
// Like its sibling forkRpcUrl.ts this file has NO runtime imports, so it loads anywhere (the Vitest
// main process, a fork worker, a script run with plain node) without pulling in Hardhat or ethers.

const MARK = '<redacted-fork-url>';

function lowerHex(s: string): string {
    return s.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
}

/** The secret strings derived from `url`, longest first. */
function secretsOf(url: string): string[] {
    const set = new Set<string>();
    const add = (s: string | undefined, min: number) => {
        if (typeof s !== 'string' || s.length < min) return;
        set.add(s);
        const enc = encodeURIComponent(s);
        if (enc !== s) {
            set.add(enc);
            set.add(lowerHex(enc));
        }
    };
    add(url, 1);
    const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/(?:([^@/?#]*)@)?([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/.exec(url);
    if (m) {
        const [, , userinfo, host, pathPart, query, hash] = m;
        // Both groups always take part in a match (each may be empty); a missing one is a broken pattern, refused.
        if (host === undefined || pathPart === undefined) throw new Error('redactForkUrl: the URL pattern matched without its host or path group');
        add(host + pathPart + (query !== undefined ? `?${query}` : ''), 1);
        add(host + pathPart, pathPart.length > 1 ? 1 : Number.MAX_SAFE_INTEGER);
        for (const seg of pathPart.split('/')) add(seg, 8);
        if (query !== undefined) {
            add(query, 6);
            for (const kv of query.split('&')) {
                const i = kv.indexOf('=');
                add(i === -1 ? kv : kv.slice(i + 1), 6);
                if (i !== -1) {
                    try {
                        add(decodeURIComponent(kv.slice(i + 1)), 6);
                    } catch {
                        /* not percent-encoded */
                    }
                }
            }
        }
        if (hash) add(hash, 6);
        if (userinfo) {
            add(userinfo, 1);
            const i = userinfo.indexOf(':');
            if (i !== -1) {
                add(userinfo.slice(0, i), 6);
                add(userinfo.slice(i + 1), 6);
            } else add(userinfo, 6);
        }
    }
    return [...set].sort((a, b) => b.length - a.length);
}

function isLoopbackHost(rest: string): boolean {
    // rest is what follows "://": [userinfo@]host[:port][/...]
    const afterUser = rest.replace(/^[^@/?#]*@/, '');
    const host = afterUser.startsWith('[') ? afterUser.slice(0, afterUser.indexOf(']') + 1) : afterUser.split(/[:/?#]/)[0];
    // split() always returns at least one element; a missing one is refused, never read as a host.
    if (host === undefined) throw new Error('redactForkUrl: no host part in the URL');
    const h = host.toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '[::1]';
}

const PLAIN_URL_RE = /\b(?:https?|wss?):\/\/[^\s"'<>`]+/gi;
const ENCODED_URL_RE = /\b(?:https?|wss?)%3a%2f%2f[^\s"'<>`&]+/gi;

function removeOtherUrls(text: string): string {
    let out = text.replace(PLAIN_URL_RE, (u) => (isLoopbackHost(u.slice(u.indexOf('://') + 3)) ? u : MARK));
    out = out.replace(ENCODED_URL_RE, (u) => {
        let decoded = u;
        try {
            decoded = decodeURIComponent(u);
        } catch {
            return MARK;
        }
        const i = decoded.indexOf('://');
        return i !== -1 && isLoopbackHost(decoded.slice(i + 3)) ? u : MARK;
    });
    return out;
}

/**
 * The secret strings derived from the fork URL (the same list redactForkSecret removes), longest
 * first; empty for no URL. Plan 24-04 Task 7: the output secret scan (scripts/fork-results-extract.ts)
 * refuses any string holding one of them, at any length, before operator fork output is written.
 */
export function forkUrlSecrets(url?: string): string[] {
    return typeof url === 'string' && url !== '' ? secretsOf(url) : [];
}

/** A caller's text as a string: an error path can hand over a value that is not one at run time. */
function textOf(value: unknown): string {
    return String(value);
}

/** True when `text` holds the fork URL or one of its derived parts (never says which). */
export function containsForkSecret(text: string, url?: string): boolean {
    const s = textOf(text);
    return forkUrlSecrets(url).some((secret) => s.includes(secret));
}

/** `text` with the fork URL (when given), its parts and any other non-loopback URL removed. */
export function redactForkSecret(text: string, url?: string): string {
    let out = textOf(text);
    if (typeof url === 'string' && url !== '') {
        for (const s of secretsOf(url)) out = out.split(s).join(MARK);
    }
    return removeOtherUrls(out);
}

function collect(v: unknown, parts: string[], seen: Set<unknown>, depth: number): void {
    if (v === null || v === undefined || depth > 4) return;
    if (typeof v === 'string') {
        if (v !== '') parts.push(v);
        return;
    }
    if (typeof v !== 'object') {
        if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') parts.push(String(v));
        return;
    }
    if (seen.has(v)) return;
    seen.add(v);
    const o = v as Record<string, unknown>;
    if (v instanceof Error || typeof o.message === 'string') {
        if (typeof o.message === 'string' && o.message !== '') parts.push(o.message);
        if (typeof o.shortMessage === 'string') parts.push(o.shortMessage);
        if (typeof o.code === 'string' || typeof o.code === 'number') parts.push(`code=${String(o.code)}`);
        if (o.info !== undefined) collect(o.info, parts, seen, depth + 1);
        if (o.error !== undefined) collect(o.error, parts, seen, depth + 1);
        if (o.cause !== undefined) collect(o.cause, parts, seen, depth + 1);
        if (typeof o.stack === 'string') {
            const first = o.stack.split('\n')[0];
            if (first && !parts.includes(first)) parts.push(first);
        }
        if (typeof o.stdout === 'string' || bufferLike(o.stdout)) parts.push(String(o.stdout));
        if (typeof o.stderr === 'string' || bufferLike(o.stderr)) parts.push(String(o.stderr));
        return;
    }
    // A plain object (an ethers `info`, a JSON-RPC `error`): every string value, nested.
    for (const x of Object.values(o)) collect(x, parts, seen, depth + 1);
}

function bufferLike(v: unknown): boolean {
    return (
        v !== null &&
        typeof v === 'object' &&
        typeof (v as { toString?: unknown }).toString === 'function' &&
        typeof (v as { length?: unknown }).length === 'number' &&
        !Array.isArray(v)
    );
}

/** One line of error text (message, shortMessage, info, error, cause, first stack line) with the fork URL removed. */
export function redactForkError(err: unknown, url?: string): string {
    const parts: string[] = [];
    collect(err, parts, new Set(), 0);
    const unique: string[] = [];
    for (const p of parts) {
        const flat = p.replace(/\s*[\r\n]+\s*/g, ' ').trim();
        if (flat !== '' && !unique.includes(flat)) unique.push(flat);
    }
    return redactForkSecret(unique.length ? unique.join(' | ') : String(err), url).replace(/[\r\n]+/g, ' ');
}

/** A line-buffered redactor for a text stream: push(chunk) returns the redacted complete lines; flush() the rest. */
export interface ForkRedactor {
    push(chunk: string): string;
    flush(): string;
}

/**
 * Holds at most one partial line (until its newline or flush), so a URL or key split across two
 * chunks is still redacted; every complete line goes through redactForkSecret.
 */
export function createForkRedactor(url?: string): ForkRedactor {
    let pending = '';
    return {
        push(chunk: string): string {
            pending += chunk;
            const nl = pending.lastIndexOf('\n');
            if (nl === -1) return '';
            const complete = pending.slice(0, nl + 1);
            pending = pending.slice(nl + 1);
            return complete
                .split('\n')
                .map((line, i, all) => (i === all.length - 1 ? line : redactForkSecret(line, url)))
                .join('\n');
        },
        flush(): string {
            const rest = pending;
            pending = '';
            return rest === '' ? '' : redactForkSecret(rest, url);
        },
    };
}
