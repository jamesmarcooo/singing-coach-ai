/** Synthetic test signals. Everything is deterministic: noise comes from a seeded PRNG. */

/** Fundamental frequency over time, in Hz. 0 means unvoiced. */
export type F0Curve = (tSec: number) => number;

export type SynthKind = "sine" | "saw" | "vowel-a" | "vowel-i" | "vowel-u";
export type NoiseColor = "white" | "pink";

const HARMONIC_LIMIT_HZ = 5000;
const FORMANT_HALF_WIDTH_HZ = 100;
const FORMANTS_HZ = {
  "vowel-a": [700, 1220, 2600],
  "vowel-i": [270, 2290, 3010],
  "vowel-u": [300, 870, 2240],
} as const;

export function constant(hz: number): F0Curve {
  return () => hz;
}

/** Sinusoidal vibrato reaching ±depthCents around `hz`, `rateHz` times a second. */
export function vibrato(hz: number, depthCents: number, rateHz: number): F0Curve {
  return (tSec) => hz * 2 ** ((depthCents / 1200) * Math.sin(2 * Math.PI * rateHz * tSec));
}

/**
 * Synthesises `seconds` of audio with a peak of `amp`. Phase is accumulated sample by sample,
 * so a moving `f0` stays continuous; samples where `f0` is 0 are silent.
 * `saw` and the vowels sum the harmonics below 5000 Hz.
 */
export function synth(
  kind: SynthKind,
  f0: F0Curve,
  seconds: number,
  sampleRate: number,
  amp = 0.5,
): Float32Array {
  const out = new Float32Array(Math.round(seconds * sampleRate));
  // Harmonic amplitudes depend on f0, so they are recomputed only when f0 changes.
  const gains: number[] = [];
  let gainsHz = 0;
  let phase = 0;

  for (let n = 0; n < out.length; n++) {
    const hz = f0(n / sampleRate);
    if (hz === 0) continue;

    const sin = Math.sin(phase);
    if (kind === "sine") {
      out[n] = sin;
    } else {
      if (hz !== gainsHz) {
        gainsHz = hz;
        fillHarmonicGains(gains, kind, hz);
      }
      // sin(kφ) by recurrence: one sine and one cosine per sample, however many harmonics.
      const twoCos = 2 * Math.cos(phase);
      let previous = 0;
      let current = sin;
      let sum = 0;
      for (let i = 0; i < gains.length; i++) {
        sum += gains[i]! * current;
        const next = twoCos * current - previous;
        previous = current;
        current = next;
      }
      out[n] = sum;
    }
    phase = (phase + (2 * Math.PI * hz) / sampleRate) % (2 * Math.PI);
  }

  // A sine already peaks at 1; harmonic sums are normalised to their own peak.
  let peak = 1;
  if (kind !== "sine") {
    peak = 0;
    for (const v of out) peak = Math.max(peak, Math.abs(v));
  }
  return scale(out, peak === 0 ? 0 : amp / peak);
}

function fillHarmonicGains(gains: number[], kind: Exclude<SynthKind, "sine">, hz: number): void {
  let count = 0;
  for (let k = 1; k * hz < HARMONIC_LIMIT_HZ; k++) {
    let gain = 1 / k;
    if (kind !== "saw") {
      let resonance = 0;
      for (const formant of FORMANTS_HZ[kind]) {
        resonance += 1 / (1 + ((k * hz - formant) / FORMANT_HALF_WIDTH_HZ) ** 2);
      }
      gain *= resonance;
    }
    gains[count++] = gain;
  }
  gains.length = count;
}

export function silence(seconds: number, sampleRate: number): Float32Array {
  return new Float32Array(Math.round(seconds * sampleRate));
}

export function concat(...parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Returns `x` plus noise at `snrDb` below the RMS of the whole of `x`, pauses included. */
export function addNoise(
  x: Float32Array,
  snrDb: number,
  color: NoiseColor,
  seed: number,
): Float32Array {
  const out = noise(x.length, rms(x) / 10 ** (snrDb / 20), color, seed);
  for (let n = 0; n < out.length; n++) out[n] = out[n]! + x[n]!;
  return out;
}

/** Noise with an RMS of `levelDb` dBFS. */
export function noiseOnly(
  seconds: number,
  sampleRate: number,
  levelDb: number,
  color: NoiseColor,
  seed: number,
): Float32Array {
  return noise(Math.round(seconds * sampleRate), 10 ** (levelDb / 20), color, seed);
}

export function rms(x: Float32Array): number {
  let sum = 0;
  for (let n = 0; n < x.length; n++) sum += x[n]! * x[n]!;
  return x.length === 0 ? 0 : Math.sqrt(sum / x.length);
}

function scale(x: Float32Array, factor: number): Float32Array {
  for (let n = 0; n < x.length; n++) x[n] = x[n]! * factor;
  return x;
}

function noise(length: number, targetRms: number, color: NoiseColor, seed: number): Float32Array {
  const gaussian = gaussianSource(mulberry32(seed));
  const out = new Float32Array(length);
  for (let n = 0; n < length; n++) out[n] = gaussian();
  if (color === "pink") pinken(out);
  const actual = rms(out);
  return scale(out, actual === 0 ? 0 : targetRms / actual);
}

/** Seeded uniform PRNG on [0, 1). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Box–Muller: turns pairs of uniforms into pairs of standard normals. */
function gaussianSource(uniform: () => number): () => number {
  let spare: number | undefined;
  return () => {
    if (spare !== undefined) {
      const value = spare;
      spare = undefined;
      return value;
    }
    const radius = Math.sqrt(-2 * Math.log(1 - uniform()));
    const angle = 2 * Math.PI * uniform();
    spare = radius * Math.sin(angle);
    return radius * Math.cos(angle);
  };
}

/** Paul Kellet's filter: shapes white noise to about -3 dB per octave, in place. */
function pinken(x: Float32Array): void {
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let n = 0; n < x.length; n++) {
    const white = x[n]!;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    x[n] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
    b6 = white * 0.115926;
  }
}
