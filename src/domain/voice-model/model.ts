/**
 * Learned voice fit (spec §6.2, S8): a per-semitone Beta posterior over "does this note land?".
 * Pure. It learns only from the learner's own scored notes and stays on the device.
 *
 * - Priors, seeded by the latest range test: comfortable α = 3, β = 1; full minus comfortable
 *   α = 1, β = 2; outside α = 0.5, β = 3.
 * - Update: a scored note event of ≥ 250 ms is a hit when score ≥ 0.7, else a miss, on its target
 *   rounded to the nearest semitone.
 * - Decay: α and β × 0.97 per whole week (applied lazily by the repo on load).
 * - Learned comfortable range: the widest contiguous span with posterior mean ≥ 0.70 and
 *   α + β ≥ 6; a note with α + β < 6 uses the range test's comfortable membership instead.
 * - Stretch ceiling: learned comfortable top + 2.
 */
import type { MidiRange } from "../range/analyse";

export type NoteStat = {
  midi: number;
  alpha: number;
  beta: number;
  /** Counted events (≥ 250 ms). Decay leaves it alone. */
  n: number;
  /** Sum of |meanCents| over counted events that had one. */
  sumAbsCents: number;
  /** Running mean of the signed meanCents over counted events that had one. */
  biasCents: number;
  lastSeen: string | null;
};

export type ScoredNote = {
  targetMidi: number;
  durMs: number;
  score: number;
  meanCents?: number;
};

const MIN_EVENT_MS = 250;
const HIT_SCORE = 0.7;
const WEEKLY_DECAY = 0.97;
const CONFIDENT_WEIGHT = 6;
const COMFORTABLE_MEAN = 0.7;
const STRETCH_SEMITONES = 2;

const inRange = (midi: number, r: MidiRange | null) =>
  r !== null && midi >= r.low && midi <= r.high;

export function priorFor(
  midi: number,
  comfortable: MidiRange | null,
  full: MidiRange | null,
): { alpha: number; beta: number } {
  if (inRange(midi, comfortable)) return { alpha: 3, beta: 1 };
  if (inRange(midi, full)) return { alpha: 1, beta: 2 };
  return { alpha: 0.5, beta: 3 };
}

/**
 * Applies scored note events to the stats. Returns a new map; the input is not changed. Notes with
 * no stored entry start at their prior (seeded by `seed`); only notes with a counted event get an
 * entry, and entries for notes with no counted event are the same objects as in `stats`.
 * Events shorter than 250 ms, or whose score, target or duration is not a finite number, are
 * ignored.
 *
 * Callers must not pass octave-folded events (e.g. the baseline's pitch match): they say nothing
 * about the real octave, so they don't update the model. Range sustains are never folded.
 *
 * The bias is a running mean over events that carried meanCents. The stored row keeps no count of
 * those, so a stored row's bias is weighted by its `n` (exact when every event carried meanCents),
 * or by 0 when it has no cents recorded yet (`sumAbsCents` = 0).
 */
export function applyEvents(
  stats: ReadonlyMap<number, NoteStat>,
  events: readonly ScoredNote[],
  seed: { comfortable: MidiRange | null; full: MidiRange | null },
  nowIso: string,
): Map<number, NoteStat> {
  const out = new Map(stats);
  const centsWeight = new Map<number, number>();
  for (const e of events) {
    if (
      !Number.isFinite(e.durMs) ||
      e.durMs < MIN_EVENT_MS ||
      !Number.isFinite(e.score) ||
      !Number.isFinite(e.targetMidi)
    ) {
      continue;
    }
    const midi = Math.round(e.targetMidi);
    let s = out.get(midi);
    if (s === undefined || s === stats.get(midi)) {
      // First counted event for this note in this call: copy (or create from the prior).
      s =
        s === undefined
          ? {
              midi,
              ...priorFor(midi, seed.comfortable, seed.full),
              n: 0,
              sumAbsCents: 0,
              biasCents: 0,
              lastSeen: null,
            }
          : { ...s };
      out.set(midi, s);
      centsWeight.set(midi, s.sumAbsCents > 0 ? s.n : 0);
    }
    if (e.score >= HIT_SCORE) s.alpha += 1;
    else s.beta += 1;
    s.n += 1;
    s.lastSeen = nowIso;
    if (e.meanCents !== undefined && Number.isFinite(e.meanCents)) {
      const k = centsWeight.get(midi)!;
      s.sumAbsCents += Math.abs(e.meanCents);
      s.biasCents = (s.biasCents * k + e.meanCents) / (k + 1);
      centsWeight.set(midi, k + 1);
    }
  }
  return out;
}

/** α and β × 0.97^weeks; everything else is kept. Returns a new map. */
export function decay(stats: ReadonlyMap<number, NoteStat>, weeks: number): Map<number, NoteStat> {
  const factor = WEEKLY_DECAY ** Math.max(0, weeks);
  const out = new Map<number, NoteStat>();
  for (const [midi, s] of stats) {
    out.set(midi, { ...s, alpha: s.alpha * factor, beta: s.beta * factor });
  }
  return out;
}

/** The posterior mean α / (α + β). */
export function hitProb(s: NoteStat): number {
  return s.alpha / (s.alpha + s.beta);
}

/**
 * The widest contiguous span of comfortable semitones (ties go to the lower span), or null.
 * A semitone is comfortable when α + β ≥ 6 and its mean ≥ 0.70; with less evidence (or no entry),
 * when it lies inside `rangeComfortable`. Only semitones in `stats` or in `rangeComfortable` are
 * considered.
 */
export function learnedComfortable(
  stats: ReadonlyMap<number, NoteStat>,
  rangeComfortable: MidiRange | null,
): MidiRange | null {
  const candidates = new Set(stats.keys());
  if (rangeComfortable !== null) {
    for (let m = rangeComfortable.low; m <= rangeComfortable.high; m++) candidates.add(m);
  }
  const comfortable = [...candidates]
    .filter((m) => {
      const s = stats.get(m);
      if (s !== undefined && s.alpha + s.beta >= CONFIDENT_WEIGHT) {
        return hitProb(s) >= COMFORTABLE_MEAN;
      }
      return inRange(m, rangeComfortable);
    })
    .sort((a, b) => a - b);

  let best: MidiRange | null = null;
  let low = 0;
  for (let i = 0; i < comfortable.length; i++) {
    const m = comfortable[i]!;
    if (i === 0 || m !== comfortable[i - 1]! + 1) low = m;
    if (best === null || m - low > best.high - best.low) best = { low, high: m };
  }
  return best;
}

/** The stretch ceiling: the comfortable top + 2, or null without a comfortable range. */
export function stretchHigh(comfortable: MidiRange | null): number | null {
  return comfortable === null ? null : comfortable.high + STRETCH_SEMITONES;
}
