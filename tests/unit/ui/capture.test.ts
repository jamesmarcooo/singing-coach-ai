import { describe, expect, it } from "vitest";
import type { AudioEngine } from "../../../src/audio/engine";
import type { EngineFrame } from "../../../src/domain/pitch/engine";
import { collectFrames, createRun } from "../../../src/ui/capture";

function fakeEngine() {
  const listeners = new Set<(f: EngineFrame) => void>();
  const engine = {
    onFrame(cb: (f: EngineFrame) => void) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  } as unknown as AudioEngine;
  const emit = (t: number) => {
    for (const cb of listeners)
      cb({ t, emittedAt: t, voiced: false, midi: null, clarity: 0, rms: -90 });
  };
  return { engine, listeners, emit };
}

describe("collectFrames", () => {
  it("stop() unsubscribes at once, so an abandoned capture stops growing", () => {
    const { engine, listeners, emit } = fakeEngine();
    const capture = collectFrames(engine, createRun());
    emit(0);
    expect(listeners.size).toBe(1);
    capture.stop();
    expect(listeners.size).toBe(0);
    emit(1);
    capture.stop(); // a second stop does nothing
    expect(listeners.size).toBe(0);
  });

  it("until() still resolves with the frames up to its end, then unsubscribes", async () => {
    const { engine, listeners, emit } = fakeEngine();
    const capture = collectFrames(engine, createRun());
    const done = capture.until(0.02, 1000);
    emit(0.01);
    emit(0.03);
    expect((await done).map((f) => f.t)).toEqual([0.01, 0.03]);
    expect(listeners.size).toBe(0);
  });
});
