# 24-27 slice 2 hand-off: CR-07 and IN-13 fixed; IN-11 RED committed, its fix kept as a patch (it breaks five railed launcher cases on Base)

No STOP. AUD-EXIT-032 (CR-07) and AUD-EXIT-045 (IN-13) are fixed and triaged `fixed`. AUD-EXIT-044 (IN-11) has
its RED committed (triage `confirmed`) and its fix written and green on its own test, but the fix makes five
cases in two S0/S-script files fail: AUD-BUY-001 (2) and AUD-SCRIPTS-004 (3). Each runs the real
scripts/deliberate-buy.ts launcher as a railed child on Base, because Base's passthrough strategy needs no
relay; with Base refused at boot those worlds cannot boot. Rebuilding them is test-world work that did not fit
here, so the fix is kept as the patch at the end of this file (applies cleanly to HEAD 293e2727, `git apply
--check`). One new finding registered: AUD-ANTIRUG-038 (S2, STRAND). Triage RESULT PASS.

## Commits

- 4af8da9f behavior(24-27): each exit's watchdog gives up at its own ladder bound, with WATCHDOG_BUDGET_MS as the floor (Fixes: AUD-EXIT-032; slice 1's patch, with the AUD-EXIT-032 conversion and the three test mocks)
- 4e3724c0 test(24-27): the six realpath cases built on the 60 s anti-rug give-up, at the exit's own ladder bound
- b245f6f1 test(24-27): AUD-TX-051's guard-window case at the default watchdog (300 s override removed); AUD-TX-050/-051 headers corrected
- ece0feea docs(24-27): AUD-EXIT-032 triage fixed
- 39d45509 test(24-27): AUD-EXIT-045 RED (triage confirmed)
- a7a74616 behavior(24-27): both Emergency Sell All legs use MEV_SELL_ANTIRUG_SLIPPAGE_PCT as set, boot refuses under 0.01 (Fixes: AUD-EXIT-045)
- 252c2ec9 docs(24-27): AUD-EXIT-045 triage fixed
- c9cc309b test(24-27): AUD-EXIT-044 RED (triage confirmed)
- 293e2727 docs(24-27): register AUD-ANTIRUG-038
- this hand-off (docs)

## Findings

- Fixed: AUD-EXIT-032 (fix 4af8da9f), AUD-EXIT-045 (fix a7a74616).
- AUD-EXIT-044: RED committed, `confirmed`; fix in the patch below.
- New: AUD-ANTIRUG-038 (S2, STRAND, candidate, no test yet): the D-40 retry window (src/anti-rug/detector.ts
  onEscapeBlock) counts blocks while an attempt is in flight, so since CR-07 one anti-rug attempt can outlast it
  (ETH 657 s vs 25 x 12 s; BSC 843 s vs 100 x 3 s) and a long attempt that fails gets no retry. Not worse than
  before CR-07 (then no attempt reached the fallback). Found re-worlding AUD-ANTIRUG-004. Needs an owner plan.

## What the next slice needs

1. AUD-EXIT-044: apply the patch, then rebuild the launcher worlds of test/realpath/triage/AUD-BUY-001.test.ts
   (monitor-dies-with-script, anti-rug-dies-with-script) and test/realpath/triage/AUD-SCRIPTS-004.test.ts
   (no-buy-guards, no-typed-confirmation, guard-changed-during-confirmation) off Base. With the patch they fail
   with buyLanded false (the boot is refused). ETH and BSC need their relay (hardcoded in src/chainRegistry.ts),
   which the rails block in a child. The precedent is test/realpath/fixtures/buyKillChild.ts with
   buyKillParent.ts: library seams (ethers FetchRequest getUrl, the axios adapter) that forward every
   non-loopback request to the parent's forwarding server, never in src/. For the launcher they would have to
   be installed in the main-bot process the launcher starts (a test preload through `nodeOptions`, if
   NODE_OPTIONS reaches the grandchild; check). Not a harness or rails change if it stays under
   test/realpath/triage/fixtures/. Then commit the fix (`Fixes: AUD-EXIT-044`), set-triage fixed.
   Every other realpath file passed with the patch where I checked (ordering/boot, buyIntentKillPoints,
   AUD-TX-002, exitAttemptKillPoints: its child does not call startMultiChainBot); run the full realpath once
   with the patch.
