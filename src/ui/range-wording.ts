/**
 * What the range result and Home may claim about a saved range (Week 3 Task 8, voice-coach E4, E5,
 * E10, E11): a fallback comfortable range is a first guess, and "today" only holds on the day. Pure.
 */
import type { StoredRangeResult } from "../db/repo";
import { noteName } from "../domain/pitch/notes";
import { en } from "../i18n/en";

function comfortableText(
  result: StoredRangeResult,
  measured: (a: string, b: string) => string,
): string | null {
  const { comfortable, comfortableSource } = result;
  if (comfortable === null) return null;
  const say = comfortableSource === "fallback" ? en.rangeComfortableEstimate : measured;
  return say(noteName(comfortable.low), noteName(comfortable.high));
}

/** The result screen's title, comfortable line and snapshot line, by the learner's local day. */
export function resultWording(
  result: StoredRangeResult,
  now: Date,
): { title: string; comfortable: string | null; snapshot: string } {
  const made = new Date(result.createdAt);
  if (made.toDateString() === now.toDateString()) {
    return {
      title: en.rangeResultTitle,
      comfortable: comfortableText(result, en.rangeComfortableLine),
      snapshot: en.rangeSnapshot,
    };
  }
  const date = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(made);
  return {
    title: en.rangeResultTitlePast,
    comfortable: comfortableText(result, en.homeComfortableLine),
    snapshot: en.rangeSnapshotFrom(date),
  };
}

/** Home's line about the last range check. */
export function homeComfortableText(result: StoredRangeResult): string | null {
  return comfortableText(result, en.homeComfortableLine);
}
