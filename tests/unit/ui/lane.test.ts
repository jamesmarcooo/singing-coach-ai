import { describe, expect, test } from "vitest";
import type { EngineFrame } from "../../../src/domain/pitch/engine";
import { laneCentre } from "../../../src/ui/pitch-line/layout";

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
