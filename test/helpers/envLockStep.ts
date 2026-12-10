// test/helpers/envLockStep.ts
//
// The .env.example / test/.env.test lock-step rule (plans 25-11 and 25-12, AC-25), written once:
// test/.env.test holds the .env.example keys less the rails' essential keys, plus exactly the
// TEST_ONLY_KEYS. An essential key is matched as the rails match it (test/rails/core.cjs keyEq):
// case-insensitively on win32, exactly elsewhere. Used by test/unit/envExampleReadSync.test.ts and
// test/unit/rails/envExampleSync.test.ts (25-REVIEW IN-56: the two used to carry their own copies,
// with different key-case handling). test/rails/selfcheck.cjs runs under plain Node and keeps its
// own copy with the same matching.
//
// Pure: dotenv's parse of the texts given, never a file read and never a write to process.env.

import * as dotenv from 'dotenv';

/** The lock-step problems between .env.example and test/.env.test texts (empty when in step). */
export function lockStepProblems(
    exampleText: string,
    sentinelText: string,
    testOnly: Readonly<Record<string, string>>,
    essential: readonly string[],
): string[] {
    const example = Object.keys(dotenv.parse(exampleText));
    const sentinels = Object.keys(dotenv.parse(sentinelText));
    const isEssential = (k: string) => essential.some((e) => (process.platform === 'win32' ? e.toUpperCase() === k.toUpperCase() : e === k));
    const problems: string[] = [];
    for (const k of example) if (!isEssential(k) && !sentinels.includes(k)) problems.push(`${k}: in .env.example but not in test/.env.test`);
    for (const k of example) if (isEssential(k) && sentinels.includes(k)) problems.push(`${k}: a rails essential key; test/.env.test may not set it`);
    for (const k of sentinels)
        if (!example.includes(k) && !(k in testOnly)) problems.push(`${k}: in test/.env.test but neither in .env.example nor a TEST_ONLY_KEYS key`);
    for (const k of Object.keys(testOnly)) {
        if (example.includes(k)) problems.push(`${k}: a TEST_ONLY_KEYS key is listed in .env.example`);
        if (!sentinels.includes(k)) problems.push(`${k}: a TEST_ONLY_KEYS key is missing from test/.env.test`);
    }
    return problems;
}
