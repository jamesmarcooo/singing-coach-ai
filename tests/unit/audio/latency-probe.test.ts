import { afterEach, describe, expect, it, vi } from "vitest";
import type { AudioEngine } from "../../../src/audio/engine";
import type { EngineFrame } from "../../../src/domain/pitch/engine";
import { measurePipelineLatency, nearestRank } from "../../../src/audio/latency-probe";

/** An engine that never emits a frame, on a fake AudioContext. */
function silentEngine(overrides: Partial<AudioEngine> = {}) {
  const param = { value: 1, setValueAtTime: vi.fn() };
  const node = { connect: vi.fn((next: unknown) => next) };
  const osc = { ...node, type: "sine", frequency: { value: 0 }, start: vi.fn(), stop: vi.fn() };
  const ctx = {
    currentTime: 0,
    sampleRate: 48000,
    baseLatency: 0.01,
    createOscillator: () => osc,
    createGain: () => ({ ...node, gain: param }),
  } as unknown as AudioContext;
  const unsubscribe = vi.fn();
  const engine: AudioEngine = {
    start: vi.fn(),
    startWithSource: vi.fn(async (make) => {
      make(ctx);
    }),
    stop: vi.fn(async () => {}),
    onFrame: vi.fn(() => unsubscribe),
    onState: vi.fn(() => () => {}),
    setNoiseFloor: vi.fn(),
    measureNoiseFloor: vi.fn(async () => -120),
    muteBetween: vi.fn(),
    pending: vi.fn(() => null),
    context: ctx,
    stream: null,
    running: false,
    ...overrides,
  };
  return { engine, osc, unsubscribe, param, ctx };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("nearestRank", () => {
  it("takes the value at rank ceil(p·n)", () => {
    const sorted = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(nearestRank(sorted, 0.5)).toBe(10);
    expect(nearestRank(sorted, 0.95)).toBe(19);
    expect(nearestRank([7], 0.95)).toBe(7);
  });
});

describe("measurePipelineLatency", () => {
  it("rejects when the engine is already running, leaving it alone", async () => {
    const { engine } = silentEngine({ running: true });
    await expect(measurePipelineLatency(engine)).rejects.toThrow(/already running/);
    expect(engine.stop).not.toHaveBeenCalled();
  });

  it("rejects when another start is in flight, leaving it alone", async () => {
    const { engine } = silentEngine({ startWithSource: vi.fn(async () => {}) });
    await expect(measurePipelineLatency(engine)).rejects.toThrow(/already starting/);
    expect(engine.stop).not.toHaveBeenCalled();
  });

  it("fails loudly when a trial gets no voiced frame, and cleans up", async () => {
    vi.useFakeTimers();
    const { engine, osc, unsubscribe } = silentEngine();
    const result = expect(measurePipelineLatency(engine, { trials: 3 })).rejects.toThrow(
      /trial 1 of 3.*no voiced frame/,
    );
    await vi.advanceTimersByTimeAsync(5000);
    await result;
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(osc.stop).toHaveBeenCalledOnce();
    expect(engine.stop).toHaveBeenCalledOnce();
  });

  it("times only the first voiced frame at or after the onset, and closes the gain after it", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => queueMicrotask(cb));
    let listener: ((f: EngineFrame) => void) | undefined;
    const { engine, param, ctx } = silentEngine({
      onFrame: (cb) => {
        listener = cb;
        return () => {
          listener = undefined;
        };
      },
    });
    const clock = ctx as unknown as { currentTime: number };
    /** Delivers a frame to the probe `atMs` after the trial's onset. */
    const emit = (t0: number, atMs: number, voiced: boolean, emittedMs: number) => {
      clock.currentTime = t0 + atMs / 1000;
      listener?.({
        t: 0,
        emittedAt: t0 + emittedMs / 1000,
        voiced,
        midi: voiced ? 57 : null,
        clarity: 1,
        rms: -10,
      });
    };

    const report = measurePipelineLatency(engine, { trials: 2 });
    const onsets: number[] = [];
    for (let trial = 0; trial < 2; trial++) {
      await vi.advanceTimersByTimeAsync(300);
      const t0 = param.setValueAtTime.mock.lastCall![1] as number;
      onsets.push(t0);
      emit(t0, 5, true, -10); // voiced, but from before the onset
      emit(t0, 10, false, 5); // after the onset, but unvoiced
      emit(t0, trial === 0 ? 30 : 25, true, 20); // the one to time
      emit(t0, 40, true, 35); // later frames are ignored
    }
    await vi.advanceTimersByTimeAsync(300);

    const r = await report;
    expect(r.trials).toBe(2);
    expect(r.pipelineMs.p50).toBeCloseTo(25, 6);
    expect(r.pipelineMs.max).toBeCloseTo(30, 6);
    // In trial order, not sorted.
    expect(r.pipelineTrialsMs).toHaveLength(2);
    expect(r.pipelineTrialsMs[0]).toBeCloseTo(30, 6);
    expect(r.pipelineTrialsMs[1]).toBeCloseTo(25, 6);
    // Per trial: open at the onset, then back to 0 once the frame has arrived.
    expect(param.setValueAtTime.mock.calls.map(([value]) => value)).toEqual([0.3, 0, 0.3, 0]);
    expect(onsets[1]).toBeGreaterThan(onsets[0]!);
  });

  it.each([0, -1, NaN])("rejects trials = %s without starting the engine", async (trials) => {
    const { engine } = silentEngine();
    await expect(measurePipelineLatency(engine, { trials })).rejects.toThrow(/at least 1 trial/);
    expect(engine.startWithSource).not.toHaveBeenCalled();
  });
});
