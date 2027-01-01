/**
 * Stable notes and sustain judging for the range test (spec §6.2, Week 3 plan Task 3). Pure.
 *
 * A stable note is a run of voiced frames lasting ≥ minSec (0.3 s) in which every frame stays
 * within ±tolCents (50) of the run's own median (the whole run's, so a vibrato whose
 * partial cycles would drift from a running median still counts). Within each voiced stretch the
 * longest such run is taken first, then the frames left and right of it are split the same way,
 * so an onset scoop can't cut the held note short. A run's length is last frame t −
 * first frame t.
 *
 * A voiced stretch bridges dropouts of up to MAX_GAP_FRAMES unvoiced frames: the engine's median3
 * only bridges single ones, and at 10 dB SNR two- to four-frame dropouts split real holds. The
 * unvoiced frames never enter a median, σ or validity check, but the time they span counts
 * towards a run's length (first to last voiced frame). A longer gap ends the stretch. The median is the middle element (the lower middle one for an even count): with
 * an averaged median, a run split half and half between two notes 80 cents apart would sit 40
 * cents from both and count as one note; with a middle element it is two notes, as it should be.
 *
 * A sustain also carries two strain signals (H5) measured over the whole window, not the stable
 * run: a run by definition stays within ±50 cents of its median, so its σ can't show a wobble.
 */
import type { EngineFrame } from "../pitch/engine";

export type StableNote = {
  runId: string;
  startT: number;
  endT: number;
  medianMidi: number;
  sdCents: number;
};

export type SustainResult = {
  runId: string;
  targetMidi: number;
  success: boolean;
  heldSec: number;
  stableMidi: number | null;
  /** σ of the stable run. */
  sdCents: number | null;
  /** Mean rms (dB) of the window's voiced frames after the onset trim. */
  meanRmsDb: number | null;
  /** σ in cents of those frames about their median, outliers trimmed; null under 0.3 s of them. */
  windowSdCents: number | null;
  strained: boolean;
};

export type StableOptions = { minSec?: number; tolCents?: number };
export type SustainOptions = {
  windowSec?: number;
  holdSec?: number;
  maxSdCents?: number;
  tolCents?: number;
};

const DEFAULT_MIN_SEC = 0.3;
const DEFAULT_STABLE_TOL_CENTS = 50;
const DEFAULT_WINDOW_SEC = 3.5;
const DEFAULT_HOLD_SEC = 1.5;
const DEFAULT_MAX_SD_CENTS = 30;
/** Not octave-folded: the range test needs the real octave. */
const DEFAULT_TARGET_TOL_CENTS = 100;
/** Left out of the window-level signals, counted from the onset: the scoop in. */
const ONSET_TRIM_SEC = 0.2;
/** The onset is the start of the first voiced stretch this long; shorter blips are ignored. */
const ONSET_MIN_STRETCH_SEC = 0.05;
/**
 * Share of the largest squared deviations left out of the window σ, so that a brief octave misread
 * or a release droop doesn't read as unsteadiness.
 */
const OUTLIER_SHARE = 0.05;
const MIN_WINDOW_SD_SEC = 0.3;
/**
 * The longest run of unvoiced engine frames bridged inside a voiced stretch: 4 hops of 128
 * samples, about 11 ms at 48 kHz (12 ms at 44.1 kHz). Five or more end the stretch.
 */
export const MAX_GAP_FRAMES = 4;

/**
 * A stable run as indices [start, end] (inclusive) into the input array; both are voiced frames,
 * and unvoiced frames between them (bridged gaps) are skipped by every statistic.
 */
type Segment = { start: number; end: number; median: number };

/**
 * Search state for one `stableNotes`/`judgeSustain` call: the voiced frames' MIDI values, times
 * and input indices as typed arrays (unvoiced frames left out, so the search never sees them), and two heaps for a running lower median. `low` (a max-heap) holds the smaller
 * half plus one extra for an odd count, so its top is the middle element (the lower middle one
 * for an even count); `high` is a min-heap. A push is O(log n), the median O(1).
 */
type Search = {
  midi: Float64Array;
  t: Float64Array;
  index: Int32Array;
  low: Float64Array;
  high: Float64Array;
  minSec: number;
  tol: number;
};

