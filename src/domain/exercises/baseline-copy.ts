/**
 * Plain-words wording of the first-run baseline result (spec §3.4: no cents in the main copy; name
 * what went right first). Pure; the text itself lives in `en`.
 */
import { en } from "../../ui/i18n/en";

/** The listening-check threshold in plain words. */
export function discriminationWords(cents: number): string {
  if (cents <= 25) return en.thresholdQuarter;
  if (cents <= 50) return en.thresholdHalf;
  if (cents <= 100) return en.thresholdStep;
  return en.thresholdMore;
}

/** "You matched h of n notes." followed by an encouragement chosen by hits (0–1, 2–3, 4–5). */
export function matchSummary(hits: number, total: number): string {
  const encouragement =
    hits <= 1 ? en.matchEncourage.low : hits <= 3 ? en.matchEncourage.mid : en.matchEncourage.high;
  return `${en.matchSummary(hits, total)} ${encouragement}`;
}
