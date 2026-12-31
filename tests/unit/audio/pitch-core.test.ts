import { describe, expect, test } from "vitest";
import {
  analysisSizes,
  BASE_HOP,
  PitchAnalyzer,
  type PitchFrame,
  scaleFactor,
} from "../../../src/audio/pitch-core";
import { addNoise, concat, constant, noiseOnly, silence, synth } from "../../support/signals";

const BLOCK = 128;

/** Feeds `signal` in 128-sample blocks starting at `startTime`; returns copies of every frame. */
function run(
  analyzer: PitchAnalyzer,
  signal: Float32Array,
  sampleRate: number,
  startTime = 0,
  onBlock?: (frames: PitchFrame[]) => void,
): PitchFrame[] {
  const frames: PitchFrame[] = [];
  for (let offset = 0; offset + BLOCK <= signal.length; offset += BLOCK) {
    analyzer.process(
      signal.subarray(offset, offset + BLOCK),
      startTime + offset / sampleRate,
      (f) => frames.push({ ...f }),
    );
    onBlock?.(frames);
  }
  return frames;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function cents(hz: number, ref: number): number {
  return 1200 * Math.log2(hz / ref);
}

function medianHzAfter(frames: PitchFrame[], afterSec: number): number {
  return median(frames.filter((f) => f.t >= afterSec && f.hz !== null).map((f) => f.hz as number));
}

describe("PitchAnalyzer", () => {
  test("detects A3 at 48 kHz", () => {
    const sr = 48000;
    const frames = run(
      new PitchAnalyzer({ sampleRate: sr }),
      synth("saw", constant(220), 1, sr),
      sr,
    );
    expect(Math.abs(cents(medianHzAfter(frames, 0.05), 220))).toBeLessThanOrEqual(5);
  });

  test("detects A3 at 44.1 kHz", () => {
    const sr = 44100;
    const frames = run(
      new PitchAnalyzer({ sampleRate: sr }),
      synth("saw", constant(220), 1, sr),
      sr,
    );
    expect(Math.abs(cents(medianHzAfter(frames, 0.05), 220))).toBeLessThanOrEqual(5);
  });

  test("emits one frame per 128-sample render quantum at k = 1 (ADR-0002 D7)", () => {
    expect(BASE_HOP).toBe(128);
    expect(analysisSizes(48000).hop).toBe(128);
    expect(analysisSizes(44100).hop).toBe(128);
  });

  test("frame timing", () => {
    const sr = 48000;
    const start = 2.5;
    const frames = run(
      new PitchAnalyzer({ sampleRate: sr }),
      synth("saw", constant(220), 0.5, sr),
      sr,
      start,
    );
    expect(frames.length).toBeGreaterThan(10);
    expect(frames[0]!.emittedAt).toBeCloseTo(start + 1024 / sr, 9);
    expect(frames[0]!.t).toBeCloseTo(frames[0]!.emittedAt - 512 / sr, 9);
    for (let i = 1; i < frames.length; i++) {
      expect(
        Math.abs(frames[i]!.emittedAt - frames[i - 1]!.emittedAt - BASE_HOP / sr),
      ).toBeLessThan(1e-9);
    }
  });

  test("silence yields null hz", () => {
    const sr = 48000;
    const frames = run(new PitchAnalyzer({ sampleRate: sr }), silence(0.5, sr), sr);
    expect(frames.length).toBeGreaterThan(0);
    for (const f of frames) {
      expect(f.hz).toBeNull();
      expect(f.rms).toBe(-120);
    }
  });

  test("rms is dBFS over the analysed window", () => {
    const sr = 48000;
    // 234.375 Hz is exactly 5 periods per 1024 samples at 48 kHz, so the window RMS of a
    // 0.5-peak sine is exactly 0.5/√2 → 20·log10(0.3536) ≈ −9.03 dBFS.
    const frames = run(
      new PitchAnalyzer({ sampleRate: sr }),
      synth("sine", constant(234.375), 0.5, sr),
      sr,
    );
    const last = frames[frames.length - 1]!;
    expect(last.rms).toBeCloseTo(20 * Math.log10(0.5 / Math.SQRT2), 3);
    expect(last.clarity).toBeGreaterThan(0.9);
    expect(last.clarity).toBeLessThanOrEqual(1);
  });

  test("switches to low mode below 110 Hz", () => {
    const sr = 48000;
    const analyzer = new PitchAnalyzer({ sampleRate: sr });
    expect(analyzer.mode).toBe("normal");
    const low = run(analyzer, synth("saw", constant(82.41), 1, sr), sr);
    expect(analyzer.mode).toBe("low");
    expect(Math.abs(cents(medianHzAfter(low, 0.05), 82.41))).toBeLessThanOrEqual(10);
    // In low mode the window is 1536 (ADR-0002 D5), so t sits 768 samples before emittedAt.
    const last = low[low.length - 1]!;
    expect(last.t).toBeCloseTo(last.emittedAt - 768 / sr, 9);

    run(analyzer, synth("saw", constant(220), 1, sr), sr, 1);
    expect(analyzer.mode).toBe("normal");
  });

  test("null pitch keeps low mode (no exit on silence)", () => {
    const sr = 48000;
    const analyzer = new PitchAnalyzer({ sampleRate: sr });
    const signal = concat(synth("saw", constant(82.41), 0.5, sr), silence(0.3, sr));
    const frames = run(analyzer, signal, sr);
    // Frames whose whole 1536-sample low-mode window lies in the silence.
    const silent = frames.filter((f) => f.t - 768 / sr >= 0.5);
    expect(silent.length).toBeGreaterThan(10);
    expect(silent.every((f) => f.hz === null)).toBe(true);
    expect(analyzer.mode).toBe("low");
  });

  test("low-clarity noise near 100 Hz doesn't enter low mode", () => {
    const sr = 48000;
    const analyzer = new PitchAnalyzer({ sampleRate: sr });
    // A 100 Hz saw buried in pink noise at 0 dB SNR: pitchy-style MPM still reports ~100 Hz,
    // but with clarity below the 0.90 voicing gate.
    const signal = addNoise(synth("saw", constant(100), 1, sr), 0, "pink", 7);
    let run = 0;
    let longestRun = 0;
    const modes: string[] = [];
    for (let offset = 0; offset + BLOCK <= signal.length; offset += BLOCK) {
      analyzer.process(signal.subarray(offset, offset + BLOCK), offset / sr, (f) => {
        const lowJunk = f.hz !== null && f.hz >= 60 && f.hz < 110 && f.clarity < 0.9;
        // Only count once the ring could hold a 1536 window (when entry becomes possible).
        run = lowJunk && f.emittedAt >= 1536 / sr ? run + 1 : 0;
        longestRun = Math.max(longestRun, run);
        modes.push(analyzer.mode);
      });
    }
    // Precondition: without the clarity gate, this run would have entered low mode.
    expect(longestRun).toBeGreaterThanOrEqual(3);
    expect(modes.every((m) => m === "normal")).toBe(true);
  });

  test("low-clarity junk above 130 Hz doesn't exit low mode", () => {
    const sr = 48000;
    const analyzer = new PitchAnalyzer({ sampleRate: sr });
    run(analyzer, synth("saw", constant(82.41), 0.5, sr), sr);
    expect(analyzer.mode).toBe("low");
    const noise = noiseOnly(1, sr, -30, "pink", 3);
    let highJunk = 0;
    const modes: string[] = [];
    for (let offset = 0; offset + BLOCK <= noise.length; offset += BLOCK) {
      analyzer.process(noise.subarray(offset, offset + BLOCK), 0.5 + offset / sr, (f) => {
        if (f.hz !== null && f.hz > 130 && f.hz <= 1100 && f.clarity < 0.9) highJunk++;
        modes.push(analyzer.mode);
      });
    }
    // Precondition: without the clarity gate, these frames would have exited low mode.
    expect(highJunk).toBeGreaterThan(0);
    expect(modes.every((m) => m === "low")).toBe(true);
  });

  test("frame objects are reused (one voiced, one unvoiced)", () => {
    const sr = 48000;
    const analyzer = new PitchAnalyzer({ sampleRate: sr });
    const seen = new Set<object>();
    const signal = concat(synth("saw", constant(220), 0.3, sr), silence(0.3, sr));
    for (let offset = 0; offset + BLOCK <= signal.length; offset += BLOCK) {
      analyzer.process(signal.subarray(offset, offset + BLOCK), offset / sr, (f) => seen.add(f));
    }
    expect(seen.size).toBe(2);
  });

  test("does not allocate per block", () => {
    const sr = 48000;
    const analyzer = new PitchAnalyzer({ sampleRate: sr });
    const signal = synth("saw", constant(220), (1000 * BLOCK) / sr, sr);
    const blocks: Float32Array[] = [];
    for (let i = 0; i < 1000; i++) blocks.push(signal.subarray(i * BLOCK, (i + 1) * BLOCK));
    let frames = 0;
    const onFrame = (): void => {
      frames++;
    };

    const original = globalThis.Float32Array;
    let constructs = 0;
    globalThis.Float32Array = new Proxy(original, {
      construct(target, args, newTarget) {
        constructs++;
        return Reflect.construct(target, args, newTarget) as object;
      },
    });
    try {
      for (let i = 0; i < 1000; i++) analyzer.process(blocks[i]!, (i * BLOCK) / sr, onFrame);
    } finally {
      globalThis.Float32Array = original;
    }
    expect(frames).toBeGreaterThan(400);
    expect(constructs).toBe(0);
  });

  // ADR-0002 D9: sizes scale by k so the analysis keeps its timing in milliseconds.
  describe("sample-rate scaling (ADR-0002 D9)", () => {
    test.each([
      [44100, 1],
      [48000, 1],
      [64000, 2],
      [88200, 2],
      [96000, 2],
      [176400, 4],
      [192000, 4],
    ])("scaleFactor(%i) = %i", (sr, k) => {
      expect(scaleFactor(sr)).toBe(k);
      expect(analysisSizes(sr)).toEqual({
        k,
        hop: 128 * k,
        normalWindow: 1024 * k,
        lowWindow: 1536 * k,
        ring: 2048 * k,
      });
    });

    test.each([88200, 96000])("frame timing uses the scaled sizes at %i Hz", (sr) => {
      const start = 1.25;
      const frames = run(
        new PitchAnalyzer({ sampleRate: sr }),
        synth("saw", constant(220), 0.5, sr),
        sr,
        start,
      );
      expect(frames.length).toBeGreaterThan(10);
      expect(frames[0]!.emittedAt).toBeCloseTo(start + 2048 / sr, 9);
      expect(frames[0]!.t).toBeCloseTo(frames[0]!.emittedAt - 1024 / sr, 9);
      for (let i = 1; i < frames.length; i++) {
        expect(Math.abs(frames[i]!.emittedAt - frames[i - 1]!.emittedAt - 256 / sr)).toBeLessThan(
          1e-9,
        );
      }
    });

    describe.each([88200, 96000])("at %i Hz", (sr) => {
      test.each([40, 41, 42, 43, 44, 45, 46, 47])("MIDI %i is detected", (midi) => {
        const hz = 440 * 2 ** ((midi - 69) / 12);
        const analyzer = new PitchAnalyzer({ sampleRate: sr });
        const frames = run(analyzer, synth("saw", constant(hz), 1, sr), sr);
        expect(Math.abs(cents(medianHzAfter(frames, 0.05), hz))).toBeLessThanOrEqual(10);
        // Below 110 Hz low mode engages; its window is 1536·k = 3072 samples, so t sits 1536
        // samples before emittedAt. (MIDI 45 is 110 Hz itself, on the threshold: not asserted.)
        if (midi <= 44) {
          expect(analyzer.mode).toBe("low");
          const last = frames[frames.length - 1]!;
          expect(last.t).toBeCloseTo(last.emittedAt - 1536 / sr, 9);
        }
        if (midi >= 46) expect(analyzer.mode).toBe("normal");
      });
    });

    test("does not allocate per block at 96 kHz", () => {
      const sr = 96000;
      const analyzer = new PitchAnalyzer({ sampleRate: sr });
      const signal = synth("saw", constant(98), (1000 * BLOCK) / sr, sr);
      const blocks: Float32Array[] = [];
      for (let i = 0; i < 1000; i++) blocks.push(signal.subarray(i * BLOCK, (i + 1) * BLOCK));
      let frames = 0;
      const onFrame = (): void => {
        frames++;
      };
      const original = globalThis.Float32Array;
      let constructs = 0;
      globalThis.Float32Array = new Proxy(original, {
        construct(target, args, newTarget) {
          constructs++;
          return Reflect.construct(target, args, newTarget) as object;
        },
      });
      try {
        for (let i = 0; i < 1000; i++) analyzer.process(blocks[i]!, (i * BLOCK) / sr, onFrame);
      } finally {
        globalThis.Float32Array = original;
      }
      expect(frames).toBeGreaterThan(400);
      expect(analyzer.mode).toBe("low");
      expect(constructs).toBe(0);
    });
  });
});