/** Heap push; sign 1 = max-heap, −1 = min-heap. Returns the new size. */
function heapPush(heap: Float64Array, size: number, v: number, sign: number): number {
  let i = size;
  while (i > 0) {
    const parent = (i - 1) >> 1;
    const p = heap[parent]!;
    if (sign * (p - v) >= 0) break;
    heap[i] = p;
    i = parent;
  }
  heap[i] = v;
  return size + 1;
}

/** Removes the heap's top; sign as in `heapPush`. Returns the new size. */
function heapPop(heap: Float64Array, size: number, sign: number): number {
  const n = size - 1;
  const v = heap[n]!;
  let i = 0;
  for (;;) {
    let child = 2 * i + 1;
    if (child >= n) break;
    if (child + 1 < n && sign * (heap[child + 1]! - heap[child]!) > 0) child++;
    const c = heap[child]!;
    if (sign * (c - v) <= 0) break;
    heap[i] = c;
    i = child;
  }
  if (n > 0) heap[i] = v;
  return n;
}

/**
 * For each start in [from, to], the last end whose window has spread (max − min) ≤ `limit`: no
 * window reaching further can be valid. Two monotone deques, O(n).
 */
function spreadReach(midi: Float64Array, from: number, to: number, limit: number): Int32Array {
  const m = to - from + 1;
  const reach = new Int32Array(m);
  const maxQ = new Int32Array(m);
  const minQ = new Int32Array(m);
  let maxHead = 0;
  let maxTail = 0;
  let minHead = 0;
  let minTail = 0;
  let end = from - 1;
  for (let start = from; start <= to; start++) {
    while (maxHead < maxTail && maxQ[maxHead]! < start) maxHead++;
    while (minHead < minTail && minQ[minHead]! < start) minHead++;
    while (end < to) {
      const v = midi[end + 1]!;
      const max = maxHead < maxTail ? Math.max(midi[maxQ[maxHead]!]!, v) : v;
      const min = minHead < minTail ? Math.min(midi[minQ[minHead]!]!, v) : v;
      if (max - min > limit) break;
      end++;
      while (maxHead < maxTail && midi[maxQ[maxTail - 1]!]! <= v) maxTail--;
      maxQ[maxTail++] = end;
      while (minHead < minTail && midi[minQ[minTail - 1]!]! >= v) minTail--;
      minQ[minTail++] = end;
    }
    reach[start - from] = end;
  }
  return reach;
}

/**
 * The longest valid window in [from, to] (all voiced): every frame within ±tol of the window's
 * own median. Ties go to the earliest. Null when none is at least minSec long.
 *
 * Pruning: a start's window grows only as far as its spread stays ≤ 2 × tol (past that no window
 * can be valid), and starts are tried longest reach first, stopping once none can beat the best.
 */
function longestWindow(s: Search, from: number, to: number): Segment | null {
  const { midi, t, low, high, tol } = s;
  const reach = spreadReach(midi, from, to, 2 * tol);
  const m = to - from + 1;
  const potentials = new Float64Array(m);
  const starts = new Array<number>(m);
  for (let i = 0; i < m; i++) {
    starts[i] = from + i;
    potentials[i] = t[reach[i]!]! - t[from + i]!;
  }
  starts.sort((a, b) => potentials[b - from]! - potentials[a - from]! || a - b);

  let best: Segment | null = null;
  let bestStart = -1;
  let bestLen = s.minSec;

  for (const start of starts) {
    const potential = potentials[start - from]!;
    if (potential < bestLen) break;
    // Equal length only wins as an earlier start; starts are sorted by index within a tie.
    if (best !== null && potential === bestLen && start > bestStart) continue;
    let lowSize = 0;
    let highSize = 0;
    let min = Infinity;
    let max = -Infinity;
    const last = reach[start - from]!;
    const t0 = t[start]!;
    for (let end = start; end <= last; end++) {
      const v = midi[end]!;
      if (lowSize === 0 || v <= low[0]!) lowSize = heapPush(low, lowSize, v, 1);
      else highSize = heapPush(high, highSize, v, -1);
      if (lowSize > highSize + 1) {
        const top = low[0]!;
        lowSize = heapPop(low, lowSize, 1);
        highSize = heapPush(high, highSize, top, -1);
      } else if (highSize > lowSize) {
        const top = high[0]!;
        highSize = heapPop(high, highSize, -1);
        lowSize = heapPush(low, lowSize, top, 1);
      }
      if (v < min) min = v;
      if (v > max) max = v;
      const len = t[end]! - t0;
      const beats =
        best === null ? len >= bestLen : len > bestLen || (len === bestLen && start < bestStart);
      if (!beats) continue;
      const median = low[0]!;
      if (max - median <= tol && median - min <= tol) {
        best = { start, end, median };
        bestStart = start;
        bestLen = len;
      }
    }
  }
  return best;
}

