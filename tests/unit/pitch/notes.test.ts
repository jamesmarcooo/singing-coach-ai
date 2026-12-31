import { describe, expect, test } from "vitest";
import {
  centsBetween,
  foldCents,
  hzToMidi,
  midiToHz,
  noteName,
} from "../../../src/domain/pitch/notes";

describe("hzToMidi / midiToHz", () => {
  test("A4 is MIDI 69", () => {
    expect(hzToMidi(440)).toBeCloseTo(69, 6);
  });
  test("A3 is MIDI 57", () => {
    expect(hzToMidi(220)).toBeCloseTo(57, 6);
  });
  test("E2 is MIDI 40", () => {
    expect(hzToMidi(82.4069)).toBeCloseTo(40, 3);
  });
  test("midiToHz(60) is middle C", () => {
    expect(midiToHz(60)).toBeCloseTo(261.6256, 4);
  });
  test("midiToHz inverts hzToMidi", () => {
    expect(midiToHz(hzToMidi(333.3))).toBeCloseTo(333.3, 6);
  });
});

describe("centsBetween", () => {
  test("one octave is 1200 cents", () => {
    expect(centsBetween(440, 220)).toBeCloseTo(1200, 6);
  });
  test("224 Hz against 220 Hz is about 31 cents sharp", () => {
    // 1200 * log2(224/220) = 31.19425...; the brief's 31.196 is outside its own ±1e-3.
    expect(centsBetween(224, 220)).toBeCloseTo(31.1943, 3);
  });
});

describe("foldCents", () => {
  test("folds into [-600, 600) with a non-negative modulo", () => {
    expect(foldCents(1250)).toBeCloseTo(50, 6);
    expect(foldCents(-700)).toBeCloseTo(500, 6);
    expect(foldCents(-1210)).toBeCloseTo(-10, 6);
  });
  test("600 maps to -600 (upper bound is exclusive)", () => {
    expect(foldCents(600)).toBeCloseTo(-600, 6);
  });
  test("values already in range are unchanged", () => {
    expect(foldCents(0)).toBeCloseTo(0, 6);
    expect(foldCents(-599)).toBeCloseTo(-599, 6);
    expect(foldCents(599)).toBeCloseTo(599, 6);
  });
});

describe("noteName", () => {
  test("names nearest note with sharps and octave", () => {
    expect(noteName(57)).toBe("A3");
    expect(noteName(60)).toBe("C4");
    expect(noteName(61)).toBe("C#4");
  });
  test("rounds fractional MIDI to the nearest note", () => {
    expect(noteName(57.4)).toBe("A3");
    expect(noteName(57.6)).toBe("A#3");
  });
});
