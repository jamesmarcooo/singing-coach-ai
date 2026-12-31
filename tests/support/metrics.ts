/**
 * Frame-level pitch-accuracy metrics (spec §11.2), in the spirit of mir_eval.melody.
 * Every rate returns NaN when its denominator is empty, so a gate on it can never pass vacuously.
 */

/** One engine output frame: time (s) and fractional MIDI, null = unvoiced. */
export type Est = { t: number; midi: number | null };
/** Reference pitch at a time: fractional MIDI, null = unvoiced. */
export type Truth = (tSec: number) => number | null;

/** ±50 cents, in semitones. */
const TOLERANCE = 0.5;
const OCTAVE = 12;

/** Share of truth-voiced, non-skipped frames estimated within ±50 cents. */
export function rawPitchAccuracy(est: Est[], truth: Truth, skip?: (t: number) => boolean): number {
  return shareOfVoiced(est, truth, skip, (diff) => Math.abs(diff) <= TOLERANCE);
}

/** Share of truth-voiced, non-skipped frames off by 1200 ± 50 cents (any whole octave). */
export function octaveErrorRate(est: Est[], truth: Truth, skip?: (t: number) => boolean): number {
  return shareOfVoiced(est, truth, skip, (diff) => {
    const octaves = Math.round(diff / OCTAVE);
    return octaves !== 0 && Math.abs(diff - octaves * OCTAVE) <= TOLERANCE;
  });
}

/** Share of truth-unvoiced frames estimated voiced. */
export function voicingFalseAlarm(est: Est[], truth: Truth): number {
  let total = 0;
  let voiced = 0;
  for (const { t, midi } of est) {
    if (truth(t) !== null) continue;
    total++;
    if (midi !== null) voiced++;
  }
  return total === 0 ? NaN : voiced / total;
}

/** Share of truth-voiced, non-skipped frames whose voiced estimate meets `hit(est − truth)`. */
function shareOfVoiced(
  est: Est[],
  truth: Truth,
  skip: ((t: number) => boolean) | undefined,
  hit: (diffSemitones: number) => boolean,
): number {
  let total = 0;
  let hits = 0;
  for (const { t, midi } of est) {
    const ref = truth(t);
    if (ref === null || skip?.(t)) continue;
    total++;
    if (midi !== null && hit(midi - ref)) hits++;
  }
  return total === 0 ? NaN : hits / total;
}
