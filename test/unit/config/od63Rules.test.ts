// test/unit/config/od63Rules.test.ts
//
// Phase 27 plan 27-17 (QUAL-04; OD-63 ruled typed-schema, D-25; AC-28, NAC-8; AUD-DB-011): the OD-63
// behavior rules of the config module.
//
// AC-28, the eth RPC URL: ETH_RPC_URL is the documented key, required when eth is enabled, and
// ALCHEMY_URL is its alias, read only when ETH_RPC_URL is unset or blank. One resolver in the config
// module (resolveEthRpcUrl) gives every reader, the bot and every script, the same value. When both
// are set and differ, ETH_RPC_URL wins and the preflight's settings stage warns once, naming both keys
// and neither value (NAC-8: an RPC URL can carry an API key).

import { describe, expect, it } from 'vitest';
import * as ts from 'typescript';
import * as config from '../../../src/config/envNumber.ts';
import { validateCrossEnvRules } from '../../../src/ops/preflight/index.ts';
import { loadRepoModules, moduleGroupExporting } from '../../helpers/sourceGraph.ts';

// Distinctive, inert values (never dialed): a refusal or a warning that printed one would show it.
const ETH_URL = 'https://eth-primary.example.invalid/v2/SENTINEL-ETH-KEY-0123';
const ALIAS_URL = 'https://alias.example.invalid/v2/SENTINEL-ALIAS-KEY-4567';

/** The OD-63 readers of the config surface (asserted present, so a missing one fails as an assertion). */
interface Od63Surface {
    missingRequiredSettings(env?: NodeJS.ProcessEnv): string[];
    resolveEthRpcUrl(env?: NodeJS.ProcessEnv): string | undefined;
}
function od63(): Od63Surface {
    for (const name of ['missingRequiredSettings', 'resolveEthRpcUrl'])
        expect(typeof (config as Record<string, unknown>)[name], `the config module exports ${name}`).toBe('function');
    return config as unknown as Od63Surface;
}
const missingRequiredSettings = (env: NodeJS.ProcessEnv): string[] => od63().missingRequiredSettings(env);
const resolveEthRpcUrl = (env: NodeJS.ProcessEnv): string | undefined => od63().resolveEthRpcUrl(env);
const { collectEnvProblems } = config;

/** The test process's env (test/.env.test, every required key set) with the given keys set or removed. */
function envWith(over: Record<string, string | undefined>): NodeJS.ProcessEnv {
    const e: NodeJS.ProcessEnv = { ...process.env };
    for (const [k, v] of Object.entries(over)) {
        if (v === undefined) delete e[k];
        else e[k] = v;
    }
    return e;
}

/** The boot's missing-key lines that concern the eth RPC URL. */
const ethRpcMissing = (env: NodeJS.ProcessEnv): string[] =>
    missingRequiredSettings(env).filter((line) => line.startsWith('ETH_RPC_URL') || line.startsWith('ALCHEMY_URL'));

/** The preflight's settings-stage warnings that concern the eth RPC URL. */
const ethRpcWarnings = (env: NodeJS.ProcessEnv): Array<{ key: string; message: string }> =>
    collectEnvProblems(env).warnings.filter((w) => w.key === 'ETH_RPC_URL' || w.key === 'ALCHEMY_URL');

