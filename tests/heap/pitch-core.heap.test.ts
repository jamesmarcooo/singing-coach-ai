/**
 * Proves the analysis hot path doesn't allocate, by heap growth rather than by counting
 * constructor calls (which can't see plain arrays, closures or tuples).
 * Method: warm up so the JIT has optimised the path, gc(), read heapUsed, run 5,000 analyses
 * with NO gc() in between, read heapUsed again. The negative control runs the same measurement
 * on pitchy's own `findPitch`, which allocates small arrays per call, to prove the method can
 * see that kind of allocation.
 */
import { PitchDetector } from "pitchy";
import { describe, expect, test } from "vitest";
import { analysisSizes, BASE_HOP, PitchAnalyzer } from "../../src/audio/pitch-core";
import { constant, synth } from "../support/signals";

const SR = 48000;
const ANALYSES = 5000;
const WARMUP = 5000;
const THRESHOLD_BYTES = 64 * 1024;
/**
 * Each test runs WARMUP + 2 × ANALYSES = 15,000 analyses. At 96 kHz in low mode that's a
 * 3072-sample window whose FFT pitchy pads to 8192, ~4.5× the 48 kHz work (~320 µs vs ~70 µs
 * per analysis in a container), so it can overrun Vitest's 5 s default. The time is compute,
 * not allocation. Don't cut ANALYSES to speed it up: fewer calls would let a small per-call
 * allocation (e.g. a 16-byte boxed double) slip under THRESHOLD_BYTES.
 */
const HEAP_TEST_TIMEOUT_MS = 30_000;

function collect(): () => void {
  const gc = globalThis.gc;
  if (gc === undefined) throw new Error("run with node --expose-gc (vitest 'heap' project)");
  return gc;
}

/** Runs `step(i)` `count` times after a warm-up; returns the heapUsed growth in bytes. */
function heapGrowth(step: (i: number) => void, count: number): number {
  const gc = collect();
  for (let i = 0; i < WARMUP; i++) step(i);
  // Round 0 is an unmeasured warm-up through the same loop as the measured round. V8 is still
  // tiering up the first time through it, which grows the heap once. That is JIT work, not the
  // steady-state allocation this test guards against (spec §10.5).
  let growth = 0;
  for (let round = 0; round < 2; round++) {
    gc();
    const before = process.memoryUsage().heapUsed;
    for (let i = 0; i < count; i++) step(i);
    growth = process.memoryUsage().heapUsed - before;
  }
  return growth;
}

/** One hop per process() call, so each call produces exactly one frame (after the first window). */
function hopBlocks(signal: Float32Array, hop: number): Float32Array[] {
  const blocks: Float32Array[] = [];
  for (let h = 0; h + hop <= signal.length; h += hop) blocks.push(signal.subarray(h, h + hop));
  return blocks;
}

const HOP = BASE_HOP;
const signal = synth("saw", constant(220), 1, SR);
const blocks = hopBlocks(signal, HOP);
const hops = blocks.length;

describe("audio hot path heap growth", { timeout: HEAP_TEST_TIMEOUT_MS }, () => {
  test("PitchAnalyzer: 5,000 analyses grow the heap by < 64 KB", () => {
    const analyzer = new PitchAnalyzer({ sampleRate: SR });
    // The harness must not allocate either:
    // - its counters live in a typed array (a double in a closure variable is boxed per write);
    // - it passes an integer (Smi) `blockStartTime`. A non-integer double passed to a call that
    //   isn't inlined is boxed by the CALLER (16 bytes per call), whatever the callee does.
    //   That cost is outside process(); see the Task 4 report (fix-up) for the API follow-up.
    const counts = new Int32Array(2); // [frames, voiced frames]
    const onFrame = (f: { hz: number | null }): void => {
      counts[0]!++;
      if (f.hz !== null) counts[1]!++;
    };
    const growth = heapGrowth((i) => {
      analyzer.process(blocks[i % hops]!, 0, onFrame);
    }, ANALYSES);
    // The calls before the first full 1024 window yield no frame.
    expect(counts[0]).toBeGreaterThanOrEqual(WARMUP + ANALYSES - 1024 / HOP);
    expect(counts[1]).toBeGreaterThan(WARMUP + ANALYSES - 100);
    expect(growth).toBeLessThan(THRESHOLD_BYTES);
  });

  // ADR-0002 D9: at 96 kHz every size doubles (k = 2). 98 Hz keeps it in low mode, the larger
  // window. Same threshold as at 48 kHz.
  test("PitchAnalyzer at 96 kHz (k = 2): 5,000 analyses grow the heap by < 64 KB", () => {
    const sr = 96000;
    const sizes = analysisSizes(sr);
    expect(sizes.k).toBe(2);
    const hiBlocks = hopBlocks(synth("saw", constant(98), 1, sr), sizes.hop);
    const hiHops = hiBlocks.length;
    const analyzer = new PitchAnalyzer({ sampleRate: sr });
    const counts = new Int32Array(2); // [frames, voiced frames]
    const onFrame = (f: { hz: number | null }): void => {
      counts[0]!++;
      if (f.hz !== null) counts[1]!++;
    };
    const growth = heapGrowth((i) => {
      analyzer.process(hiBlocks[i % hiHops]!, 0, onFrame);
    }, ANALYSES);
    expect(counts[0]).toBeGreaterThanOrEqual(WARMUP + ANALYSES - sizes.normalWindow / sizes.hop);
    expect(counts[1]).toBeGreaterThan(WARMUP + ANALYSES - 100);
    expect(analyzer.mode).toBe("low");
    expect(growth).toBeLessThan(THRESHOLD_BYTES);
  });

  test("negative control: pitchy's findPitch exceeds the threshold", () => {
    const detector = PitchDetector.forFloat32Array(1024);
    const windows: Float32Array[] = [];
    for (let w = 0; w < 16; w++) windows.push(signal.subarray(w * HOP, w * HOP + 1024));
    const hzSum = new Float64Array(1);
    const growth = heapGrowth((i) => {
      hzSum[0]! += detector.findPitch(windows[i % windows.length]!, SR)[0];
    }, ANALYSES);
    expect(hzSum[0]).toBeGreaterThan(0);
    expect(growth).toBeGreaterThan(THRESHOLD_BYTES);
  });
});
