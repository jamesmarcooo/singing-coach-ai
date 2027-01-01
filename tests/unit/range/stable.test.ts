import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { judgeSustain, MAX_GAP_FRAMES, stableNotes } from "../../../src/domain/range/stable";
import { frames, held, HOP_SEC, unvoiced, vibratoNote } from "./frames";

describe("stableNotes", () => {
  test("0.4 s at 50 ± 20 cents is one note with median 50", () => {
    const notes = stableNotes(held(0, 0.4, 50, 20), "r1");
    expect(notes).toHaveLength(1);
    expect(notes[0]!.runId).toBe("r1");
    expect(notes[0]!.medianMidi).toBeCloseTo(50, 1);
    expect(notes[0]!.sdCents).toBeGreaterThan(5);
    expect(notes[0]!.sdCents).toBeLessThan(20);
    expect(notes[0]!.endT - notes[0]!.startT).toBeGreaterThan(0.35);
  });

  test("0.2 s is too short for a stable note", () => {
    expect(stableNotes(held(0, 0.2, 50, 20), "r1")).toEqual([]);
  });

  test("an 80-cent jump mid-run splits it into two notes", () => {
    const a = held(0, 0.4, 50);
    const b = held(0.4, 0.4, 50.8);
    const notes = stableNotes([...a, ...b], "r1");
    expect(notes.map((n) => Math.round(n.medianMidi * 10) / 10)).toEqual([50, 50.8]);
  });

  test("an 80-cent jump leaves no note when each half is under 0.3 s", () => {
    const a = held(0, 0.25, 50);
    const b = held(0.25, 0.25, 50.8);
    expect(stableNotes([...a, ...b], "r1")).toEqual([]);
  });

  test("an unvoiced gap ends a run", () => {
    const notes = stableNotes(
      [...held(0, 0.4, 50), ...unvoiced(0.4, 0.1), ...held(0.5, 0.4, 50)],
      "r1",
    );
    expect(notes).toHaveLength(2);
  });

  test("a longer note after a shorter one: both are found (the left-hand split)", () => {
    const notes = stableNotes([...held(0, 0.4, 50), ...held(0.4, 1, 52)], "r1");
    expect(notes.map((n) => Math.round(n.medianMidi))).toEqual([50, 52]);
  });

  /** A 2 s hold at `midi` with `gap` unvoiced frames 1 s in. */
  const gappyHold = (startT: number, midi: number, gap: number) => {
    const count = Math.round(2 / HOP_SEC);
    const gapAt = Math.round(1 / HOP_SEC);
    return frames(startT, count * HOP_SEC, (i) =>
      i >= gapAt && i < gapAt + gap ? null : midi + 0.1 * Math.sin(i * 0.37),
    );
  };

  test.each([2, 4])("a %i-frame dropout inside a hold doesn't split it", (gap) => {
    const notes = stableNotes(gappyHold(0, 50, gap), "r1");
    expect(notes).toHaveLength(1);
    expect(notes[0]!.endT - notes[0]!.startT).toBeGreaterThan(1.95);
    expect(notes[0]!.medianMidi).toBeCloseTo(50, 1);
    expect(notes[0]!.sdCents).toBeLessThan(10);
  });

  test("a 5-frame dropout splits a hold", () => {
    expect(stableNotes(gappyHold(0, 50, 5), "r1")).toHaveLength(2);
  });

  test("minSec and tolCents can be changed", () => {
    expect(stableNotes(held(0, 0.2, 50), "r1", { minSec: 0.1 })).toHaveLength(1);
    const a = held(0, 0.4, 50);
    const b = held(0.4, 0.4, 50.8);
    expect(stableNotes([...a, ...b], "r1", { tolCents: 100 })).toHaveLength(1);
  });

  describe("a 5.5 Hz vibrato is one stable note (every frame within ±50¢ of the run's median)", () => {
    const phases = [0, 1, 2, 3, 4, 5, 6];
    test.each([30, 40, 48])("±%i cents, every start phase", (depth) => {
      for (const phase of phases) {
        const notes = stableNotes(vibratoNote(0, 2.5, 55, depth, phase), "r1");
        expect(notes, `phase ${phase}`).toHaveLength(1);
        expect(Math.abs(notes[0]!.medianMidi - 55)).toBeLessThan(0.15);
        expect(notes[0]!.endT - notes[0]!.startT).toBeGreaterThan(2.4);
      }
    });
  });

  test("property: the longest note equals the brute-force longest valid window", async () => {
    const minSec = 8 * HOP_SEC;
    const tol = 0.5;
    /** Middle element (lower middle for an even count), the convention in stable.ts. */
    const valid = (xs: number[]) => {
      const sorted = [...xs].sort((a, b) => a - b);
      const median = sorted[(sorted.length - 1) >> 1]!;
      return sorted[sorted.length - 1]! - median <= tol && median - sorted[0]! <= tol;
    };
    /** Windows start and end on voiced frames and bridge up to MAX_GAP_FRAMES unvoiced ones. */
    const oracle = (midis: (number | null)[], t: readonly number[]) => {
      let best = 0;
      for (let i = 0; i < midis.length; i++) {
        if (midis[i] === null) continue;
        let gap = 0;
        for (let j = i; j < midis.length; j++) {
          if (midis[j] === null) {
            if (++gap > MAX_GAP_FRAMES) break;
            continue;
          }
          gap = 0;
          const len = t[j]! - t[i]!;
          const voiced = midis.slice(i, j + 1).filter((m): m is number => m !== null);
          if (len >= minSec && len > best && valid(voiced)) best = len;
        }
      }
      return best;
    };
    // fast-check 5: assert returns a promise, so it must be awaited.
    await fc.assert(
      fc.property(
        // Chunks of near-constant pitch (and the odd unvoiced chunk): scoops and steps, not just noise.
        fc
          .array(
            fc.record({
              value: fc.option(fc.double({ min: 54.2, max: 55.8, noNaN: true }), { freq: 10 }),
              length: fc.integer({ min: 1, max: 14 }),
              jitter: fc.double({ min: 0, max: 0.25, noNaN: true }),
            }),
            { maxLength: 8 },
          )
          .map((chunks) =>
            chunks.flatMap(({ value, length, jitter }) =>
              Array.from({ length }, (_, i) =>
                value === null ? null : value + jitter * Math.sin(i * 1.3),
              ),
            ),
          ),
        (midis) => {
          const f = frames(0, midis.length * HOP_SEC, (i) => midis[i] ?? null);
          const notes = stableNotes(f, "r", { minSec });
          const longest = Math.max(0, ...notes.map((n) => n.endT - n.startT));
          expect(longest).toBeCloseTo(
            oracle(
              midis,
              f.map((x) => x.t),
            ),
            9,
          );
          for (const n of notes) expect(n.endT - n.startT).toBeGreaterThanOrEqual(minSec);
          for (let k = 1; k < notes.length; k++) {
            expect(notes[k]!.startT).toBeGreaterThan(notes[k - 1]!.endT);
          }
        },
      ),
      { numRuns: 400 },
    );
  });

  test("a glide yields no stable note", () => {
    // 6 semitones per second: 100 cents take about 0.17 s.
    const glide = held(0, 2, 0).map((f, i) => ({ ...f, midi: 45 + 6 * i * HOP_SEC }));
    expect(stableNotes(glide, "r1")).toEqual([]);
  });
});

