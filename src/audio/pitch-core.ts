/**
 * Shared pitch-analysis core. Runs inside the AudioWorklet (no DOM) and in Node tests.
 * Hot path: `process()` allocates nothing (spec §10.5). Every buffer is preallocated in the
 * constructor, two frame objects (voiced, unvoiced) are reused, and the MPM peak picking below
 * avoids closures, spread, destructuring, array literals and tuple returns.
 *
 * The McLeod Pitch Method steps (NSDF normalisation, key-maximum picking, parabolic refinement)
 * are closely adapted from pitchy 4.1.0 (https://github.com/ianprime0509/pitchy), which is used
 * here for its allocation-free `Autocorrelator`. pitchy's licence:
 *
 * Copyright 2018-2021 Ian Johnson
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
 * of the Software, and to permit persons to whom the Software is furnished to do
 * so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import { Autocorrelator } from "pitchy";

export type PitchFrame = {
  /** Seconds: centre of the analysis window = emittedAt − (windowSize/2)/sampleRate. */
  t: number;
  /** Seconds: time of the sample after the last one analysed. */
  emittedAt: number;
  /** Null when pitchy finds no pitch. */
  hz: number | null;
  /** 0..1 */
  clarity: number;
  /** dBFS over the analysed window, clamped to >= −120. */
  rms: number;
};

export type AnalyzerMode = "normal" | "low";

/** Samples between frames at k = 1: one render quantum (ADR-0002 D7; spec §6.1 said 256). */
export const BASE_HOP = 128;
const BASE_NORMAL_WINDOW = 1024;
/** ADR-0002 D5: about 2 periods at the engine's 60 Hz floor (spec §6.1 said 2048). */
const BASE_LOW_WINDOW = 1536;
/** Power of two for the index mask; holds the longest window. */
const BASE_RING = 2048;
/** The rate the base sizes are tuned for (k = 1 at 44.1 and 48 kHz). */
const BASE_RATE = 48000;

/**
 * ADR-0002 D9: k = the smallest power of two ≥ sampleRate / 48000 (1 at 44.1/48 kHz, 2 at
 * 64–96 kHz, 4 at 176.4/192 kHz). A power of two keeps the ring index mask valid.
 */
export function scaleFactor(sampleRate: number): number {
  let k = 1;
  while (k * BASE_RATE < sampleRate) k *= 2;
  return k;
}

export type AnalysisSizes = {
  k: number;
  /** Samples between frames. */
  hop: number;
  normalWindow: number;
  lowWindow: number;
  ring: number;
};

/** Every sample-count size at `sampleRate`: the base sizes × scaleFactor (ADR-0002 D9). */
export function analysisSizes(sampleRate: number): AnalysisSizes {
  const k = scaleFactor(sampleRate);
  return {
    k,
    hop: BASE_HOP * k,
    normalWindow: BASE_NORMAL_WINDOW * k,
    lowWindow: BASE_LOW_WINDOW * k,
    ring: BASE_RING * k,
  };
}

/** Low-mode thresholds stay in Hz at every rate. */
const LOW_ENTER_HZ = 110;
const LOW_ENTER_FRAMES = 3;
const LOW_EXIT_HZ = 130;
const MIN_DB = -120;
/** MPM's k: pick the first key maximum at least this fraction of the highest one. */
const MPM_K = 0.9;
/** Frames count towards mode switching only if voiced-looking (spec §6.1 gates). */
const MODE_MIN_CLARITY = 0.9;
const MODE_MIN_HZ = 60;
const MODE_MAX_HZ = 1100;

/**
 * Allocation-free McLeod Pitch Method for one fixed window size.
 * `find()` writes its result into `hz` / `clarity` (hz 0 = no pitch found).
 */
class Mpm {
  hz = 0;
  clarity = 0;
  readonly #autocorrelator: Autocorrelator<Float32Array>;
  readonly #nsdf: Float32Array;
  readonly #keyMaxima: Int32Array;
  #keyCount = 0;

  constructor(size: number) {
    this.#autocorrelator = Autocorrelator.forFloat32Array(size);
    this.#nsdf = new Float32Array(size);
    // At most one key maximum per pair of zero crossings, so size/2 + 1 always suffices.
    this.#keyMaxima = new Int32Array((size >> 1) + 1);
  }

