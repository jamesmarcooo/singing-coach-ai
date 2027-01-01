import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Level } from "../../../src/db/repo";
import type { EngineFrame } from "../../../src/domain/pitch/engine";
import { createSessionStore } from "../../../src/ui/session";

function fakeEngine(sampleRate = 48000) {
  const listeners = new Set<(f: EngineFrame) => void>();
  return {
    context: { sampleRate } as AudioContext,
    stream: null,
    onFrame(cb: (f: EngineFrame) => void) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    emit(n: number, voiced: boolean) {
      for (let i = 0; i < n; i++) {
        const f: EngineFrame = {
          t: i,
          emittedAt: i,
          voiced,
          midi: voiced ? 57 : null,
          clarity: 0.95,
          rms: -30,
        };
        for (const cb of listeners) cb(f);
      }
    },
    get listenerCount() {
      return listeners.size;
    },
  };
}

function fakeRepo() {
  let next = 1;
  const voiced = new Map<number, number>();
  const sessions = {
    start: vi.fn<(level: Level, label?: string) => Promise<number>>(async () => next++),
    addVoicedSeconds: vi.fn(async (id: number, s: number) => {
      voiced.set(id, (voiced.get(id) ?? 0) + s);
    }),
    end: vi.fn<(id: number) => Promise<void>>(async () => {}),
  };
  return { repo: { sessions }, sessions, voiced };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("session store", () => {
  it("begin starts a session at the given level and publishes its id", async () => {
    const store = createSessionStore(fakeEngine());
    const { repo, sessions } = fakeRepo();
    const seen: (number | null)[] = [];
    store.subscribe(() => seen.push(store.getSnapshot()));
    expect(store.getSnapshot()).toBeNull();
    await expect(store.begin(repo, "L0")).resolves.toBe(1);
    expect(sessions.start).toHaveBeenCalledWith("L0", undefined);
    expect(store.getSnapshot()).toBe(1);
    expect(seen).toEqual([1]);
  });

  it("begin while a session is open or opening returns the same id", async () => {
    const store = createSessionStore(fakeEngine());
    const { repo, sessions } = fakeRepo();
    const [a, b] = await Promise.all([store.begin(repo, "L0"), store.begin(repo, "L0")]);
    const c = await store.begin(repo, "L1");
    expect([a, b, c]).toEqual([1, 1, 1]);
    expect(sessions.start).toHaveBeenCalledTimes(1);
  });

  it("counts voiced frames × the hop for the engine's rate and flushes every 5 s", async () => {
    const engine = fakeEngine(44100);
    const store = createSessionStore(engine);
    const { repo, sessions, voiced } = fakeRepo();
    await store.begin(repo, "L0");
    // 441 voiced frames at hop 128 / 44.1 kHz = 1.28 s; unvoiced frames don't count.
    engine.emit(441, true);
    engine.emit(300, false);
    await vi.advanceTimersByTimeAsync(4999);
    expect(sessions.addVoicedSeconds).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(sessions.addVoicedSeconds).toHaveBeenCalledTimes(1);
    expect(voiced.get(1)).toBeCloseTo(1.28, 9);
    engine.emit(375, true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(voiced.get(1)).toBeCloseTo(1.28 + (375 * 128) / 44100, 9);
  });

  it("uses the scaled hop at high rates (256 at 96 kHz)", async () => {
    const engine = fakeEngine(96000);
    const store = createSessionStore(engine);
    const { repo, voiced } = fakeRepo();
    await store.begin(repo, "L0");
    engine.emit(375, true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(voiced.get(1)).toBeCloseTo(1, 9);
  });

  it("skips the write when nothing was voiced", async () => {
    const engine = fakeEngine();
    const store = createSessionStore(engine);
    const { repo, sessions } = fakeRepo();
    await store.begin(repo, "L0");
    engine.emit(1000, false);
    await vi.advanceTimersByTimeAsync(15000);
    expect(sessions.addVoicedSeconds).not.toHaveBeenCalled();
  });

  it("keeps the seconds for the next flush when a write fails", async () => {
    const engine = fakeEngine(48000);
    const store = createSessionStore(engine);
    const { repo, sessions, voiced } = fakeRepo();
    await store.begin(repo, "L0");
    sessions.addVoicedSeconds.mockRejectedValueOnce(new Error("storage failed"));
    engine.emit(375, true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(voiced.get(1)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(5000);
    expect(voiced.get(1)).toBeCloseTo(1, 9);
  });

  it("does not count frames before begin", async () => {
    const engine = fakeEngine(48000);
    const store = createSessionStore(engine);
    const { repo, sessions } = fakeRepo();
    engine.emit(375, true);
    await store.begin(repo, "L0");
    await vi.advanceTimersByTimeAsync(5000);
    expect(sessions.addVoicedSeconds).not.toHaveBeenCalled();
  });

  it("flush writes the voiced seconds now and keeps the session open", async () => {
    const engine = fakeEngine(48000);
    const store = createSessionStore(engine);
    const { repo, sessions, voiced } = fakeRepo();
    await store.flush(); // nothing open: no-op
    await store.begin(repo, "L0");
    engine.emit(375, true);
    await store.flush();
    expect(voiced.get(1)).toBeCloseTo(1, 9);
    expect(store.getSnapshot()).toBe(1);
    expect(sessions.end).not.toHaveBeenCalled();
    // Nothing left for the timer to write.
    await vi.advanceTimersByTimeAsync(5000);
    expect(sessions.addVoicedSeconds).toHaveBeenCalledTimes(1);
  });

  it("finish flushes the rest, ends the session and clears the store", async () => {
    const engine = fakeEngine(48000);
    const store = createSessionStore(engine);
    const { repo, sessions, voiced } = fakeRepo();
    await store.begin(repo, "L0");
    engine.emit(750, true);
    const seen: (number | null)[] = [];
    store.subscribe(() => seen.push(store.getSnapshot()));
    await store.finish();
    expect(voiced.get(1)).toBeCloseTo(2, 9);
    expect(sessions.end).toHaveBeenCalledWith(1);
    expect(sessions.addVoicedSeconds.mock.invocationCallOrder[0]).toBeLessThan(
      sessions.end.mock.invocationCallOrder[0]!,
    );
    expect(store.getSnapshot()).toBeNull();
    expect(seen).toEqual([null]);
    // Stops listening and flushing.
    expect(engine.listenerCount).toBe(0);
    engine.emit(375, true);
    await vi.advanceTimersByTimeAsync(10000);
    expect(sessions.addVoicedSeconds).toHaveBeenCalledTimes(1);
  });

  it("finish(id) ends only the session with that id", async () => {
    const store = createSessionStore(fakeEngine());
    const { repo, sessions } = fakeRepo();
    await store.begin(repo, "L0");
    await store.finish(99);
    expect(sessions.end).not.toHaveBeenCalled();
    expect(store.getSnapshot()).toBe(1);
    await store.finish(1);
    expect(sessions.end).toHaveBeenCalledWith(1);
    expect(store.getSnapshot()).toBeNull();
  });

  it("finish without an open session does nothing", async () => {
    const store = createSessionStore(fakeEngine());
    await expect(store.finish()).resolves.toBeUndefined();
  });

  it("finish during begin waits for it, then ends that session", async () => {
    const store = createSessionStore(fakeEngine());
    const { repo, sessions } = fakeRepo();
    const begun = store.begin(repo, "L0");
    await store.finish();
    await expect(begun).resolves.toBe(1);
    expect(sessions.end).toHaveBeenCalledWith(1);
    expect(store.getSnapshot()).toBeNull();
  });

  it("a new session can begin after finish", async () => {
    const store = createSessionStore(fakeEngine());
    const { repo } = fakeRepo();
    await store.begin(repo, "L0");
    await store.finish();
    await expect(store.begin(repo, "L0")).resolves.toBe(2);
  });

  it("a failed start leaves no session, and begin can be tried again", async () => {
    const store = createSessionStore(fakeEngine());
    const { repo, sessions } = fakeRepo();
    sessions.start.mockRejectedValueOnce(new Error("storage failed"));
    await expect(store.begin(repo, "L0")).rejects.toThrow("storage failed");
    expect(store.getSnapshot()).toBeNull();
    await expect(store.begin(repo, "L0")).resolves.toBe(1);
  });

  it("passes the mic's label to the session", async () => {
    const engine = {
      ...fakeEngine(),
      stream: { getAudioTracks: () => [{ label: "USB mic" }] } as unknown as MediaStream,
    };
    const store = createSessionStore(engine);
    const { repo, sessions } = fakeRepo();
    await store.begin(repo, "L2");
    expect(sessions.start).toHaveBeenCalledWith("L2", "USB mic");
  });
});