describe('AC-28: ETH_RPC_URL is required when eth is enabled, with ALCHEMY_URL as its alias (OD-63, AUD-DB-011)', () => {
    it('eth enabled, ETH_RPC_URL set, ALCHEMY_URL unset: boots, and ETH_RPC_URL is the eth RPC URL', () => {
        const env = envWith({ ENABLED_CHAINS: 'eth', ETH_RPC_URL: ETH_URL, ALCHEMY_URL: undefined });
        expect(ethRpcMissing(env)).toEqual([]);
        expect(resolveEthRpcUrl(env)).toBe(ETH_URL);
        expect(ethRpcWarnings(env)).toEqual([]);
    });

    it("eth enabled, only ALCHEMY_URL set: boots, and ALCHEMY_URL's value is the eth RPC URL", () => {
        for (const unsetForm of [undefined, '', '   ']) {
            const env = envWith({ ENABLED_CHAINS: 'eth', ETH_RPC_URL: unsetForm, ALCHEMY_URL: ALIAS_URL });
            expect(ethRpcMissing(env), `ETH_RPC_URL ${JSON.stringify(unsetForm)}`).toEqual([]);
            expect(resolveEthRpcUrl(env), `ETH_RPC_URL ${JSON.stringify(unsetForm)}`).toBe(ALIAS_URL);
            expect(ethRpcWarnings(env)).toEqual([]);
        }
    });

    it('eth enabled, neither set: refused with a message naming ETH_RPC_URL and its alias ALCHEMY_URL, and no value', () => {
        for (const enabled of ['eth', 'eth,bsc', undefined, '']) {
            for (const unsetForm of [undefined, '', '  ']) {
                const env = envWith({ ENABLED_CHAINS: enabled, ETH_RPC_URL: unsetForm, ALCHEMY_URL: unsetForm });
                const lines = ethRpcMissing(env);
                expect(lines, `ENABLED_CHAINS ${JSON.stringify(enabled)}, both ${JSON.stringify(unsetForm)}`).toHaveLength(1);
                expect(lines[0]).toMatch(/^ETH_RPC_URL: /);
                expect(lines[0]).toContain('ALCHEMY_URL');
                expect(lines[0]).not.toMatch(/https?:|wss?:/);
                expect(resolveEthRpcUrl(env)).toBeUndefined();
            }
        }
    });

    it('eth not enabled, neither set: not required', () => {
        const env = envWith({ ENABLED_CHAINS: 'bsc', ETH_RPC_URL: undefined, ALCHEMY_URL: undefined });
        expect(ethRpcMissing(env)).toEqual([]);
    });

    it('both set and different: ETH_RPC_URL is used, and the preflight warns once, naming both keys and neither value', () => {
        const env = envWith({ ENABLED_CHAINS: 'eth', ETH_RPC_URL: ETH_URL, ALCHEMY_URL: ALIAS_URL });
        expect(resolveEthRpcUrl(env)).toBe(ETH_URL);
        expect(ethRpcMissing(env)).toEqual([]);
        const warnings = ethRpcWarnings(env);
        expect(warnings).toHaveLength(1);
        expect(warnings[0].key).toBe('ETH_RPC_URL');
        expect(warnings[0].message).toContain('ETH_RPC_URL');
        expect(warnings[0].message).toContain('ALCHEMY_URL');
        // NAC-8: no part of either value, anywhere in the settings stage's output.
        const all = JSON.stringify(collectEnvProblems(env));
        for (const secret of [ETH_URL, ALIAS_URL, 'SENTINEL-ETH-KEY', 'SENTINEL-ALIAS-KEY', 'example.invalid']) expect(all).not.toContain(secret);
        // The same value under both keys is no conflict.
        expect(ethRpcWarnings(envWith({ ETH_RPC_URL: ETH_URL, ALCHEMY_URL: ETH_URL }))).toEqual([]);
    });

    it("the bot's preflight cross-env rule accepts an ALCHEMY_URL-only setup and refuses one with neither key", () => {
        const saved = { ENABLED_CHAINS: process.env.ENABLED_CHAINS, ETH_RPC_URL: process.env.ETH_RPC_URL, ALCHEMY_URL: process.env.ALCHEMY_URL };
        const rpcRule = () => validateCrossEnvRules().filter((r) => (r.details as { rule?: string } | undefined)?.rule === 'per-chain-rpc-url');
        try {
            process.env.ENABLED_CHAINS = 'eth';
            delete process.env.ETH_RPC_URL;
            process.env.ALCHEMY_URL = ALIAS_URL;
            expect(rpcRule()).toEqual([]);
            delete process.env.ALCHEMY_URL;
            const refused = rpcRule();
            expect(refused).toHaveLength(1);
            expect(refused[0].reason).toContain('ETH_RPC_URL');
            expect(refused[0].reason).toContain('ALCHEMY_URL');
        } finally {
            for (const [k, v] of Object.entries(saved)) {
                if (v === undefined) delete process.env[k];
                else process.env[k] = v;
            }
        }
    });

    it('invariant: outside the config module nothing reads ALCHEMY_URL; the chain registry and the scripts take the eth RPC URL from resolveEthRpcUrl', () => {
        const mods = loadRepoModules(['src', 'scripts']);
        const inConfig = (file: string): boolean => file.startsWith('src/config/');
        const aliasReads: string[] = [];
        const resolverCallers = new Set<string>();
        for (const m of mods.values()) {
            const visit = (node: ts.Node): void => {
                if (ts.isCallExpression(node)) {
                    const callee = node.expression.getText(m.sf);
                    if (callee === 'resolveEthRpcUrl' || callee.endsWith('.resolveEthRpcUrl')) resolverCallers.add(m.file);
                    if (!inConfig(m.file) && node.arguments.some((a) => ts.isStringLiteralLike(a) && a.text === 'ALCHEMY_URL')) {
                        const { line } = m.sf.getLineAndCharacterOfPosition(node.getStart(m.sf));
                        aliasReads.push(`${m.file}:${line + 1}`);
                    }
                }
                ts.forEachChild(node, visit);
            };
            visit(m.sf);
        }
        expect(aliasReads, 'a read of ALCHEMY_URL outside the config module').toEqual([]);
        const registry = moduleGroupExporting(mods, 'buildChainRegistry');
        expect(
            registry.members.some((m) => resolverCallers.has(m.file)),
            'the chain registry resolves the eth RPC URL through resolveEthRpcUrl',
        ).toBe(true);
        expect([...resolverCallers].filter((f) => f.startsWith('scripts/')).length, 'scripts that read the eth RPC URL use the resolver').toBeGreaterThan(0);
    });
});
