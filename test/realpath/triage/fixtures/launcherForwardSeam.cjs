'use strict';
// test/realpath/triage/fixtures/launcherForwardSeam.cjs
// Phase 24 plan 24-27 (AUD-EXIT-044, D-258): the third-party forwarding seam of the launcher worlds
// (test/realpath/triage/fixtures/deliberateLauncher.ts). Not a test file; a triage fixture, not the harness.
//
// Since AUD-EXIT-044 the boot refuses Base and Arbitrum (passthrough MEV strategy), so the launcher worlds
// run on ETH, whose Flashbots relay URL is hardcoded in the chain template (src/chainRegistry.ts,
// https://relay.flashbots.net) and which the rails refuse in a railed child (loopback only). This module is
// the same two TEST seams test/realpath/fixtures/buyKillChild.ts installs in its own process, on the
// libraries, never in src/: one getUrl function on the FetchRequest of both ethers copies (the ESM build the
// bot imports, the CommonJS build the Flashbots library requires) and one axios adapter, both of which hand
// every non-loopback request to the parent's forwarding server (test/realpath/fixtures/buyKillParent.ts
// serveThirdParty: the scenario node's relay endpoint and the scenario's axios routes, as in process) and
// nothing else. A loopback request (the RPC) goes through ethers' own getUrl unchanged. Telegram is not
// forwarded: its URL goes to axios' own adapter, and the rails refuse it, as in every railed child. So no
// request leaves the machine.
//
// It is loaded by `--require` in the bot process (src/main.ts) that scripts/deliberate-buy.ts starts:
// test/realpath/triage/fixtures/deliberateLauncherEntry.ts appends one require of a temp module (written
// by the parent, `require(<this file>).install(<forwarding URL>)`) AFTER the rails entry already on
// NODE_OPTIONS, so the rails load first in that process, and the seams are in place before the bot's
// first import. Plain CommonJS because `--require` loads it; Node 26 lets it load an ES module with
// require(), and gives the bot's later import the same copy. Each ESM build is named by its file, because
// require() of the bare package name gives the CommonJS one.

// eslint-disable-next-line @typescript-eslint/no-require-imports -- a CommonJS preload (--require) loads its modules with require
const http = require('http');

function isLoopbackUrl(url) {
    try {
        const u = new URL(url);
        return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]';
    } catch {
        return false;
    }
}

/** POST one JSON body to the parent's forwarding server and read its JSON answer. */
function forward(base, route, payload) {
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    const u = new URL(route, base);
    return new Promise((resolve, reject) => {
        const req = http.request(
            {
                host: u.hostname,
                port: Number(u.port),
                path: u.pathname,
                method: 'POST',
                agent: false,
                headers: { 'content-type': 'application/json', 'content-length': body.length, connection: 'close' },
            },
            (res) => {
                const chunks = [];
                res.on('data', (c) => chunks.push(c));
                res.on('end', () => {
                    try {
                        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
                    } catch (e) {
                        reject(e instanceof Error ? e : new Error(String(e)));
                    }
                });
                res.on('error', reject);
            },
        );
        req.on('error', reject);
        req.end(body);
    });
}

let installed = false;

/** Install both seams, forwarding to `base` (the parent's loopback forwarding server). Once per process. */
function install(base) {
    if (typeof base !== 'string' || !/^http:\/\/127\.0\.0\.1:\d+\/$/.test(base))
        throw new Error(`launcherForwardSeam: the forwarding URL is not a loopback URL: ${JSON.stringify(base)}`);
    if (installed) throw new Error('launcherForwardSeam: installed twice');
    installed = true;
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- a CommonJS preload (--require) loads its modules with require
    const ethersCjs = require('ethers');
    // The ES module builds the bot's import gets (same files, so the same module instances), by literal relative
    // paths: neither package exports these subpaths, and the spawn-site gate refuses a computed require.
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- a CommonJS preload (--require) loads its modules with require
    const ethersEsm = require('../../../../node_modules/ethers/lib.esm/index.js');
    if (ethersCjs.FetchRequest === ethersEsm.FetchRequest) throw new Error('launcherForwardSeam: one ethers copy is loaded, not the two the bot runs with');
    const own = ethersEsm.FetchRequest.createGetUrlFunc();
    const getUrl = async (req, signal) => {
        if (isLoopbackUrl(req.url)) return own(req, signal);
        const answer = await forward(base, '/fetch', {
            url: req.url,
            method: req.method || 'GET',
            body: req.body ? Buffer.from(req.body).toString('base64') : null,
        });
        return {
            statusCode: Number(answer.statusCode),
            statusMessage: String(answer.statusMessage ?? ''),
            headers: answer.headers ?? {},
            body: new Uint8Array(Buffer.from(String(answer.body ?? ''), 'base64')),
        };
    };
    for (const { FetchRequest } of [ethersEsm, ethersCjs]) FetchRequest.registerGetUrl(getUrl);
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- a CommonJS preload (--require) loads its modules with require
    const axios = require('../../../../node_modules/axios/index.js').default;
    const ownAdapter = axios.defaults.adapter;
    axios.defaults.adapter = async (config) => {
        const url = config.url ?? '';
        if (/^https:\/\/api\.telegram\.org\//.test(url)) {
            // Not forwarded: axios' own adapter, which the rails refuse (as in every railed child).
            return axios.getAdapter(ownAdapter)(config);
        }
        let data = config.data;
        if (typeof data === 'string') {
            try {
                data = JSON.parse(data);
            } catch {
                /* keep the text */
            }
        }
        const answer = await forward(base, '/axios', {
            method: (config.method ?? 'get').toLowerCase(),
            url,
            data,
            params: config.params ?? null,
            headers: { ...(config.headers ?? {}) },
        });
        const response = {
            data: answer.data,
            status: Number(answer.status),
            statusText: String(answer.statusText ?? ''),
            headers: answer.headers ?? {},
            config,
            request: {},
        };
        if (answer.error) {
            const e = answer.error;
            throw new axios.AxiosError(String(e.message ?? 'forwarded request failed'), e.code, config, {}, answer.status === undefined ? undefined : response);
        }
        return response;
    };
}

module.exports = { install };