2. Then slice 3's Task 2 (CR-05, CR-06, WR-17) as planned.
3. AUD-ANTIRUG-038 needs a plan (it changes when the escape retries: an operator ruling, or a gap item).

## Decisions and deviations

- D-445: AUD-ANTIRUG-004's case keeps the default lock bound: its first escape is dropped at
  NONCE_LOCK_PRIORITY_WAIT_MS (150 s), not at the watchdog (the detail check now asserts that). Raising the lock
  bound would make the 597 s give-up outlast the 150-block retry window and change three claim values; that is
  AUD-ANTIRUG-038.
- D-446: AUD-TX-002 antirug-behind-unreplaceable-stuck-nonce-silent raises both lock bounds to 3600000: the
  routine probe would otherwise time out at NONCE_LOCK_WAIT_MS (450 s) during the 597 s wait.
- D-447: AUD-EXIT-014 "a failed upgraded sell": the upgraded exit's anti-rug fallback mines and reverts (router
  read reverts once the public sell was sent; a balance that counts only executed sells, as AUD-EXIT-010 does).
  It now asserts no bounded-abort, no watchdog alert, one `[ANTI-RUG EXIT] sell failed` alert, one revert, the
  position held. The old `bounded-abort >= 1` and alert-per-abort checks pinned CR-07's outcome.
- D-448: AUD-TX-002 "missed takeover bundle": the second dispatch is gone. The next attempt is the exit's own
  anti-rug fallback, lent the same nonce by the settling deliberate buy (every lend from it, the last `taken`), at
  the bid floor within the anti-rug ceiling, mined; d1 returns true.
