import { describe, expect, it } from "vitest";
import type { PitchFrame } from "../../../src/audio/pitch-core";
import { createPitchEngine, type EngineFrame } from "../../../src/domain/pitch/engine";
import { midiToHz } from "../../../src/domain/pitch/notes";

/**
 * Real-voice glitches seen by the owner on 2026-12-31: one- or two-frame readings far below the
 * sung note (sub-harmonic picks), at note starts and mid-note. They drew vertical spikes.
 */
function run(midis: (number | null)[]): EngineFrame[] {
  const engine = createPitchEngine();
  return midis.map((m) => {
    const frame: PitchFrame = {
      t: 1,
      emittedAt: 1,
      hz: m === null ? null : midiToHz(m),
      clarity: 0.95,
      rms: -30,
    };
    return engine.push(frame);
  });
}
const held = (midi: number, n: number) => Array<number>(n).fill(midi);
const voicedMidis = (out: EngineFrame[]) => out.filter((f) => f.voiced).map((f) => f.midi!);

describe("PitchEngine jump guard (real-voice spikes)", () => {
  it.each([1, 2])("never shows a %i-frame dip of 19 semitones inside a note", (n) => {
    const out = run([...held(57, 6), ...held(38, n), ...held(57, 6)]);
    for (const m of voicedMidis(out)) expect(Math.abs(m - 57)).toBeLessThan(0.5);
  });

  it("never shows a 2-frame dip of 7 semitones inside a note", () => {
    const out = run([...held(57, 6), 50, 50, ...held(57, 6)]);
    for (const m of voicedMidis(out)) expect(Math.abs(m - 57)).toBeLessThan(0.5);
  });

  it("never shows a glitch next to a dropout (no mean of a good and a bad reading)", () => {
    const out = run([...held(57, 6), null, 38, ...held(57, 6)]);
    for (const m of voicedMidis(out)) expect(Math.abs(m - 57)).toBeLessThan(0.5);
  });

  it("never shows a one-frame blip after silence", () => {
    const out = run([null, null, 38, null, null, null]);
    expect(out.every((f) => !f.voiced)).toBe(true);
  });

  it("never shows a wrong first frame at a note start", () => {
    const out = run([null, null, 38, ...held(57, 6)]);
    for (const m of voicedMidis(out)) expect(Math.abs(m - 57)).toBeLessThan(0.5);
  });

  it("shows a new note after silence on its second frame", () => {
    const out = run([null, null, 57, 57]);
    expect(out[2]?.voiced).toBe(false);
    expect(out[3]?.voiced).toBe(true);
    expect(out[3]?.midi).toBeCloseTo(57, 2);
  });

  it("follows a real leap of a fifth within 3 frames plus the median", () => {
    const out = run([...held(57, 6), ...held(64, 6)]);
    // Leap frames start at index 6; accepted on the 3rd (index 8); the median follows at index 9.
    expect(out[9]?.midi).toBeCloseTo(64, 2);
    for (const m of voicedMidis(out))
      expect(m === 57 || Math.abs(m - 64) < 0.01 || Math.abs(m - 60.5) < 0.01).toBe(true);
  });

  it("follows a smooth slide (small steps) without holding", () => {
    const slide = Array.from({ length: 40 }, (_, i) => 55 + i * 0.25); // 10 semitones in 40 frames
    const out = run(slide);
    const last = out.at(-1)!;
    expect(last.voiced).toBe(true);
    expect(last.midi!).toBeGreaterThan(64);
  });

  it("starts fresh after a long silence (no stale note is held)", () => {
    const out = run([...held(57, 6), ...Array(12).fill(null), 64, 64, 64]);
    expect(out.at(-1)?.midi).toBeCloseTo(64, 2);
    // Indices 6–7 are the median's hangover of the old note; after that nothing stale may show.
    for (const f of out.slice(8, 19)) if (f.voiced) expect(f.midi).not.toBeCloseTo(57, 1);
  });

  it("after a phrase, shows a new phrase near the last note on its first frame (no added latency)", () => {
    const out = run([...held(57, 6), ...Array(12).fill(null), 59]);
    expect(out.at(-1)?.voiced).toBe(true);
    expect(out.at(-1)?.midi).toBeCloseTo(59, 2);
  });

  it("after a phrase, a first frame far from the last note still needs confirming", () => {
    const out = run([...held(57, 6), ...Array(12).fill(null), 38, null, null]);
    expect(out.slice(18).every((f) => !f.voiced)).toBe(true);
  });
});
