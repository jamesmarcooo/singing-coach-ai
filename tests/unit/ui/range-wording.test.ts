import { describe, expect, it } from "vitest";
import type { StoredRangeResult } from "../../../src/db/repo";
import { en } from "../../../src/i18n/en";
import { homeComfortableText, resultWording } from "../../../src/ui/range-wording";

// Week 3 Task 8, voice-coach E4, E5, E10 and E11: what the range screens may claim.

/** Local time, so "today" means the learner's day whatever the test machine's time zone. */
const NOW = new Date(2027, 0, 10, 15, 0);
const EARLIER_TODAY = new Date(2027, 0, 10, 0, 5).toISOString();
const YESTERDAY = new Date(2027, 0, 9, 23, 55).toISOString();

const result = (patch: Partial<StoredRangeResult> = {}): StoredRangeResult => ({
  full: { low: 43, high: 66 },
  comfortable: { low: 48, high: 62 },
  comfortableSource: "sustains",
  voiceType: { kind: "none" },
  createdAt: EARLIER_TODAY,
  ...patch,
});

const fallback = { comfortableSource: "fallback" as const };
const oneNote = { full: { low: 48, high: 48 }, comfortable: { low: 48, high: 48 } };
const shortDate = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(new Date(iso));

describe("resultWording", () => {
  it("speaks of today for a result from today", () => {
    expect(resultWording(result(), NOW)).toEqual({
      title: en.rangeResultTitle,
      comfortable: en.rangeComfortableLine("C3", "D4"),
      snapshot: en.rangeSnapshot,
    });
  });

  it("calls a fallback range a first guess, never a measurement", () => {
    expect(resultWording(result(fallback), NOW).comfortable).toBe(
      en.rangeComfortableEstimate("C3", "D4"),
    );
  });

  it("drops 'today' and dates the snapshot for a result from an earlier day", () => {
    const past = result({ createdAt: YESTERDAY });
    expect(resultWording(past, NOW)).toEqual({
      title: en.rangeResultTitlePast,
      comfortable: en.homeComfortableLine("C3", "D4"),
      snapshot: en.rangeSnapshotFrom(shortDate(YESTERDAY)),
    });
    expect(resultWording({ ...past, ...fallback }, NOW).comfortable).toBe(
      en.rangeComfortableEstimate("C3", "D4"),
    );
  });

  it("has no comfortable line without a comfortable range", () => {
    const none = result({ full: null, comfortable: null, comfortableSource: null });
    expect(resultWording(none, NOW).comfortable).toBeNull();
    expect(homeComfortableText(none)).toBeNull();
  });
});

describe("homeComfortableText", () => {
  it("names the last range check, or a first guess for a fallback", () => {
    expect(homeComfortableText(result())).toBe(en.homeComfortableLine("C3", "D4"));
    expect(homeComfortableText(result(fallback))).toBe(en.rangeComfortableEstimate("C3", "D4"));
  });
});

describe("a one-note comfortable range", () => {
  it("reads 'around', not 'C3 to C3'", () => {
    const lines = [
      resultWording(result(oneNote), NOW).comfortable,
      resultWording(result({ ...oneNote, ...fallback }), NOW).comfortable,
      homeComfortableText(result(oneNote)),
    ];
    for (const line of lines) {
      expect(line).toContain("around C3.");
      expect(line).not.toContain(" to C3");
    }
  });
});
