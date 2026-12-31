import { describe, expect, it } from "vitest";
import type { PitchFrame } from "../../../src/audio/pitch-core";
import {
  createPitchEngine,
  type EngineFrame,
  type PitchEngine,
} from "../../../src/domain/pitch/engine";
import { midiToHz } from "../../../src/domain/pitch/notes";

function f(hz: number | null, clarity = 0.95, rms = -30): PitchFrame {
  return { t: 1, emittedAt: 1.01, hz, clarity, rms };
}

/** Push the same frame three times (fills the median window) and return the last output. */
function settle(engine: PitchEngine, frame: PitchFrame): EngineFrame {
  engine.push(frame);
  engine.push(frame);
  return engine.push(frame);
}

/** Push MIDI notes (null = no pitch) through a fresh engine; return every output. */
function run(midis: (number | null)[], engine = createPitchEngine()): EngineFrame[] {
  return midis.map((m) => engine.push(f(m === null ? null : midiToHz(m))));
}

function expectMidi(frame: EngineFrame | undefined, midi: number): void {
  expect(frame?.voiced).toBe(true);
  expect(frame?.midi).toBeCloseTo(midi, 2);
}

describe("PitchEngine gates", () => {
  it.each([
    ["no pitch", f(null)],
    ["clarity 0.89", f(220, 0.89)],
    ["rms -59 with floor -70", f(220, 0.95, -59)],
    ["hz 59", f(59)],
    ["hz 1101", f(1101)],
    ["hz NaN", f(NaN)],
  ])("is unvoiced for %s", (_name, frame) => {
    const out = settle(createPitchEngine(), frame);
    expect(out.voiced).toBe(false);
    expect(out.midi).toBeNull();
  });

  it.each([
    ["clarity 0.90", f(220, 0.9)],
    ["rms -58 with floor -70", f(220, 0.95, -58)],
    ["hz 60", f(60)],
    ["hz 1100", f(1100)],
  ])("is voiced for %s", (_name, frame) => {
    expect(settle(createPitchEngine(), frame).voiced).toBe(true);
  });

  it("uses a new noise floor after setNoiseFloor", () => {
    const engine = createPitchEngine();
    engine.setNoiseFloor(-40);
    expect(settle(engine, f(220, 0.95, -30)).voiced).toBe(false);
    expect(settle(engine, f(220, 0.95, -28)).voiced).toBe(true);
  });

  it("honours custom options", () => {
    const engine = createPitchEngine({
      noiseFloorDb: -50,
      gateAboveFloorDb: 6,
      clarityMin: 0.8,
      minHz: 100,
      maxHz: 500,
    });
    expect(settle(engine, f(220, 0.8, -44)).voiced).toBe(true);
    engine.reset();
    expect(settle(engine, f(220, 0.8, -45)).voiced).toBe(false);
    expect(settle(engine, f(99)).voiced).toBe(false);
    expect(settle(engine, f(501)).voiced).toBe(false);
  });

  it("returns a new frame that copies t, emittedAt, clarity and rms", () => {
    const engine = createPitchEngine();
    const input = f(220, 0.5, -42);
    const first = engine.push(input);
    const second = engine.push(input);
    expect(first).not.toBe(second);
    expect(first).toEqual({
      t: 1,
      emittedAt: 1.01,
      voiced: false,
      midi: null,
      clarity: 0.5,
      rms: -42,
    });
  });
});

describe("PitchEngine median-3", () => {
  it("removes a one-frame spike", () => {
    expectMidi(run([57, 57, 62, 57])[3], 57);
  });

  it("takes the mean when exactly two values are voiced", () => {
    expectMidi(run([57, 57, 58])[2], 57.5);
  });

  it("stays voiced through one unvoiced frame", () => {
    expectMidi(run([57, 57, null, 57])[3], 57);
  });

  it("is unvoiced after two unvoiced frames", () => {
    const out = run([57, null, null])[2];
    expect(out?.voiced).toBe(false);
    expect(out?.midi).toBeNull();
  });

  it("forgets history on reset", () => {
    const engine = createPitchEngine();
    run([57, 57, 57], engine);
    engine.reset();
    // Median and jump guard are both empty: an octave away is a fresh note (two frames to confirm).
    expectMidi(run([69, 69], engine)[1], 69);
  });
});

describe("PitchEngine onset pass-through", () => {
  it("shows a new note as soon as the jump guard confirms it (second frame)", () => {
    const out = run([null, null, 57, 57]);
    expect(out[2]?.voiced).toBe(false);
    expectMidi(out[3], 57);
  });

  it("never shows an isolated blip", () => {
    const out = run([null, null, 57, null]);
    expect(out.map((frame) => frame.voiced)).toEqual([false, false, false, false]);
  });

  it("passes through again after two unvoiced frames once a far note is confirmed", () => {
    const out = run([57, 57, null, null, 62, 62, 62]);
    expect(out[5]?.voiced).toBe(false);
    expectMidi(out[6], 62);
  });

  it("still median-smooths a pitch change inside a voiced run", () => {
    const out = run([57, 57, 57, 59, 59]);
    expectMidi(out[3], 57);
    expectMidi(out[4], 59);
  });
});

/** `count` copies of one note, for building long runs. */
const held = (midi: number, count: number) => Array<number>(count).fill(midi);

describe("PitchEngine octave guard", () => {
  it.each([
    ["up", 69],
    ["down", 45],
    ["11.1 semitones up", 68.1],
    ["12.9 semitones up", 69.9],
  ])("rejects a jump that lasts 7 frames (%s)", (_name, jump) => {
    const out = run([57, 57, 57, ...held(jump, 7), 57]);
    for (const frame of out.slice(1)) expectMidi(frame, 57);
  });

  it.each([
    ["up", 69],
    ["down", 45],
  ])("accepts an octave jump on its 8th frame (%s)", (_name, jump) => {
    const out = run([57, 57, 57, ...held(jump, 10)]);
    // Frame index 10 is the 8th pending one; the median follows one frame later.
    for (const frame of out.slice(1, 11)) expectMidi(frame, 57);
    expectMidi(out[11], jump);
    expectMidi(out[12], jump);
  });

  it.each([
    ["10.9", 67.9],
    ["13.1", 70.1],
  ])("does not treat a %s semitone jump as an octave error (3-frame confirm)", (_name, jump) => {
    const out = run([57, 57, 57, jump, jump, jump, jump]);
    expectMidi(out[4], 57);
    expectMidi(out[6], jump);
  });

  it("restarts the pending count after a non-octave frame", () => {
    const out = run([57, 57, 57, ...held(69, 7), 57, ...held(69, 7)]);
    for (const frame of out.slice(1)) expectMidi(frame, 57);
  });

  it("after a dropout, shows nothing (not a stale or octave-wrong note) until the jump is confirmed", () => {
    const out = run([57, 57, 57, ...held(69, 7), null, ...held(69, 7)]);
    for (const frame of out) if (frame.voiced) expect(frame.midi).toBeCloseTo(57, 2);
    expect(out.at(-1)?.voiced).toBe(false);
  });

  it("accepts any note as the first one after reset", () => {
    const engine = createPitchEngine();
    run([57, 57, 57], engine);
    engine.reset();
    expectMidi(run([69, 69], engine)[1], 69);
  });

  it("clears the pending count on reset", () => {
    const engine = createPitchEngine();
    run([57, ...held(69, 7)], engine);
    engine.reset();
    for (const frame of run([57, 57, ...held(69, 7)], engine).slice(1)) expectMidi(frame, 57);
  });
});
