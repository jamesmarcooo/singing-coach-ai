import { describe, expect, it } from "vitest";
import { createStaircase, type Staircase } from "../../../src/domain/exercises/staircase";
import { mulberry32 } from "../../../src/domain/random";

const make = (seed = 1) => createStaircase({ rootMidi: 50, rng: mulberry32(seed) });

/** Answers the next trial correctly or not, and returns the delta it was asked at. */
function play(s: Staircase, correct: boolean): number {
  const trial = s.next();
  s.answer(correct ? trial.higherFirst : !trial.higherFirst);
  return trial.deltaCents;
}

function expectDeltas(actual: number[], expected: number[]): void {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((delta, i) => expect(delta).toBeCloseTo(expected[i]!, 6));
}

const run = (s: Staircase, answers: string) => [...answers].map((a) => play(s, a === "y"));

describe("createStaircase", () => {
  it("steps down after two correct answers, to the 10-cent floor", () => {
    const s = make();
    const deltas: number[] = [];
    while (!s.done) deltas.push(play(s, true));
    expectDeltas(deltas.slice(0, 6), [200, 200, 140, 140, 98, 98]);
    expect(deltas.at(-1)).toBe(10);
    expect(Math.min(...deltas)).toBe(10);
    expect(s.trials).toBe(30);
    expect(s.reversals).toEqual([]);
    expect(s.thresholdCents()).toBe(10);
  });

  it("steps up after each wrong answer, to the 400-cent ceiling", () => {
    const s = make();
    expectDeltas(run(s, "nnnnn"), [200, 280, 392, 400, 400]);
    expect(s.reversals).toEqual([]);
  });

  it("needs two correct answers in a row: a wrong one resets the count", () => {
    expectDeltas(run(make(), "ynyy"), [200, 200, 280, 280]);
  });

  it("records the delta before the change at each reversal, and averages the last 6", () => {
    const s = make();
    // Down, then alternating up and down until 8 reversals.
    const answers = "yy" + "n" + "yy" + "n" + "yy" + "n" + "yy" + "n" + "yy";
    run(s, answers);
    const expected = [140];
    let delta = 140 * 1.4;
    for (let i = 1; i < 8; i++) {
      expected.push(delta);
      delta *= i % 2 ? 0.7 : 1.4;
    }
    expectDeltas([...s.reversals], expected);
    expect(s.done).toBe(true);
    expect(s.trials).toBe(answers.length);
    const last6 = expected.slice(-6);
    expect(s.thresholdCents()).toBeCloseTo(
      Math.exp(last6.reduce((sum, d) => sum + Math.log(d), 0) / 6),
      9,
    );
  });

  it("averages all reversals when there are fewer than 6", () => {
    const s = make();
    run(s, "yynyy");
    expectDeltas([...s.reversals], [140, 196]);
    expect(s.thresholdCents()).toBeCloseTo(Math.sqrt(140 * 196), 9);
  });

  it("is the current delta before any reversal", () => {
    const s = make();
    expect(s.thresholdCents()).toBe(200);
    run(s, "yy");
    expect(s.thresholdCents()).toBeCloseTo(140, 9);
  });

  it("does not count a clamped step as a change of direction", () => {
    const s = createStaircase({ rootMidi: 50, rng: mulberry32(1), startCents: 400 });
    run(s, "n");
    expect(s.reversals).toEqual([]);
    run(s, "yy");
    expect(s.reversals).toEqual([]);
    run(s, "n");
    expectDeltas([...s.reversals], [280]);
  });

  it("stops at 30 trials", () => {
    const s = make();
    for (let i = 0; i < 29; i++) play(s, false);
    expect(s.done).toBe(false);
    play(s, false);
    expect(s.done).toBe(true);
    expect(() => s.next()).toThrow();
    expect(() => s.answer(true)).toThrow();
  });

  it("throws when answering without a trial, and repeats an unanswered trial", () => {
    const s = make();
    expect(() => s.answer(true)).toThrow();
    expect(s.next()).toEqual(s.next());
    play(s, true);
    expect(() => s.answer(true)).toThrow();
    expect(s.trials).toBe(1);
  });

  it("is reproducible for a seed and keeps baseMidi within root ± 3", () => {
    const trials = (seed: number) => {
      const s = make(seed);
      return Array.from({ length: 30 }, () => {
        const trial = s.next();
        s.answer(!trial.higherFirst); // always wrong: all 30 trials, no reversals
        return trial;
      });
    };
    expect(trials(7)).toEqual(trials(7));
    expect(trials(7)).not.toEqual(trials(8));
    const all = Array.from({ length: 20 }, (_, seed) => trials(seed)).flat();
    expect(new Set(all.map((t) => t.baseMidi))).toEqual(new Set([47, 48, 49, 50, 51, 52, 53]));
    expect(new Set(all.map((t) => t.higherFirst))).toEqual(new Set([true, false]));
  });

  it("keeps baseMidi in range at the ends of the rng interval", () => {
    const base = (r: number) => createStaircase({ rootMidi: 50, rng: () => r }).next().baseMidi;
    expect(base(0)).toBe(47);
    expect(base(1 - 2 ** -32)).toBe(53);
  });
});
