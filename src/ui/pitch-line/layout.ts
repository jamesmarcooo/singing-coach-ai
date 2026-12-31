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
