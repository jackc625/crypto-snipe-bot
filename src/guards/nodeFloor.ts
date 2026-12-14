// src/guards/nodeFloor.ts
//
// Phase 26 plan 26-03 (R13, AC-61): the bot's Node floor. Skeleton for the failing tests: it accepts
// every Node, as the bot does today.

/** The lowest Node version the bot starts on. */
export const BOT_NODE_FLOOR = '0.0.0';

/** True when `version` is at or above the floor. */
export function isAtBotNodeFloor(_version: string): boolean {
    return true;
}
