/** Pure geometry for the live pitch line: frames → canvas polylines. No DOM. */
import type { EngineFrame } from "../../domain/pitch/engine";

export type LayoutOpts = {
  /** Time at the right edge, in the frames' clock (seconds). */
  now: number;
  historySec: number;
  width: number;
  height: number;
  midiLow: number;
  midiHigh: number;
};

export type PitchLineLayout = {
  /** Polylines of [x, y] points; an unvoiced frame or a leap ends a segment. */
  segments: [number, number][][];
  yOf(midi: number): number;
};

/**
 * x = width·(1 − (now − t)/historySec); y = height·(1 − (midi − midiLow)/(midiHigh − midiLow)).
 * Frames are taken in arrival order. A frame's t can step back slightly (low-mode
 * entry moves it by one hop), so t is clamped to be non-decreasing: the line never
 * draws backward. Frames older than historySec are dropped.
 */
/** Consecutive frames further apart than this are drawn as separate segments (a leap, not a slide). */
export const LEAP_BREAK_SEMITONES = 2;

export function layoutPitchLine(frames: readonly EngineFrame[], opts: LayoutOpts): PitchLineLayout {
  const { now, historySec, width, height, midiLow, midiHigh } = opts;
  const span = midiHigh - midiLow;
  const yOf = (midi: number) => height * (1 - (midi - midiLow) / span);

  const segments: [number, number][][] = [];
  let current: [number, number][] | null = null;
  let lastMidi: number | null = null;
  let lastT = -Infinity;

  for (const f of frames) {
    const t = Math.max(f.t, lastT);
    lastT = t;
    const age = now - t;
    if (age > historySec) continue;
    if (!f.voiced || f.midi === null) {
      current = null;
      continue;
    }
    if (lastMidi !== null && Math.abs(f.midi - lastMidi) > LEAP_BREAK_SEMITONES) current = null;
    lastMidi = f.midi;
    if (current === null) {
      current = [];
      segments.push(current);
    }
    current.push([width * (1 - age / historySec), yOf(f.midi)]);
  }

  return { segments, yOf };
}

/** The newest frame time after the same non-decreasing clamp; use it as `now`. */
export function clampedLatestT(frames: readonly EngineFrame[]): number | null {
  let latest: number | null = null;
  for (const f of frames) latest = latest === null ? f.t : Math.max(latest, f.t);
  return latest;
}

export type ViewRangeOpts = {
  now: number;
  historySec: number;
  targetMidi: number;
  /** Semitones shown above and below the target at minimum. */
  halfSpan?: number;
  /** Space kept above and below the voice, in semitones. */
  margin?: number;
};

/**
 * Vertical range of the pitch line: at least the target ±halfSpan, grown in whole semitones so
 * every voiced frame in the history window stays in view with `margin` to spare.
 */
export function viewRange(
  frames: readonly EngineFrame[],
  { now, historySec, targetMidi, halfSpan = 7, margin = 2 }: ViewRangeOpts,
): { midiLow: number; midiHigh: number } {
  let midiLow = targetMidi - halfSpan;
  let midiHigh = targetMidi + halfSpan;
  for (const f of frames) {
    if (!f.voiced || f.midi === null || now - f.t > historySec) continue;
    midiLow = Math.min(midiLow, Math.floor(f.midi) - margin);
    midiHigh = Math.max(midiHigh, Math.ceil(f.midi) + margin);
  }
  return { midiLow, midiHigh };
}

/** How far back the lane looks to find the octave the learner is singing in, in seconds. */
const LANE_VOICE_SEC = 1;

/** Voice needed in that window before its median is trusted over a held one (§6.2 stable note). */
const LANE_HOLD_VOICED_SEC = 0.3;
/** The most voiced time one frame counts for, so a gap in the frames adds none. */
const MAX_FRAME_SEC = 0.02;

/** Reused on every animation frame, so the median doesn't allocate. */
let laneScratch = new Float64Array(512);
/** Voiced seconds in the window recentVoicedMedian last read. */
let laneVoicedSec = 0;

/** The median voiced midi of the frames in the second up to `now`, or null if there are none. */
export function recentVoicedMedian(frames: readonly EngineFrame[], now: number): number | null {
  let n = 0;
  let prevT: number | null = null;
  laneVoicedSec = 0;
  for (const f of frames) {
    const step = prevT === null ? 0 : Math.min(Math.max(f.t - prevT, 0), MAX_FRAME_SEC);
    prevT = f.t;
    if (!f.voiced || f.midi === null || f.t > now || f.t <= now - LANE_VOICE_SEC) continue;
    if (n === laneScratch.length) {
      const grown = new Float64Array(n * 2);
      grown.set(laneScratch);
      laneScratch = grown;
    }
    laneScratch[n++] = f.midi;
    laneVoicedSec += step;
  }
  if (n === 0) return null;
  // Unused slots sort to the end.
  laneScratch.fill(Infinity, n).sort();
  return (laneScratch[(n - 1) >> 1]! + laneScratch[n >> 1]!) / 2;
}

/**
 * The median to remember through silence: this window's if it holds enough voice, else `heldMidi`.
 * So a release glitch, cough or octave slip at the end of a phrase doesn't set the held octave.
 */
export function nextHeldMidi(
  frames: readonly EngineFrame[],
  now: number,
  heldMidi: number | null,
): number | null {
  const median = recentVoicedMedian(frames, now);
  return median !== null && laneVoicedSec >= LANE_HOLD_VOICED_SEC ? median : heldMidi;
}

/**
 * The midi note to draw the target lane on. With `octaveFold` it is the target moved to the octave
 * nearest the voice, so the band follows the octave the learner is singing in: the median of the
 * last second if that holds enough voice, else `heldMidi` (the caller's nextHeldMidi), so the band
 * doesn't jump at a breath, else whatever voice the last second has. The target itself if there is
 * none of these. Without `octaveFold`, always the target.
 */
export function laneCentre(
  targetMidi: number,
  frames: readonly EngineFrame[],
  now: number,
  octaveFold: boolean,
  heldMidi?: number | null,
): number {
  if (!octaveFold) return targetMidi;
  const median = recentVoicedMedian(frames, now);
  const voice =
    median !== null && laneVoicedSec >= LANE_HOLD_VOICED_SEC ? median : (heldMidi ?? median);
  if (voice === null) return targetMidi;
  return targetMidi + 12 * Math.round((voice - targetMidi) / 12);
}
