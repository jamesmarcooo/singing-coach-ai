/**
 * Turns raw analyser frames into what the learner sees (spec §6.1, §10.1):
 * gates → octave-jump guard → 3-frame median. Pure: no DOM, no I/O, no clock.
 * Onset pass-through (ADR-0002 D7): a voiced frame whose two predecessors are both unvoiced skips
 * the median, so a line appears one hop sooner (an isolated voiced frame therefore shows once).
 */
import type { PitchFrame } from "../../audio/pitch-core";
import { hzToMidi } from "./notes";

export type EngineFrame = {
  t: number;
  emittedAt: number;
  voiced: boolean;
  /** Fractional MIDI after guard + median; null when !voiced. */
  midi: number | null;
  clarity: number;
  rms: number;
};

export type EngineOptions = {
  noiseFloorDb?: number;
  gateAboveFloorDb?: number;
  clarityMin?: number;
  minHz?: number;
  maxHz?: number;
};

export interface PitchEngine {
  push(f: Readonly<PitchFrame>): EngineFrame;
  setNoiseFloor(db: number): void;
  /** Clears note history; the noise floor is kept. */
  reset(): void;
}

/** An octave jump is 1200 ± 100 cents from the last accepted note. */
const OCTAVE_SEMITONES = 12;
const OCTAVE_TOLERANCE_SEMITONES = 1;
/**
 * A jump is believed once it has lasted this many consecutive frames: about 21–23 ms at hop 128,
 * the same duration as spec §6.1's 4 frames at hop 256 (ADR-0002 D7).
 */
const OCTAVE_CONFIRM_FRAMES = 8;

/** Median of the voiced values among three (mean of two); null unless at least two are voiced. */
function median3(a: number | null, b: number | null, c: number | null): number | null {
  const voiced = [a, b, c].filter((v) => v !== null).sort((x, y) => x - y);
  if (voiced.length < 2) return null;
  if (voiced.length === 2) return (voiced[0]! + voiced[1]!) / 2;
  return voiced[1]!;
}

export function createPitchEngine(opts: EngineOptions = {}): PitchEngine {
  const { gateAboveFloorDb = 12, clarityMin = 0.9, minHz = 60, maxHz = 1100 } = opts;
  let noiseFloorDb = opts.noiseFloorDb ?? -70;

  let accepted: number | null = null;
  let pending = 0;
  /** The two previous guard outputs. */
  let previous: number | null = null;
  let beforePrevious: number | null = null;

  /** Fractional MIDI if the frame passes every gate, otherwise null. */
  function gate(f: Readonly<PitchFrame>): number | null {
    const { hz, clarity, rms } = f;
    const passes =
      hz !== null &&
      clarity >= clarityMin &&
      rms >= noiseFloorDb + gateAboveFloorDb &&
      hz >= minHz &&
      hz <= maxHz;
    return passes ? hzToMidi(hz) : null;
  }

  /** Holds the last accepted note until an octave jump has lasted long enough. */
  function guardOctave(midi: number | null): number | null {
    if (midi !== null && accepted !== null) {
      const jump = Math.abs(midi - accepted);
      if (Math.abs(jump - OCTAVE_SEMITONES) <= OCTAVE_TOLERANCE_SEMITONES) {
        pending++;
        if (pending < OCTAVE_CONFIRM_FRAMES) return accepted;
      }
    }
    pending = 0;
    if (midi !== null) accepted = midi;
    return midi;
  }

  return {
    push(f) {
      const guarded = guardOctave(gate(f));
      // Onset pass-through: the first voiced frame after silence is shown at once.
      const midi =
        guarded !== null && previous === null && beforePrevious === null
          ? guarded
          : median3(beforePrevious, previous, guarded);
      beforePrevious = previous;
      previous = guarded;
      return {
        t: f.t,
        emittedAt: f.emittedAt,
        voiced: midi !== null,
        midi,
        clarity: f.clarity,
        rms: f.rms,
      };
    },
    setNoiseFloor(db) {
      noiseFloorDb = db;
    },
    reset() {
      accepted = null;
      pending = 0;
      previous = null;
      beforePrevious = null;
    },
  };
}
