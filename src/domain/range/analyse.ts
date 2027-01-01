/**
 * Full and comfortable range from a range test (spec §6.2 with the Week 3 deviations, ADR-0003).
 * Pure.
 *
 * - Full range: [min, max] of stable-note medians, rounded to whole semitones. A note counts only
 *   if another stable note within 1 semitone of it comes from a different run (a run is one siren
 *   pass or one sustain attempt), so a single-run outlier can't set an extreme.
 * - Comfortable range: the widest contiguous semitone span where every semitone has a successful,
 *   unstrained sustain (one success per semitone; the second piece of evidence comes from the
 *   voice model, S8). With fewer than 3 such semitones it falls back to the full range shrunk by 3
 *   semitones at each end, or the full range itself when it is narrower than 7 semitones.
 * - Comfortable always sits inside full (ADR-0003 D7). When comfortable comes from sustains, full
 *   is widened to cover it (or set to it when no stable note is supported): a success can lie
 *   outside the stable-note medians, e.g. a note held 60 cents flat of its target, whose median
 *   rounds a semitone below it. The fallback is already inside full.
 */
import type { StableNote, SustainResult } from "./stable";

/** Whole semitones, inclusive. */
export type MidiRange = { low: number; high: number };

export type RangeAnalysis = {
  full: MidiRange | null;
  comfortable: MidiRange | null;
  comfortableSource: "sustains" | "fallback" | null;
};

const SUPPORT_SEMITONES = 1;
const MIN_SUSTAIN_SEMITONES = 3;
const FALLBACK_SHRINK = 3;
const FALLBACK_MIN_WIDTH = 7;

function fullRange(stable: readonly StableNote[]): MidiRange | null {
  let min = Infinity;
  let max = -Infinity;
  for (const s of stable) {
    const supported = stable.some(
      (o) => o.runId !== s.runId && Math.abs(o.medianMidi - s.medianMidi) <= SUPPORT_SEMITONES,
    );
    if (!supported) continue;
    min = Math.min(min, s.medianMidi);
    max = Math.max(max, s.medianMidi);
  }
  return min === Infinity ? null : { low: Math.round(min), high: Math.round(max) };
}

/** The widest run of consecutive semitones in `notes`; the lowest one wins a tie. */
function widestSpan(notes: ReadonlySet<number>): MidiRange | null {
  const sorted = [...notes].sort((a, b) => a - b);
  let best: MidiRange | null = null;
  let low = sorted[0];
  for (let i = 0; i < sorted.length; i++) {
    const n = sorted[i]!;
    if (i > 0 && n !== sorted[i - 1]! + 1) low = n;
    if (best === null || n - low! > best.high - best.low) best = { low: low!, high: n };
  }
  return best;
}

export function analyseRange(
  stable: readonly StableNote[],
  sustains: readonly SustainResult[],
): RangeAnalysis {
  const full = fullRange(stable);
  const good = new Set(
    sustains.filter((s) => s.success && !s.strained).map((s) => Math.round(s.targetMidi)),
  );
  if (good.size >= MIN_SUSTAIN_SEMITONES) {
    const comfortable = widestSpan(good)!;
    // ADR-0003 D7: a successful sustain is evidence the note is in range, so full is widened to
    // hold comfortable (never the other way round).
    const widened =
      full === null
        ? comfortable
        : { low: Math.min(full.low, comfortable.low), high: Math.max(full.high, comfortable.high) };
    return { full: widened, comfortable, comfortableSource: "sustains" };
  }
  if (full === null) return { full, comfortable: null, comfortableSource: null };
  const comfortable =
    full.high - full.low < FALLBACK_MIN_WIDTH
      ? full
      : { low: full.low + FALLBACK_SHRINK, high: full.high - FALLBACK_SHRINK };
  return { full, comfortable, comfortableSource: "fallback" };
}
