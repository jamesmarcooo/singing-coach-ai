/**
 * Turns raw analyser frames into what the learner sees (spec §6.1, §10.1):
 * gates → jump guard → 3-frame median. Pure: no DOM, no I/O, no clock.
 *
 * Jump guard (ADR-0002 amendment, 2026-12-31): real voices produce one- or two-frame readings far
 * from the sung note (sub-harmonic picks), which drew vertical spikes. So:
 * - a new note after silence is shown at once if it is within 5 semitones of the last sung note
 *   (phrases usually restart nearby, so there is no added latency); otherwise only once two
 *   consecutive frames agree (within 1 semitone). The earlier of the two may be the onset's rising
 *   edge (ADR-0002 D11): a frame that passed every gate except full clarity, with clarity ≥ 0.80.
 *   At a clean onset that frame is already at the sung pitch, so the first fully gated frame is
 *   shown at once. The rising-edge frame is only evidence and is never shown itself;
 * - inside a note, a frame more than 3 semitones from the last accepted one is held back until the
 *   new pitch has lasted 3 frames (8 for octave jumps, spec §6.1); meanwhile the last accepted note
 *   is shown, or nothing if the previous output was already silent;
 * - after a silence longer than 8 frames the guard starts fresh, so no stale note is held.
 * Onset pass-through (ADR-0002 D7) still applies to the guard's first output after silence.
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

/** A frame further than this from the last accepted note is a suspected glitch. */
const JUMP_SEMITONES = 3;
/** A non-octave jump is believed after this many consistent frames (about 9 ms at hop 128). */
const JUMP_CONFIRM_FRAMES = 3;
/** A first frame this close to the last sung note is trusted at once after silence. */
const ONSET_TRUST_SEMITONES = 5;
/** Otherwise a new note after silence is believed after this many consistent frames. */
const ONSET_CONFIRM_FRAMES = 2;
/** A frame this clear (gates otherwise passed) counts as an onset's rising edge (ADR-0002 D11). */
const RISING_EDGE_CLARITY = 0.8;
/** Frames count as consistent when within this many semitones of each other. */
const CONSISTENT_SEMITONES = 1;
/** After this many unvoiced frames in a row the guard forgets the last note. */
const SILENCE_RESET_FRAMES = 8;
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
  /** The last accepted note, kept across silences (only reset() clears it). */
  let lastSung: number | null = null;
  /** The suspected new pitch and how many consistent frames it has lasted. */
  let candidate: number | null = null;
  let candidateFrames = 0;
  let unvoicedRun = 0;
  /** The guard's previous output. */
  let lastGuarded: number | null = null;
  /** The two previous guard outputs. */
  let previous: number | null = null;
  let beforePrevious: number | null = null;
  /** The previous frame's fractional MIDI if it passed every gate at RISING_EDGE_CLARITY, else null. */
  let risingEdge: number | null = null;

  /** Fractional MIDI if the frame passes every gate (at the given clarity), otherwise null. */
  function gate(f: Readonly<PitchFrame>, minClarity = clarityMin): number | null {
    const { hz, clarity, rms } = f;
    const passes =
      hz !== null &&
      clarity >= minClarity &&
      rms >= noiseFloorDb + gateAboveFloorDb &&
      hz >= minHz &&
      hz <= maxHz;
    return passes ? hzToMidi(hz) : null;
  }

  /** Counts consistent frames of a suspected new pitch; returns how many it has lasted. */
  function track(midi: number): number {
    if (candidate !== null && Math.abs(midi - candidate) <= CONSISTENT_SEMITONES) candidateFrames++;
    else candidateFrames = 1;
    candidate = midi;
    return candidateFrames;
  }

  function accept(midi: number): number {
    accepted = midi;
    lastSung = midi;
    candidate = null;
    candidateFrames = 0;
    return midi;
  }

  /** Lets a pitch through only once it is believable (see the file comment). */
  function guardJumps(midi: number | null): number | null {
    if (midi === null) {
      unvoicedRun++;
      candidate = null;
      candidateFrames = 0;
      if (unvoicedRun > SILENCE_RESET_FRAMES) accepted = null;
      return null;
    }
    unvoicedRun = 0;
    if (accepted === null) {
      if (lastSung !== null && Math.abs(midi - lastSung) <= ONSET_TRUST_SEMITONES)
        return accept(midi);
      const run = track(midi);
      // A rising edge just before this frame stands in for the first of the two agreeing frames.
      if (run === 1 && risingEdge !== null && Math.abs(midi - risingEdge) <= CONSISTENT_SEMITONES)
        return accept(midi);
      return run >= ONSET_CONFIRM_FRAMES ? accept(midi) : null;
    }
    const jump = Math.abs(midi - accepted);
    if (jump <= JUMP_SEMITONES) return accept(midi);
    const isOctave = Math.abs(jump - OCTAVE_SEMITONES) <= OCTAVE_TOLERANCE_SEMITONES;
    const needed = isOctave ? OCTAVE_CONFIRM_FRAMES : JUMP_CONFIRM_FRAMES;
    if (track(midi) >= needed) return accept(midi);
    return lastGuarded === null ? null : accepted;
  }

  return {
    push(f) {
      const guarded = guardJumps(gate(f));
      // Updated after the guard has used the previous frame's value.
      risingEdge = gate(f, RISING_EDGE_CLARITY);
      lastGuarded = guarded;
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
      lastSung = null;
      candidate = null;
      candidateFrames = 0;
      unvoicedRun = 0;
      lastGuarded = null;
      risingEdge = null;
      previous = null;
      beforePrevious = null;
    },
  };
}
