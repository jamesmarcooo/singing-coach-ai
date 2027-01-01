import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import type { MidiRange } from "../../../src/domain/range/analyse";
import {
  applyEvents,
  decay,
  hitProb,
  learnedComfortable,
  priorFor,
  stretchHigh,
  type NoteStat,
} from "../../../src/domain/voice-model/model";

const NOW = "2027-01-01T12:00:00.000Z";
const comfortable: MidiRange = { low: 48, high: 62 };
const full: MidiRange = { low: 43, high: 66 };
const seed = { comfortable, full };

function stat(midi: number, alpha: number, beta: number, extra: Partial<NoteStat> = {}): NoteStat {
  return { midi, alpha, beta, n: 0, sumAbsCents: 0, biasCents: 0, lastSeen: null, ...extra };
}

function statsOf(...list: NoteStat[]): Map<number, NoteStat> {
  return new Map(list.map((s) => [s.midi, s]));
}

const event = (targetMidi: number, score: number, durMs = 300, meanCents?: number) => ({
  targetMidi,
  durMs,
  score,
  ...(meanCents === undefined ? {} : { meanCents }),
});

describe("priorFor", () => {
  test("priors per band", () => {
    expect(priorFor(48, comfortable, full)).toEqual({ alpha: 3, beta: 1 });
    expect(priorFor(55, comfortable, full)).toEqual({ alpha: 3, beta: 1 });
    expect(priorFor(62, comfortable, full)).toEqual({ alpha: 3, beta: 1 });
    expect(priorFor(47, comfortable, full)).toEqual({ alpha: 1, beta: 2 });
    expect(priorFor(43, comfortable, full)).toEqual({ alpha: 1, beta: 2 });
    expect(priorFor(66, comfortable, full)).toEqual({ alpha: 1, beta: 2 });
    expect(priorFor(42, comfortable, full)).toEqual({ alpha: 0.5, beta: 3 });
    expect(priorFor(67, comfortable, full)).toEqual({ alpha: 0.5, beta: 3 });
  });

  test("no range at all means every note is outside", () => {
    expect(priorFor(55, null, null)).toEqual({ alpha: 0.5, beta: 3 });
    expect(priorFor(55, null, full)).toEqual({ alpha: 1, beta: 2 });
  });
});

