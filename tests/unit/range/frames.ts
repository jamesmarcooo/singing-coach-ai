/** Hand-built engine frames for the range unit tests, at the live hop of 128 samples at 48 kHz. */
import type { EngineFrame } from "../../../src/domain/pitch/engine";

export const HOP_SEC = 128 / 48000;

/** `seconds` of frames from `startT`; `midiAt(i)` gives frame i's MIDI (null = unvoiced). */
export function frames(
  startT: number,
  seconds: number,
  midiAt: (i: number) => number | null,
  rmsDb = -20,
): EngineFrame[] {
  const count = Math.round(seconds / HOP_SEC);
  return Array.from({ length: count }, (_, i) => {
    const midi = midiAt(i);
    const t = startT + i * HOP_SEC;
    return {
      t,
      emittedAt: t,
      voiced: midi !== null,
      midi,
      clarity: midi === null ? 0 : 0.95,
      rms: rmsDb,
    };
  });
}

/** A held note at `midi` with a ±`wobbleCents` triangle-ish wobble (deterministic). */
export function held(startT: number, seconds: number, midi: number, wobbleCents = 0, rmsDb = -20) {
  return frames(startT, seconds, (i) => midi + (wobbleCents / 100) * Math.sin(i * 0.37), rmsDb);
}

export function unvoiced(startT: number, seconds: number): EngineFrame[] {
  return frames(startT, seconds, () => null, -80);
}

/** A held note with a physiological vibrato: ±`depthCents` at `rateHz` (default 5.5 Hz), phase in radians. */
export function vibratoNote(
  startT: number,
  seconds: number,
  midi: number,
  depthCents: number,
  phase = 0,
  rateHz = 5.5,
  rmsDb = -20,
) {
  return frames(
    startT,
    seconds,
    (i) => midi + (depthCents / 100) * Math.sin(2 * Math.PI * rateHz * i * HOP_SEC + phase),
    rmsDb,
  );
}
