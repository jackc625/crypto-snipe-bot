// test/unit/manifest.test.ts
//
// Phase 25 plans 25-20 and 25-24 (R12, R13, AC-38, AC-39; AUD-ROOT-007): the root manifest. No
// `main` (it named a dist/index.js that never existed), the project's name and version, an
// engines.node floor equal to the exact Node in .nvmrc (which CI's setup-node reads), an npm
// packageManager pin on the npm major that Node ships, none of the audited unused Hardhat/typechain
// dev dependencies at the root (they live in contracts/ since 25-10), and @types/express in
// devDependencies only.

import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

interface Manifest {
    name?: string;
    version?: string;
    main?: string;
    engines?: { node?: string };
    packageManager?: string;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
}

const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as Manifest;
const nvmrc = fs.readFileSync(path.join(REPO_ROOT, '.nvmrc'), 'utf8');

const SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;
const allNames = (): string[] => SECTIONS.flatMap((s) => Object.keys(pkg[s] ?? {}));

// AC-39: the audited unused dev dependencies, by exact name or scope.
const BANNED_EXACT = ['hardhat', 'typechain', 'chai', '@types/chai', '@types/mocha', 'hardhat-gas-reporter', 'solidity-coverage'];
const BANNED_SCOPES = ['@nomicfoundation/', '@typechain/'];

describe('root package.json (AC-38, AC-39)', () => {
    it('has no main, and is crypto-snipe-bot 1.0.0', () => {
        expect(Object.prototype.hasOwnProperty.call(pkg, 'main')).toBe(false);
        expect(pkg.name).toBe('crypto-snipe-bot');
        expect(pkg.version).toBe('1.0.0');
    });

    it('.nvmrc holds exactly one Node 26 version, and engines.node is the floor at that version', () => {
        expect(nvmrc).toBe('26.15.0\n');
        expect(pkg.engines?.node).toBe(`>=${nvmrc.trim()}`);
    });

    it('packageManager pins npm 11 (the npm major Node 26 ships, which CI uses through .nvmrc)', () => {
        expect(pkg.packageManager).toMatch(/^npm@11\.\d+\.\d+$/);
        expect(pkg.packageManager).toBe('npm@11.21.3');
    });

    it('carries none of the audited unused Hardhat / typechain / chai / mocha dev dependencies', () => {
        const names = allNames();
        expect(names.filter((n) => BANNED_EXACT.includes(n) || BANNED_SCOPES.some((s) => n.startsWith(s)))).toEqual([]);
    });

    it('@types/express is in devDependencies only', () => {
        expect(pkg.devDependencies?.['@types/express']).toBeDefined();
        expect(SECTIONS.filter((s) => s !== 'devDependencies' && pkg[s]?.['@types/express'] !== undefined)).toEqual([]);
    });
});
