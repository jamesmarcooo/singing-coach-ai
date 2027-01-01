import { describe, expect, it, vi } from "vitest";
import type { AudioEngine } from "../../../src/audio/engine";
import { createToneGenerator, toneSchedule } from "../../../src/audio/tone";

describe("toneSchedule", () => {
  it("starts 50 ms ahead and mutes until 80 ms after the end", () => {
    const s = toneSchedule(10, 600);
    expect(s.startAt).toBeCloseTo(10.05, 9);
    expect(s.endAt).toBeCloseTo(10.65, 9);
    expect(s.muteUntil).toBeCloseTo(10.73, 9);
  });

  it("takes a custom lead", () => {
    const s = toneSchedule(2, 100, 0);
    expect(s.startAt).toBeCloseTo(2, 9);
    expect(s.endAt).toBeCloseTo(2.1, 9);
    expect(s.muteUntil).toBeCloseTo(2.18, 9);
  });
});

type FakeParam = {
  value: number;
  calls: [string, number, number][];
  setValueAtTime: (v: number, t: number) => void;
  linearRampToValueAtTime: (v: number, t: number) => void;
};

function fakeParam(value = 0): FakeParam {
  const p: FakeParam = {
    value,
    calls: [],
    setValueAtTime: (v, t) => void p.calls.push(["set", v, t]),
    linearRampToValueAtTime: (v, t) => void p.calls.push(["ramp", v, t]),
  };
  return p;
}

/** A fake AudioContext that records the graph; `finish()` fires every oscillator's onended. */
function fakeContext(currentTime = 10) {
  const oscillators: {
    type: string;
    frequency: FakeParam;
    startAt?: number;
    stopAt?: number;
    onended: (() => void) | null;
    disconnect: ReturnType<typeof vi.fn>;
  }[] = [];
  const gains: { gain: FakeParam; disconnect: ReturnType<typeof vi.fn> }[] = [];
  const filters: { type: string; frequency: FakeParam; disconnect: ReturnType<typeof vi.fn> }[] =
    [];
  const connect = vi.fn((n: unknown) => n);
  const ctx = {
    currentTime,
    state: "running",
    destination: { name: "destination" },
    resume: vi.fn(async () => {}),
    close: vi.fn(async () => {
      ctx.state = "closed";
    }),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    createOscillator() {
      const o = {
        type: "sine",
        frequency: fakeParam(440),
        onended: null as (() => void) | null,
        connect,
        disconnect: vi.fn(),
        start(t: number) {
          o.startAt = t;
        },
        stop(t: number) {
          o.stopAt = t;
        },
      } as (typeof oscillators)[number] & {
        connect: typeof connect;
        start(t: number): void;
        stop(t: number): void;
      };
      oscillators.push(o);
      return o;
    },
    createGain() {
      const g = { gain: fakeParam(1), connect, disconnect: vi.fn() };
      gains.push(g);
      return g;
    },
    createBiquadFilter() {
      const f = { type: "lowpass", frequency: fakeParam(350), connect, disconnect: vi.fn() };
      filters.push(f);
      return f;
    },
  };
  const finish = () => {
    for (const o of oscillators) o.onended?.();
  };
  return { ctx: ctx as unknown as AudioContext, oscillators, gains, filters, connect, finish };
}

function fakeEngine(
  ctx: AudioContext | null,
  running: boolean,
  pending: () => Promise<void> | null = () => null,
) {
  const muteBetween = vi.fn();
  const engine = {
    running,
    context: ctx,
    muteBetween,
    pending,
  } as unknown as AudioEngine;
  return { engine, muteBetween };
}

