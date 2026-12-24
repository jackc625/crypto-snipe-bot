// test/unit/ethersV6ToolboxConfig.test.ts
// ETH6-04: Verifies Hardhat v6 toolbox configuration is valid.
// Checks:
// (1) ethers 6.17+ is installed (package.json dependency)
// (2) contracts/hardhat.config.ts imports @nomicfoundation/hardhat-toolbox (v6 toolbox)
// (3) eslint.config.mjs has the restrict-plus-operands rule
// (4) No @nomiclabs/* packages remain in package.json
// (5) tsconfig.json targets ES2022 for full BigInt support
//
// Phase 25 plan 25-10 (R11, HH-01): Hardhat and its toolbox live in the contracts/ package, so the
// toolbox and hardhat-ethers version checks read contracts/package.json and the config checks read
// contracts/hardhat.config.ts. The ethers check stays on the root package.json (the bot's ethers).

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import ts from 'typescript';

const ROOT = join(import.meta.dirname, '..', '..');

function readFile(relPath: string): string {
    return readFileSync(join(ROOT, relPath), 'utf-8');
}

function readJson(relPath: string): Record<string, unknown> {
    return JSON.parse(readFile(relPath)) as Record<string, unknown>;
}

describe('ETH6-04: Hardhat v6 toolbox configuration is valid', () => {
    describe('package.json — dependency versions', () => {
        it('ethers is installed at version 6.17.0', () => {
            const pkg = readJson('package.json') as {
                dependencies?: Record<string, string>;
                devDependencies?: Record<string, string>;
            };
            const ethersVersion = pkg.dependencies?.['ethers'] ?? pkg.devDependencies?.['ethers'];

            expect(ethersVersion).toBeDefined();
            // Must start with 6.17 (exact pin or caret/tilde prefix)
            expect(ethersVersion).toMatch(/^[\^~]?6\.17\./);
        });

        it('@nomicfoundation/hardhat-toolbox is installed at v6 (contracts/ package)', () => {
            const pkg = readJson('contracts/package.json') as {
                devDependencies?: Record<string, string>;
            };
            const toolboxVersion = pkg.devDependencies?.['@nomicfoundation/hardhat-toolbox'];

            expect(toolboxVersion).toBeDefined();
            // Must be major version 6
            expect(toolboxVersion).toMatch(/^[\^~]?6\./);
        });

        it('@nomicfoundation/hardhat-ethers is installed at v3 (ethers v6 adapter, contracts/ package)', () => {
            const pkg = readJson('contracts/package.json') as {
                devDependencies?: Record<string, string>;
            };
            const hardhatEthersVersion = pkg.devDependencies?.['@nomicfoundation/hardhat-ethers'];

            expect(hardhatEthersVersion).toBeDefined();
            // Must be major version 3 (the v6-compatible adapter)
            expect(hardhatEthersVersion).toMatch(/^[\^~]?3\./);
        });

        // 25-REVIEW WR-52: Hardhat and its plugins live in contracts/ since 25-10, so the ethers-v5
        // Hardhat stack is checked in BOTH manifests (the root alone can no longer hold it).
        const MANIFESTS = ['package.json', 'contracts/package.json'] as const;
        const depNames = (manifest: string): string[] => {
            const pkg = readJson(manifest) as {
                dependencies?: Record<string, string>;
                devDependencies?: Record<string, string>;
            };
            return [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];
        };

        it.each(MANIFESTS)('no @nomiclabs/* packages remain in %s dependencies or devDependencies', (manifest) => {
            const v5Packages = depNames(manifest).filter((name) => name.startsWith('@nomiclabs/'));
            expect(v5Packages, `Found legacy @nomiclabs/* packages in ${manifest}: ${v5Packages.join(', ')}`).toHaveLength(0);
        });

        it.each(MANIFESTS)('ethereum-waffle is not installed (%s)', (manifest) => {
            expect(depNames(manifest), manifest).not.toContain('ethereum-waffle');
        });

        // Phase 26 (D-18, D-03): ESLint 10, and both pinned to an exact version, since typescript-eslint's
        // strict presets are not stable under semver.
        it('eslint 10 and typescript-eslint 8 are installed at exact versions', () => {
            const pkg = readJson('package.json') as {
                devDependencies?: Record<string, string>;
            };
            const eslintVersion = pkg.devDependencies?.['eslint'];
            const tsEslintVersion = pkg.devDependencies?.['typescript-eslint'];

            expect(eslintVersion).toBeDefined();
            expect(eslintVersion).toMatch(/^10\.\d+\.\d+$/);

            expect(tsEslintVersion).toBeDefined();
            expect(tsEslintVersion).toMatch(/^8\.\d+\.\d+$/);
        });
    });

    describe('contracts/hardhat.config.ts — toolbox import', () => {
        it('imports @nomicfoundation/hardhat-toolbox (v6 toolbox)', () => {
            const content = readFile('contracts/hardhat.config.ts');
            expect(content).toContain('@nomicfoundation/hardhat-toolbox');
        });

        it('does not import any @nomiclabs/* package', () => {
            const content = readFile('contracts/hardhat.config.ts');
            expect(content).not.toMatch(/@nomiclabs\//);
        });
    });

    describe('eslint.config.mjs — BigInt safety rule', () => {
        it('imports typescript-eslint', () => {
            const content = readFile('eslint.config.mjs');
            expect(content).toContain("from 'typescript-eslint'");
        });

        it('has restrict-plus-operands rule configured', () => {
            const content = readFile('eslint.config.mjs');
            expect(content).toContain('restrict-plus-operands');
        });

        it('restrict-plus-operands is set to error severity', () => {
            const content = readFile('eslint.config.mjs');
            // The rule must appear as 'error' not just 'warn'
            expect(content).toMatch(/'@typescript-eslint\/restrict-plus-operands'\s*:\s*\[\s*'error'/);
        });
    });

    describe('tsconfig.json — ES2022 target for BigInt support', () => {
        it('targets ES2022', () => {
            // tsconfig.json carries comments (Phase 26, D-16), so it is read as TypeScript reads it.
            const parsed = ts.readConfigFile(join(ROOT, 'tsconfig.json'), (p) => ts.sys.readFile(p));
            expect(parsed.error).toBeUndefined();
            const tsconfig = parsed.config as {
                compilerOptions?: { target?: string };
            };
            expect(tsconfig.compilerOptions?.target).toBe('ES2022');
        });
    });
});
