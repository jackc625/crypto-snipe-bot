// test/unit/rails/hardhatChildEnv.test.ts
// Phase 22 plan 22-11 — SAFE-02 D-03 / AC-17: the exempt Hardhat child is launched railed, with
// a sanitized env, so the Hardhat config's dotenv.config() (contracts/hardhat.config.ts since plan
// 25-10) is blocked and the real deploy key and RPC values never enter it. Never calls setup() and
// never starts Hardhat: the first real launch is obligation UFV-04 (owner Phase 25).
//
// Phase 25 plan 25-05 (R10, AC-27, AUD-TESTI-017): the built env holds no PRIVATE_KEY,
// DEPLOY_PRIVATE_KEY or ALCHEMY_URL key at all, whatever the parent sets. Inside the child the
// unchanged fork rails still install the inert test/.env.test sentinels (case (b)).

import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
import { buildHardhatChildEnv } from '../../fork/helpers/hardhatChildEnv.ts';
import { readSentinels, REPO_ROOT, spawnRailedChild } from '../../rails/spawnRailedChild.ts';
import { must } from '../../helpers/must.ts';

const SETUP_FORK = path.join(REPO_ROOT, 'test', 'rails', 'setup-fork.cjs');
// AC-27: the three secret-shaped keys no Hardhat child env may hold, sentinel or not.
const DROPPED_KEYS = Object.freeze(['PRIVATE_KEY', 'DEPLOY_PRIVATE_KEY', 'ALCHEMY_URL']);

describe('buildHardhatChildEnv', () => {
    const sentinels = readSentinels();
    const planted: NodeJS.ProcessEnv = {
        ETH_FORK_RPC_URL: 'http://127.0.0.1:9/hh-marker',
        ALLOW_REAL_MAINNET: '1',
        PRIVATE_KEY: 'planted-private-key-not-sentinel',
        DEPLOY_PRIVATE_KEY: 'planted-not-sentinel',
        ALCHEMY_URL: 'http://127.0.0.1:9/alchemy-planted',
        SOME_OTHER_VAR: 'x',
        NODE_OPTIONS: '--require ./planted-preload.cjs',
        PATH: '/planted/path',
        TEMP: '/planted/temp',
    };

    it('AC-27: (a) holds no PRIVATE_KEY, DEPLOY_PRIVATE_KEY or ALCHEMY_URL whatever the parent sets, keeps the two shell keys, drops anything else, and loads the fork rails', () => {
        const env = buildHardhatChildEnv(planted);
        for (const key of DROPPED_KEYS) expect(key in env, key).toBe(false);
        expect(env.ETH_FORK_RPC_URL).toBe('http://127.0.0.1:9/hh-marker');
        expect(env.ALLOW_REAL_MAINNET).toBe('1');
        expect('SOME_OTHER_VAR' in env).toBe(false);
        expect(env.PATH).toBe('/planted/path');
        expect(env.TEMP).toBe('/planted/temp');
        expect(env.NODE_OPTIONS).toBe(`--require ${JSON.stringify(SETUP_FORK)}`);
        expect(path.isAbsolute(SETUP_FORK)).toBe(true);
    });

    it('AC-27: (a) contains every test/.env.test key except PRIVATE_KEY, DEPLOY_PRIVATE_KEY and ALCHEMY_URL, and leaves the shell keys at their sentinels when the shell has none', () => {
        // The sentinel file must define the three keys, or the absence check below proves nothing.
        for (const key of DROPPED_KEYS) expect(key in sentinels, key).toBe(true);
        const env = buildHardhatChildEnv({ PATH: '/planted/path' });
        for (const key of Object.keys(sentinels)) expect(key in env, key).toBe(!DROPPED_KEYS.includes(key));
        expect(env.ETH_FORK_RPC_URL).toBe(sentinels.ETH_FORK_RPC_URL);
        expect(env.ALLOW_REAL_MAINNET).toBe(sentinels.ALLOW_REAL_MAINNET);
    });

    it('(a) an empty shell value does not overwrite the sentinel', () => {
        const env = buildHardhatChildEnv({ ETH_FORK_RPC_URL: '', ALLOW_REAL_MAINNET: '' });
        expect(env.ETH_FORK_RPC_URL).toBe(sentinels.ETH_FORK_RPC_URL);
        expect(env.ALLOW_REAL_MAINNET).toBe(sentinels.ALLOW_REAL_MAINNET);
    });

    it('(b) a child under the same preload has its .env read blocked and a sentinel private key', () => {
        const result = spawnRailedChild(process.execPath, ['test/rails/probes/childProbe.cjs', '--dotenv-gate'], { railsEntry: 'setup-fork' });
        expect(result.status).toBe(0);
        const out = JSON.parse(result.stdout.trim()) as {
            rails: { mode: string; envBlockInstalled: boolean };
            dotenvGate: string;
            ledger: { kinds: string[] };
            env: Record<string, string | undefined>;
            forkShell: Record<string, string | undefined>;
        };
        expect(out.rails.mode).toBe('fork');
        expect(out.rails.envBlockInstalled).toBe(true);
        expect(out.dotenvGate).toBe('attempted');
        expect(out.ledger.kinds).toContain('env-read-blocked');
        expect(out.env.PRIVATE_KEY).toBe(sentinels.PRIVATE_KEY);
        // The planted fake .env set this to 1; the block keeps it out of the process.
        expect(out.forkShell.ALLOW_REAL_MAINNET).not.toBe('1');
    }, 30_000);
});

