import { describe, expect, test } from "vitest";
import { PitchAnalyzer, type PitchFrame } from "../../../src/audio/pitch-core";
import { midiToHz } from "../../../src/domain/pitch/notes";
import { createPitchEngine, type EngineFrame } from "../../../src/domain/pitch/engine";
import { judgeSustain, type SustainResult } from "../../../src/domain/range/stable";
import { medianRmsDb, strainContextFor, strainFlag } from "../../../src/domain/range/strain";
import { concat, constant, silence, synth, vibrato } from "../../support/signals";

type Result = Parameters<typeof strainFlag>[0];
type Ctx = Parameters<typeof strainFlag>[1];

const MEDIAN_DB = -30;

function result(over: Partial<Result> = {}): Result {
  return {
    runId: "s",
    targetMidi: 60,
    success: false,
    heldSec: 1,
    stableMidi: 60,
    sdCents: 10,
    windowSdCents: 45,
    meanRmsDb: MEDIAN_DB + 7,
    ...over,
  };
}

function ctx(over: Partial<Ctx> = {}): Ctx {
  return {
    phase: "up",
    phaseExtremeMidi: 60,
    sessionMedianRmsDb: MEDIAN_DB,
    consecutiveFailsAtNote: 1,
    ...over,
  };
}

describe("strainFlag (H5)", () => {
  test("louder by 7 dB and unsteady (σ 45) at the extreme fires", () => {
    expect(strainFlag(result(), ctx())).toBe(true);
  });

  test("louder but steady (σ 20) does not fire", () => {
    expect(strainFlag(result({ windowSdCents: 20 }), ctx())).toBe(false);
  });

  test("unsteady but only 5 dB louder does not fire", () => {
    expect(strainFlag(result({ meanRmsDb: MEDIAN_DB + 5 }), ctx())).toBe(false);
  });

  test("the thresholds: 6 dB counts, σ 40 does not", () => {
    expect(strainFlag(result({ meanRmsDb: MEDIAN_DB + 6 }), ctx())).toBe(true);
    expect(strainFlag(result({ windowSdCents: 40 }), ctx())).toBe(false);
  });

  test("σ is the window's, not the stable run's", () => {
    expect(strainFlag(result({ sdCents: null, stableMidi: null }), ctx())).toBe(true);
    expect(strainFlag(result({ sdCents: 45, windowSdCents: 20 }), ctx())).toBe(false);
    expect(strainFlag(result({ windowSdCents: null }), ctx())).toBe(false);
  });

  test("covers the 3 semitones at the extreme of either phase, and no further", () => {
    expect(strainFlag(result({ targetMidi: 58 }), ctx())).toBe(true);
    expect(strainFlag(result({ targetMidi: 57 }), ctx())).toBe(false);
    expect(
      strainFlag(result({ targetMidi: 42 }), ctx({ phase: "down", phaseExtremeMidi: 40 })),
    ).toBe(true);
    expect(
      strainFlag(result({ targetMidi: 43 }), ctx({ phase: "down", phaseExtremeMidi: 40 })),
    ).toBe(false);
  });

  test("3 consecutive fails at the extreme fire, 2 do not", () => {
    const quiet = result({
      meanRmsDb: null,
      sdCents: null,
      windowSdCents: null,
      stableMidi: null,
    });
    expect(strainFlag(quiet, ctx({ consecutiveFailsAtNote: 3 }))).toBe(true);
    expect(strainFlag(quiet, ctx({ consecutiveFailsAtNote: 2 }))).toBe(false);
    expect(strainFlag(quiet, ctx({ consecutiveFailsAtNote: 3, phaseExtremeMidi: 63 }))).toBe(false);
  });

  test("with no session median only the fails rule applies", () => {
    expect(strainFlag(result(), ctx({ sessionMedianRmsDb: null }))).toBe(false);
    expect(strainFlag(result(), ctx({ sessionMedianRmsDb: null, consecutiveFailsAtNote: 3 }))).toBe(
      true,
    );
  });
});

describe("strainContextFor", () => {
  const earlier = [-30, -20, -26].map(
    (meanRmsDb) => ({ ...result({ meanRmsDb }), strained: false }) as SustainResult,
  );

  test("a success: the step's target is the extreme, no fails, median of the earlier sustains", () => {
    const r = result({ success: true, targetMidi: 62 });
    expect(strainContextFor({ phase: "up", targetMidi: 62, attempt: 2 }, r, earlier)).toEqual({
      phase: "up",
      phaseExtremeMidi: 62,
      sessionMedianRmsDb: -26,
      consecutiveFailsAtNote: 0,
    });
  });

  test("a failed attempt counts as the step's attempt number", () => {
    const r = result({ success: false, targetMidi: 45 });
    expect(strainContextFor({ phase: "down", targetMidi: 45, attempt: 1 }, r, [])).toEqual({
      phase: "down",
      phaseExtremeMidi: 45,
      sessionMedianRmsDb: null,
      consecutiveFailsAtNote: 1,
    });
    expect(
      strainContextFor({ phase: "down", targetMidi: 45, attempt: 2 }, r, earlier)
        .consecutiveFailsAtNote,
    ).toBe(2);
  });
});