describe("createToneGenerator", () => {
  it("plays a pure tone on the engine's context and mutes the mic for it", async () => {
    const f = fakeContext(10);
    const { engine, muteBetween } = fakeEngine(f.ctx, true);
    let done = false;
    const p = createToneGenerator(engine)
      .play(57, 600, "pure")
      .then((r) => {
        done = true;
        return r;
      });

    expect(muteBetween).toHaveBeenCalledTimes(1);
    const [from, to] = muteBetween.mock.calls[0]! as [number, number];
    expect(from).toBeCloseTo(10.05, 9);
    expect(to).toBeCloseTo(10.73, 9);

    expect(f.oscillators).toHaveLength(1);
    const osc = f.oscillators[0]!;
    expect(osc.type).toBe("sine");
    expect(osc.frequency.value).toBeCloseTo(220, 6);
    expect(osc.startAt).toBeCloseTo(10.05, 9);
    expect(osc.stopAt).toBeCloseTo(10.65, 9);
    expect(f.filters).toHaveLength(0);

    // Envelope: 0 → 0.25 over 10 ms, hold, → 0 over the last 10 ms.
    const env = f.gains[f.gains.length - 1]!.gain.calls;
    expect(env[0]).toEqual(["set", 0, expect.closeTo(10.05, 9)]);
    expect(env[1]).toEqual(["ramp", 0.25, expect.closeTo(10.06, 9)]);
    expect(env[2]).toEqual(["set", 0.25, expect.closeTo(10.64, 9)]);
    expect(env[3]).toEqual(["ramp", 0, expect.closeTo(10.65, 9)]);
    expect(f.connect).toHaveBeenCalledWith(f.ctx.destination);

    await Promise.resolve();
    expect(done).toBe(false);
    f.finish();
    const played = await p;
    expect(done).toBe(true);
    expect(osc.disconnect).toHaveBeenCalled();
    // The schedule it played, on the engine's clock (the mute was registered there).
    expect(played.muted).toBe(true);
    expect(played.startAt).toBeCloseTo(10.05, 9);
    expect(played.endAt).toBeCloseTo(10.65, 9);
    expect(played.muteUntil).toBeCloseTo(10.73, 9);
  });

  it("soft timbre mixes triangle 70 / sawtooth 30 through a 2.5 kHz low-pass", async () => {
    const f = fakeContext(1);
    const { engine } = fakeEngine(f.ctx, true);
    const p = createToneGenerator(engine).play(45, 300);
    expect(f.oscillators.map((o) => o.type).sort()).toEqual(["sawtooth", "triangle"]);
    for (const o of f.oscillators) expect(o.frequency.value).toBeCloseTo(110, 6);
    expect(f.filters).toHaveLength(1);
    expect(f.filters[0]!.type).toBe("lowpass");
    expect(f.filters[0]!.frequency.value).toBe(2500);
    const mixes = f.gains.map((g) => g.gain.value);
    expect(mixes).toContain(0.7);
    expect(mixes).toContain(0.3);
    f.finish();
    await p;
  });

  it("plays a pair with a gap, muting each tone", async () => {
    const f = fakeContext(10);
    const { engine, muteBetween } = fakeEngine(f.ctx, true);
    const p = createToneGenerator(engine).playPair(57, 58, { timbre: "pure" });
    expect(f.oscillators).toHaveLength(2);
    const [a, b] = f.oscillators;
    expect(a!.startAt).toBeCloseTo(10.05, 9);
    expect(a!.stopAt).toBeCloseTo(10.65, 9);
    expect(b!.startAt).toBeCloseTo(11.05, 9);
    expect(b!.stopAt).toBeCloseTo(11.65, 9);
    expect(muteBetween).toHaveBeenCalledTimes(2);
    expect(muteBetween.mock.calls[1]![0]).toBeCloseTo(11.05, 9);
    expect(muteBetween.mock.calls[1]![1]).toBeCloseTo(11.73, 9);
    let done = false;
    void p.then(() => (done = true));
    f.oscillators[0]!.onended?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(done).toBe(false);
    f.oscillators[1]!.onended?.();
    const { first, second } = await p;
    expect(first.muted).toBe(true);
    expect(first.startAt).toBeCloseTo(10.05, 9);
    expect(first.endAt).toBeCloseTo(10.65, 9);
    expect(first.muteUntil).toBeCloseTo(10.73, 9);
    expect(second.muted).toBe(true);
    expect(second.startAt).toBeCloseTo(11.05, 9);
    expect(second.endAt).toBeCloseTo(11.65, 9);
    expect(second.muteUntil).toBeCloseTo(11.73, 9);
  });

  it("uses a private context, with no mute, and closes it once the last tone ends", async () => {
    const made: ReturnType<typeof fakeContext>[] = [];
    const Ctor = vi.fn(function () {
      const f = fakeContext(3);
      made.push(f);
      return f.ctx;
    });
    vi.stubGlobal("AudioContext", Ctor);
    try {
      const { engine, muteBetween } = fakeEngine(null, false);
      const tone = createToneGenerator(engine);
      expect(Ctor).not.toHaveBeenCalled(); // lazily created
      const p = tone.play(57, 200, "pure");
      const p2 = tone.play(59, 200, "pure"); // overlapping: same context
      expect(Ctor).toHaveBeenCalledTimes(1);
      const f = made[0]!;
      await vi.waitFor(() => expect(f.oscillators).toHaveLength(2));
      expect(muteBetween).not.toHaveBeenCalled();
      f.oscillators[0]!.onended?.();
      const played = await p;
      // Not muted: endAt is on the private context's clock, not the engine's.
      expect(played.muted).toBe(false);
      expect(played.endAt).toBeCloseTo(3.25, 9);
      expect(f.ctx.close).not.toHaveBeenCalled(); // a tone is still playing
      f.oscillators[1]!.onended?.();
      await p2;
      expect(f.ctx.close).toHaveBeenCalledTimes(1);

      // The next tone gets a fresh context.
      const p3 = tone.play(57, 200, "pure");
      expect(Ctor).toHaveBeenCalledTimes(2);
      await vi.waitFor(() => expect(made[1]!.oscillators).toHaveLength(1));
      made[1]!.finish();
      await p3;
      expect(made[1]!.ctx.close).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("waits for an engine start in flight and mutes on the engine's context", async () => {
    const f = fakeContext(5);
    const Ctor = vi.fn();
    vi.stubGlobal("AudioContext", Ctor);
    try {
      let started!: () => void;
      const start = new Promise<void>((r) => (started = r));
      const state = { running: false, context: null as AudioContext | null };
      const muteBetween = vi.fn();
      const engine = {
        get running() {
          return state.running;
        },
        get context() {
          return state.context;
        },
        muteBetween,
        pending: () => (state.running ? null : start),
      } as unknown as AudioEngine;
      const p = createToneGenerator(engine).play(57, 600, "pure");
      await Promise.resolve();
      expect(f.oscillators).toHaveLength(0);
      state.running = true;
      state.context = f.ctx;
      started();
      await vi.waitFor(() => expect(f.oscillators).toHaveLength(1));
      expect(Ctor).not.toHaveBeenCalled();
      expect(muteBetween).toHaveBeenCalledTimes(1);
      expect(muteBetween.mock.calls[0]![0]).toBeCloseTo(5.05, 9);
      f.finish();
      const played = await p;
      expect(played.muted).toBe(true);
      expect(played.startAt).toBeCloseTo(5.05, 9);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reports a pair on a private context as not muted", async () => {
    const f = fakeContext(2);
    vi.stubGlobal(
      "AudioContext",
      vi.fn(function () {
        return f.ctx;
      }),
    );
    try {
      const { engine } = fakeEngine(null, false);
      const p = createToneGenerator(engine).playPair(57, 58, { toneMs: 100, gapMs: 0 });
      await vi.waitFor(() => expect(f.oscillators).toHaveLength(4));
      f.finish();
      const { first, second } = await p;
      expect(first.muted).toBe(false);
      expect(second.muted).toBe(false);
      expect(first.endAt).toBeCloseTo(2.15, 9);
      expect(second.startAt).toBeCloseTo(2.15, 9);
      expect(second.endAt).toBeCloseTo(2.25, 9);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("clamps attack and release to half of a very short tone", async () => {
    const f = fakeContext(10);
    const { engine } = fakeEngine(f.ctx, true);
    const p = createToneGenerator(engine).play(57, 10, "pure");
    const env = f.gains[f.gains.length - 1]!.gain.calls;
    expect(env[0]).toEqual(["set", 0, expect.closeTo(10.05, 9)]);
    expect(env[1]).toEqual(["ramp", 0.25, expect.closeTo(10.055, 9)]);
    expect(env[2]).toEqual(["set", 0.25, expect.closeTo(10.055, 9)]);
    expect(env[3]).toEqual(["ramp", 0, expect.closeTo(10.06, 9)]);
    for (let i = 1; i < env.length; i++) expect(env[i]![2]).toBeGreaterThanOrEqual(env[i - 1]![2]);
    f.finish();
    await p;
  });

  it.each([0, -5, Number.NaN, Number.POSITIVE_INFINITY])("rejects a tone of %s ms", async (ms) => {
    const f = fakeContext(10);
    const { engine, muteBetween } = fakeEngine(f.ctx, true);
    const tone = createToneGenerator(engine);
    await expect(tone.play(57, ms)).rejects.toThrow(RangeError);
    await expect(tone.playPair(57, 58, { toneMs: ms })).rejects.toThrow(RangeError);
    expect(f.oscillators).toHaveLength(0);
    expect(muteBetween).not.toHaveBeenCalled();
  });

  it("rejects a negative or invalid gap", async () => {
    const f = fakeContext(10);
    const { engine } = fakeEngine(f.ctx, true);
    await expect(createToneGenerator(engine).playPair(57, 58, { gapMs: -1 })).rejects.toThrow(
      RangeError,
    );
  });
});
