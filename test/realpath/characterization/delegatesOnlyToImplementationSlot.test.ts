// test/realpath/characterization/delegatesOnlyToImplementationSlot.test.ts
// Phase 27 plan 27-24 Task 3 (STRUCT-06, AC-16): characterization pins for delegatesOnlyToImplementationSlot
// (src/safety/honeypot/proxyProof.ts 167-303), the bytecode proof inside the honeypot scan, written before the
// break-up. Its answer decides a buy: for an EIP-1967 proxy token whose own code has a reachable DELEGATECALL or
// CALLCODE (and nothing else refused it), false refuses the buy ('delegatecall-proxy-unscanned') and true lets it
// through. The ids are `<line>:<column>` of src/safety/honeypot/proxyProof.ts at the 27-23 measurement.
//
// How: each case is one crafted token code served by the fake node (eth_getCode), with the EIP-1967 implementation
// slot (eth_getStorageAt) naming a clean implementation (the scenario's plain ERC-20 dispatcher: no setter, no
// DELEGATECALL) and the admin and beacon slots empty, so the proof is the scan's only question. The graph's own
// isMutableTokenForChain(ctx, token) (src/safety/honeypot/bytecodeScan.ts, the safety bank's call, the same two
// arguments) reads the code over the real provider and runs the proof; the test asserts the scan's answer (hits []
// when the proof holds, ['delegatecall-proxy-unscanned'] when it fails) and its warning log. One case launches the
// proven EIP-1967 stub through the real listener and safety bank and asserts the buy is sent.
//
// Every code is built by the small assembler below from commented opcode bytes. Each case says what it is and what
// the EVM would do with it; a "true" for a code that never executes a DELEGATECALL (it halts or fails before one) is
// right, a "true" for a code that can DELEGATECALL anything but sload(EIP-1967 slot) would be a wrong yes (capital):
// none of the cases below gets one. Codes the proof would reach no DELEGATECALL in carry TAIL (STOP, JUMPDEST,
// DELEGATECALL), which the scan's linear reachability walk (hasDelegatecall) counts, so the proof is asked at all.
//
// Branch lines pinned here (27-23 gap ids): 174:53, 174:89, 182:12, 183:12, 189:16, 196:40, 198:16, 199:54, 205:16,
// 210:12, 212:16, 218:12, 220:16, 222:16, 228:43, 229:16, 231:16, 232:16, 234:16, 240:16, 240:22, 240:43, 245:16,
// 247:87, 252:16, 254:16, 254:80, 254:93, 254:98, 254:105, 270:16, 274:16, 276:20 (its true arm), 277:23, 279:47,
// 279:56, 280:20, 280:24, 280:37, 280:45, 281:23, 281:75, 283:23, 283:42, 283:55, 283:74, 285:23, 285:44, 285:57,
// 285:76, 285:92, 285:105, 285:124, 286:38, 286:42, 293:12, 295:12, 297:12; and, so the pin set stays one file, the
// arms the rest of the suite reached (a DELEGATECALL to sload(1), JUMPI both ways and to an invalid target, an unknown
// word in a join key, DUP, PUSH1..PUSH32, SLOAD of another slot, ISZERO of an unknown word, the plain opcodes). Not reachable here (left for the operator, see 27-24
// slice 6 notes): 185:12 (a code byte that is not hex: ethers' getCode hexlifies the node's answer, so a non-hex code
// fails the read, scan-failed, before the proof) and 276:20's false arm (foldBinary returns null only for an opcode
// outside its switch, and the caller sends it only the opcodes the switch handles).
//
// Only the harness mocks are in use (harness/setup.ts); nothing here mocks anything.

import { describe, expect, it } from 'vitest';
import { ethers } from 'ethers';
import { labelAddress } from '../harness/chain.ts';
import { recordedLogs } from '../harness/capture.ts';
import { createScenario, stepFor, stepUntil, type Scenario } from '../harness/world.ts';
import { listen, waitAntiRugArmed } from '../triage/fixtures/AUD-EXIT-002-position.ts';
import { must } from '../../helpers/must.ts';

