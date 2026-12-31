import { describe, expect, test } from "vitest";
import { feedbackZone } from "../../../src/domain/pitch/feedback";

describe("feedbackZone (tol 50, octave-folded)", () => {
  test.each([
    [31, 50, true, "on"],
    [50, 50, true, "on"],
    [-69, 50, true, "close-low"],
    [100, 50, true, "close-high"],
    [131, 50, true, "far"],
    [1231, 50, true, "on"],
    [1231, 50, false, "far"],
  ] as const)("cents %d, tol %d, fold %s -> %s", (cents, tol, fold, expected) => {
    expect(feedbackZone(cents, tol, fold)).toBe(expected);
  });
});