describe("medianRmsDb", () => {
  const previous = (...levels: (number | null)[]) =>
    levels.map((meanRmsDb): SustainResult => ({ ...result({ meanRmsDb }), strained: false }));

  test("the middle value, or the mean of the two middle ones", () => {
    expect(medianRmsDb(previous(-20, -40, -30))).toBe(-30);
    expect(medianRmsDb(previous(-20, -40, -30, -10))).toBe(-25);
  });

  test("skips silent sustains; null when nothing is left", () => {
    expect(medianRmsDb(previous(null, -30, null))).toBe(-30);
    expect(medianRmsDb(previous(null))).toBeNull();
    expect(medianRmsDb([])).toBeNull();
  });
});

describe("H5 end to end: audio → analyser → engine → judgeSustain → strainFlag", () => {
  const SAMPLE_RATE = 48000;
  const TARGET = 60;
  const AMP = 0.1;
  const LOUDER = AMP * 10 ** (8 / 20);

  function judge(audio: Float32Array) {
    const analyzer = new PitchAnalyzer({ sampleRate: SAMPLE_RATE });
    const engine = createPitchEngine();
    const frames: EngineFrame[] = [];
    const input = concat(silence(0.3, SAMPLE_RATE), audio);
    for (let i = 0; i < input.length; i += 128) {
      analyzer.process(input.subarray(i, i + 128), i / SAMPLE_RATE, (f) =>
        frames.push(engine.push(f)),
      );
    }
    return judgeSustain(frames, "s", TARGET, 0);
  }

  const steady = () => judge(synth("vowel-a", constant(midiToHz(TARGET)), 2.5, SAMPLE_RATE, AMP));
  const wobbly = (amp: number) =>
    judge(synth("vowel-a", vibrato(midiToHz(TARGET), 80, 5.5), 2.5, SAMPLE_RATE, amp));

  const flag = (r: ReturnType<typeof judge>) => {
    const first = steady();
    return strainFlag(r, {
      phase: "up",
      phaseExtremeMidi: TARGET,
      sessionMedianRmsDb: medianRmsDb([{ ...first, strained: false }]),
      consecutiveFailsAtNote: r.success ? 0 : 1,
    });
  };

  test("a loud (+8 dB), wobbly (±80¢) sustain at the extreme fires", () => {
    const r = wobbly(LOUDER);
    expect(r.success).toBe(false);
    expect(r.windowSdCents).toBeGreaterThan(40);
    expect(flag(r)).toBe(true);
  });

  test("a steady sustain at normal loudness does not", () => {
    expect(flag(steady())).toBe(false);
  });

  test("neither loudness nor wobble alone fires", () => {
    expect(flag(wobbly(AMP))).toBe(false);
    expect(
      flag(judge(synth("vowel-a", constant(midiToHz(TARGET)), 2.5, SAMPLE_RATE, LOUDER))),
    ).toBe(false);
  });
});

describe("H5 on a loud note: pitch frames → engine → judgeSustain → strainFlag", () => {
  const TARGET = 60;
  const HOP_SEC = 128 / 48000;
  const LOUD_DB = -20;

  /** A 2.5 s loud sustain; `midiAt(i, n)` is what the analyser read in frame i of n. */
  function judgeLoud(midiAt: (i: number, n: number) => number) {
    const engine = createPitchEngine();
    const n = Math.round(2.5 / HOP_SEC);
    const frames = Array.from({ length: n }, (_, i) => {
      const t = 0.3 + i * HOP_SEC;
      const f: PitchFrame = {
        t,
        emittedAt: t,
        hz: midiToHz(midiAt(i, n)),
        clarity: 0.95,
        rms: LOUD_DB,
      };
      return engine.push(f);
    });
    return judgeSustain(frames, "s", TARGET, 0);
  }

  const flag = (r: ReturnType<typeof judgeLoud>) =>
    strainFlag(r, {
      phase: "up",
      phaseExtremeMidi: TARGET,
      sessionMedianRmsDb: LOUD_DB - 8,
      consecutiveFailsAtNote: r.success ? 0 : 1,
    });

  test.each([
    ["an 8-frame octave slip", 12, 8],
    ["a 7-frame slip of a fifth", 7, 7],
  ])("%s late in a steady note is not strain", (_, semitones, count) => {
    const r = judgeLoud((i) => (i >= 700 && i < 700 + count ? TARGET + semitones : TARGET));
    expect(r.success).toBe(true);
    expect(flag(r)).toBe(false);
  });

  test("a 3-semitone droop over the last 200 ms is not strain", () => {
    const droop = Math.round(0.2 / HOP_SEC);
    const r = judgeLoud((i, n) => TARGET - 3 * Math.max(0, (i - (n - droop)) / droop));
    expect(r.success).toBe(true);
    expect(flag(r)).toBe(false);
  });

  test("a ±80¢ wobble at 5.5 Hz still is", () => {
    const r = judgeLoud((i) => TARGET + 0.8 * Math.sin(2 * Math.PI * 5.5 * i * HOP_SEC));
    expect(flag(r)).toBe(true);
  });
});
