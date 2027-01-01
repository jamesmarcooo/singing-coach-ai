/**
 * Synthetic singer for the range-test fixtures (Week 3 Task 3). Deterministic: no noise here
 * (callers add it with `addNoise`).
 *
 * - Sirens: 0.5 s held at the start extreme, a 4 s glide (linear in semitones), then 0.5 s held at
 *   the other extreme, with a ±20-cent wobble throughout. Real singers linger at the ends; without
 *   the holds a siren yields no stable note and can't show the extremes.
 * - Sustains: inside the comfortable range, a steady 2.5 s note at the target (±vibrato); inside
 *   the full range but outside the comfortable one, 1.0 s at the target, then a 0.5 s sag of 150
 *   cents, then nothing; outside the full range, the note an octave below if that is inside the
 *   full range (common for male beginners), otherwise silence.
 */
import type { MidiRange } from "../../src/domain/range/analyse";
import { midiToHz } from "../../src/domain/pitch/notes";
import { concat, type F0Curve, silence, synth } from "./signals";

export type SingerSpec = {
  comfortable: MidiRange;
  full: MidiRange;
  timbre?: "vowel-a" | "vowel-u";
  vibratoCents?: number;
};

const SIREN_HOLD_SEC = 0.5;
const SIREN_GLIDE_SEC = 4;
const SIREN_WOBBLE_CENTS = 20;
const WOBBLE_RATE_HZ = 5.5;
const SUSTAIN_SEC = 2.5;
const SHORT_HOLD_SEC = 1;
const SAG_SEC = 0.5;
const SAG_CENTS = 150;
const DEFAULT_VIBRATO_CENTS = 20;
/** sirens are sung on "oo" (spec §2.3 J2); sustains use the same vowel unless the spec says. */
const DEFAULT_TIMBRE = "vowel-u";

/** MIDI (fractional) over time → F0 in Hz, with a sinusoidal wobble of ±`cents`. */
function curve(midiAt: (tSec: number) => number, cents: number): F0Curve {
  return (t) => midiToHz(midiAt(t) + (cents / 100) * Math.sin(2 * Math.PI * WOBBLE_RATE_HZ * t));
}

const inside = (r: MidiRange, midi: number) => midi >= r.low && midi <= r.high;

export function sirenAudio(spec: SingerSpec, up: boolean, sampleRate: number): Float32Array {
  const from = up ? spec.full.low : spec.full.high;
  const to = up ? spec.full.high : spec.full.low;
  const midiAt = (t: number) => {
    if (t < SIREN_HOLD_SEC) return from;
    const g = Math.min(1, (t - SIREN_HOLD_SEC) / SIREN_GLIDE_SEC);
    return from + (to - from) * g;
  };
  const seconds = 2 * SIREN_HOLD_SEC + SIREN_GLIDE_SEC;
  return synth(
    spec.timbre ?? DEFAULT_TIMBRE,
    curve(midiAt, SIREN_WOBBLE_CENTS),
    seconds,
    sampleRate,
  );
}

export function sustainAudio(
  spec: SingerSpec,
  targetMidi: number,
  sampleRate: number,
): Float32Array {
  const timbre = spec.timbre ?? DEFAULT_TIMBRE;
  const vib = spec.vibratoCents ?? DEFAULT_VIBRATO_CENTS;
  if (inside(spec.comfortable, targetMidi)) {
    return synth(
      timbre,
      curve(() => targetMidi, vib),
      SUSTAIN_SEC,
      sampleRate,
    );
  }
  if (inside(spec.full, targetMidi)) {
    const midiAt = (t: number) =>
      t < SHORT_HOLD_SEC
        ? targetMidi
        : targetMidi - (SAG_CENTS / 100) * ((t - SHORT_HOLD_SEC) / SAG_SEC);
    return synth(timbre, curve(midiAt, vib), SHORT_HOLD_SEC + SAG_SEC, sampleRate);
  }
  const octaveLow = targetMidi - 12;
  if (inside(spec.full, octaveLow)) {
    return synth(
      timbre,
      curve(() => octaveLow, vib),
      SUSTAIN_SEC,
      sampleRate,
    );
  }
  return concat(silence(SUSTAIN_SEC, sampleRate));
}