/** Longest valid window first, then the same on the frames to its left and right (in time order). */
function splitStretch(s: Search, from: number, to: number, out: Segment[]): void {
  if (from > to) return;
  const best = longestWindow(s, from, to);
  if (best === null) return;
  splitStretch(s, from, best.start - 1, out);
  out.push({ start: s.index[best.start]!, end: s.index[best.end]!, median: best.median });
  splitStretch(s, best.end + 1, to, out);
}

/**
 * Stable notes in time order: each voiced stretch (gaps of ≤ MAX_GAP_FRAMES bridged) is split
 * longest-window-first.
 */
function segments(frames: readonly EngineFrame[], minSec: number, tolCents: number): Segment[] {
  let n = 0;
  for (const f of frames) if (f.midi !== null) n++;
  const s: Search = {
    midi: new Float64Array(n),
    t: new Float64Array(n),
    index: new Int32Array(n),
    low: new Float64Array(n),
    high: new Float64Array(n),
    minSec,
    tol: tolCents / 100,
  };
  let k = 0;
  for (let i = 0; i < frames.length; i++) {
    const midi = frames[i]!.midi;
    if (midi === null) continue;
    s.midi[k] = midi;
    s.t[k] = frames[i]!.t;
    s.index[k] = i;
    k++;
  }
  // Stretches, as ranges of the search arrays: consecutive voiced frames belong together
  // when at most MAX_GAP_FRAMES unvoiced frames lie between them.
  const out: Segment[] = [];
  let start = 0;
  for (let j = 1; j <= n; j++) {
    if (j < n && s.index[j]! - s.index[j - 1]! - 1 <= MAX_GAP_FRAMES) continue;
    splitStretch(s, start, j - 1, out);
    start = j;
  }
  return out;
}

/** σ in cents of the segment's voiced frames (bridged gaps skipped). */
function sdCentsOf(frames: readonly EngineFrame[], seg: Segment): number {
  let sum = 0;
  let n = 0;
  for (let i = seg.start; i <= seg.end; i++) {
    const midi = frames[i]!.midi;
    if (midi === null) continue;
    sum += midi;
    n++;
  }
  const mean = sum / n;
  let sq = 0;
  for (let i = seg.start; i <= seg.end; i++) {
    const midi = frames[i]!.midi;
    if (midi !== null) sq += (midi - mean) ** 2;
  }
  return Math.sqrt(sq / n) * 100;
}

function toNote(frames: readonly EngineFrame[], seg: Segment, runId: string): StableNote {
  return {
    runId,
    startT: frames[seg.start]!.t,
    endT: frames[seg.end]!.t,
    medianMidi: seg.median,
    sdCents: sdCentsOf(frames, seg),
  };
}

/**
 * The stable notes of one run, in time order. `runId` must be unique per run (one siren pass or one
 * sustain attempt, retries included): the full-range support rule needs notes from different runs.
 */
export function stableNotes(
  frames: readonly EngineFrame[],
  runId: string,
  opts: StableOptions = {},
): StableNote[] {
  const { minSec = DEFAULT_MIN_SEC, tolCents = DEFAULT_STABLE_TOL_CENTS } = opts;
  return segments(frames, minSec, tolCents).map((seg) => toNote(frames, seg, runId));
}

/**
 * Start time of the first voiced stretch (gaps of ≤ MAX_GAP_FRAMES bridged) lasting
 * ≥ ONSET_MIN_STRETCH_SEC; Infinity if none.
 */
function onsetTime(frames: readonly EngineFrame[]): number {
  let start: number | null = null;
  let gap = 0;
  for (const f of frames) {
    if (f.midi === null) {
      if (++gap > MAX_GAP_FRAMES) start = null;
      continue;
    }
    gap = 0;
    start ??= f.t;
    if (f.t - start >= ONSET_MIN_STRETCH_SEC) return start;
  }
  return Infinity;
}

