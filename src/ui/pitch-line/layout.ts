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
  /** Polylines of [x, y] points; an unvoiced frame ends a segment. */
  segments: [number, number][][];
  yOf(midi: number): number;
};

/**
 * x = width·(1 − (now − t)/historySec); y = height·(1 − (midi − midiLow)/(midiHigh − midiLow)).
 * Frames are taken in arrival order. A frame's t can step back slightly (low-mode
 * entry moves it by one hop), so t is clamped to be non-decreasing: the line never
 * draws backward. Frames older than historySec are dropped.
 */
export function layoutPitchLine(frames: readonly EngineFrame[], opts: LayoutOpts): PitchLineLayout {
  const { now, historySec, width, height, midiLow, midiHigh } = opts;
  const span = midiHigh - midiLow;
  const yOf = (midi: number) => height * (1 - (midi - midiLow) / span);

  const segments: [number, number][][] = [];
  let current: [number, number][] | null = null;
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
