import { describe, expect, it } from "vitest";
import { comfortableRoot } from "../../../src/domain/exercises/comfortable";
import { frames, n, segments } from "./frames";

describe("comfortableRoot", () => {
  it("rounds the median voiced MIDI", () => {
    expect(comfortableRoot(frames(50.4, n(2)))).toBe(50);
    expect(comfortableRoot(frames(50.6, n(2)))).toBe(51);
  });

  it("uses the median, ignoring unvoiced frames and outliers", () => {
    const sung = segments([null, n(1)], [50, n(0.8)], [70, n(0.2)], [50.2, n(0.4)]);
    expect(comfortableRoot(sung)).toBe(50);
  });

  it("clamps to 45–57", () => {
    expect(comfortableRoot(frames(40, n(2)))).toBe(45);
    expect(comfortableRoot(frames(64, n(2)))).toBe(57);
  });

  it("needs minVoicedSec of voiced time", () => {
    expect(comfortableRoot(frames(50, n(0.5)))).toBeNull();
    expect(comfortableRoot(segments([50, 374], [null, n(2)]))).toBeNull();
    expect(comfortableRoot(segments([50, 375], [null, n(2)]))).toBe(50);
    expect(comfortableRoot(frames(50, n(0.5)), { minVoicedSec: 0.4 })).toBe(50);
  });

  it("is null for silence or no frames", () => {
    expect(comfortableRoot(frames(null, n(2)))).toBeNull();
    expect(comfortableRoot([])).toBeNull();
    expect(comfortableRoot([], { minVoicedSec: 0 })).toBeNull();
  });
});