/** EIP-1967: bytes32(uint256(keccak256('eip1967.proxy.implementation')) - 1), no 0x. */
const SLOT = '360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
const SLOT_WORD = BigInt(`0x${SLOT}`);
const word = (v: bigint): string => v.toString(16).padStart(64, '0');

/** The scenario's plain ERC-20 dispatcher (test/realpath/harness/world.ts; AUD-BUY-059): no setter, no DELEGATECALL. */
const CLEAN_IMPLEMENTATION =
    '0x608060405234801561001057600080fd5b50600436106100a95760003560e01c' +
    ['06fdde03', '95d89b41', '313ce567', '18160ddd', '70a08231', 'a9059cbb', '095ea7b3', 'dd62ed3e', '23b872dd'].map((s) => `8063${s}14`).join('');

// Opcode bytes used below (hex, one byte each unless a PUSH with its data).
const STOP = '00';
const PUSH0 = '5f';
const push1 = (b: number): string => `60${b.toString(16).padStart(2, '0')}`;
const push20 = (v: bigint): string => `73${v.toString(16).padStart(40, '0')}`;
const push32 = (v: bigint): string => `7f${word(v)}`;
const SLOAD = '54';
const GAS = '5a';
const CALLDATASIZE = '36';
const DELEGATECALL = 'f4';
const CALLCODE = 'f2';
const JUMP = '56';
const JUMPI = '57';
const DUP1 = '80';
const SWAP1 = '90';
const POP = '50';
const ISZERO = '15';
const NOT = '19';
const ADD = '01';
const MUL = '02';
const DIV = '04';
const AND = '16';
const SHR = '1c';
/** 0x21: no opcode (unassigned), so the proof does not model it. */
const UNASSIGNED = '21';

/** sload(EIP-1967 implementation slot): the address the proof follows. */
const IMPL = push32(SLOT_WORD) + SLOAD;
/** DELEGATECALL(gas, <target>, 0, calldatasize, 0, 0): retSize, retOffset, argsSize, argsOffset, address, gas pushed in order. */
const delegateTo = (target: string): string => push1(0) + push1(0) + CALLDATASIZE + push1(0) + target + GAS + DELEGATECALL;
/** STOP, then a JUMPDEST and a DELEGATECALL: dead to the proof (nothing jumps there), reachable to hasDelegatecall's walk. */
const TAIL = STOP + '5b' + DELEGATECALL;
/** The minimal EIP-1967 proxy stub (src/safety/honeypot/proxyProof.ts doc): copy calldata, delegate to sload(slot), return or revert. */
const MINIMAL_STUB = `363d3d373d3d363d7f${SLOT}545af43d6000803e6038573d6000fd5b3d6000f3`;

/** A label (emits JUMPDEST) or a PUSH2 of a label's offset; anything else is raw opcode hex. */
type Part = string | { label: string } | { pushLabel: string };

/** Two-pass assembler: labels become JUMPDEST bytes, pushLabel a PUSH2 of the label's byte offset. */
function asm(...parts: Part[]): string {
    const at = new Map<string, number>();
    let offset = 0;
    for (const p of parts) {
        if (typeof p === 'string') offset += p.length / 2;
        else if ('label' in p) at.set(p.label, offset++);
        else offset += 3;
    }
    return parts
        .map((p) => {
            if (typeof p === 'string') return p;
            if ('label' in p) return '5b';
            const o = at.get(p.pushLabel);
            if (o === undefined) throw new Error(`asm: no label ${p.pushLabel}`);
            return `61${o.toString(16).padStart(4, '0')}`;
        })
        .join('');
}

interface ProofCase {
    name: string;
    /** The token's runtime code, hex without 0x. */
    code: string;
    /** The proof's answer today. */
    proven: boolean;
}

const MASK_160 = (1n << 160n) - 1n;

