/**
 * Stable notes and sustain judging for the range test (spec §6.2, Week 3 plan Task 3). Pure.
 *
 * A stable note is a run of consecutive voiced frames lasting ≥ minSec (0.3 s) in which every
 * frame stays within ±tolCents (50) of the run's own median. Runs are grown greedily: a frame that
 * would push any frame of the current run outside the tolerance of the new median ends the run,
 * and a new run starts at that frame. An unvoiced frame always ends a run. A run's length is
 * last frame t − first frame t.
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
  sdCents: number | null;
  meanRmsDb: number | null;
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

/** A stable run as frame indices [start, end] (inclusive) into the input array. */
type Segment = { start: number; end: number; median: number };

function medianOfSorted(sorted: readonly number[]): number {
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Inserts `v` in order and returns its index. */
function insertSorted(sorted: number[], v: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (sorted[m]! < v) lo = m + 1;
    else hi = m;
  }
  sorted.splice(lo, 0, v);
  return lo;
}

function segments(frames: readonly EngineFrame[], minSec: number, tolCents: number): Segment[] {
  const tol = tolCents / 100;
  const out: Segment[] = [];
  let start = -1;
  let sorted: number[] = [];

  const close = (end: number) => {
    if (start >= 0 && frames[end]!.t - frames[start]!.t >= minSec) {
      out.push({ start, end, median: medianOfSorted(sorted) });
    }
    start = -1;
    sorted = [];
  };

  for (let i = 0; i < frames.length; i++) {
    const midi = frames[i]!.midi;
    if (midi === null) {
      close(i - 1);
      continue;
    }
    if (start >= 0) {
      const at = insertSorted(sorted, midi);
      const median = medianOfSorted(sorted);
      if (sorted[sorted.length - 1]! - median <= tol && median - sorted[0]! <= tol) continue;
      sorted.splice(at, 1);
      close(i - 1);
    }
    start = i;
    sorted = [midi];
  }
  close(frames.length - 1);
  return out;
}

function sdCentsOf(frames: readonly EngineFrame[], seg: Segment): number {
  let sum = 0;
  const n = seg.end - seg.start + 1;
  for (let i = seg.start; i <= seg.end; i++) sum += frames[i]!.midi!;
  const mean = sum / n;
  let sq = 0;
  for (let i = seg.start; i <= seg.end; i++) sq += (frames[i]!.midi! - mean) ** 2;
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

export function stableNotes(
  frames: readonly EngineFrame[],
  runId: string,
  opts: StableOptions = {},
): StableNote[] {
  const { minSec = DEFAULT_MIN_SEC, tolCents = DEFAULT_STABLE_TOL_CENTS } = opts;
  return segments(frames, minSec, tolCents).map((seg) => toNote(frames, seg, runId));
}

/**
 * Judges one sustain attempt: the longest stable note inside [windowStart, windowStart + windowSec]
 * is a success when it lasts ≥ holdSec, has σ ≤ maxSdCents and its median is within ±tolCents of
 * the target (not octave-folded). heldSec, stableMidi, sdCents and meanRmsDb (mean of frame rms in
 * dB) describe that note; with no stable note they are 0 / null.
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
      meanRmsDb: null,
    };
  }

  const note = toNote(inWindow, best, runId);
  const heldSec = note.endT - note.startT;
  let rmsSum = 0;
  for (let i = best.start; i <= best.end; i++) rmsSum += inWindow[i]!.rms;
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
    meanRmsDb: rmsSum / (best.end - best.start + 1),
  };
}
