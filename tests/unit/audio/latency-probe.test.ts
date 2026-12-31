import { afterEach, describe, expect, it, vi } from "vitest";
import type { AudioEngine } from "../../../src/audio/engine";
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
    context: ctx,
    running: false,
    ...overrides,
  };
  return { engine, osc, unsubscribe };
}

afterEach(() => {
  vi.useRealTimers();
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
});
