import { describe, expect, it } from "vitest";
import type { EngineFrame } from "../../../src/domain/pitch/engine";
import type { SustainResult } from "../../../src/domain/range/stable";
import {
  acceptsEnough,
  afterEnough,
  easeOffAfter,
  initialRangeState,
  rangeTimings,
  saveAttempts,
  speakingMidiFrom,
  sustainRecord,
} from "../../../src/ui/range-flow";

const NOW = "2027-01-01T12:00:00.000Z";
const minutesAgo = (m: number) => new Date(Date.parse(NOW) - m * 60_000).toISOString();

describe("initialRangeState (H2)", () => {
  it("is locked with no warm-up", () => {
    expect(initialRangeState(null, NOW)).toEqual({ step: "locked" });
  });

  it("opens at the intro when the warm-up ended 29 minutes ago", () => {
    expect(initialRangeState(minutesAgo(29), NOW)).toEqual({ step: "intro" });
  });

  it("opens at exactly 30 minutes", () => {
    expect(initialRangeState(minutesAgo(30), NOW)).toEqual({ step: "intro" });
  });

  it("is locked when the warm-up ended 31 minutes ago", () => {
    expect(initialRangeState(minutesAgo(31), NOW)).toEqual({ step: "locked" });
  });

  it("is locked for an unreadable time", () => {
    expect(initialRangeState("not a date", NOW)).toEqual({ step: "locked" });
  });

  it("allows a warm-up end a few seconds in the future (clock rounding) but not far ahead", () => {
    expect(initialRangeState(minutesAgo(-0.1), NOW)).toEqual({ step: "intro" });
    expect(initialRangeState(minutesAgo(-10), NOW)).toEqual({ step: "locked" });
  });
});

describe("rangeTimings", () => {
  it("uses the protocol's values", () => {
    expect(rangeTimings(false)).toEqual({
      speakSec: 5,
      sirenLeadSec: 1.5,
      sirenSec: 6,
      windowSec: 3.5,
      toneMs: 1000,
    });
  });

  it("gives a breath before each siren: 1.5 s, 0.3 s in fast mode (voice-coach E12)", () => {
    expect(rangeTimings(false).sirenLeadSec).toBe(1.5);
    expect(rangeTimings(true).sirenLeadSec).toBe(0.3);
  });

  it("fast mode shortens the captures but keeps the tone and room for the 1.5 s hold", () => {
    const fast = rangeTimings(true);
    expect(fast.toneMs).toBe(1000);
    expect(fast.speakSec).toBeLessThan(5);
    expect(fast.sirenSec).toBeLessThan(6);
    expect(fast.windowSec).toBeLessThan(3.5);
    expect(fast.windowSec).toBeGreaterThanOrEqual(2.5);
  });
});

/** Frames 128 samples apart at 48 kHz; `midi(i)` null for unvoiced. */
function frames(n: number, midi: (i: number) => number | null): EngineFrame[] {
  const hop = 128 / 48000;
  return Array.from({ length: n }, (_, i) => {
    const m = midi(i);
    return { t: i * hop, emittedAt: i * hop, voiced: m !== null, midi: m, clarity: 0.9, rms: -30 };
  });
}
const SEC = Math.round(48000 / 128);

describe("speakingMidiFrom", () => {
  it("is the rounded median voiced MIDI", () => {
    expect(
      speakingMidiFrom(
        frames(2 * SEC, (i) => (i % 2 ? 49.6 : 50.2)),
        null,
      ),
    ).toBe(50);
  });

  it("clamps to 40–60", () => {
    expect(
      speakingMidiFrom(
        frames(2 * SEC, () => 35),
        null,
      ),
    ).toBe(40);
    expect(
      speakingMidiFrom(
        frames(2 * SEC, () => 66.4),
        null,
      ),
    ).toBe(60);
  });

  it("falls back to the profile's speaking note with too little voice, else 50", () => {
    const quiet = frames(5 * SEC, (i) => (i < SEC / 4 ? 55 : null));
    expect(speakingMidiFrom(quiet, 53)).toBe(53);
    expect(speakingMidiFrom(quiet, null)).toBe(50);
    expect(speakingMidiFrom([], null)).toBe(50);
  });

  it("keeps a profile fallback whole and inside 40–60", () => {
    expect(speakingMidiFrom([], 62.4)).toBe(60);
    expect(speakingMidiFrom([], 47.6)).toBe(48);
  });
});

