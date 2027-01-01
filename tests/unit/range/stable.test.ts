import { describe, expect, test } from "vitest";
import { judgeSustain, stableNotes } from "../../../src/domain/range/stable";
import { held, HOP_SEC, unvoiced } from "./frames";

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

  test("minSec and tolCents can be changed", () => {
    expect(stableNotes(held(0, 0.2, 50), "r1", { minSec: 0.1 })).toHaveLength(1);
    const a = held(0, 0.4, 50);
    const b = held(0.4, 0.4, 50.8);
    expect(stableNotes([...a, ...b], "r1", { tolCents: 100 })).toHaveLength(1);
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
    });
  });

  test("σ above maxSdCents is not a success", () => {
    // ±35 cents: σ ≈ 25 cents, within the default 30 but not within 20.
    const wide = held(0.3, 2, target).map((f, i) => ({
      ...f,
      midi: target + 0.35 * Math.sin(i * 0.37),
    }));
    const r = judgeSustain(wide, "s1", target, 0);
    expect(r.heldSec).toBeGreaterThan(1.5);
    expect(r.sdCents).toBeGreaterThan(20);
    expect(r.success).toBe(true);
    expect(judgeSustain(wide, "s1", target, 0, { maxSdCents: 20 }).success).toBe(false);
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
    expect(r.meanRmsDb).toBeCloseTo(-25, 5);
  });
});
