import { describe, expect, it } from "vitest";
import { discriminationWords, matchSummary } from "../../../src/domain/exercises/baseline-copy";
import { en } from "../../../src/ui/i18n/en";

describe("discriminationWords", () => {
  it.each([
    [10, en.thresholdQuarter],
    [25, en.thresholdQuarter],
    [26, en.thresholdHalf],
    [50, en.thresholdHalf],
    [51, en.thresholdStep],
    [100, en.thresholdStep],
    [101, en.thresholdMore],
    [400, en.thresholdMore],
  ])("%d cents → plain words", (cents, words) => {
    expect(discriminationWords(cents)).toBe(words);
  });

  it("never shows cents in the main copy (§3.4)", () => {
    for (const c of [10, 30, 80, 300]) expect(discriminationWords(c)).not.toMatch(/cent/i);
  });
});

describe("matchSummary", () => {
  it.each([
    [0, en.matchEncourage.low],
    [1, en.matchEncourage.low],
    [2, en.matchEncourage.mid],
    [3, en.matchEncourage.mid],
    [4, en.matchEncourage.high],
    [5, en.matchEncourage.high],
  ])("%d of 5 → the count, then its encouragement", (hits, encouragement) => {
    expect(matchSummary(hits, 5)).toBe(`${en.matchSummary(hits, 5)} ${encouragement}`);
  });

  it("states the count first (name what went right)", () => {
    expect(matchSummary(1, 5).startsWith(en.matchSummary(1, 5))).toBe(true);
    expect(en.matchSummary(1, 5)).toBe("You matched 1 of 5 notes.");
  });
});
