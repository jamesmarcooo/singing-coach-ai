import { describe, expect, test } from "vitest";
import type { EngineFrame } from "../../../src/domain/pitch/engine";
import { layoutPitchLine, viewRange } from "../../../src/ui/pitch-line/layout";

function frame(t: number, midi: number | null): EngineFrame {
  return { t, emittedAt: 0, voiced: midi !== null, midi, clarity: 1, rms: -20 };
}
const base = { now: 20, historySec: 10, targetMidi: 55 };

describe("viewRange", () => {
  test("is the target ±7 semitones when there is no voice yet", () => {
    expect(viewRange([], base)).toEqual({ midiLow: 48, midiHigh: 62 });
  });

  test("grows to keep the voice in view with a 2-semitone margin", () => {
    const frames = [frame(15, 45.4), frame(16, 66.6)];
    expect(viewRange(frames, base)).toEqual({ midiLow: 43, midiHigh: 69 });
  });

  test("ignores frames older than the history window", () => {
    expect(viewRange([frame(5, 30)], base)).toEqual({ midiLow: 48, midiHigh: 62 });
  });

  test("never shrinks below the target ±7 semitones", () => {
    expect(viewRange([frame(15, 55), frame(16, 56)], base)).toEqual({ midiLow: 48, midiHigh: 62 });
  });
});

describe("layoutPitchLine leap breaks", () => {
  const opts = { now: 20, historySec: 10, width: 1000, height: 100, midiLow: 40, midiHigh: 70 };

  test("a jump of more than 2 semitones between frames starts a new segment", () => {
    const { segments } = layoutPitchLine([frame(15, 55), frame(15.1, 55.2), frame(15.2, 60)], opts);
    expect(segments.map((s) => s.length)).toEqual([2, 1]);
  });

  test("small steps (a slide) stay one segment", () => {
    const { segments } = layoutPitchLine([frame(15, 55), frame(15.1, 56), frame(15.2, 57)], opts);
    expect(segments.map((s) => s.length)).toEqual([3]);
  });
});
