// test/helpers/botModules.ts
//
// Phase 27 plan 27-12 (STRUCT-01, CONTEXT D-29, 27-PLACEMENT.md 5.4): the test-side view of src/bot.ts
// while it dissolves into infra/, safety/, execution/, detection/ and app/ modules. bot.ts has no
// surface to keep (D-ROLLBACK: no shim), so every test, fixture and harness file that used to load
// src/bot.ts loads this view instead, and keeps reading the same member names from one object.
//
// loadBotModules() dynamic-imports every module in loadNamespaces(), in list order, and returns one object
// with a getter per exported member, so a member reads the module's live binding exactly as a
// namespace import did. A member name exported by two listed modules is refused: the view never picks
// one of two values silently. The list starts with src/bot.ts, so the view loads the same module graph
// in the same order as `import('src/bot.ts')` did; each bot.ts split commit only adds the modules it
// creates (the 27-03 judge's composition-list rule), and BotModules gains the same members.
//
// Under Vitest the import goes through the test's module registry (vi.mock / vi.doMock /
// vi.resetModules apply as before); under plain Node (the railed child fixtures) it is Node's own
// import, relative to this file.

/**
 * The bot's modules in load order, each with the repo path the duplicate-name refusal names. Each import() names
 * its module literally, so its namespace keeps its type; the elements are evaluated in order, each import awaited
 * before the next starts.
 */
async function loadNamespaces() {
    return [
        ['src/app/orchestrator.ts', await import('../../src/app/orchestrator.ts')],
        ['src/infra/botLog.ts', await import('../../src/infra/botLog.ts')],
        ['src/infra/escalate.ts', await import('../../src/infra/escalate.ts')],
        ['src/infra/shutdownState.ts', await import('../../src/infra/shutdownState.ts')],
        ['src/infra/providers/socketTypes.ts', await import('../../src/infra/providers/socketTypes.ts')],
        ['src/execution/affordabilityGate.ts', await import('../../src/execution/affordabilityGate.ts')],
        ['src/execution/buyRecord.ts', await import('../../src/execution/buyRecord.ts')],
        ['src/detection/dexAlert.ts', await import('../../src/detection/dexAlert.ts')],
        ['src/safety/liquidity.ts', await import('../../src/safety/liquidity.ts')],
        ['src/execution/buyState.ts', await import('../../src/execution/buyState.ts')],
        ['src/execution/armPosition.ts', await import('../../src/execution/armPosition.ts')],
        ['src/execution/deliberateGuards.ts', await import('../../src/execution/deliberateGuards.ts')],
        ['src/execution/submitBuy.ts', await import('../../src/execution/submitBuy.ts')],
        ['src/execution/buyFinality.ts', await import('../../src/execution/buyFinality.ts')],
        ['src/execution/deliberateRecord.ts', await import('../../src/execution/deliberateRecord.ts')],
        ['src/execution/intentCommon.ts', await import('../../src/execution/intentCommon.ts')],
        ['src/execution/deliberateBuy.ts', await import('../../src/execution/deliberateBuy.ts')],
        ['src/execution/closedRecords.ts', await import('../../src/execution/closedRecords.ts')],
        ['src/execution/intentArm.ts', await import('../../src/execution/intentArm.ts')],
        ['src/execution/intents.ts', await import('../../src/execution/intents.ts')],
        ['src/execution/deliberateExecute.ts', await import('../../src/execution/deliberateExecute.ts')],
        ['src/execution/snipeOutcome.ts', await import('../../src/execution/snipeOutcome.ts')],
        ['src/execution/deliberateConfirm.ts', await import('../../src/execution/deliberateConfirm.ts')],
        ['src/execution/snipeV2.ts', await import('../../src/execution/snipeV2.ts')],
        ['src/execution/snipeV3.ts', await import('../../src/execution/snipeV3.ts')],
        ['src/detection/httpPolling.ts', await import('../../src/detection/httpPolling.ts')],
        ['src/detection/dexListener.ts', await import('../../src/detection/dexListener.ts')],
        ['src/app/shutdown.ts', await import('../../src/app/shutdown.ts')],
        ['src/app/resumeExit.ts', await import('../../src/app/resumeExit.ts')],
        ['src/app/resumeAntiRug.ts', await import('../../src/app/resumeAntiRug.ts')],
        ['src/app/boot.ts', await import('../../src/app/boot.ts')],
    ] as const; // restructure-composition-list
}

// prettier-ignore
export type BotModules = & typeof import('../../src/app/orchestrator.ts')
    & typeof import('../../src/infra/botLog.ts')
    & typeof import('../../src/infra/escalate.ts')
    & typeof import('../../src/infra/shutdownState.ts')
    & typeof import('../../src/infra/providers/socketTypes.ts')
    & typeof import('../../src/execution/affordabilityGate.ts')
    & typeof import('../../src/execution/buyRecord.ts')
    & typeof import('../../src/detection/dexAlert.ts')
    & typeof import('../../src/safety/liquidity.ts')
    & typeof import('../../src/execution/buyState.ts')
    & typeof import('../../src/execution/armPosition.ts')
    & typeof import('../../src/execution/deliberateGuards.ts')
    & typeof import('../../src/execution/submitBuy.ts')
    & typeof import('../../src/execution/buyFinality.ts')
    & typeof import('../../src/execution/deliberateRecord.ts')
    & typeof import('../../src/execution/intentCommon.ts')
    & typeof import('../../src/execution/deliberateBuy.ts')
    & typeof import('../../src/execution/closedRecords.ts')
    & typeof import('../../src/execution/intentArm.ts')
    & typeof import('../../src/execution/intents.ts')
    & typeof import('../../src/execution/deliberateExecute.ts')
    & typeof import('../../src/execution/snipeOutcome.ts')
    & typeof import('../../src/execution/deliberateConfirm.ts')
    & typeof import('../../src/execution/snipeV2.ts')
    & typeof import('../../src/execution/snipeV3.ts')
    & typeof import('../../src/detection/httpPolling.ts')
    & typeof import('../../src/detection/dexListener.ts')
    & typeof import('../../src/app/shutdown.ts')
    & typeof import('../../src/app/resumeExit.ts')
    & typeof import('../../src/app/resumeAntiRug.ts')
    & typeof import('../../src/app/boot.ts');

/** The intersection of the namespaces in a list of [path, namespace] entries. */
type Merged<T extends readonly (readonly [string, object])[]> = T extends readonly [
    readonly [string, infer H],
    ...infer R extends readonly (readonly [string, object])[],
]
    ? H & Merged<R>
    : unknown;

/**
 * One object with a getter per exported member of every namespace in `entries`, refusing a name two modules export.
 * Its type is the intersection of the namespaces: every member of each is defined on it here, which TypeScript cannot
 * follow through the loop, so the type is stated once, for any list (plan 28-41, D-10: the view is the real modules,
 * and its return type is checked against BotModules, so the list and the type cannot drift apart).
 */
function liveView<T extends readonly (readonly [string, object])[]>(entries: T): Merged<T> {
    const view: Record<string, unknown> = {};
    const owner = new Map<string, string>();
    for (const [file, ns] of entries) {
        for (const name of Object.keys(ns)) {
            const first = owner.get(name);
            if (first !== undefined) throw new Error(`loadBotModules: ${name} is exported by both ${first} and ${file}`);
            owner.set(name, file);
            Object.defineProperty(view, name, { enumerable: true, get: (): unknown => Reflect.get(ns, name) });
        }
    }
    return view as Merged<T>;
}

export async function loadBotModules(): Promise<BotModules> {
    return liveView(await loadNamespaces());
}
