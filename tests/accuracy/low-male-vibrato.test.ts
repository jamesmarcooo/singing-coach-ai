/**
 * Low male voice with vibrato (ADR-0002 D5/D6, Review Focus 5): vowel-a with vibrato at 5.5 Hz,
 * MIDI 36–47, each note started from silence through a fresh analyser and engine, at 48 and
 * 44.1 kHz. The first 50 ms after the onset are not scored.
 *
 * - Low mode engages for MIDI ≤ 45. MIDI 46–47 never dip below the 110 Hz entry threshold, even
 *   at a −60¢ trough, so they stay in normal mode throughout.
 * - ±30¢: RPA ≥ 0.90 per note and no octave errors.
 * - ±60¢: no octave errors and no voiced frame off pitch; RPA is only a regression guard.
 */
import { describe, expect, test } from "vitest";
import { type AnalyzerMode, PitchAnalyzer } from "../../src/audio/pitch-core";
import { createPitchEngine } from "../../src/domain/pitch/engine";
import { midiToHz } from "../../src/domain/pitch/notes";
import { type Est, octaveErrorRate, rawPitchAccuracy, type Truth } from "../support/metrics";
import { concat, silence, synth, vibrato } from "../support/signals";

const BLOCK = 128;
const LEAD_IN_SECONDS = 0.2;
const NOTE_SECONDS = 1;
const ONSET_SKIP_SECONDS = 0.05;
const VIBRATO_RATE_HZ = 5.5;
const LAST_LOW_MODE_MIDI = 45;
/** ±50 cents, in semitones. */
const PITCH_TOLERANCE = 0.5;
const MIN_RPA_30_CENTS = 0.9;
/**
 * Regression guard only, not an accuracy target. ADR-0002's known limit: deep (±60¢) vibrato on
 * low notes still loses frames to sub-harmonic picks in low mode, more so at 44.1 kHz. Those
 * frames drop out; they are never shown at a wrong pitch (asserted below).
 */
const MIN_RPA_60_CENTS_GUARD = 0.6;

type Result = {
  est: Est[];
  truth: Truth;
  skip: (t: number) => boolean;
  /** Analyser modes seen on frames from the onset on. */
  modesDuringNote: Set<AnalyzerMode>;
  /** Analyser modes seen on every frame of the run. */
  modes: Set<AnalyzerMode>;
};

function runNote(sampleRate: number, midi: number, depthCents: number): Result {
  const f0 = vibrato(midiToHz(midi), depthCents, VIBRATO_RATE_HZ);
  const signal = concat(
    silence(LEAD_IN_SECONDS, sampleRate),
    synth("vowel-a", f0, NOTE_SECONDS, sampleRate),
  );
  const onset = Math.round(LEAD_IN_SECONDS * sampleRate) / sampleRate;

  const analyzer = new PitchAnalyzer({ sampleRate });
  const engine = createPitchEngine();
  const est: Est[] = [];
  const modesDuringNote = new Set<AnalyzerMode>();
  const modes = new Set<AnalyzerMode>();
  for (let i = 0; i < signal.length; i += BLOCK) {
    analyzer.process(signal.subarray(i, i + BLOCK), i / sampleRate, (f) => {
      const out = engine.push(f);
      est.push({ t: out.t, midi: out.midi });
      modes.add(analyzer.mode);
      if (out.t >= onset) modesDuringNote.add(analyzer.mode);
    });
  }

  return {
    est,
    truth: (t) => (t < onset ? null : 69 + 12 * Math.log2(f0(t - onset) / 440)),
    skip: (t) => t < onset + ONSET_SKIP_SECONDS,
    modesDuringNote,
    modes,
  };
}

function expectModes(midi: number, r: Result) {
  if (midi <= LAST_LOW_MODE_MIDI) {
    expect(r.modesDuringNote.has("low")).toBe(true);
  } else {
    expect([...r.modes]).toEqual(["normal"]);
  }
}

const cases = [48000, 44100].flatMap((sampleRate) =>
  Array.from({ length: 12 }, (_, i) => ({ sampleRate, midi: 36 + i })),
);

describe("low male voice with ±30¢ vibrato, from silence", () => {
  test.each(cases)("MIDI $midi at $sampleRate Hz", ({ sampleRate, midi }) => {
    const r = runNote(sampleRate, midi, 30);
    expectModes(midi, r);
    expect(rawPitchAccuracy(r.est, r.truth, r.skip)).toBeGreaterThanOrEqual(MIN_RPA_30_CENTS);
    expect(octaveErrorRate(r.est, r.truth, r.skip)).toBe(0);
  });
});

describe("low male voice with ±60¢ vibrato, from silence", () => {
  test.each(cases)("MIDI $midi at $sampleRate Hz", ({ sampleRate, midi }) => {
    const r = runNote(sampleRate, midi, 60);
    expectModes(midi, r);
    expect(octaveErrorRate(r.est, r.truth, r.skip)).toBe(0);

    const offPitch = r.est.filter(({ t, midi: m }) => {
      const ref = r.truth(t);
      return m !== null && ref !== null && !r.skip(t) && Math.abs(m - ref) > PITCH_TOLERANCE;
    });
    expect(offPitch).toEqual([]);

    expect(rawPitchAccuracy(r.est, r.truth, r.skip)).toBeGreaterThanOrEqual(MIN_RPA_60_CENTS_GUARD);
  });
});
