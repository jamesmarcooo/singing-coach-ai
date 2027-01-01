import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { createRangeProtocol, type RangeProtocol } from "../../../src/domain/range/protocol";
import type { SustainResult } from "../../../src/domain/range/stable";

const SPEAKING = 50;

function result(
  targetMidi: number,
  success: boolean,
  over: Partial<SustainResult> = {},
): SustainResult {
  return {
    runId: `s${targetMidi}`,
    targetMidi,
    success,
    heldSec: success ? 2 : 0.5,
    stableMidi: targetMidi,
    sdCents: 10,
    meanRmsDb: -30,
    windowSdCents: 10,
    strained: false,
    ...over,
  };
}

function step(p: RangeProtocol) {
  const s = p.current();
  if (s.phase === "done") throw new Error("protocol is done");
  return s;
}

function answer(p: RangeProtocol, success: boolean, over: Partial<SustainResult> = {}) {
  p.record(result(step(p).targetMidi, success, over));
}

/** Succeeds until the current target is `midi`. */
function climbTo(p: RangeProtocol, midi: number) {
  while (step(p).targetMidi !== midi) answer(p, true);
}

const range = (from: number, to: number) =>
  Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => from + i * Math.sign(to - from));

describe("createRangeProtocol", () => {
  test("rejects a non-integer speaking note and a negative or non-integer step limit", () => {
    expect(() => createRangeProtocol({ speakingMidi: 50.5 })).toThrow(RangeError);
    expect(() => createRangeProtocol({ speakingMidi: Number.NaN })).toThrow(RangeError);
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => createRangeProtocol({ speakingMidi: SPEAKING, maxUp: bad })).toThrow(RangeError);
      expect(() => createRangeProtocol({ speakingMidi: SPEAKING, maxDown: bad })).toThrow(
        RangeError,
      );
    }
    expect(() =>
      createRangeProtocol({ speakingMidi: SPEAKING, maxUp: 0, maxDown: 0 }),
    ).not.toThrow();
  });

  test("starts on the speaking note, going up", () => {
    const p = createRangeProtocol({ speakingMidi: SPEAKING });
    expect(p.current()).toEqual({ phase: "up", targetMidi: SPEAKING, attempt: 1 });
    expect(p.results).toEqual([]);
  });

  test("all successes: up to +18, then down to −15, both ended by the limit", () => {
    const p = createRangeProtocol({ speakingMidi: SPEAKING });
    const up: number[] = [];
    const down: number[] = [];
    while (p.current().phase !== "done") {
      const s = step(p);
      (s.phase === "up" ? up : down).push(s.targetMidi);
      answer(p, true);
    }
    expect(up).toEqual(range(50, 68));
    expect(down).toEqual(range(49, 35));
    expect(p.current()).toEqual({ phase: "done", endedBy: ["limit", "limit"] });
    expect(p.results.map((r) => r.targetMidi)).toEqual([...up, ...down]);
  });

  test("custom limits are honoured", () => {
    const p = createRangeProtocol({ speakingMidi: SPEAKING, maxUp: 2, maxDown: 1 });
    while (p.current().phase !== "done") answer(p, true);
    expect(p.results.map((r) => r.targetMidi)).toEqual([50, 51, 52, 49]);
  });

  test("a fail is retried once; success on attempt 2 continues upward", () => {
    const p = createRangeProtocol({ speakingMidi: SPEAKING });
    answer(p, false);
    expect(p.current()).toEqual({ phase: "up", targetMidi: 50, attempt: 2 });
    answer(p, true);
    expect(p.current()).toEqual({ phase: "up", targetMidi: 51, attempt: 1 });
  });

  test("two fails at speaking + 5 end the up phase; down starts at speaking − 1", () => {
    const p = createRangeProtocol({ speakingMidi: SPEAKING });
    climbTo(p, SPEAKING + 5);
    answer(p, false);
    answer(p, false);
    expect(p.current()).toEqual({ phase: "down", targetMidi: 49, attempt: 1 });
    answer(p, false);
    answer(p, false);
    expect(p.current()).toEqual({ phase: "done", endedBy: ["two-fails", "two-fails"] });
  });

  test("silence twice ends the phase", () => {
    const silent = {
      stableMidi: null,
      sdCents: null,
      meanRmsDb: null,
      windowSdCents: null,
      heldSec: 0,
    };
    const p = createRangeProtocol({ speakingMidi: SPEAKING });
    answer(p, false, silent);
    answer(p, false, silent);
    expect(step(p).phase).toBe("down");
    answer(p, false, silent);
    answer(p, false, silent);
    expect(p.current()).toEqual({ phase: "done", endedBy: ["two-fails", "two-fails"] });
    expect(p.results).toHaveLength(4);
  });

  test("octave-low answers end the phase after two tries", () => {
    const p = createRangeProtocol({ speakingMidi: SPEAKING });
    climbTo(p, SPEAKING + 12);
    answer(p, false, { stableMidi: SPEAKING, heldSec: 2 });
    answer(p, false, { stableMidi: SPEAKING, heldSec: 2 });
    expect(p.current()).toEqual({ phase: "down", targetMidi: 49, attempt: 1 });
  });

  test("learnerStop during up begins down; during down it finishes", () => {
    const p = createRangeProtocol({ speakingMidi: SPEAKING });
    answer(p, true);
    answer(p, false);
    p.learnerStop();
    expect(p.current()).toEqual({ phase: "down", targetMidi: 49, attempt: 1 });
    p.learnerStop();
    expect(p.current()).toEqual({ phase: "done", endedBy: ["learner-stop", "learner-stop"] });
  });

  test("a strained result ends the phase at once, even a success on attempt 1", () => {
    const p = createRangeProtocol({ speakingMidi: SPEAKING });
    climbTo(p, SPEAKING + 3);
    answer(p, true, { strained: true });
    expect(p.current()).toEqual({ phase: "down", targetMidi: 49, attempt: 1 });
    answer(p, false, { strained: true });
    expect(p.current()).toEqual({ phase: "done", endedBy: ["strain", "strain"] });
    expect(p.results.at(-1)!.strained).toBe(true);
  });

  test("a result for another target is ignored (a window finishing after That's enough)", () => {
    const p = createRangeProtocol({ speakingMidi: SPEAKING });
    climbTo(p, SPEAKING + 2);
    p.learnerStop();
    p.record(result(SPEAKING + 2, true));
    p.record(result(SPEAKING + 2, false, { strained: true }));
    expect(p.current()).toEqual({ phase: "down", targetMidi: 49, attempt: 1 });
    expect(p.results.map((r) => r.targetMidi)).toEqual([50, 51]);
  });

  test("once done, record and learnerStop do nothing", () => {
    const p = createRangeProtocol({ speakingMidi: SPEAKING });
    p.learnerStop();
    p.learnerStop();
    p.record(result(SPEAKING, true));
    p.learnerStop();
    expect(p.current()).toEqual({ phase: "done", endedBy: ["learner-stop", "learner-stop"] });
    expect(p.results).toEqual([]);
  });

  test("H3: whatever the singer does, the targets stay bounded and the test ends", async () => {
    const move = fc.constantFrom("success", "fail", "strain", "stop");
    await fc.assert(
      fc.property(
        fc.integer({ min: 40, max: 60 }),
        fc.array(move, { minLength: 80, maxLength: 80 }),
        (speakingMidi, moves) => {
          const p = createRangeProtocol({ speakingMidi });
          const tries = new Map<number, number>();
          for (const m of moves) {
            const s = p.current();
            if (s.phase === "done") break;
            if (m === "stop") {
              p.learnerStop();
              continue;
            }
            const offset = s.targetMidi - speakingMidi;
            expect(offset).toBeGreaterThanOrEqual(s.phase === "up" ? 0 : -15);
            expect(offset).toBeLessThanOrEqual(s.phase === "up" ? 18 : -1);
            tries.set(s.targetMidi, (tries.get(s.targetMidi) ?? 0) + 1);
            expect(tries.get(s.targetMidi)).toBeLessThanOrEqual(2);
            answer(p, m === "success", { strained: m === "strain" });
          }
          // 34 notes, at most 2 tries each: 80 moves always finish.
          expect(p.current().phase).toBe("done");
        },
      ),
    );
  });
});
