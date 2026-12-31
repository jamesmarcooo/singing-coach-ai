import { describe, expect, test } from "vitest";
import {
  type Est,
  octaveErrorRate,
  rawPitchAccuracy,
  voicingFalseAlarm,
  type Truth,
} from "../../support/metrics";

/** Ten frames, 10 ms apart, starting at t = 0. */
const times = Array.from({ length: 10 }, (_, i) => i * 0.01);
const a4: Truth = () => 69;
const estAt = (midi: number | null): Est[] => times.map((t) => ({ t, midi }));

describe("rawPitchAccuracy", () => {
  test("a perfect estimate scores 1", () => {
    expect(rawPitchAccuracy(estAt(69), a4)).toBe(1);
  });

  test("an estimate an octave up scores 0", () => {
    expect(rawPitchAccuracy(estAt(81), a4)).toBe(0);
  });

  test("+40 cents counts as correct, +60 cents does not", () => {
    expect(rawPitchAccuracy(estAt(69.4), a4)).toBe(1);
    expect(rawPitchAccuracy(estAt(69.6), a4)).toBe(0);
  });

  test("an unvoiced estimate of a voiced frame counts as a miss", () => {
    const est = estAt(69);
    est[0] = { t: 0, midi: null };
    expect(rawPitchAccuracy(est, a4)).toBeCloseTo(0.9, 12);
  });

  test("only truth-voiced frames are scored", () => {
    const truth: Truth = (t) => (t < 0.045 ? null : 69);
    expect(rawPitchAccuracy(estAt(69), truth)).toBe(1);
  });

  test("skipped frames are left out", () => {
    const est = estAt(69);
    est[0] = { t: 0, midi: 75 };
    expect(rawPitchAccuracy(est, a4, (t) => t < 0.005)).toBe(1);
  });

  test("is NaN when no frame is scored", () => {
    expect(rawPitchAccuracy(estAt(69), () => null)).toBeNaN();
  });
});

describe("octaveErrorRate", () => {
  test("all frames off by +1200 cents give a rate of 1", () => {
    expect(octaveErrorRate(estAt(81), a4)).toBe(1);
  });

  test("any whole octave, up or down, within ±50 cents counts", () => {
    expect(octaveErrorRate(estAt(57), a4)).toBe(1);
    expect(octaveErrorRate(estAt(93.4), a4)).toBe(1);
    expect(octaveErrorRate(estAt(80.6), a4)).toBe(1);
  });

  test("correct, near-octave and unvoiced estimates are not octave errors", () => {
    expect(octaveErrorRate(estAt(69), a4)).toBe(0);
    expect(octaveErrorRate(estAt(81.6), a4)).toBe(0);
    expect(octaveErrorRate(estAt(76), a4)).toBe(0);
    expect(octaveErrorRate(estAt(null), a4)).toBe(0);
  });

  test("the rate is over truth-voiced, non-skipped frames", () => {
    const est = estAt(69);
    est[1] = { t: 0.01, midi: 81 };
    est[2] = { t: 0.02, midi: 81 };
    const truth: Truth = (t) => (t > 0.075 ? null : 69); // frames 0..7 voiced
    expect(octaveErrorRate(est, truth)).toBeCloseTo(2 / 8, 12);
    expect(octaveErrorRate(est, truth, (t) => t > 0.015 && t < 0.025)).toBeCloseTo(1 / 7, 12);
  });
});

describe("voicingFalseAlarm", () => {
  test("noise estimated voiced in 1 of 10 frames gives 0.1", () => {
    const est = estAt(null);
    est[3] = { t: 0.03, midi: 50 };
    expect(voicingFalseAlarm(est, () => null)).toBeCloseTo(0.1, 12);
  });

  test("only truth-unvoiced frames are counted", () => {
    const truth: Truth = (t) => (t < 0.045 ? 69 : null); // frames 5..9 unvoiced
    const est = estAt(69);
    expect(voicingFalseAlarm(est, truth)).toBe(1);
    expect(voicingFalseAlarm(estAt(null), truth)).toBe(0);
  });

  test("is NaN when every frame is truth-voiced", () => {
    expect(voicingFalseAlarm(estAt(null), a4)).toBeNaN();
  });
});
