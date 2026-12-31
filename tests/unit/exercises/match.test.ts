import { describe, expect, it } from "vitest";
import { scoreMatch } from "../../../src/domain/exercises/match";
import { frames, HOP, n, segments } from "./frames";

const TARGET = 50;
const at = (cents: number) => TARGET + cents / 100;

describe("scoreMatch", () => {
  it("hits on 0.6 s within +40 cents and reports when the run started", () => {
    const result = scoreMatch(segments([null, n(0.3)], [at(40), n(0.6)]), TARGET, {
      windowStart: 0,
    });
    expect(result.hit).toBe(true);
    expect(result.timeToHitSec).toBeCloseTo(n(0.3) * HOP, 9);
    expect(result.meanAbsCents).toBeCloseTo(40, 6);
    expect(result.voicedSec).toBeCloseTo(n(0.6) * HOP, 9);
  });

  it("does not hit on 0.4 s within tolerance", () => {
    const result = scoreMatch(frames(at(40), n(0.4)), TARGET, { windowStart: 0 });
    expect(result.hit).toBe(false);
    expect(result.timeToHitSec).toBeNull();
  });

  it("measures the 0.5 s hold from the first to the last in-tolerance frame", () => {
    // 187.5 hops = 0.5 s: 188 frames span 0.4987 s, 189 frames span 0.5013 s.
    expect(scoreMatch(frames(TARGET, 188), TARGET, { windowStart: 0 }).hit).toBe(false);
    expect(scoreMatch(frames(TARGET, 189), TARGET, { windowStart: 0 }).hit).toBe(true);
  });

  it("counts a span of exactly holdSec", () => {
    expect(scoreMatch(frames(TARGET, 51, 0, 0.01), TARGET, { windowStart: 0 }).hit).toBe(true);
    expect(scoreMatch(frames(TARGET, 50, 0, 0.01), TARGET, { windowStart: 0 }).hit).toBe(false);
  });

  it.each([
    ["unvoiced", null],
    ["out-of-tolerance", at(300)],
  ])("breaks a run on a 50 ms %s gap but not on a 20 ms one", (_name, gap) => {
    const sung = (gapSec: number) => segments([TARGET, n(0.3)], [gap, n(gapSec)], [TARGET, n(0.3)]);
    expect(scoreMatch(sung(0.05), TARGET, { windowStart: 0 }).hit).toBe(false);
    const bridged = scoreMatch(sung(0.02), TARGET, { windowStart: 0 });
    expect(bridged.hit).toBe(true);
    expect(bridged.timeToHitSec).toBe(0);
  });

  it("times the first qualifying run, not an earlier short one", () => {
    const result = scoreMatch(
      segments([TARGET, n(0.3)], [null, n(0.2)], [TARGET, n(0.6)]),
      TARGET,
      { windowStart: 0 },
    );
    expect(result.timeToHitSec).toBeCloseTo((n(0.3) + n(0.2)) * HOP, 9);
  });

  it("folds octaves by default", () => {
    const sung = frames(at(1230), n(0.6));
    const folded = scoreMatch(sung, TARGET, { windowStart: 0 });
    expect(folded.hit).toBe(true);
    expect(folded.meanAbsCents).toBeCloseTo(30, 6);
    const literal = scoreMatch(sung, TARGET, { windowStart: 0, octaveFold: false });
    expect(literal.hit).toBe(false);
    expect(literal.meanAbsCents).toBeCloseTo(1230, 6);
  });

  it("includes the tolerance edge and excludes beyond it", () => {
    expect(scoreMatch(frames(at(-100), 200), TARGET, { windowStart: 0 }).hit).toBe(true);
    expect(scoreMatch(frames(at(101), 200), TARGET, { windowStart: 0 }).hit).toBe(false);
  });

  it("silence is a miss", () => {
    const miss = { hit: false, timeToHitSec: null, meanAbsCents: null, voicedSec: 0 };
    expect(scoreMatch(frames(null, n(4)), TARGET, { windowStart: 0 })).toEqual(miss);
    expect(scoreMatch([], TARGET, { windowStart: 0 })).toEqual(miss);
  });

  it("ignores frames outside [windowStart, windowStart + 4]", () => {
    const windowStart = n(1) * HOP;
    const sung = segments([TARGET, n(1)], [null, n(4.1)], [TARGET, n(1)]);
    const result = scoreMatch(sung, TARGET, { windowStart });
    expect(result).toEqual({ hit: false, timeToHitSec: null, meanAbsCents: null, voicedSec: 0 });
  });

  it("measures the window on t, not emittedAt", () => {
    const sung = frames(TARGET, 189).map((f) => ({ ...f, emittedAt: f.emittedAt + 100 }));
    expect(scoreMatch(sung, TARGET, { windowStart: 0 }).hit).toBe(true);
  });
});