- D-449: AUD-TX-040's claim `correct` changed: lentTo `antirug.approve,antirug.sell,antirug.sell`, grantReturned
  `unused,unused,unused` (the old values were CR-07's outcome, the fallback never reached). The world answers the
  fallback's pre-submit simulation with a router revert once the bundle was sent (unanswered, it was a stray).
- D-450: IN-13 per D-48: `emergencySlippagePct()` (the setting as set) for both Emergency legs; anti-rug
  fallbacks keep max(setting, 10, routine); the upgraded-routine rebuilds are untouched (never Emergency).
- D-451: the IN-11 refusal is in startMultiChainBot right after assertEnvRules, before the database claim and
  preflight, and throws (as the other boot refusals). `npm run preflight` is not changed (the plan names the
  boot); the boot refuses either way.
- D-452: the fix stays a patch, not uncommitted work (as D-444).
- Deviation: 4e3724c0 (a test commit) carries a `Pinned-by:` line; harmless.

## New and converted test files

- New: test/realpath/triage/AUD-EXIT-045.test.ts (fixedBug: emergency-fallback-slippage-differs,
  emergency-slippage-under-min-accepted), test/realpath/triage/AUD-EXIT-044.test.ts (knownBug:
  passthrough-chain-boots-base, passthrough-chain-boots-arb; converted in the patch).
- Converted: test/realpath/triage/AUD-EXIT-032.test.ts (both claims), AUD-EXIT-045.test.ts.
- Changed: nonceLock, AUD-ANTIRUG-004, AUD-EXIT-014, AUD-TX-002, AUD-TX-040, AUD-TX-050, AUD-TX-051.

## Tests run (Node 22.16.0)

- Each changed case alone while re-worlding: all green. AUD-TX-002 24/24, AUD-EXIT-014 7/7, AUD-ANTIRUG-004 3/3,
  AUD-TX-040 1/1, AUD-TX-050 + -051 3/3 (at the default watchdog).
- Watchdog pin set (slice 1's 28 files) after the CR-07 rebuild: 28 files, 180/180, 0 unhandled.
- AUD-EXIT-045: RED 2/2 reproduced; fixed 2/2 with AUD-API-004 (22/22); env unit files 7 files 112/112.
- AUD-EXIT-044: RED 2/2 reproduced; with the patch 2/2 and ordering/boot; casualties above (AUD-SCRIPTS-004 3
  failed of 45 in its run; AUD-BUY-001 2 failed).
- At HEAD 293e2727 (no IN-11 patch), each alone: test/realpath/scenarios 4 files 22/22 (nothing re-recorded);
  unit + integration 166 files 1521/1521; whole realpath 221 files 934/934, 0 unhandled (322 s); tsc on
  tsconfig.json, tsconfig.bot.json, tsconfig.fork24.json: 0 errors. check-realpath-mocks 0 violations; triage
  RESULT PASS (partial PASS too).

## The patch (AUD-EXIT-044 fix and conversion, against 293e2727; apply from the repo root with `git apply`)

```diff
diff --git a/.env.example b/.env.example
index 460dc3b0..4ebfc233 100644
--- a/.env.example
+++ b/.env.example
@@ -6,7 +6,8 @@
 PRIVATE_KEY=your_wallet_private_key    # [REQUIRED] Wallet private key for signing transactions
 
 # === Multi-Chain Configuration ===
-# Comma-separated chain names to enable: eth, bsc, base, arb
+# Comma-separated chain names to enable: eth, bsc, base, arb. base and arb are refused at start (their MEV
+# strategy is passthrough, so the anti-rug private sell would be a public send with no floor; D-28, D-258).
 ENABLED_CHAINS=eth                     # [OPTIONAL] Default: eth (Ethereum only)
 
 # === Ethereum (Chain ID: 1) ===
diff --git a/src/bot.ts b/src/bot.ts
index 1668afef..1fe57db7 100644
--- a/src/bot.ts
+++ b/src/bot.ts
@@ -3676,6 +3676,27 @@ export async function runDeliberateBuy(contexts: ChainContext[], instruction: De
     }
 }
 
+/**
+ * Plan 24-27 Task 1 (AUD-EXIT-044, 24-REVIEW.md IN-11; ruling D-258, enforcing D-28's deferred note): refuse
+ * the boot when an enabled chain's MEV strategy is passthrough (Base and Arbitrum in src/chainRegistry.ts;
+ * BSC uses the bloXroute relay and ETH Flashbots, neither is refused). On such a chain the anti-rug
+ * "private" sell (ANTIRUG_PRIVATE_MIN_OUT, amountOutMin 0) goes through that strategy, a public submission
+ * at amountOutMin 0, which D-28 deferred until those chains are revisited. The rule is the strategy, not a
+ * list of chains, and no setting or flag lifts it: only the code change that implements the D-28 revisit.
+ * The error names every refused chain and D-28.
+ */
+export function assertNoPassthroughChains(registry: Map<string, ChainConfig>): void {
+    const refused = getEnabledChains(registry).filter((c) => c.mevStrategy === 'passthrough').map((c) => c.name);
+    if (refused.length === 0) return;
+    const keys = refused.map((name) => `"${name}"`).join(', ');
+    throw new Error(
+        `Boot refused: the enabled chain(s) ${refused.join(', ')} use the passthrough MEV strategy, where the anti-rug ` +
+            `private sell is a public send at amountOutMin 0 (D-28, deferred until these chains are revisited; D-258). ` +
+            `Remove ${keys} from ENABLED_CHAINS. No setting lifts this refusal; only the code change that implements ` +
+            `the D-28 revisit does.`,
+    );
+}
+
 /** What startMultiChainBot runs once the bot is fully started (plan 24-13, D-24). */
 export interface StartMultiChainBotOptions {
     /** The operator's one-shot deliberate-buy instruction (src/main.ts --deliberate-buy). */
@@ -3718,6 +3739,9 @@ export async function startMultiChainBot(opts: StartMultiChainBotOptions = {}):
     // (TELEGRAM_API_ID, TELEGRAM_API_HASH, TELEGRAM_SESSION set), a missing, blank or unknown
     // TELEGRAM_ALLOW_MODE refuses the boot naming the key and its four allowed values.
     assertEnvRules();
+    // Plan 24-27 Task 1 (AUD-EXIT-044, 24-REVIEW.md IN-11, D-258): an enabled chain whose MEV strategy is
+    // passthrough refuses the boot, before preflight and before any position is resumed.
+    assertNoPassthroughChains(registry);
 
     // Phase 20 / OPS-LIVE-01: preflight before any chain context creation.
     // Performs per-chain wallet/RPC/MEV/checker checks + cross-env validation.
diff --git a/test/realpath/triage/AUD-EXIT-044.test.ts b/test/realpath/triage/AUD-EXIT-044.test.ts
index 188bc49c..b577fee7 100644
--- a/test/realpath/triage/AUD-EXIT-044.test.ts
+++ b/test/realpath/triage/AUD-EXIT-044.test.ts
@@ -12,11 +12,14 @@
 //   - passthrough-chain-boots-arb: the same on Arbitrum.
 // Only the code change that implements the D-28 revisit lifts the refusal, never a setting (D-258).
 //
+// Converted to fixedBug with the fix: src/bot.ts assertNoPassthroughChains refuses the boot, before preflight,
+// for every enabled chain whose mevStrategy is passthrough, naming the chains and D-28.
+//
 // Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything (bootOnce's
 // process.exit recorder is the AC-02 mock gate's permitted spy).
 
 import { describe, expect, it } from 'vitest';
-import { knownBug } from '../harness/knownBug';
+import { fixedBug } from '../harness/fixedBug';
 import { createScenario } from '../harness/world';
 import { BOOT_OVERRIDES, deployBootContracts } from './fixtures/AUD-API-002-restart';
 import { bootOnce } from './fixtures/AUD-ANTIRUG-017-boot';
@@ -29,13 +32,10 @@ describe('AUD-EXIT-044: a boot with a passthrough chain enabled starts, and that
         const boot = await bootOnce(sc);
 
         // closes-finding: AUD-EXIT-044
-        knownBug(ctx, 'AUD-EXIT-044', {
+        fixedBug(ctx, 'AUD-EXIT-044', {
             claim: 'passthrough-chain-boots-base',
             correct: { refused: true, namesChain: true, namesD28: true },
-            observed: { refused: false, namesChain: false, namesD28: false },
             actual: { refused: boot.refused !== null, namesChain: /\bbase\b/.test(boot.refused ?? ''), namesD28: (boot.refused ?? '').includes('D-28') },
-            expectedPlain: 'The boot is refused while Base is enabled: its anti-rug private sell would be a public send at amountOutMin 0 (D-28, D-258).',
-            actualPlain: 'The bot starts with Base enabled, so a Base anti-rug exit sends a public sell with no floor.',
         });
         expect(boot.exitCalls).toEqual([]);
     });
@@ -47,13 +47,10 @@ describe('AUD-EXIT-044: a boot with a passthrough chain enabled starts, and that
         const boot = await bootOnce(sc);
 
         // closes-finding: AUD-EXIT-044
-        knownBug(ctx, 'AUD-EXIT-044', {
+        fixedBug(ctx, 'AUD-EXIT-044', {
             claim: 'passthrough-chain-boots-arb',
             correct: { refused: true, namesChain: true, namesD28: true },
-            observed: { refused: false, namesChain: false, namesD28: false },
             actual: { refused: boot.refused !== null, namesChain: /\barb\b/.test(boot.refused ?? ''), namesD28: (boot.refused ?? '').includes('D-28') },
-            expectedPlain: 'The boot is refused while Arbitrum is enabled: its anti-rug private sell would be a public send at amountOutMin 0 (D-28, D-258).',
-            actualPlain: 'The bot starts with Arbitrum enabled, so an Arbitrum anti-rug exit sends a public sell with no floor.',
         });
         expect(boot.exitCalls).toEqual([]);
     });
```
