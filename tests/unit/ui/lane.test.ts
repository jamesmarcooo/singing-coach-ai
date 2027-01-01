import { describe, expect, test } from "vitest";
import type { EngineFrame } from "../../../src/domain/pitch/engine";
import { laneCentre, recentVoicedMedian } from "../../../src/ui/pitch-line/layout";

const NOW = 20;

function frame(t: number, midi: number | null): EngineFrame {
  return { t, emittedAt: 0, voiced: midi !== null, midi, clarity: 1, rms: -20 };
}

/** One second of a steady voice ending at NOW (frames in (NOW − 1, NOW]). */
const voice = (midi: number | null) =>
  Array.from({ length: 100 }, (_, i) => frame(NOW - 0.99 + i * 0.01, midi));

describe("laneCentre", () => {
  test("octave fold puts the lane in the octave the learner sings in", () => {
    expect(laneCentre(57, voice(45.2), NOW, true)).toBe(45);
  });

  test("without octave fold the lane stays on the target", () => {
    expect(laneCentre(57, voice(45.2), NOW, false)).toBe(57);
  });

  test("no voiced frames leaves the lane on the target", () => {
    expect(laneCentre(57, voice(null), NOW, true)).toBe(57);
    expect(laneCentre(57, [], NOW, true)).toBe(57);
  });

  test("a voice just past half an octave above moves the lane up", () => {
    expect(laneCentre(57, voice(63.4), NOW, true)).toBe(69);
  });

  test("exactly half an octave above rounds up (Math.round)", () => {
    expect(laneCentre(57, voice(63), NOW, true)).toBe(69);
  });

  test("only the last second counts", () => {
    // A long stretch an octave down, ending exactly 1 s ago, is ignored.
    const old = Array.from({ length: 200 }, (_, i) => frame(NOW - 3 + i * 0.01, 45));
    const edge = frame(NOW - 1, 45);
    expect(laneCentre(57, [...old, edge, frame(NOW, 69)], NOW, true)).toBe(69);
  });

  test("the median ignores a short stray reading", () => {
    const frames = [...voice(45).slice(0, 90), ...voice(69).slice(90)];
    expect(laneCentre(57, frames, NOW, true)).toBe(45);
  });
});

describe("laneCentre through silence", () => {
  /** A voice at 45.2 that ended 1.5 s before NOW, then silent frames up to NOW. */
  const thenSilent = [
    ...Array.from({ length: 100 }, (_, i) => frame(NOW - 2.5 + i * 0.01, 45.2)),
    ...Array.from({ length: 150 }, (_, i) => frame(NOW - 1.49 + i * 0.01, null)),
  ];
  /** What the caller remembered while the voice was sounding. */
  const held = recentVoicedMedian(thenSilent, NOW - 1.5);

  test("the remembered median is the voice's, and the silent window has none", () => {
    expect(held).toBeCloseTo(45.2);
    expect(recentVoicedMedian(thenSilent, NOW)).toBeNull();
  });

  test("holds the octave of the last voice", () => {
    expect(laneCentre(57, thenSilent, NOW, true, held)).toBe(45);
  });

  test("a new target folds against the same remembered median", () => {
    expect(laneCentre(59, thenSilent, NOW, true, held)).toBe(47);
  });

  test("with no voice yet the lane stays on the target", () => {
    expect(laneCentre(57, voice(null), NOW, true, null)).toBe(57);
  });

  test("a voice in the window wins over the remembered median", () => {
    expect(laneCentre(57, voice(69), NOW, true, 45.2)).toBe(69);
  });

  test("without octave fold the remembered median is ignored", () => {
    expect(laneCentre(57, thenSilent, NOW, false, held)).toBe(57);
  });
});
