/**
 * Seeded property checks for the listening staircase (E1). fast-check is not a dependency, so the
 * cases come from mulberry32: every seed is a different root, answer pattern and option set.
 */
import { describe, expect, it } from "vitest";
import { createStaircase } from "../../../src/domain/exercises/staircase";
import { mulberry32 } from "../../../src/domain/random";

const SEEDS = 500;

describe("createStaircase invariants (seeded)", () => {
  it("keeps delta in [10, 400], baseMidi in root ± 3, and stops by 30 trials", () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const gen = mulberry32(seed);
      const rootMidi = 45 + Math.floor(gen() * 13);
      const pCorrect = gen();
      const s = createStaircase({ rootMidi, rng: mulberry32(seed * 7919) });
      let guard = 0;
      while (!s.done) {
        guard++;
        expect(guard).toBeLessThanOrEqual(30);
        const trial = s.next();
        expect(Number.isInteger(trial.baseMidi)).toBe(true);
        expect(Math.abs(trial.baseMidi - rootMidi)).toBeLessThanOrEqual(3);
        expect(trial.deltaCents).toBeGreaterThanOrEqual(10);
        expect(trial.deltaCents).toBeLessThanOrEqual(400);
        const correct = gen() < pCorrect;
        s.answer(correct ? trial.higherFirst : !trial.higherFirst);
      }
      expect(s.trials).toBe(guard);
      expect(s.trials).toBeLessThanOrEqual(30);
      expect(s.reversals.length >= 8 || s.trials === 30).toBe(true);
      expect(s.reversals.length).toBeLessThanOrEqual(8);
      for (const r of s.reversals) {
        expect(r).toBeGreaterThanOrEqual(10);
        expect(r).toBeLessThanOrEqual(400);
      }
      const threshold = s.thresholdCents();
      expect(threshold).toBeGreaterThanOrEqual(10 - 1e-9);
      expect(threshold).toBeLessThanOrEqual(400 + 1e-9);
      expect(() => s.next()).toThrow();
    }
  });

  it("records reversals only where the direction of the delta change flips", () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const gen = mulberry32(seed);
      const s = createStaircase({ rootMidi: 50, rng: mulberry32(seed + 1) });
      const asked: number[] = [];
      while (!s.done) {
        const trial = s.next();
        asked.push(trial.deltaCents);
        s.answer(gen() < 0.6 ? trial.higherFirst : !trial.higherFirst);
      }
      // Rebuild the reversals from the sequence of deltas the learner was asked at.
      const changes: { from: number; up: boolean }[] = [];
      for (let i = 1; i < asked.length; i++) {
        if (asked[i] !== asked[i - 1])
          changes.push({ from: asked[i - 1]!, up: asked[i]! > asked[i - 1]! });
      }
      // The change caused by the last answer is not visible in `asked`; it can add one reversal.
      const expected: number[] = [];
      for (let i = 1; i < changes.length; i++) {
        if (changes[i]!.up !== changes[i - 1]!.up) expected.push(changes[i]!.from);
      }
      expect(s.reversals.slice(0, expected.length)).toEqual(expected);
      expect(s.reversals.length - expected.length).toBeLessThanOrEqual(1);
    }
  });

  it("estimates a simulated listener's threshold within a plausible band", () => {
    // A listener who is always right above T cents and guesses below it. 2-down/1-up targets
    // ~70.7% correct, so the estimate should land within a factor of ~2.5 of T.
    for (const T of [20, 50, 100, 200]) {
      const estimates: number[] = [];
      for (let seed = 1; seed <= 200; seed++) {
        const gen = mulberry32(seed * 31 + T);
        const s = createStaircase({ rootMidi: 50, rng: mulberry32(seed) });
        while (!s.done) {
          const trial = s.next();
          const correct = trial.deltaCents >= T || gen() < 0.5;
          s.answer(correct ? trial.higherFirst : !trial.higherFirst);
        }
        estimates.push(s.thresholdCents());
      }
      const sorted = [...estimates].sort((a, b) => a - b);
      const median = sorted[sorted.length >> 1]!;
      expect(median).toBeGreaterThan(T / 2.5);
      expect(median).toBeLessThan(Math.min(400, T * 2.5));
    }
  });

  it("progress starts at 0, never goes back, and is 1 exactly when done", () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const gen = mulberry32(seed);
      const pCorrect = gen();
      const s = createStaircase({ rootMidi: 50, rng: mulberry32(seed * 104729) });
      expect(s.progress).toBe(0);
      let last = 0;
      while (!s.done) {
        expect(s.progress).toBeLessThan(1);
        const trial = s.next();
        s.answer(gen() < pCorrect ? trial.higherFirst : !trial.higherFirst);
        expect(s.progress).toBeGreaterThanOrEqual(last);
        expect(s.progress).toBeLessThanOrEqual(1);
        expect(s.progress).toBeCloseTo(Math.max(s.trials / 30, s.reversals.length / 8), 12);
        last = s.progress;
      }
      expect(s.progress).toBe(1);
    }
  });
});