const CASES: ProofCase[] = [
    // The real minimal stub: DELEGATECALL of sload(slot), JUMPI on its result both ways (222:16 false arm, 247:87).
    { name: 'minimal-eip1967-stub', code: MINIMAL_STUB, proven: true },
    // The delegation, then the code ends with no STOP: running off the end stops (183:12).
    { name: 'runs-off-the-end', code: delegateTo(IMPL), proven: true },
    // PUSH0 for the zero arguments (196:40, 199:54).
    { name: 'push0-arguments', code: PUSH0 + PUSH0 + CALLDATASIZE + PUSH0 + IMPL + GAS + DELEGATECALL + STOP, proven: true },
    // A JUMPDEST reached with the slot value, a known word and an unknown word on the stack: the join key names all
    // three kinds (174:53, 174:89, and 174:95).
    { name: 'join-with-every-word-kind', code: asm(IMPL, push1(7), GAS, { label: 'L' }, POP, POP, POP, delegateTo(IMPL), STOP), proven: true },
    // A counting loop whose counter changes every turn: no join repeats, the step budget ends it (182:12): not proven.
    { name: 'step-budget', code: asm(push1(0), { label: 'L' }, push1(1), ADD, DUP1, { pushLabel: 'L' }, JUMPI, TAIL), proven: false },
    // JUMP back to the same JUMPDEST with the same stack: explored once (189:16); the code never delegates.
    { name: 'loop-to-seen-join', code: asm({ label: 'L' }, { pushLabel: 'L' }, JUMP, TAIL), proven: true },
    // 1025 pushes: the 1025th overflows the EVM stack, which halts (198:16).
    { name: 'push-overflow', code: PUSH0.repeat(1025) + TAIL, proven: true },
    // DUP1 on an empty stack: an underflow halts (205:16).
    { name: 'dup-underflow', code: DUP1 + TAIL, proven: true },
    // SWAP1 orders the delegation's arguments (210:12, 212:16 false arm).
    { name: 'swap-orders-arguments', code: push1(0) + push1(0) + CALLDATASIZE + IMPL + push1(0) + SWAP1 + GAS + DELEGATECALL + STOP, proven: true },
    // SWAP1 with one word: an underflow halts (212:16 true arm).
    { name: 'swap-underflow', code: push1(0) + SWAP1 + TAIL, proven: true },
    // Any CALLCODE: foreign code on the token's storage (218:12): not proven.
    { name: 'callcode', code: GAS + CALLCODE + STOP, proven: false },
    // DELEGATECALL with fewer than six words: an underflow halts (220:16).
    { name: 'delegatecall-underflow', code: DELEGATECALL + STOP, proven: true },
    // DELEGATECALL to sload(1), an address the owner can rewrite (222:16 true arm): not proven.
    { name: 'delegate-to-other-slot', code: delegateTo(push1(1) + SLOAD) + STOP, proven: false },
    // JUMP with an empty stack: an underflow halts (228:43, 229:16).
    { name: 'jump-underflow', code: JUMP + TAIL, proven: true },
    // JUMP to GAS: a computed target the proof cannot follow (232:16): not proven.
    { name: 'computed-jump', code: GAS + JUMP + TAIL, proven: false },
    // JUMP past the end of the code: an invalid jump halts (240:16, 240:22).
    { name: 'jump-past-end', code: push1(0xff) + JUMP + TAIL, proven: true },
    // JUMP into the TAIL's DELEGATECALL byte, not a JUMPDEST: an invalid jump halts (240:43).
    { name: 'jump-to-non-jumpdest', code: push1(5) + JUMP + TAIL, proven: true },
    // JUMPI to a target past the end: the taken way is not explored (an invalid jump halts); the fall-through delegates
    // to the slot (236:20 false arm).
    { name: 'jumpi-to-invalid-target', code: push1(1) + push1(0xff) + JUMPI + delegateTo(IMPL) + STOP, proven: true },
    // JUMP over a dead DELEGATECALL of sload(1) to the delegation of the slot (231:16, 234:16, 240:16 false arm).
    { name: 'jump-over-dead-code', code: asm({ pushLabel: 'L' }, JUMP, delegateTo(push1(1) + SLOAD), { label: 'L' }, delegateTo(IMPL), STOP), proven: true },
    // SLOAD with an empty stack: an underflow halts (245:16).
    { name: 'sload-underflow', code: SLOAD + TAIL, proven: true },
    // The slot computed as NOT(NOT slot), with ISZERO of 0, of 5 and of an unknown word on the way (254:16, 254:80,
    // 254:93, 254:98, 254:105).
    {
        name: 'not-and-iszero-folding',
        code:
            push1(0) +
            ISZERO +
            push1(5) +
            ISZERO +
            GAS +
            ISZERO +
            POP +
            POP +
            POP +
            push1(0) +
            push1(0) +
            CALLDATASIZE +
            push1(0) +
            push32((1n << 256n) - 1n - SLOT_WORD) +
            NOT +
            SLOAD +
            GAS +
            DELEGATECALL +
            STOP,
        proven: true,
    },
    // ISZERO with an empty stack (252:16).
    { name: 'iszero-underflow', code: ISZERO + TAIL, proven: true },
    // ADD with one word (270:16).
    { name: 'binary-underflow', code: push1(1) + ADD + TAIL, proven: true },
    // The slot computed as (slot - 1) + 1: both words known, folded (274:16, 276:20 true arm).
    { name: 'folded-slot', code: delegateTo(push32(SLOT_WORD - 1n) + push1(1) + ADD + SLOAD) + STOP, proven: true },
    // AND(mask, slot value) with the 160-bit mask on top (277:23, 279:56, 280:20 true, 280:24, 280:37, 280:45).
    { name: 'and-mask-on-top', code: delegateTo(IMPL + push20(MASK_160) + AND) + STOP, proven: true },
    // AND with the slot value on top (279:47).
    { name: 'and-slot-on-top', code: delegateTo(push20(MASK_160) + IMPL + AND) + STOP, proven: true },
    // AND(slot value, 0xff): the mask drops address bits, so the target is another address (280:45 false): not proven.
    { name: 'and-narrow-mask', code: delegateTo(IMPL + push1(0xff) + AND) + STOP, proven: false },
    // AND(slot value, GAS): an unknown mask (280:37 false): not proven.
    { name: 'and-unknown-mask', code: delegateTo(IMPL + GAS + AND) + STOP, proven: false },
    // AND of two unknown words on the way, then the plain delegation (280:24 false).
    { name: 'and-of-unknowns', code: GAS + GAS + AND + POP + delegateTo(IMPL) + STOP, proven: true },
    // SHR(0, slot value) keeps it (281:23, 281:75).
    { name: 'shr-by-zero', code: delegateTo(IMPL + push1(0) + SHR) + STOP, proven: true },
    // SHR(8, slot value): another address: not proven.
    { name: 'shr-by-eight', code: delegateTo(IMPL + push1(8) + SHR) + STOP, proven: false },
    // DIV(slot value, 1) keeps it (283:23, 283:42, 283:55, 283:74).
    { name: 'div-by-one', code: delegateTo(push1(1) + IMPL + DIV) + STOP, proven: true },
    // DIV(slot value, 2): another address: not proven.
    { name: 'div-by-two', code: delegateTo(push1(2) + IMPL + DIV) + STOP, proven: false },
    // MUL(slot value, 1) with the slot value on top (285:23, 285:44, 285:57, 285:76, 286:38).
    { name: 'mul-slot-on-top', code: delegateTo(push1(1) + IMPL + MUL) + STOP, proven: true },
    // MUL(1, slot value) with the 1 on top (285:92, 285:105, 285:124, 286:42).
    { name: 'mul-one-on-top', code: delegateTo(IMPL + push1(1) + MUL) + STOP, proven: true },
    // An opcode the proof does not model (293:12): not proven.
    { name: 'unmodelled-opcode', code: UNASSIGNED + delegateTo(IMPL) + STOP, proven: false },
    // POP with an empty stack (295:12).
    { name: 'pop-underflow', code: POP + TAIL, proven: true },
    // GAS with a full stack of 1024 words: an overflow halts (297:12).
    { name: 'plain-overflow', code: PUSH0.repeat(1024) + GAS + TAIL, proven: true },
];