  find(input: Float32Array, sampleRate: number): void {
    this.hz = 0;
    this.clarity = 0;
    this.#computeNsdf(input);
    this.#findKeyMaxima();
    const count = this.#keyCount;
    if (count === 0) return;

    const nsdf = this.#nsdf;
    const keys = this.#keyMaxima;
    let nMax = -Infinity;
    for (let k = 0; k < count; k++) {
      const v = nsdf[keys[k]!]!;
      if (v > nMax) nMax = v;
    }
    // The first key maximum >= k·nMax always exists (the one that gave nMax).
    const cutoff = MPM_K * nMax;
    let index = keys[count - 1]!;
    for (let k = 0; k < count; k++) {
      if (nsdf[keys[k]!]! >= cutoff) {
        index = keys[k]!;
        break;
      }
    }

    // Parabola through (index−1, y0), (index, y1), (index+1, y2); its vertex refines the peak.
    // Key maxima lie in 1..size−2, so both neighbours exist.
    const y0 = nsdf[index - 1]!;
    const y1 = nsdf[index]!;
    const y2 = nsdf[index + 1]!;
    const a = y0 / 2 - y1 + y2 / 2;
    const b = (y2 - y0) / 2;
    // Same vertex as pitchy's form, written relative to `index` for precision.
    const offset = a === 0 ? 0 : -b / (2 * a);
    const peak = y1 + (b / 2) * offset;
    const refined = index + offset;
    if (!(refined > 0)) return;
    this.hz = sampleRate / refined;
    this.clarity = peak < 1 ? peak : 1;
  }

  /** NSDF n'(τ) = 2r'(τ) / m'(τ) (MPM paper eq. 9), into the preallocated buffer. */
  #computeNsdf(input: Float32Array): void {
    const nsdf = this.#nsdf;
    this.#autocorrelator.autocorrelate(input, nsdf);
    const size = nsdf.length;
    let m = 2 * nsdf[0]!;
    let i = 0;
    // m' never increases; stop once it reaches 0 (or goes slightly negative from rounding).
    for (; i < size && m > 0; i++) {
      nsdf[i] = (2 * nsdf[i]!) / m;
      const head = input[i]!;
      const tail = input[size - i - 1]!;
      m -= head * head + tail * tail;
    }
    for (; i < size; i++) nsdf[i] = 0;
  }

  /** Key maxima: the highest point between each positive and the next negative zero crossing. */
  #findKeyMaxima(): void {
    const nsdf = this.#nsdf;
    const keys = this.#keyMaxima;
    let count = 0;
    let looking = false;
    let max = -Infinity;
    let maxIndex = -1;
    for (let i = 1; i < nsdf.length - 1; i++) {
      const prev = nsdf[i - 1]!;
      const cur = nsdf[i]!;
      if (prev <= 0 && cur > 0) {
        looking = true;
        maxIndex = i;
        max = cur;
      } else if (prev > 0 && cur <= 0) {
        looking = false;
        if (maxIndex !== -1) keys[count++] = maxIndex;
      } else if (looking && cur > max) {
        max = cur;
        maxIndex = i;
      }
    }
    this.#keyCount = count;
  }
}

/*
 * Two reused frame objects instead of one. A field that holds both numbers and null makes V8
 * box every double stored into it (a fresh 16-byte HeapNumber per voiced frame). Separate
 * classes get separate hidden classes, so `VoicedFrame.hz` stays an unboxed double field.
 * Initial values are non-integers so every numeric field starts with a double representation.
 */
class VoicedFrame implements PitchFrame {
  t = 0.5;
  emittedAt = 0.5;
  hz = 0.5;
  clarity = 0.5;
  rms = 0.5;
}

class UnvoicedFrame implements PitchFrame {
  t = 0.5;
  emittedAt = 0.5;
  readonly hz = null;
  readonly clarity = 0;
  rms = 0.5;
}

export class PitchAnalyzer {
  readonly #sampleRate: number;
  readonly #hop: number;
  readonly #ringSize: number;
  readonly #ringMask: number;
  readonly #ring: Float32Array;
  /** Index the next sample is written to. */
  #writeIndex = 0;
  /** Total samples received (saturates at the ring size; only "has the ring filled?" matters). */
  #buffered = 0;
  #sinceFrame = 0;
  readonly #normalWindow: Float32Array;
  readonly #lowWindow: Float32Array;
  readonly #normalMpm: Mpm;
  readonly #lowMpm: Mpm;
  readonly #voiced = new VoicedFrame();
  readonly #unvoiced = new UnvoicedFrame();
  /** emittedAt of the frame being analysed (a typed slot, so the double is never boxed). */
  readonly #emittedAt = new Float64Array(1);
  #mode: AnalyzerMode = "normal";
  /** Consecutive qualifying frames below 110 Hz (see #updateMode). */
  #lowCount = 0;