/** The strain signals over every voiced frame of the window, the onset trimmed off. */
function windowSignals(
  frames: readonly EngineFrame[],
): Pick<SustainResult, "meanRmsDb" | "windowSdCents"> {
  const from = onsetTime(frames) + ONSET_TRIM_SEC;
  const midis: number[] = [];
  let rmsSum = 0;
  let voicedSec = 0;
  let previousT: number | null = null;
  let gap = 0;
  for (const f of frames) {
    if (f.t < from) continue;
    if (f.midi === null) {
      if (++gap > MAX_GAP_FRAMES) previousT = null;
      continue;
    }
    gap = 0;
    midis.push(f.midi);
    rmsSum += f.rms;
    // Gaps between voiced stretches don't count towards the duration; bridged dropouts do.
    if (previousT !== null) voicedSec += f.t - previousT;
    previousT = f.t;
  }
  if (midis.length === 0) return { meanRmsDb: null, windowSdCents: null };
  const meanRmsDb = rmsSum / midis.length;
  if (voicedSec < MIN_WINDOW_SD_SEC) return { meanRmsDb, windowSdCents: null };
  midis.sort((a, b) => a - b);
  const median = midis[(midis.length - 1) >> 1]!;
  const squares = midis.map((midi) => (midi - median) ** 2).sort((a, b) => a - b);
  const kept = squares.length - Math.floor(OUTLIER_SHARE * squares.length);
  let sum = 0;
  for (let i = 0; i < kept; i++) sum += squares[i]!;
  return { meanRmsDb, windowSdCents: Math.sqrt(sum / kept) * 100 };
}

/**
 * Judges one sustain attempt: the longest stable note inside [windowStart, windowStart + windowSec]
 * is a success when it lasts ≥ holdSec, has σ ≤ maxSdCents and its median is within ±tolCents of
 * the target (not octave-folded). heldSec, stableMidi and sdCents describe that note; with no stable
 * note they are 0 / null.
 *
 * meanRmsDb and windowSdCents (the strain signals) cover all the window's voiced frames from 200 ms
 * after the onset (the start of the first voiced stretch of ≥ 50 ms), whether or not there is a
 * stable note. meanRmsDb is null if none remain. windowSdCents is the root mean square deviation
 * from their median with the largest 5% of squared deviations dropped; it is null if the frames add
 * up to less than 0.3 s.
 *
 * Caller contract: `windowStart` is in engine-frame time (the audio clock of `EngineFrame.t`), not
 * wall-clock or performance.now() time. `runId` must be unique per attempt, retries included, as
 * for `stableNotes`.
 */
export function judgeSustain(
  frames: readonly EngineFrame[],
  runId: string,
  targetMidi: number,
  windowStart: number,
  opts: SustainOptions = {},
): Omit<SustainResult, "strained"> {
  const {
    windowSec = DEFAULT_WINDOW_SEC,
    holdSec = DEFAULT_HOLD_SEC,
    maxSdCents = DEFAULT_MAX_SD_CENTS,
    tolCents = DEFAULT_TARGET_TOL_CENTS,
  } = opts;
  const windowEnd = windowStart + windowSec;
  const inWindow = frames.filter((f) => f.t >= windowStart && f.t <= windowEnd);
  const signals = windowSignals(inWindow);

  let best: Segment | null = null;
  for (const seg of segments(inWindow, DEFAULT_MIN_SEC, DEFAULT_STABLE_TOL_CENTS)) {
    const len = inWindow[seg.end]!.t - inWindow[seg.start]!.t;
    if (best === null || len > inWindow[best.end]!.t - inWindow[best.start]!.t) best = seg;
  }
  if (best === null) {
    return {
      runId,
      targetMidi,
      success: false,
      heldSec: 0,
      stableMidi: null,
      sdCents: null,
      ...signals,
    };
  }

  const note = toNote(inWindow, best, runId);
  const heldSec = note.endT - note.startT;
  const success =
    heldSec >= holdSec &&
    note.sdCents <= maxSdCents &&
    Math.abs(note.medianMidi - targetMidi) * 100 <= tolCents;
  return {
    runId,
    targetMidi,
    success,
    heldSec,
    stableMidi: note.medianMidi,
    sdCents: note.sdCents,
    ...signals,
  };
}
