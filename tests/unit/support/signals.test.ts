import { describe, expect, test } from "vitest";
import {
  addNoise,
  concat,
  constant,
  noiseOnly,
  rms,
  silence,
  synth,
  vibrato,
} from "../../support/signals";

const SR = 48000;

/** Magnitude of one DFT component at `hz`. */
function magnitudeAt(x: Float32Array, hz: number, sampleRate: number) {
  let re = 0;
  let im = 0;
  for (let n = 0; n < x.length; n++) {
    const w = (2 * Math.PI * hz * n) / sampleRate;
    re += x[n]! * Math.cos(w);
    im += x[n]! * Math.sin(w);
  }
  return (2 * Math.hypot(re, im)) / x.length;
}

const peakOf = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

const difference = (a: Float32Array, b: Float32Array) => a.map((v, i) => v - b[i]!);

describe("F0 curves", () => {
  test("constant returns the same frequency at any time", () => {
    expect(constant(220)(0)).toBe(220);
    expect(constant(220)(12.3)).toBe(220);
  });

  test("vibrato swings by depthCents either side of the centre", () => {
    const f0 = vibrato(220, 50, 5);
    expect(f0(0)).toBeCloseTo(220, 9);
    expect(f0(0.05)).toBeCloseTo(220 * 2 ** (50 / 1200), 9);
    expect(f0(0.15)).toBeCloseTo(220 * 2 ** (-50 / 1200), 9);
  });
});

describe("synth", () => {
  test("sine has the requested length and RMS", () => {
    const x = synth("sine", constant(220), 1, SR, 0.5);
    expect(x.length).toBe(SR);
    expect(Math.abs(rms(x) - 0.5 / Math.SQRT2)).toBeLessThan(1e-3);
  });

  test("phase stays continuous under vibrato", () => {
    const x = synth("sine", vibrato(220, 100, 6), 1, SR, 1);
    const maxStep = (2 * Math.PI * 220 * 2 ** (100 / 1200)) / SR;
    for (let n = 1; n < x.length; n++) {
      expect(Math.abs(x[n]! - x[n - 1]!)).toBeLessThanOrEqual(maxStep + 1e-6);
    }
  });

  test("f0 of 0 is unvoiced and outputs silence", () => {
    for (const kind of ["sine", "saw", "vowel-a"] as const) {
      const x = synth(kind, (t) => (t < 0.5 ? 220 : 0), 1, SR, 0.5);
      expect(rms(x.subarray(0, SR / 2))).toBeGreaterThan(0.05);
      expect(peakOf(x.subarray(SR / 2))).toBe(0);
    }
  });

  test("saw has 1/k harmonics, only below 5000 Hz", () => {
    const x = synth("saw", constant(400), 1, SR, 0.5);
    const h1 = magnitudeAt(x, 400, SR);
    expect(magnitudeAt(x, 800, SR) / h1).toBeCloseTo(1 / 2, 3);
    expect(magnitudeAt(x, 4800, SR) / h1).toBeCloseTo(1 / 12, 3);
    expect(magnitudeAt(x, 5200, SR)).toBeLessThan(1e-5);
  });

  test("vowel harmonics follow the formant formula", () => {
    const x = synth("vowel-a", constant(110), 1, SR, 0.5);
    const expected = (k: number) =>
      [700, 1220, 2600].reduce((sum, f) => sum + 1 / (1 + ((k * 110 - f) / 100) ** 2), 0) / k;
    const h1 = magnitudeAt(x, 110, SR);
    for (const k of [2, 6, 11, 24, 45]) {
      expect(magnitudeAt(x, k * 110, SR) / h1).toBeCloseTo(expected(k) / expected(1), 3);
    }
    expect(magnitudeAt(x, 46 * 110, SR)).toBeLessThan(1e-5);
  });

  test("vowel-a at 110 Hz peaks near F1", () => {
    const x = synth("vowel-a", constant(110), 1, SR);
    let best = { hz: 0, mag: 0 };
    for (let k = 1; k * 110 < 5000; k++) {
      const mag = magnitudeAt(x, k * 110, SR);
      if (mag > best.mag) best = { hz: k * 110, mag };
    }
    expect(best.hz).toBeGreaterThanOrEqual(550);
    expect(best.hz).toBeLessThanOrEqual(850);
  });

  test.each(["sine", "saw", "vowel-a", "vowel-i", "vowel-u"] as const)(
    "%s peaks at amp",
    (kind) => {
      expect(peakOf(synth(kind, constant(147), 0.5, SR, 0.3))).toBeCloseTo(0.3, 3);
    },
  );
});

describe("silence and concat", () => {
  test("silence is all zeros", () => {
    const x = silence(0.5, 44100);
    expect(x.length).toBe(22050);
    expect(peakOf(x)).toBe(0);
  });

  test("concat joins the parts in order", () => {
    const x = concat(Float32Array.of(1, 2), Float32Array.of(), Float32Array.of(3));
    expect(Array.from(x)).toEqual([1, 2, 3]);
  });
});

describe("noise", () => {
  const sine = synth("sine", constant(220), 1, SR, 0.5);

  test.each(["white", "pink"] as const)("addNoise reaches the requested SNR (%s)", (color) => {
    const noisy = addNoise(sine, 10, color, 1);
    const snr = 20 * Math.log10(rms(sine) / rms(difference(noisy, sine)));
    expect(Math.abs(snr - 10)).toBeLessThan(0.3);
  });

  test("the same seed gives identical output, another seed does not", () => {
    expect(addNoise(sine, 10, "white", 7)).toEqual(addNoise(sine, 10, "white", 7));
    expect(addNoise(sine, 10, "white", 7)).not.toEqual(addNoise(sine, 10, "white", 8));
    expect(noiseOnly(0.1, SR, -30, "pink", 7)).toEqual(noiseOnly(0.1, SR, -30, "pink", 7));
  });

  test.each(["white", "pink"] as const)("noiseOnly has the requested RMS in dBFS (%s)", (color) => {
    const x = noiseOnly(1, SR, -40, color, 3);
    expect(x.length).toBe(SR);
    expect(20 * Math.log10(rms(x))).toBeCloseTo(-40, 3);
  });

  test("pink noise carries less high-frequency energy than white", () => {
    // RMS of the first difference rises with high-frequency content.
    const roughness = (x: Float32Array) => rms(difference(x.subarray(1), x.subarray(0, -1)));
    const white = noiseOnly(1, SR, -20, "white", 5);
    const pink = noiseOnly(1, SR, -20, "pink", 5);
    expect(roughness(pink)).toBeLessThan(roughness(white) / 2);
  });
});