  constructor(opts: { sampleRate: number }) {
    this.#sampleRate = opts.sampleRate;
    // ADR-0002 D9: every size scales with the rate; all buffers are allocated here, once.
    const sizes = analysisSizes(opts.sampleRate);
    this.#hop = sizes.hop;
    this.#ringSize = sizes.ring;
    this.#ringMask = sizes.ring - 1;
    this.#ring = new Float32Array(sizes.ring);
    this.#normalWindow = new Float32Array(sizes.normalWindow);
    this.#lowWindow = new Float32Array(sizes.lowWindow);
    this.#normalMpm = new Mpm(sizes.normalWindow);
    this.#lowMpm = new Mpm(sizes.lowWindow);
    // No volume gate here: voicing gates are PitchEngine's job (Task 5).
  }

  get mode(): AnalyzerMode {
    return this.#mode;
  }

  /**
   * Feed samples; calls onFrame once per completed hop (128·k samples), as soon as a full
   * normal window (1024·k samples) is available; k = scaleFactor(sampleRate). `blockStartTime` = time (s) of input[0].
   * Frame objects are REUSED (one for voiced, one for unvoiced results): copy to keep one.
   */
  process(
    input: Float32Array,
    blockStartTime: number,
    onFrame: (f: Readonly<PitchFrame>) => void,
  ): void {
    const ring = this.#ring;
    const mask = this.#ringMask;
    const ringSize = this.#ringSize;
    const hop = this.#hop;
    const normalWindow = this.#normalWindow.length;
    for (let i = 0; i < input.length; i++) {
      ring[this.#writeIndex] = input[i]!;
      this.#writeIndex = (this.#writeIndex + 1) & mask;
      if (this.#buffered < ringSize) this.#buffered++;
      this.#sinceFrame++;
      // The first frame waits for a full normal window, which is a multiple of the hop.
      if (this.#sinceFrame >= hop && this.#buffered >= normalWindow) {
        this.#sinceFrame = 0;
        this.#emittedAt[0] = blockStartTime + (i + 1) / this.#sampleRate;
        if (this.#analyse()) onFrame(this.#voiced);
        else onFrame(this.#unvoiced);
      }
    }
  }

  /** Analyses the current window into the voiced or unvoiced frame; returns true if voiced. */
  #analyse(): boolean {
    const low = this.#mode === "low";
    const window = low ? this.#lowWindow : this.#normalWindow;
    const size = window.length;
    const ring = this.#ring;
    const mask = this.#ringMask;

    // Copy the last `size` samples, oldest first, and accumulate energy on the way.
    let start = (this.#writeIndex - size) & mask;
    let sumSq = 0;
    for (let n = 0; n < size; n++) {
      const v = ring[start]!;
      window[n] = v;
      sumSq += v * v;
      start = (start + 1) & mask;
    }

    const mpm = low ? this.#lowMpm : this.#normalMpm;
    mpm.find(window, this.#sampleRate);
    const hz = mpm.hz;
    const voiced = hz > 0 && hz < Infinity;

    const meanSq = sumSq / size;
    const db = meanSq > 0 ? 10 * Math.log10(meanSq) : MIN_DB;
    const rms = db > MIN_DB ? db : MIN_DB;
    const emittedAt = this.#emittedAt[0]!;
    const t = emittedAt - size / 2 / this.#sampleRate;

    if (voiced) {
      const frame = this.#voiced;
      const clarity = mpm.clarity;
      frame.emittedAt = emittedAt;
      frame.t = t;
      frame.hz = hz;
      frame.clarity = clarity > 0 ? clarity : 0;
      frame.rms = rms;
    } else {
      const frame = this.#unvoiced;
      frame.emittedAt = emittedAt;
      frame.t = t;
      frame.rms = rms;
    }
    this.#updateMode(voiced);
    return voiced;
  }

  /**
   * Hysteresis (spec §6.1): enter low mode after 3 consecutive qualifying frames below 110 Hz
   * (once the ring holds a full low window, 1536·k); leave it on the first qualifying frame above
   * 130 Hz. A frame qualifies only if clarity ≥ 0.90 and 60 ≤ hz ≤ 1100. Non-qualifying frames
   * (null pitch, noise, the junk at a note's edge) reset the entry count and never exit low mode.
   */
  #updateMode(voiced: boolean): void {
    const hz = this.#voiced.hz;
    const qualifies =
      voiced && this.#voiced.clarity >= MODE_MIN_CLARITY && hz >= MODE_MIN_HZ && hz <= MODE_MAX_HZ;
    if (this.#mode === "normal") {
      if (qualifies && hz < LOW_ENTER_HZ) {
        this.#lowCount++;
        if (this.#lowCount >= LOW_ENTER_FRAMES && this.#buffered >= this.#lowWindow.length) {
          this.#mode = "low";
          this.#lowCount = 0;
        }
      } else {
        this.#lowCount = 0;
      }
    } else if (qualifies && hz > LOW_EXIT_HZ) {
      this.#mode = "normal";
      this.#lowCount = 0;
    }
  }
}
