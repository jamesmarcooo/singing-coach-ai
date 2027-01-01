import { describe, expect, it } from "vitest";
import raw from "../../../src/domain/exercises/warmups.json";
import { parseWarmups, WARMUPS, warmupComplete } from "../../../src/domain/exercises/warmups";
import { en } from "../../../src/ui/i18n/en";

describe("warmups.json", () => {
  it("validates against WarmupDef", () => {
    expect(() => parseWarmups(raw)).not.toThrow();
    expect(WARMUPS).toEqual(parseWarmups(raw));
  });

  it("lists W1–W4 in order, each with a title in en.warmups", () => {
    expect(WARMUPS.map((w) => w.id)).toEqual(["W1", "W2", "W3", "W4"]);
    for (const w of WARMUPS) expect(en.warmups[w.titleKey]).toEqual(expect.any(String));
  });

  it("durations sum to 165 s", () => {
    expect(WARMUPS.reduce((sum, w) => sum + w.durationSec, 0)).toBe(165);
  });

  it("matches the plan: 45/45/45/30 s; pitch line on W1–W3, not W4", () => {
    expect(WARMUPS.map((w) => [w.id, w.durationSec, w.showPitchLine])).toEqual([
      ["W1", 45, true],
      ["W2", 45, true],
      ["W3", 45, true],
      ["W4", 30, false],
    ]);
  });

  it("only W3 is optional", () => {
    expect(WARMUPS.filter((w) => w.optional).map((w) => w.id)).toEqual(["W3"]);
  });

  it("rejects malformed data", () => {
    const first = raw[0]!;
    expect(() => parseWarmups([{ ...first, id: "W9" }])).toThrow();
    expect(() => parseWarmups([{ ...first, durationSec: 0 }])).toThrow();
    expect(() => parseWarmups([{ ...first, durationSec: "45" }])).toThrow();
    expect(() => parseWarmups([{ ...first, showPitchLine: undefined }])).toThrow();
    expect(() => parseWarmups([first, first])).toThrow();
    expect(() => parseWarmups({})).toThrow();
  });
});

describe("warmupComplete", () => {
  it("is true once every non-optional warm-up is completed (W3 optional)", () => {
    expect(warmupComplete(WARMUPS, new Set(["W1", "W2", "W4"]))).toBe(true);
    expect(warmupComplete(WARMUPS, new Set(["W1", "W2", "W3", "W4"]))).toBe(true);
  });

  it("is false while a required one is missing", () => {
    expect(warmupComplete(WARMUPS, new Set())).toBe(false);
    expect(warmupComplete(WARMUPS, new Set(["W1", "W2", "W3"]))).toBe(false);
    expect(warmupComplete(WARMUPS, new Set(["W2", "W3", "W4"]))).toBe(false);
    expect(warmupComplete(WARMUPS, new Set(["W1", "W3", "W4"]))).toBe(false);
  });
});
