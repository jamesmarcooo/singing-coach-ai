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

/**
 * Rising-edge onset confirmation (ADR-0002 D11): at a clean onset the frame just before the first
 * gated one is already at the sung pitch with clarity 0.83–0.90. Such a frame (every other gate
 * passed, clarity ≥ 0.80, within 1 semitone) confirms the first gated frame, so it is shown at once.
 * The rising-edge frame itself is never shown.
 */
type Spec = { midi: number; clarity?: number; rms?: number } | null;
function toFrame(s: Spec): PitchFrame {
  return {
    t: 1,
    emittedAt: 1,
    hz: s === null ? null : midiToHz(s.midi),
    clarity: s === null ? 0 : (s.clarity ?? 0.95),
    rms: s === null ? -120 : (s.rms ?? -30),
  };
}
function runFrames(specs: Spec[]): EngineFrame[] {
  const engine = createPitchEngine();
  return specs.map((s) => engine.push(toFrame(s)));
}

describe("PitchEngine rising-edge onset confirmation", () => {
  it("shows a new note at once when the frame before it is a clear-enough rising edge", () => {
    const out = runFrames([null, null, { midi: 57, clarity: 0.85 }, { midi: 57, clarity: 0.95 }]);
    expect(out[2]?.voiced).toBe(false);
    expect(out[3]?.voiced).toBe(true);
    expect(out[3]?.midi).toBeCloseTo(57, 2);
  });

  it("accepts a rising edge up to 1 semitone away", () => {
    const out = runFrames([null, null, { midi: 56.1, clarity: 0.8 }, { midi: 57, clarity: 0.95 }]);
    expect(out[3]?.voiced).toBe(true);
    expect(out[3]?.midi).toBeCloseTo(57, 2);
  });

  it("ignores a rising edge below 0.80 clarity", () => {
    const out = runFrames([null, null, { midi: 57, clarity: 0.79 }, { midi: 57, clarity: 0.95 }]);
    expect(out[3]?.voiced).toBe(false);
  });

  it("ignores a rising edge more than 1 semitone away", () => {
    const out = runFrames([null, null, { midi: 55.8, clarity: 0.85 }, { midi: 57, clarity: 0.95 }]);
    expect(out[3]?.voiced).toBe(false);
  });

  it("ignores a rising edge at a different pitch (sub-harmonic)", () => {
    const out = runFrames([null, null, { midi: 38, clarity: 0.85 }, { midi: 57, clarity: 0.95 }]);
    expect(out[3]?.voiced).toBe(false);
  });

  it("ignores a rising edge below the rms gate", () => {
    const out = runFrames([
      null,
      null,
      { midi: 57, clarity: 0.85, rms: -90 },
      { midi: 57, clarity: 0.95 },
    ]);
    expect(out[3]?.voiced).toBe(false);
  });

  it("ignores a rising edge outside the pitch range", () => {
    // MIDI 34.5 ≈ 59.9 Hz is just below minHz (60); MIDI 35.4 ≈ 63.2 Hz is in range, 0.9 st away.
    const out = runFrames([
      null,
      null,
      { midi: 34.5, clarity: 0.85 },
      { midi: 35.4, clarity: 0.95 },
    ]);
    expect(out[3]?.voiced).toBe(false);
  });

  it("ignores a rising edge without a pitch", () => {
    const out = runFrames([null, null, null, { midi: 57, clarity: 0.95 }]);
    expect(out[3]?.voiced).toBe(false);
  });

  it("never shows a rising-edge frame on its own", () => {
    const out = runFrames([null, null, { midi: 57, clarity: 0.85 }, null, null]);
    expect(out.every((f) => !f.voiced)).toBe(true);
  });

  it("does not let a rising edge pushed before reset() confirm the first frame after it", () => {
    const engine = createPitchEngine();
    engine.push(toFrame(null));
    engine.push(toFrame({ midi: 57, clarity: 0.85 }));
    engine.reset();
    expect(engine.push(toFrame({ midi: 57, clarity: 0.95 })).voiced).toBe(false);
  });

  it("leaves the 5-semitone rule unchanged: a near phrase restart is still shown at once", () => {
    const out = runFrames([
      ...held(57, 6).map((m) => ({ midi: m })),
      ...Array<Spec>(12).fill(null),
      { midi: 61 },
    ]);
    expect(out.at(-1)?.voiced).toBe(true);
    expect(out.at(-1)?.midi).toBeCloseTo(61, 2);
  });

  it("leaves the 5-semitone rule unchanged: a far first frame without a rising edge waits", () => {
    const out = runFrames([
      ...held(57, 6).map((m) => ({ midi: m })),
      ...Array<Spec>(12).fill(null),
      { midi: 64 },
    ]);
    expect(out.at(-1)?.voiced).toBe(false);
  });

  it("does not change in-note jumps: a clear-enough frame before a glitch does not confirm it", () => {
    const out = runFrames([
      ...held(57, 6).map((m) => ({ midi: m })),
      { midi: 38, clarity: 0.85 },
      { midi: 38 },
      ...held(57, 6).map((m) => ({ midi: m })),
    ]);
    for (const m of voicedMidis(out)) expect(Math.abs(m - 57)).toBeLessThan(0.5);
  });
});
