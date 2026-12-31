import { describe, expect, test } from "vitest";
import type { EngineFrame } from "../../../src/domain/pitch/engine";
import { FrameRing } from "../../../src/ui/pitch-line/frame-ring";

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
});