type ScanModule = typeof import('../../../src/safety/honeypot/bytecodeScan.ts');

/** The graph's own bytecode scan module (the graph loaded it; a dynamic import after it returns the same one). */
async function bytecodeScan(): Promise<ScanModule> {
    return import('../../../src/safety/honeypot/bytecodeScan.ts');
}

/** Serve `code` at a fresh token address with the EIP-1967 slot naming `impl` (admin and beacon slots empty). */
function proxyToken(sc: Scenario, name: string, code: string, impl: string): string {
    const token = labelAddress(`characterization.proxy-proof.${name}`);
    sc.node.setCode(token, `0x${code}`);
    sc.node.setStorage(token, `0x${SLOT}`, ethers.zeroPadValue(impl, 32));
    return token;
}

describe('delegatesOnlyToImplementationSlot characterization (27-24, AC-16)', () => {
    it('each crafted EIP-1967 proxy code: the scan refuses it (delegatecall-proxy-unscanned) exactly when the proof fails', { timeout: 120_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const { isMutableTokenForChain, hasDelegatecall, push4Operands, MUTABLE_SELECTORS } = await bytecodeScan();
        const impl = labelAddress('characterization.proxy-proof.clean-implementation');
        sc.node.setCode(impl, CLEAN_IMPLEMENTATION);
        expect(hasDelegatecall(CLEAN_IMPLEMENTATION)).toBe(false);

        const got: Array<[string, string[]]> = [];
        for (const c of CASES) {
            // The setup's facts: the scan's own walker finds a reachable DELEGATECALL or CALLCODE, and no listed setter.
            expect(hasDelegatecall(c.code), c.name).toBe(true);
            expect(
                MUTABLE_SELECTORS.filter((s) => push4Operands(c.code).has(s)),
                c.name,
            ).toEqual([]);
            const token = proxyToken(sc, c.name, c.code, impl);
            const fromLog = recordedLogs().length;
            const r = await stepUntil(isMutableTokenForChain(sc.ctx, token));
            const warned = recordedLogs()
                .slice(fromLog)
                .some((l) => l.msg === 'EIP-1967 slot set, but the token code delegates to an address other than the slot');
            expect(warned, c.name).toBe(!c.proven);
            got.push([c.name, r.hits]);
        }
        expect(got).toEqual(CASES.map((c) => [c.name, c.proven ? [] : ['delegatecall-proxy-unscanned']]));
    });

    it('the proven minimal EIP-1967 stub, launched through the real listener and safety bank, is bought', { timeout: 60_000 }, async () => {
        const sc = await createScenario({ chain: 'eth', dexType: 'v2' });
        const impl = labelAddress('characterization.proxy-proof.launch-implementation');
        sc.node.setCode(sc.token, `0x${MINIMAL_STUB}`);
        sc.node.setStorage(sc.token, `0x${SLOT}`, ethers.zeroPadValue(impl, 32));
        sc.node.setCode(impl, CLEAN_IMPLEMENTATION);
        await listen(sc);
        const fromLog = recordedLogs().length;
        await sc.fireNewPair();
        await stepFor(20_000);
        const proxyLogs = recordedLogs()
            .slice(fromLog)
            .filter((l) => l.msg === 'Proxy: implementation scanned too');
        expect(proxyLogs.map((l) => [l.obj?.implementation, l.obj?.proxy])).toEqual([[impl.toLowerCase(), 'eip1967']]);
        expect(
            recordedLogs()
                .slice(fromLog)
                .some((l) => l.msg === 'Safety checks failed, skipping'),
        ).toBe(false);
        expect(sc.node.submitted.length).toBe(1);
        sc.node.mine({ include: [must(sc.node.submitted[0], 'sc.node.submitted[0]').hash] });
        await waitAntiRugArmed(sc);
    });
});
