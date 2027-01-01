import { describe, expect, test } from "vitest";
import type { EngineFrame } from "../../../src/domain/pitch/engine";
import { analysisSizes } from "../../../src/audio/pitch-core";
import { FrameRing, frameRingCapacity } from "../../../src/ui/pitch-line/frame-ring";

const frame = (t: number): EngineFrame => ({
  t,
  emittedAt: 0,
  voiced: true,
  midi: 57,
  clarity: 1,
  rms: -20,
});

describe("FrameRing", () => {
  test("returns frames in arrival order", () => {
    const ring = new FrameRing(4);
    [1, 2, 3].forEach((t) => ring.push(frame(t)));
    expect(ring.toArray().map((f) => f.t)).toEqual([1, 2, 3]);
    expect(ring.latest()?.t).toBe(3);
  });

  test("overwrites the oldest frame when full", () => {
    const ring = new FrameRing(3);
    [1, 2, 3, 4, 5].forEach((t) => ring.push(frame(t)));
    expect(ring.toArray().map((f) => f.t)).toEqual([3, 4, 5]);
  });

  test("clear empties it", () => {
    const ring = new FrameRing(3);
    ring.push(frame(1));
    ring.clear();
    expect(ring.toArray()).toEqual([]);
    expect(ring.latest()).toBeNull();
  });

  test("resize keeps the newest frames, oldest first", () => {
    const ring = new FrameRing(4);
    [1, 2, 3, 4].forEach((t) => ring.push(frame(t)));
    ring.resize(2);
    expect(ring.capacity).toBe(2);
    expect(ring.toArray().map((f) => f.t)).toEqual([3, 4]);
    ring.resize(5);
    [5, 6, 7, 8].forEach((t) => ring.push(frame(t)));
    expect(ring.toArray().map((f) => f.t)).toEqual([4, 5, 6, 7, 8]);
    expect(ring.latest()?.t).toBe(8);
  });
});

describe("FrameRing.clears", () => {
  test("counts clear(), not resize(), so a reader can tell a restart from a new rate", () => {
    const ring = new FrameRing(4);
    ring.push(frame(1));
    ring.resize(8);
    expect(ring.clears).toBe(0);
    ring.clear();
    ring.clear();
    expect(ring.clears).toBe(2);
  });
});

describe("frameRingCapacity", () => {
  test.each([44100, 48000, 88200, 96000, 192000])(
    "holds at least 10 s of frames at %i Hz, plus a margin",
    (sr) => {
      const { hop } = analysisSizes(sr);
      const seconds = (frameRingCapacity(sr, 10) * hop) / sr;
      expect(seconds).toBeGreaterThanOrEqual(10.5);
      expect(seconds).toBeLessThanOrEqual(12);
    },
  );
});
