/**
 * Measures pipeline latency (spec §10.2, §11.1): tone onset → first voiced EngineFrame received
 * on the main thread, through the real worklet and engine. An oscillator stands in for the mic,
 * so mic hardware and browser input buffering are not included.
 */
import type { AudioEngine } from "./engine";

export type LatencyReport = {
  trials: number;
  pipelineMs: { p50: number; p95: number; max: number };
  /** Each trial's pipeline time, in trial order (evidence for ADR-0002). */
  pipelineTrialsMs: number[];
  /** Frame receipt → next animation frame. */
  renderMs: { p50: number; p95: number };
  /** Context for reading the numbers. */
  sampleRate: number;
  baseLatencyMs: number;
};

const DEFAULT_TRIALS = 20;
const DEFAULT_TONE_HZ = 220;
const TONE_GAIN = 0.3;
/** How far ahead of `currentTime` each onset is scheduled. */
const ONSET_DELAY_S = 0.3;
/** Silence between trials, so the analysis window and median filter forget the tone. */
const GAP_MS = 300;
const TRIAL_TIMEOUT_MS = 2000;

/** Nearest-rank percentile of an ascending, non-empty list: the value at rank ceil(p·n). */
export function nearestRank(sorted: readonly number[], p: number): number {
  return sorted[Math.max(1, Math.ceil(p * sorted.length)) - 1]!;
}

type Trial = { pipelineMs: number; renderMs: number };

/** One onset: opens the gain at a scheduled time and waits for the engine to report the tone. */
function runTrial(
  engine: AudioEngine,
  ctx: AudioContext,
  gain: AudioParam,
  label: string,
): Promise<Trial> {
  return new Promise((resolve, reject) => {
    const t0 = ctx.currentTime + ONSET_DELAY_S;
    let received = false;
    const timeout = setTimeout(() => {
      off();
      reject(new Error(`Latency ${label}: no voiced frame within ${TRIAL_TIMEOUT_MS} ms`));
    }, TRIAL_TIMEOUT_MS);
    const off = engine.onFrame((f) => {
      if (received || !f.voiced || f.emittedAt < t0) return;
      received = true;
      const pipelineMs = (ctx.currentTime - t0) * 1000;
      const receivedAt = performance.now();
      off();
      requestAnimationFrame(() => {
        clearTimeout(timeout);
        resolve({ pipelineMs, renderMs: performance.now() - receivedAt });
      });
    });
    gain.setValueAtTime(TONE_GAIN, t0);
  });
}

/**
 * Starts the engine on its own tone, runs the trials and stops it again.
 * Rejects if the engine is in use, or if any trial times out (no trial is ever dropped).
 */
export async function measurePipelineLatency(
  engine: AudioEngine,
  opts: { trials?: number; toneHz?: number } = {},
): Promise<LatencyReport> {
  const { trials = DEFAULT_TRIALS, toneHz = DEFAULT_TONE_HZ } = opts;
  if (!(trials >= 1)) throw new Error("Latency probe: needs at least 1 trial");
  // Don't take over (or later stop) a session someone else is using.
  if (engine.running) throw new Error("Latency probe: the engine is already running");

  let source: { oscillator: OscillatorNode; gain: AudioParam } | undefined;
  await engine.startWithSource((ctx) => {
    const oscillator = ctx.createOscillator();
    oscillator.type = "sawtooth";
    oscillator.frequency.value = toneHz;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    oscillator.connect(gain);
    oscillator.start();
    source = { oscillator, gain: gain.gain };
    return gain;
  });
  // startWithSource joins a start already in flight without calling our factory.
  if (!source) throw new Error("Latency probe: the engine is already starting");

  const { oscillator, gain } = source;
  try {
    const ctx = engine.context;
    if (!ctx) throw new Error("Latency probe: the engine was stopped");

    const results: Trial[] = [];
    for (let i = 0; i < trials; i++) {
      results.push(await runTrial(engine, ctx, gain, `trial ${i + 1} of ${trials}`));
      gain.setValueAtTime(0, ctx.currentTime);
      await new Promise((r) => setTimeout(r, GAP_MS));
    }

    const pipeline = results.map((r) => r.pipelineMs).sort((a, b) => a - b);
    const render = results.map((r) => r.renderMs).sort((a, b) => a - b);
    return {
      trials: results.length,
      pipelineMs: {
        p50: nearestRank(pipeline, 0.5),
        p95: nearestRank(pipeline, 0.95),
        max: pipeline[pipeline.length - 1]!,
      },
      pipelineTrialsMs: results.map((r) => r.pipelineMs),
      renderMs: { p50: nearestRank(render, 0.5), p95: nearestRank(render, 0.95) },
      sampleRate: ctx.sampleRate,
      baseLatencyMs: ctx.baseLatency * 1000,
    };
  } finally {
    oscillator.stop();
    await engine.stop();
  }
}