describe('test/fork/setup.ts child launches (AST, setup() is never called)', () => {
    const file = path.join(REPO_ROOT, 'test', 'fork', 'setup.ts');
    const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

    function collect(): { calls: ts.CallExpression[]; parentEnvSpreads: number } {
        const calls: ts.CallExpression[] = [];
        let parentEnvSpreads = 0;
        const visit = (node: ts.Node): void => {
            if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && (node.expression.text === 'execSync' || node.expression.text === 'spawn'))
                calls.push(node);
            if ((ts.isSpreadAssignment(node) || ts.isSpreadElement(node)) && node.expression.getText(sf).replace(/\s+/g, '') === 'process.env')
                parentEnvSpreads += 1;
            ts.forEachChild(node, visit);
        };
        visit(sf);
        return { calls, parentEnvSpreads };
    }

    it('(c) every execSync/spawn except taskkill passes env: buildHardhatChildEnv(...)', () => {
        const { calls } = collect();
        const hardhatCalls = calls.filter((c) => !must(c.arguments[0], 'the command argument').getText(sf).includes('taskkill'));
        expect(hardhatCalls.length).toBeGreaterThanOrEqual(2);
        for (const call of hardhatCalls) {
            const opts = must(call.arguments[call.arguments.length - 1], 'the options argument');
            expect(ts.isObjectLiteralExpression(opts)).toBe(true);
            const envProp = (opts as ts.ObjectLiteralExpression).properties.find(
                (p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && p.name.getText(sf) === 'env',
            );
            expect(envProp, call.getText(sf)).toBeDefined();
            const value = must(envProp, 'the env property').initializer;
            expect(ts.isCallExpression(value) && value.expression.getText(sf) === 'buildHardhatChildEnv').toBe(true);
        }
    });

    it('(c) no object in the file spreads the parent env', () => {
        expect(collect().parentEnvSpreads).toBe(0);
    });

    // Plan 25-10 (R11, HH-01): Hardhat lives in the contracts/ package, so the compile and the
    // node both run with cwd path.resolve(import.meta.dirname, '..', '..', 'contracts') (setup.ts is in
    // test/fork/, so that is <repo>/contracts).
    it('(d) the compile and the node launch both run with cwd contracts/', () => {
        const { calls } = collect();
        const hardhatCalls = calls.filter((c) => !must(c.arguments[0], 'the command argument').getText(sf).includes('taskkill'));
        const launches = hardhatCalls.map((c) => c.getText(sf).replace(/\s+/g, ' '));
        expect(launches.some((t) => t.startsWith("execSync('npx hardhat compile"))).toBe(true);
        // 25-REVIEW PRE-D2: the node launch runs Hardhat's own CLI under this Node with no shell, and the
        // archive URL is not on its command line (the node forks from ETH_FORK_RPC_URL in the child env).
        const nodeLaunch = launches.find((t) => t.startsWith("spawn(process.execPath, [path.join(hardhatPkgDir, hardhatBin), 'node'"));
        expect(nodeLaunch, 'the Hardhat node launch').toBeDefined();
        expect(nodeLaunch).toContain('shell: false');
        expect(nodeLaunch).not.toContain('--fork');
        expect(nodeLaunch).not.toContain('rpcUrl');
        for (const call of hardhatCalls) {
            const opts = must(call.arguments[call.arguments.length - 1], 'the options argument') as ts.ObjectLiteralExpression;
            const cwdProp = opts.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && p.name.getText(sf) === 'cwd');
            expect(cwdProp, call.getText(sf)).toBeDefined();
            expect(must(cwdProp, 'the cwd property').initializer.getText(sf).replace(/\s+/g, '')).toBe(
                "path.resolve(import.meta.dirname,'..','..','contracts')",
            );
        }
        expect(path.resolve(path.dirname(file), '..', '..', 'contracts')).toBe(path.join(REPO_ROOT, 'contracts'));
    });
});
