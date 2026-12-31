/**
 * Shared pitch-analysis core. Runs inside the AudioWorklet (no DOM) and in Node tests.
 * Hot path: `process()` makes no Float32Array (or other buffer) allocations; everything is
 * preallocated in the constructor and one frame object is reused.
 *
 * Note: pitchy's `findPitch` itself still creates a few small short-lived JS arrays per call
 * (key-maximum list and result tuples). See the Task 4 report.
 */
import { PitchDetector } from "pitchy";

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

const HOP = 256;
const NORMAL_WINDOW = 1024;
const LOW_WINDOW = 2048;
const RING_SIZE = LOW_WINDOW;
const RING_MASK = RING_SIZE - 1;
const LOW_ENTER_HZ = 110;
const LOW_ENTER_FRAMES = 3;
const LOW_EXIT_HZ = 130;
const MIN_DB = -120;

export class PitchAnalyzer {
  readonly #sampleRate: number;
  readonly #ring = new Float32Array(RING_SIZE);
  /** Index the next sample is written to. */
  #writeIndex = 0;
  /** Total samples received (saturates at RING_SIZE; only "has the ring filled?" matters). */
  #buffered = 0;
  #sinceFrame = 0;
  readonly #normalWindow = new Float32Array(NORMAL_WINDOW);
  readonly #lowWindow = new Float32Array(LOW_WINDOW);
  readonly #normalDetector = PitchDetector.forFloat32Array(NORMAL_WINDOW);
  readonly #lowDetector = PitchDetector.forFloat32Array(LOW_WINDOW);
  readonly #frame: PitchFrame = { t: 0, emittedAt: 0, hz: null, clarity: 0, rms: MIN_DB };
  #mode: AnalyzerMode = "normal";
  /** Consecutive frames with a detected pitch below 110 Hz. */
  #lowCount = 0;

  constructor(opts: { sampleRate: number }) {
    this.#sampleRate = opts.sampleRate;
    // pitchy's own volume gate defaults to off (minVolumeAbsolute = 0); gating is PitchEngine's
    // job (Task 5). Its clarityThreshold (0.9) is MPM's peak-picking constant k, not a gate.
  }

  get mode(): AnalyzerMode {
    return this.#mode;
  }

  /**
   * Feed samples; calls onFrame once per completed hop of 256 samples, as soon as a full
   * 1024-sample window is available. `blockStartTime` = time (s) of input[0].
   * The frame object is REUSED: copy it to keep it.
   */
  process(
    input: Float32Array,
    blockStartTime: number,
    onFrame: (f: Readonly<PitchFrame>) => void,
  ): void {
    const ring = this.#ring;
    for (let i = 0; i < input.length; i++) {
      ring[this.#writeIndex] = input[i]!;
      this.#writeIndex = (this.#writeIndex + 1) & RING_MASK;
      if (this.#buffered < RING_SIZE) this.#buffered++;
      this.#sinceFrame++;
      // The first frame waits for a full normal window; 1024 is a multiple of the hop.
      if (this.#sinceFrame >= HOP && this.#buffered >= NORMAL_WINDOW) {
        this.#sinceFrame = 0;
        this.#analyse(blockStartTime + (i + 1) / this.#sampleRate);
        onFrame(this.#frame);
      }
    }
  }

  #analyse(emittedAt: number): void {
    const low = this.#mode === "low";
    const window = low ? this.#lowWindow : this.#normalWindow;
    const size = window.length;
    const ring = this.#ring;

    // Copy the last `size` samples, oldest first, and accumulate energy on the way.
    let start = (this.#writeIndex - size) & RING_MASK;
    let sumSq = 0;
    for (let n = 0; n < size; n++) {
      const v = ring[start]!;
      window[n] = v;
      sumSq += v * v;
      start = (start + 1) & RING_MASK;
    }

    const detector = low ? this.#lowDetector : this.#normalDetector;
    const result = detector.findPitch(window, this.#sampleRate);
    const rawHz = result[0];
    const rawClarity = result[1];
    const hz = rawHz > 0 && Number.isFinite(rawHz) ? rawHz : null;

    const meanSq = sumSq / size;
    const db = meanSq > 0 ? 10 * Math.log10(meanSq) : MIN_DB;

    const frame = this.#frame;
    frame.emittedAt = emittedAt;
    frame.t = emittedAt - size / 2 / this.#sampleRate;
    frame.hz = hz;
    frame.clarity = hz === null || !(rawClarity > 0) ? 0 : Math.min(rawClarity, 1);
    frame.rms = db > MIN_DB ? db : MIN_DB;

    this.#updateMode(hz);
  }

  /**
   * Hysteresis (spec §6.1): enter low mode after 3 consecutive frames below 110 Hz (once the
   * ring holds a full 2048 window); leave it on the first frame above 130 Hz.
   * A null pitch resets the entry count and, in low mode, does not exit: silence between low
   * notes keeps the long window.
   */
  #updateMode(hz: number | null): void {
    if (this.#mode === "normal") {
      if (hz !== null && hz < LOW_ENTER_HZ) {
        this.#lowCount++;
        if (this.#lowCount >= LOW_ENTER_FRAMES && this.#buffered >= LOW_WINDOW) {
          this.#mode = "low";
          this.#lowCount = 0;
        }
      } else {
        this.#lowCount = 0;
      }
    } else if (hz !== null && hz > LOW_EXIT_HZ) {
      this.#mode = "normal";
      this.#lowCount = 0;
    }
  }
}