describe("applyEvents", () => {
  test("a 300 ms event with score 0.8 adds a hit", () => {
    const out = applyEvents(statsOf(stat(55, 3, 1)), [event(55, 0.8)], seed, NOW);
    expect(out.get(55)).toMatchObject({ alpha: 4, beta: 1, n: 1, lastSeen: NOW });
  });

  test("score 0.6 adds a miss; exactly 0.7 is a hit", () => {
    const out = applyEvents(statsOf(stat(55, 3, 1)), [event(55, 0.6), event(55, 0.7)], seed, NOW);
    expect(out.get(55)).toMatchObject({ alpha: 4, beta: 2, n: 2 });
  });

  test("a 200 ms event is ignored; 250 ms counts", () => {
    const stored = statsOf(stat(55, 3, 1));
    const short = applyEvents(stored, [event(55, 0.9, 200), event(55, 0.9, 249)], seed, NOW);
    expect(short.get(55)).toEqual(stat(55, 3, 1));
    expect(short.has(55)).toBe(true);
    const edge = applyEvents(stored, [event(55, 0.9, 250)], seed, NOW);
    expect(edge.get(55)).toMatchObject({ alpha: 4, n: 1 });
  });

  test("an event with a non-finite target or duration is skipped", () => {
    const stored = statsOf(stat(55, 3, 1));
    const out = applyEvents(
      stored,
      [
        event(Number.NaN, 0.9),
        event(Number.POSITIVE_INFINITY, 0.9),
        event(55, 0.9, Number.NaN),
        event(55, 0.9, Number.POSITIVE_INFINITY),
      ],
      seed,
      NOW,
    );
    expect([...out.keys()]).toEqual([55]);
    expect(out.get(55)).toBe(stored.get(55));
  });

  test("the target is rounded to the nearest semitone", () => {
    const out = applyEvents(new Map(), [event(57.4, 0.9), event(57.6, 0.1)], seed, NOW);
    expect(out.get(57)).toMatchObject({ alpha: 4, beta: 1, n: 1 });
    expect(out.get(58)).toMatchObject({ alpha: 3, beta: 2, n: 1 });
    expect(out.has(57.4)).toBe(false);
  });

  test("a note with no stored row starts at its prior; only notes with events get rows", () => {
    const out = applyEvents(new Map(), [event(45, 0.9), event(70, 0.1)], seed, NOW);
    expect(out.get(45)).toEqual({
      midi: 45,
      alpha: 2,
      beta: 2,
      n: 1,
      sumAbsCents: 0,
      biasCents: 0,
      lastSeen: NOW,
    });
    expect(out.get(70)).toMatchObject({ alpha: 0.5, beta: 4 });
    expect([...out.keys()].sort()).toEqual([45, 70]);
  });

  test("an untouched note keeps its stored values (the same object)", () => {
    const untouched = stat(50, 2.5, 1.5, { n: 4, lastSeen: "2026-12-01T00:00:00.000Z" });
    const stored = statsOf(untouched, stat(55, 3, 1));
    const out = applyEvents(stored, [event(55, 0.9)], seed, NOW);
    expect(out.get(50)).toBe(untouched);
    expect(out.get(55)).not.toBe(stored.get(55));
  });

  test("does not mutate its input", () => {
    const stored = statsOf(stat(55, 3, 1));
    applyEvents(stored, [event(55, 0.9, 300, 20)], seed, NOW);
    expect(stored.get(55)).toEqual(stat(55, 3, 1));
  });

  test("cents bookkeeping: sum of |mean| and the running mean of the signed mean", () => {
    const out = applyEvents(
      new Map(),
      [event(55, 0.9, 300, 20), event(55, 0.9, 300, -40), event(55, 0.1, 300)],
      seed,
      NOW,
    );
    // The event with no meanCents counts for n but not for the cents figures.
    expect(out.get(55)).toMatchObject({ n: 3, sumAbsCents: 60, biasCents: -10 });
  });

  test("the running bias carries on from the stored row", () => {
    const stored = statsOf(stat(55, 3, 1, { n: 2, sumAbsCents: 20, biasCents: 10 }));
    const out = applyEvents(stored, [event(55, 0.9, 300, 40)], seed, NOW);
    expect(out.get(55)).toMatchObject({ n: 3, sumAbsCents: 60, biasCents: 20 });
  });

  test("a score that is not a number is ignored", () => {
    const out = applyEvents(new Map(), [event(55, Number.NaN)], seed, NOW);
    expect(out.size).toBe(0);
  });

  test("property: never lowers α + β, and α + β grows by the number of counted events", async () => {
    await fc.assert(
      fc.property(
        fc.array(
          fc.record({
            targetMidi: fc.double({ min: 36, max: 80, noNaN: true }),
            durMs: fc.integer({ min: 0, max: 2000 }),
            score: fc.double({ min: 0, max: 1, noNaN: true }),
          }),
          { maxLength: 30 },
        ),
        (events) => {
          const stored = statsOf(stat(55, 3, 1), stat(60, 0.4, 2.2));
          const out = applyEvents(stored, events, seed, NOW);
          let before = 0;
          let after = 0;
          for (const [midi, s] of out) {
            const prior = stored.get(midi) ?? { ...priorFor(midi, comfortable, full) };
            expect(s.alpha + s.beta).toBeGreaterThanOrEqual(prior.alpha + prior.beta);
            expect(s.alpha).toBeGreaterThanOrEqual(prior.alpha);
            expect(s.beta).toBeGreaterThanOrEqual(prior.beta);
            before += prior.alpha + prior.beta;
            after += s.alpha + s.beta;
          }
          const counted = events.filter((e) => e.durMs >= 250).length;
          expect(after - before).toBeCloseTo(counted, 9);
        },
      ),
    );
  });
});

