/**
 * Pitch-match scoring (level L0, spec §3.2 P1). Pure.
 *
 * Time is taken from `EngineFrame.t` (seconds, context clock): the centre of the analysis window,
 * i.e. when the sound happened. `emittedAt` is not used, so `windowStart` must be on the same clock.
 * Frames must be in time order.
 */
import type { EngineFrame } from "../pitch/engine";
import { foldCents } from "../pitch/notes";

export type MatchResult = {
  hit: boolean;
  /** From windowStart to the start of the first qualifying run; null on a miss. */
  timeToHitSec: number | null;
  /** Over voiced frames in the window (folded when octaveFold); null if there are none. */
  meanAbsCents: number | null;
  /** Number of voiced frames in the window × the frame hop. */
  voicedSec: number;
};

export type MatchOptions = {
  tolCents?: number;
  octaveFold?: boolean;
  /** A run qualifies when its first and last in-tolerance frames are at least this far apart. */
  holdSec?: number;
  windowStart: number;
  windowSec?: number;
  /** Unvoiced or out-of-tolerance stretches up to this long do not break a run. */
  maxGapSec?: number;
};

/** Absorbs floating-point error in time and cents comparisons. */
export const EPSILON = 1e-9;

/** The frame hop in seconds: the median spacing of `t` (0 for fewer than two frames). */
export function frameHopSec(frames: readonly EngineFrame[]): number {
  if (frames.length < 2) return 0;
  const gaps = frames.slice(1).map((f, i) => f.t - frames[i]!.t);
  gaps.sort((a, b) => a - b);
  return gaps[gaps.length >> 1]!;
}

export function scoreMatch(
  frames: readonly EngineFrame[],
  targetMidi: number,
  opts: MatchOptions,
): MatchResult {
  const { tolCents = 100, octaveFold = true, holdSec = 0.5 } = opts;
  const { windowStart, windowSec = 4, maxGapSec = 0.03 } = opts;
  const windowEnd = windowStart + windowSec;
  const inWindow = frames.filter((f) => f.t >= windowStart - EPSILON && f.t <= windowEnd + EPSILON);
  const hop = frameHopSec(inWindow);

  let voiced = 0;
  let centsSum = 0;
  let runStart: number | null = null;
  let lastInTolerance = 0;
  let timeToHitSec: number | null = null;

  for (const f of inWindow) {
    if (!f.voiced || f.midi === null) continue;
    const offset = (f.midi - targetMidi) * 100;
    const cents = Math.abs(octaveFold ? foldCents(offset) : offset);
    voiced++;
    centsSum += cents;
    if (cents > tolCents + EPSILON) continue;

    // The gap is the time not covered by in-tolerance frames, hence "− hop".
    if (runStart === null || f.t - lastInTolerance - hop > maxGapSec + EPSILON) runStart = f.t;
    lastInTolerance = f.t;
    if (timeToHitSec === null && f.t - runStart >= holdSec - EPSILON) {
      timeToHitSec = Math.max(0, runStart - windowStart);
    }
  }

  return {
    hit: timeToHitSec !== null,
    timeToHitSec,
    meanAbsCents: voiced === 0 ? null : centsSum / voiced,
    voicedSec: voiced * hop,
  };
}
