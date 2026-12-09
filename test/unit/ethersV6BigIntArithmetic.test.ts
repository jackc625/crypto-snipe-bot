// test/unit/ethersV6BigIntArithmetic.test.ts
// ETH6-02: Verifies that financial/wei arithmetic uses BigInt correctly.
// Tests that no ethers v5 BigNumber class or method chain remains in src/ or scripts/.
// (The runtime getGasOptions cases were deleted with that dead module, plan 25-14, AUD-TX-013.)

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

const ROOT = join(__dirname, '..', '..');

// ---------------------------------------------------------------------------
// Part A: Static analysis — scan for dangerous Number() conversions on
// variables whose names indicate wei/gas/bigint financial values.
// ---------------------------------------------------------------------------

function collectTsFiles(dir: string): string[] {
    const entries = readdirSync(dir);
    const files: string[] = [];
    for (const entry of entries) {
        const full = join(dir, entry);
        const stat = statSync(full);
        if (stat.isDirectory()) {
            files.push(...collectTsFiles(full));
        } else if (entry.endsWith('.ts')) {
            files.push(full);
        }
    }
    return files;
}

const SRC_FILES = [...collectTsFiles(join(ROOT, 'src')), ...collectTsFiles(join(ROOT, 'scripts'))];

describe('ETH6-02 (static): no BigNumber class remains in source or scripts', () => {
    it('BigNumber is not imported or referenced anywhere', () => {
        const violations: string[] = [];
        const pattern = /BigNumber/;

        for (const filePath of SRC_FILES) {
            const content = readFileSync(filePath, 'utf-8');
            const lines = content.split('\n');
            lines.forEach((line, idx) => {
                if (pattern.test(line)) {
                    violations.push(`${filePath}:${idx + 1}: ${line.trim()}`);
                }
            });
        }

        expect(violations, `BigNumber (v5) still referenced in:\n${violations.join('\n')}`).toHaveLength(0);
    });

    it('no v5 BigNumber-specific methods (.mul, .div, .sub, .isZero, .toNumber, .toBigInt, .toHexString) remain', () => {
        // Detect BigNumber-specific method chains that are NOT valid on native bigint or
        // standard JS objects. Excludes .add() which is valid on Set/Map.
        // Native bigint uses operators: *, /, +, -, >, <, ===, === 0n
        const bnMethodPattern = /\.(mul|div|sub|isZero|toBigInt|toHexString|toNumber)\s*\(/;
        const violations: string[] = [];

        for (const filePath of SRC_FILES) {
            const content = readFileSync(filePath, 'utf-8');
            const lines = content.split('\n');
            lines.forEach((line, idx) => {
                // Skip lines that are comments
                const trimmed = line.trim();
                if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
                if (bnMethodPattern.test(line)) {
                    violations.push(`${filePath}:${idx + 1}: ${line.trim()}`);
                }
            });
        }

        expect(violations, `BigNumber method chain (v5 pattern) found in:\n${violations.join('\n')}`).toHaveLength(0);
    });
});