describe("decay", () => {
  test("two weeks multiply α and β by 0.9409 and leave the rest", () => {
    const s = stat(55, 10, 4, { n: 7, sumAbsCents: 80, biasCents: -5, lastSeen: NOW });
    const out = decay(statsOf(s), 2);
    const d = out.get(55)!;
    expect(d.alpha).toBeCloseTo(9.409, 10);
    expect(d.beta).toBeCloseTo(3.7636, 10);
    expect(d).toMatchObject({ n: 7, sumAbsCents: 80, biasCents: -5, lastSeen: NOW });
    expect(s.alpha).toBe(10);
  });

  test("zero weeks changes nothing", () => {
    expect(decay(statsOf(stat(55, 10, 4)), 0).get(55)).toEqual(stat(55, 10, 4));
  });

  test("property: decay is multiplicative and keeps the posterior mean", async () => {
    await fc.assert(
      fc.property(
        fc.double({ min: 0.01, max: 100, noNaN: true }),
        fc.double({ min: 0.01, max: 100, noNaN: true }),
        fc.integer({ min: 0, max: 20 }),
        fc.integer({ min: 0, max: 20 }),
        (alpha, beta, a, b) => {
          const stats = statsOf(stat(55, alpha, beta));
          const twice = decay(decay(stats, a), b).get(55)!;
          const once = decay(stats, a + b).get(55)!;
          expect(twice.alpha).toBeCloseTo(once.alpha, 9);
          expect(twice.beta).toBeCloseTo(once.beta, 9);
          expect(hitProb(once)).toBeCloseTo(alpha / (alpha + beta), 9);
        },
      ),
    );
  });
});

describe("hitProb", () => {
  test("is the posterior mean", () => {
    expect(hitProb(stat(55, 3, 1))).toBe(0.75);
    expect(hitProb(stat(55, 0.5, 3))).toBeCloseTo(0.142857, 6);
  });
});

describe("learnedComfortable", () => {
  test("a span with means ≥ 0.70 and α + β ≥ 6 wins", () => {
    const stats = statsOf(
      stat(50, 5, 1),
      stat(51, 4.2, 1.8), // mean exactly 0.70
      stat(52, 7, 2),
      stat(53, 3, 4), // confident, but below 0.70
      stat(54, 8, 1),
    );
    expect(learnedComfortable(stats, null)).toEqual({ low: 50, high: 52 });
  });

  test("notes with α + β < 6 fall back to range-test membership", () => {
    // 48–52 from the test; 53 and 54 learned as comfortable; 50 has thin data but a low mean.
    const stats = statsOf(stat(50, 1, 3), stat(53, 6, 1), stat(54, 6, 1), stat(55, 2, 1));
    expect(learnedComfortable(stats, { low: 48, high: 52 })).toEqual({ low: 48, high: 54 });
  });

  test("confident evidence overrides range-test membership both ways", () => {
    // 50 is in the test's range but the learner keeps missing it: the span breaks there.
    const stats = statsOf(stat(50, 2, 6), stat(56, 7, 1));
    expect(learnedComfortable(stats, { low: 45, high: 55 })).toEqual({ low: 51, high: 56 });
  });

  test("a gap breaks contiguity; ties go to the lower span", () => {
    const stats = statsOf(
      stat(40, 6, 1),
      stat(41, 6, 1),
      stat(43, 6, 1),
      stat(44, 6, 1),
      stat(46, 6, 1),
    );
    expect(learnedComfortable(stats, null)).toEqual({ low: 40, high: 41 });
  });

  test("null when no semitone qualifies", () => {
    expect(learnedComfortable(new Map(), null)).toBeNull();
    expect(learnedComfortable(statsOf(stat(50, 1, 8)), null)).toBeNull();
    expect(learnedComfortable(statsOf(stat(50, 3, 1)), null)).toBeNull();
  });

  test("no stats falls back to the range test's comfortable range", () => {
    expect(learnedComfortable(new Map(), { low: 48, high: 62 })).toEqual({ low: 48, high: 62 });
  });
});

describe("stretchHigh", () => {
  test("is the comfortable top + 2", () => {
    expect(stretchHigh({ low: 48, high: 62 })).toBe(64);
    expect(stretchHigh(null)).toBeNull();
  });
});
