import { describe, expect, it } from "vitest";
import type { EngineFrame } from "../../../src/domain/pitch/engine";
import type { SustainResult } from "../../../src/domain/range/stable";
import {
  afterEnough,
  easeOffAfter,
  initialRangeState,
  rangeTimings,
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
    expect(rangeTimings(false)).toEqual({ speakSec: 5, sirenSec: 6, windowSec: 3.5, toneMs: 1000 });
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

  it("is one range attempt with one note event scored 1 for a success", () => {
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
    expect(r.notes).toHaveLength(1);
    expect(r.notes[0]).toMatchObject({ targetMidi: 52, startMs: 1000, durMs: 3500, score: 1 });
    expect(r.notes[0]!.meanCents).toBeCloseTo(10);
  });

  it("scores 0 for a miss and carries no cents for an octave-low answer", () => {
    const r = sustainRecord({
      ...base,
      result: result({ success: false, stableMidi: 40.1, sdCents: 10 }),
    });
    expect(r.attempt.hitRate).toBe(0);
    expect(r.notes[0]!.score).toBe(0);
    expect(r.notes[0]!.meanCents).toBeUndefined();
  });

  it("records a silent attempt as a miss with no cents", () => {
    const r = sustainRecord({
      ...base,
      result: result({
        success: false,
        heldSec: 0,
        stableMidi: null,
        sdCents: null,
        meanRmsDb: null,
        windowSdCents: null,
      }),
    });
    expect(r.notes[0]).toEqual({ targetMidi: 52, startMs: 1000, durMs: 3500, score: 0 });
    expect(r.attempt.stabilitySdCents).toBeUndefined();
  });
});