describe("afterEnough", () => {
  it("skips the rest of the upward sirens, then the downward ones", () => {
    expect(afterEnough(0)).toBe(2);
    expect(afterEnough(1)).toBe(2);
    expect(afterEnough(2)).toBe("sustains");
    expect(afterEnough(3)).toBe("sustains");
  });
});

describe("easeOffAfter", () => {
  const up = { phase: "up" as const, targetMidi: 62, attempt: 1 as const };
  const down = { phase: "down" as const, targetMidi: 45, attempt: 2 as const };

  it("names the phase a strained result ends", () => {
    expect(easeOffAfter(up, { strained: true })).toBe("high");
    expect(easeOffAfter(down, { strained: true })).toBe("low");
  });

  it("is null for an unstrained result, even one that ends the phase", () => {
    expect(easeOffAfter(up, { strained: false })).toBeNull();
    expect(easeOffAfter(down, { strained: false })).toBeNull();
  });
});

const result = (over: Partial<SustainResult> = {}): SustainResult => ({
  runId: "sustain-3-52",
  targetMidi: 52,
  success: true,
  heldSec: 2.1,
  stableMidi: 52.1,
  sdCents: 12,
  meanRmsDb: -28,
  windowSdCents: 15,
  strained: false,
  ...over,
});

describe("sustainRecord", () => {
  const base = {
    sessionId: 7,
    phase: "up" as const,
    attempt: 1 as const,
    startedAt: "2027-01-01T12:00:00.000Z",
    durationMs: 4600,
    toneMs: 1000,
    windowSec: 3.5,
  };

  it("is one range attempt with a candidate note event scored 1 for a success", () => {
    const r = sustainRecord({ ...base, result: result() });
    expect(r.attempt).toMatchObject({
      sessionId: 7,
      kind: "range",
      exerciseId: "RANGE",
      startedAt: base.startedAt,
      durationMs: 4600,
      hitRate: 1,
      stabilitySdCents: 12,
    });
    expect(r.attempt.params).toMatchObject({ targetMidi: 52, phase: "up", attempt: 1 });
    expect(r.note).toMatchObject({ targetMidi: 52, startMs: 1000, durMs: 3500, score: 1 });
    expect(r.note!.meanCents).toBeCloseTo(10);
  });

  it("scores 0 for a voiced miss and carries no cents for an octave-low answer", () => {
    const r = sustainRecord({
      ...base,
      result: result({ success: false, stableMidi: 40.1, sdCents: 10 }),
    });
    expect(r.attempt.hitRate).toBe(0);
    expect(r.note!.score).toBe(0);
    expect(r.note!.meanCents).toBeUndefined();
  });

  it("keeps a silent attempt's row but gives it no note event (voice-coach E15)", () => {
    const r = sustainRecord({ ...base, result: silent() });
    expect(r.note).toBeNull();
    expect(r.attempt.hitRate).toBe(0);
    expect(r.attempt.stabilitySdCents).toBeUndefined();
  });

  it("counts under 0.3 s of voice (no window σ) as silent", () => {
    const r = sustainRecord({
      ...base,
      result: result({ success: false, stableMidi: null, sdCents: null, windowSdCents: null }),
    });
    expect(r.note).toBeNull();
  });
});

function silent(over: Partial<SustainResult> = {}): SustainResult {
  return result({
    success: false,
    heldSec: 0,
    stableMidi: null,
    sdCents: null,
    meanRmsDb: null,
    windowSdCents: null,
    ...over,
  });
}

