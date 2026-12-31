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

function fakeEngine(ctx: AudioContext | null, running: boolean) {
  const muteBetween = vi.fn();
  const engine = {
    running,
    context: ctx,
    muteBetween,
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
      .then(() => (done = true));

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
    await p;
    expect(done).toBe(true);
    expect(osc.disconnect).toHaveBeenCalled();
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
    await p;
  });

  it("uses a private context, with no mute, while the engine is stopped", async () => {
    const f = fakeContext(3);
    const Ctor = vi.fn(function () {
      return f.ctx;
    });
    vi.stubGlobal("AudioContext", Ctor);
    try {
      const { engine, muteBetween } = fakeEngine(null, false);
      const tone = createToneGenerator(engine);
      expect(Ctor).not.toHaveBeenCalled(); // lazily created
      const p = tone.play(57, 200, "pure");
      await vi.waitFor(() => expect(f.oscillators).toHaveLength(1));
      expect(muteBetween).not.toHaveBeenCalled();
      f.finish();
      await p;
      const p2 = tone.play(57, 200, "pure");
      await vi.waitFor(() => expect(f.oscillators).toHaveLength(2));
      f.finish();
      await p2;
      expect(Ctor).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
