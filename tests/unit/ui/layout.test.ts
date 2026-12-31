import { describe, expect, test } from "vitest";
import type { EngineFrame } from "../../../src/domain/pitch/engine";
import {
  clampedLatestT,
  layoutPitchLine,
  type LayoutOpts,
} from "../../../src/ui/pitch-line/layout";

const opts: LayoutOpts = {
  now: 20,
  historySec: 10,
  width: 1000,
  height: 100,
  midiLow: 50,
  midiHigh: 64,
};

function frame(t: number, midi: number | null): EngineFrame {
  return { t, emittedAt: 0, voiced: midi !== null, midi, clarity: 1, rms: -20 };
}

describe("layoutPitchLine", () => {
  test("maps a voiced frame to x by age and y by pitch", () => {
    const { segments } = layoutPitchLine([frame(15, 57)], opts);
    expect(segments).toEqual([[[500, 50]]]);
  });

  test("drops frames older than historySec", () => {
    const { segments } = layoutPitchLine([frame(9, 57), frame(15, 57)], opts);
    expect(segments).toEqual([[[500, 50]]]);
  });

  test("an unvoiced frame ends the current segment", () => {
    const { segments } = layoutPitchLine([frame(15, 57), frame(15.1, null), frame(15.2, 57)], opts);
    expect(segments).toHaveLength(2);
    expect(segments[0]).toEqual([[500, 50]]);
    expect(segments[1]![0]![0]).toBeCloseTo(520);
  });

  test("yOf maps the view's top and bottom notes to the canvas edges", () => {
    const { yOf } = layoutPitchLine([], opts);
    expect(yOf(64)).toBe(0);
    expect(yOf(50)).toBe(100);
  });

  test("never draws backward: x is non-decreasing even when t steps back", () => {
    // Low-mode entry can move a frame's t back by up to 256/sr.
    const { segments } = layoutPitchLine(
      [frame(15, 57), frame(15.1, 57), frame(15.095, 57), frame(15.2, 57)],
      opts,
    );
    expect(segments).toHaveLength(1);
    const xs = segments[0]!.map(([x]) => x);
    expect(xs).toHaveLength(4);
    for (let i = 1; i < xs.length; i++) expect(xs[i]!).toBeGreaterThanOrEqual(xs[i - 1]!);
  });

  test("skips a dropped (too old) frame without breaking the next segment", () => {
    const { segments } = layoutPitchLine([frame(9, 57), frame(9.5, null), frame(11, 57)], opts);
    expect(segments).toHaveLength(1);
    expect(segments[0]![0]![0]).toBeCloseTo(100);
  });
});

describe("clampedLatestT", () => {
  test("is the latest t after clamping, so a step-back frame can't overshoot the right edge", () => {
    const frames = [frame(15, 57), frame(15.1, 57), frame(15.095, 57)];
    const now = clampedLatestT(frames);
    expect(now).toBe(15.1);
    const { segments } = layoutPitchLine(frames, { ...opts, now: now! });
    for (const [x] of segments.flat()) expect(x).toBeLessThanOrEqual(opts.width);
  });

  test("is null with no frames", () => {
    expect(clampedLatestT([])).toBeNull();
  });
});