describe("saveAttempts (voice-coach E16: one event per semitone, from the last voiced attempt)", () => {
  const rec = (target: number, attempt: 1 | 2, r: Partial<SustainResult> | "silent") =>
    sustainRecord({
      sessionId: 1,
      phase: "up",
      attempt,
      startedAt: "2027-01-01T12:00:00.000Z",
      durationMs: 4600,
      toneMs: 1000,
      windowSec: 3.5,
      result:
        r === "silent"
          ? silent({ targetMidi: target })
          : result({ targetMidi: target, runId: `s-${target}-${attempt}`, ...r }),
    });
  const scores = (out: ReturnType<typeof saveAttempts>) =>
    out.map((a) => a.notes.map((n) => [n.targetMidi, n.score]));

  it("keeps every attempt row, in order", () => {
    const out = saveAttempts([rec(50, 1, {}), rec(51, 1, { success: false }), rec(51, 2, {})]);
    expect(out.map((a) => a.attempt.params?.targetMidi)).toEqual([50, 51, 51]);
  });

  it("a hit after a miss gives one hit, on the retry", () => {
    const out = saveAttempts([rec(51, 1, { success: false }), rec(51, 2, {})]);
    expect(scores(out)).toEqual([[], [[51, 1]]]);
  });

  it("two voiced misses give one miss, on the last", () => {
    const out = saveAttempts([rec(63, 1, { success: false }), rec(63, 2, { success: false })]);
    expect(scores(out)).toEqual([[], [[63, 0]]]);
  });

  it("silent then a voiced miss gives one miss, on the voiced attempt", () => {
    const out = saveAttempts([rec(49, 1, "silent"), rec(49, 2, { success: false })]);
    expect(scores(out)).toEqual([[], [[49, 0]]]);
  });

  it("a voiced miss then silence keeps the voiced one", () => {
    const out = saveAttempts([rec(49, 1, { success: false }), rec(49, 2, "silent")]);
    expect(scores(out)).toEqual([[[49, 0]], []]);
  });

  it("silent twice gives no event", () => {
    const out = saveAttempts([rec(50, 1, "silent"), rec(50, 2, "silent")]);
    expect(scores(out)).toEqual([[], []]);
  });

  it("a strained success gives no event, but keeps its row (voice-coach M-6)", () => {
    const out = saveAttempts([rec(62, 1, { strained: true })]);
    expect(scores(out)).toEqual([[]]);
    expect(out[0]!.attempt.params).toMatchObject({ targetMidi: 62, strained: true });
  });

  it("a miss followed by a strained success gives no event", () => {
    const out = saveAttempts([rec(62, 1, { success: false }), rec(62, 2, { strained: true })]);
    expect(scores(out)).toEqual([[], []]);
  });

  it("a strained miss followed by a hit gives no event either", () => {
    const out = saveAttempts([rec(62, 1, { success: false, strained: true }), rec(62, 2, {})]);
    expect(scores(out)).toEqual([[], []]);
  });

  it("a strained note leaves its neighbours' events intact", () => {
    const out = saveAttempts([rec(60, 1, {}), rec(61, 1, {}), rec(62, 1, { strained: true })]);
    expect(scores(out)).toEqual([[[60, 1]], [[61, 1]], []]);
  });

  it("notes are kept apart per semitone", () => {
    const out = saveAttempts([rec(50, 1, {}), rec(51, 1, {}), rec(49, 1, { success: false })]);
    expect(scores(out)).toEqual([[[50, 1]], [[51, 1]], [[49, 0]]]);
  });
});

describe("acceptsEnough", () => {
  it("takes the first tap", () => {
    expect(acceptsEnough(null, 10)).toBe(true);
  });

  it("ignores a second tap within 500 ms, so a double tap ends one phase only", () => {
    expect(acceptsEnough(1000, 1000)).toBe(false);
    expect(acceptsEnough(1000, 1499)).toBe(false);
  });

  it("takes a tap from 500 ms on", () => {
    expect(acceptsEnough(1000, 1500)).toBe(true);
  });
});
