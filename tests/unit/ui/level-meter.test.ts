import { describe, expect, test } from "vitest";
import { levelPercent } from "../../../src/ui/level-meter";

describe("levelPercent", () => {
  test("maps −90..0 dBFS linearly to 0..100", () => {
    expect(levelPercent(-90)).toBe(0);
    expect(levelPercent(-45)).toBe(50);
    expect(levelPercent(0)).toBe(100);
    expect(levelPercent(-18)).toBeCloseTo(80);
  });

  test("clamps outside the range", () => {
    expect(levelPercent(-120)).toBe(0);
    expect(levelPercent(6)).toBe(100);
    expect(levelPercent(-Infinity)).toBe(0);
    expect(levelPercent(Infinity)).toBe(100);
  });

  test("treats NaN as silence", () => {
    expect(levelPercent(Number.NaN)).toBe(0);
  });
});
