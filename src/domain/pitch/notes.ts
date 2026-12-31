const A4_HZ = 440;
const A4_MIDI = 69;
const CENTS_PER_OCTAVE = 1200;
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"] as const;

/** Fractional MIDI note number for a frequency in Hz (A4 = 440 Hz = MIDI 69). */
export function hzToMidi(hz: number): number {
  return A4_MIDI + 12 * Math.log2(hz / A4_HZ);
}

/** Frequency in Hz for a fractional MIDI note number. */
export function midiToHz(midi: number): number {
  return A4_HZ * Math.pow(2, (midi - A4_MIDI) / 12);
}

/** Signed distance from targetHz to hz in cents (100 cents = one semitone). */
export function centsBetween(hz: number, targetHz: number): number {
  return CENTS_PER_OCTAVE * Math.log2(hz / targetHz);
}

/**
 * Folds a cents offset into the octave range [-600, 600) so that
 * an offset of exactly one octave maps to zero. Uses a true non-negative modulo.
 */
export function foldCents(cents: number): number {
  const half = CENTS_PER_OCTAVE / 2;
  const shifted = cents + half;
  const wrapped = ((shifted % CENTS_PER_OCTAVE) + CENTS_PER_OCTAVE) % CENTS_PER_OCTAVE;
  return wrapped - half;
}

/** Nearest equal-tempered note name with sharps, e.g. "A3", "C#4". */
export function noteName(midi: number): string {
  const n = Math.round(midi);
  const pitchClass = ((n % 12) + 12) % 12;
  const octave = Math.floor(n / 12) - 1;
  return `${NOTE_NAMES[pitchClass]}${octave}`;
}