describe("judgeSustain", () => {
  const target = 55;

  test("2 s at the target ± 15 cents is a success", () => {
    const r = judgeSustain(
      [...unvoiced(0, 0.3), ...held(0.3, 2, target, 15, -18)],
      "s1",
      target,
      0,
    );
    expect(r).toMatchObject({ runId: "s1", targetMidi: target, success: true });
    expect(r.heldSec).toBeGreaterThan(1.9);
    expect(r.stableMidi).toBeCloseTo(target, 1);
    expect(r.sdCents).toBeLessThanOrEqual(15);
    expect(r.meanRmsDb).toBeCloseTo(-18, 5);
  });

  test("1.2 s is too short", () => {
    const r = judgeSustain(held(0.3, 1.2, target, 15), "s1", target, 0);
    expect(r.success).toBe(false);
    expect(r.heldSec).toBeGreaterThan(1.1);
    expect(r.stableMidi).toBeCloseTo(target, 1);
  });

  test("octave-low sustain is a miss but widens full range", () => {
    const r = judgeSustain(held(0.3, 2, target - 12, 15), "s1", target, 0);
    expect(r.success).toBe(false);
    expect(r.stableMidi).not.toBeNull();
    expect(Math.round(r.stableMidi!)).toBe(target - 12);
  });

  test("silence is a miss with no stable note", () => {
    expect(judgeSustain(unvoiced(0, 3.5), "s1", target, 0)).toEqual({
      runId: "s1",
      targetMidi: target,
      success: false,
      heldSec: 0,
      stableMidi: null,
      sdCents: null,
      meanRmsDb: null,
      windowSdCents: null,
    });
  });

  test("window signals skip the first 200 ms from the first voiced frame", () => {
    // A loud, high onset, then a steady hold: neither reaches the window-level signals.
    const f = [...unvoiced(0, 0.5), ...held(0.5, 0.2, target + 3, 0, -5), ...held(0.7, 2, target)];
    const r = judgeSustain(f, "s1", target, 0);
    expect(r.meanRmsDb).toBeCloseTo(-20, 5);
    expect(r.windowSdCents).toBeCloseTo(0, 5);
  });

  test("window signals are reported when there is no stable note", () => {
    const f = vibratoNote(0.3, 2.5, target, 80, 0, 5.5, -12);
    const r = judgeSustain(f, "s1", target, 0);
    expect(r).toMatchObject({ success: false, stableMidi: null, sdCents: null, heldSec: 0 });
    expect(r.meanRmsDb).toBeCloseTo(-12, 5);
    // A sine of ±80 cents has σ = 80 / √2.
    expect(r.windowSdCents).toBeGreaterThan(54);
    expect(r.windowSdCents).toBeLessThan(59);
  });

  test("a blip before the singer starts doesn't use up the onset trim", () => {
    // 30 ms blip, 0.47 s of silence, then a 0.2 s scoop from −3 semitones into a steady hold.
    const scoop = frames(0.8, 0.2, (i) => target - 3 * (1 - (i * HOP_SEC) / 0.2), -5);
    const blip = held(0.3, 0.03, target - 3, 0, -5);
    const f = [...blip, ...unvoiced(0.33, 0.47), ...scoop, ...held(1, 2, target)];
    const r = judgeSustain(f, "s1", target, 0);
    expect(r.meanRmsDb).toBeCloseTo(-20, 1);
    expect(r.windowSdCents).toBeLessThan(5);
  });

  test("with no voiced stretch of 50 ms there are no window signals", () => {
    const blips = [0.3, 1, 2].flatMap((t) => [
      ...held(t, 0.04, target),
      ...unvoiced(t + 0.04, 0.3),
    ]);
    const r = judgeSustain(blips, "s1", target, 0);
    expect(r.meanRmsDb).toBeNull();
    expect(r.windowSdCents).toBeNull();
  });

  test("σ drops the largest 5% of deviations: a brief excursion vanishes, a long one doesn't", () => {
    const excursion = (seconds: number) => {
      const f = [
        ...held(0.3, 1.2, target),
        ...held(1.5, seconds, target + 12),
        ...held(1.5 + seconds, 1.2 - seconds, target),
      ];
      return judgeSustain(f, "s1", target, 0).windowSdCents!;
    };
    expect(excursion(0.1)).toBeCloseTo(0, 5);
    expect(excursion(0.3)).toBeGreaterThan(300);
  });

  test("σ needs 0.3 s of voiced frames after the trim; rms needs any", () => {
    const short = judgeSustain(held(0.3, 0.45, target), "s1", target, 0);
    expect(short.meanRmsDb).toBeCloseTo(-20, 5);
    expect(short.windowSdCents).toBeNull();
    const onsetOnly = judgeSustain(held(0.3, 0.19, target), "s1", target, 0);
    expect(onsetOnly.meanRmsDb).toBeNull();
    expect(onsetOnly.windowSdCents).toBeNull();
    // Gaps don't count towards the 0.3 s.
    const gappy = [...held(0.3, 0.4, target), ...unvoiced(0.7, 1), ...held(1.7, 0.05, target)];
    expect(judgeSustain(gappy, "s1", target, 0).windowSdCents).toBeNull();
  });

  test("a bridged dropout counts towards the 0.3 s that σ needs; a longer gap doesn't", () => {
    // After the trim: 56 voiced frames, a gap, 56 more. Voiced time alone is 110 hops (0.29 s);
    // with a bridged 4-frame gap the span is 115 hops (0.31 s).
    const after = (gap: number) =>
      frames(0.51, (112 + gap) * HOP_SEC, (i) => (i >= 56 && i < 56 + gap ? null : target));
    const sd = (gap: number) =>
      judgeSustain([...held(0.3, 0.2, target), ...after(gap)], "s1", target, 0).windowSdCents;
    expect(sd(4)).not.toBeNull();
    expect(sd(4)!).toBeCloseTo(0, 5);
    expect(sd(5)).toBeNull();
  });

  test("±40¢ vibrato at 5.5 Hz on target is a success (σ ≈ 28 cents)", () => {
    for (const phase of [0, 1, 2, 3, 4, 5, 6]) {
      const r = judgeSustain(
        [...unvoiced(0, 0.3), ...vibratoNote(0.3, 2.5, target, 40, phase)],
        "s1",
        target,
        0,
      );
      expect(r.success, `phase ${phase}`).toBe(true);
      expect(r.heldSec).toBeGreaterThan(2.4);
      expect(r.sdCents).toBeGreaterThan(27);
      expect(r.sdCents).toBeLessThanOrEqual(30);
    }
  });

  /** A 0.3 s linear scoop up from `fromSemitones` below the target, then a vibrato hold on it. */
  const scoopThenHold = (fromSemitones: number, depthCents: number, phase: number) => {
    const scoop = frames(0.3, 0.3, (i) => target - fromSemitones * (1 - (i * HOP_SEC) / 0.3));
    return [...unvoiced(0, 0.3), ...scoop, ...vibratoNote(0.6, 1.8, target, depthCents, phase)];
  };

  test.each([0, 1, 2])(
    "a scoop from −1 semitone into a ±40¢ hold is judged on the whole hold (phase %i)",
    (phase) => {
      const r = judgeSustain(scoopThenHold(1, 40, phase), "s1", target, 0);
      expect(r.heldSec).toBeGreaterThanOrEqual(1.5);
      expect(r.success).toBe(true);
    },
  );

  test("a scoop from −0.6 semitone into a ±20¢ hold is judged on the whole hold", () => {
    const r = judgeSustain(scoopThenHold(0.6, 20, 4), "s1", target, 0);
    expect(r.heldSec).toBeGreaterThanOrEqual(1.5);
    expect(r.success).toBe(true);
  });

  test("σ above maxSdCents is not a success", () => {
    // ±48¢ at 5.5 Hz: every frame within ±50¢ of the median, but σ ≈ 34 cents.
    const wide = vibratoNote(0.3, 2.5, target, 48);
    const r = judgeSustain(wide, "s1", target, 0);
    expect(r.heldSec).toBeGreaterThan(2.4);
    expect(r.sdCents).toBeGreaterThan(30);
    expect(r.success).toBe(false);
    // ±35¢: σ ≈ 25, a success by default but not with maxSdCents 20.
    const mid = vibratoNote(0.3, 2.5, target, 35);
    expect(judgeSustain(mid, "s1", target, 0).success).toBe(true);
    expect(judgeSustain(mid, "s1", target, 0, { maxSdCents: 20 }).success).toBe(false);
  });

  test.each([2, 4])("a %i-frame dropout in a 2 s hold is still a success", (gap) => {
    const count = Math.round(2 / HOP_SEC);
    const gapAt = Math.round(1 / HOP_SEC);
    const hold = frames(0.3, count * HOP_SEC, (i) =>
      i >= gapAt && i < gapAt + gap ? null : target + 0.1 * Math.sin(i * 0.37),
    );
    const r = judgeSustain(hold, "s1", target, 0);
    expect(r.success).toBe(true);
    expect(r.heldSec).toBeGreaterThan(1.95);
  });

  test("a 5-frame dropout halves a 2 s hold: a miss", () => {
    const count = Math.round(2 / HOP_SEC);
    const gapAt = Math.round(1 / HOP_SEC);
    const hold = frames(0.3, count * HOP_SEC, (i) => (i >= gapAt && i < gapAt + 5 ? null : target));
    expect(judgeSustain(hold, "s1", target, 0).success).toBe(false);
  });

  test("a dropout of up to 4 frames doesn't restart the onset", () => {
    // Two 30 ms blips 3 frames apart are one 60 ms stretch, so the onset is 0.3 s and the loud
    // start of the hold at 0.8 s is past the trim.
    const a = held(0.3, 0.03, target, 0, -20);
    const bStart = a[a.length - 1]!.t + 4 * HOP_SEC;
    const b = held(bStart, 0.03, target, 0, -20);
    const gapAfter = b[b.length - 1]!.t + HOP_SEC;
    const f = [
      ...a,
      ...unvoiced(a[a.length - 1]!.t + HOP_SEC, 3 * HOP_SEC),
      ...b,
      ...unvoiced(gapAfter, 0.8 - gapAfter),
      ...held(0.8, 0.2, target, 0, -5),
      ...held(1, 1.5, target, 0, -20),
    ];
    expect(judgeSustain(f, "s1", target, 0).meanRmsDb!).toBeGreaterThan(-19);
    // With a 5-frame gap the onset moves to 0.8 s and the loud part is trimmed off.
    const spaced = f.map((x) =>
      x.t > a[a.length - 1]!.t && x.t < b[0]!.t + 1.5 * HOP_SEC + HOP_SEC
        ? { ...x, midi: null, voiced: false }
        : x,
    );
    expect(judgeSustain(spaced, "s1", target, 0).meanRmsDb!).toBeCloseTo(-20, 5);
  });

  test("a note 150 cents off target is a miss", () => {
    expect(judgeSustain(held(0.3, 2, target + 1.5), "s1", target, 0).success).toBe(false);
  });

  test("a note 90 cents off target is a success (±100 cents)", () => {
    expect(judgeSustain(held(0.3, 2, target - 0.9), "s1", target, 0).success).toBe(true);
  });

  test("only frames inside the window count", () => {
    // 2 s note, but the window starts 1 s into it: only 1 s of it is inside [1, 4.5].
    const r = judgeSustain(held(0, 2, target), "s1", target, 1);
    expect(r.success).toBe(false);
    expect(r.heldSec).toBeLessThan(1.05);
    const late = judgeSustain(held(0, 6, target), "s1", target, 0, { windowSec: 1 });
    expect(late.heldSec).toBeLessThanOrEqual(1);
  });

  test("the longest stable run in the window is judged", () => {
    const f = [
      ...held(0.2, 0.5, target + 5),
      ...unvoiced(0.7, 0.2),
      ...held(0.9, 2, target, 10, -25),
    ];
    const r = judgeSustain(f, "s1", target, 0);
    expect(r.success).toBe(true);
    expect(r.stableMidi).toBeCloseTo(target, 1);
    expect(r.sdCents).toBeLessThan(15);
    // The window signals cover every voiced frame, the earlier short note included.
    expect(r.meanRmsDb).toBeGreaterThan(-25);
    expect(r.meanRmsDb).toBeLessThan(-20);
    expect(r.windowSdCents).toBeGreaterThan(100);
  });
});
