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
import { PitchAnalyzer } from "../../src/audio/pitch-core";
import { constant, synth } from "../support/signals";

const SR = 48000;
const HOP = 256;
const ANALYSES = 5000;
const WARMUP = 5000;
const THRESHOLD_BYTES = 64 * 1024;

function collect(): () => void {
  const gc = globalThis.gc;
  if (gc === undefined) throw new Error("run with node --expose-gc (vitest 'heap' project)");
  return gc;
}

/** Runs `step(i)` `count` times after a warm-up; returns the heapUsed growth in bytes. */
function heapGrowth(step: (i: number) => void, count: number): number {
  const gc = collect();
  for (let i = 0; i < WARMUP; i++) step(i);
  gc();
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < count; i++) step(i);
  const after = process.memoryUsage().heapUsed;
  return after - before;
}

// One hop per process() call, so each call produces exactly one frame (after the first 1024).
const signal = synth("saw", constant(220), 1, SR);
const hops = Math.floor(signal.length / HOP);
const blocks: Float32Array[] = [];
for (let h = 0; h < hops; h++) blocks.push(signal.subarray(h * HOP, (h + 1) * HOP));

describe("audio hot path heap growth", () => {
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
    expect(counts[0]).toBeGreaterThanOrEqual(WARMUP + ANALYSES - 4);
    expect(counts[1]).toBeGreaterThan(WARMUP + ANALYSES - 100);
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
