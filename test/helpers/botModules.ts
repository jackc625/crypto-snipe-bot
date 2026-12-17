// test/helpers/botModules.ts
//
// Phase 27 plan 27-12 (STRUCT-01, CONTEXT D-29, 27-PLACEMENT.md 5.4): the test-side view of src/bot.ts
// while it dissolves into infra/, safety/, execution/, detection/ and app/ modules. bot.ts has no
// surface to keep (D-ROLLBACK: no shim), so every test, fixture and harness file that used to load
// src/bot.ts loads this view instead, and keeps reading the same member names from one object.
//
// loadBotModules() dynamic-imports every module in BOT_MODULES, in list order, and returns one object
// with a getter per exported member, so a member reads the module's live binding exactly as a
// namespace import did. A member name exported by two listed modules is refused: the view never picks
// one of two values silently. The list starts with src/bot.ts, so the view loads the same module graph
// in the same order as `import('src/bot.ts')` did; each bot.ts split commit only adds the modules it
// creates (the 27-03 judge's composition-list rule), and BotModules gains the same members.
//
// Under Vitest the import goes through the test's module registry (vi.mock / vi.doMock /
// vi.resetModules apply as before); under plain Node (the railed child fixtures) it is Node's own
// import, relative to this file.

const BOT_MODULES = [
    '../../src/app/orchestrator.ts',
    '../../src/infra/botLog.ts',
    '../../src/infra/escalate.ts',
    '../../src/infra/shutdownState.ts',
    '../../src/infra/providers/socketTypes.ts',
    '../../src/execution/affordabilityGate.ts',
    '../../src/execution/buyRecord.ts',
    '../../src/detection/dexAlert.ts',
    '../../src/safety/liquidity.ts',
    '../../src/execution/buyState.ts',
    '../../src/execution/armPosition.ts',
    '../../src/execution/deliberateGuards.ts',
    '../../src/execution/submitBuy.ts',
    '../../src/execution/buyFinality.ts',
    '../../src/execution/deliberateRecord.ts',
    '../../src/execution/intentCommon.ts',
    '../../src/execution/deliberateBuy.ts',
    '../../src/execution/closedRecords.ts',
    '../../src/execution/intentArm.ts',
    '../../src/execution/intents.ts',
    '../../src/execution/deliberateExecute.ts',
    '../../src/execution/snipeOutcome.ts',
    '../../src/execution/deliberateConfirm.ts',
    '../../src/execution/snipeV2.ts',
    '../../src/execution/snipeV3.ts',
    '../../src/detection/httpPolling.ts',
    '../../src/detection/dexListener.ts',
    '../../src/app/shutdown.ts',
    '../../src/app/resumeExit.ts',
    '../../src/app/resumeAntiRug.ts',
    '../../src/app/boot.ts',
]; // restructure-composition-list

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

export async function loadBotModules(): Promise<BotModules> {
    const view: Record<string, unknown> = {};
    const owner = new Map<string, string>();
    for (const specifier of BOT_MODULES) {
        const ns = (await import(specifier)) as Record<string, unknown>;
        for (const name of Object.keys(ns)) {
            const first = owner.get(name);
            if (first !== undefined) throw new Error(`loadBotModules: ${name} is exported by both ${first} and ${specifier}`);
            owner.set(name, specifier);
            Object.defineProperty(view, name, { enumerable: true, get: () => ns[name] });
        }
    }
    return view as BotModules;
}
