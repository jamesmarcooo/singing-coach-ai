import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { analyseRange } from "../../../src/domain/range/analyse";
import type { StableNote, SustainResult } from "../../../src/domain/range/stable";

let n = 0;
function note(runId: string, medianMidi: number): StableNote {
  const startT = n++;
  return { runId, startT, endT: startT + 0.5, medianMidi, sdCents: 10 };
}

function sustain(targetMidi: number, success: boolean, strained = false): SustainResult {
  return {
    runId: `s${targetMidi}-${n++}`,
    targetMidi,
    success,
    heldSec: success ? 2 : 0.8,
    stableMidi: targetMidi,
    sdCents: 10,
    meanRmsDb: -20,
    windowSdCents: 10,
    strained,
  };
}

/** Successful sustains on every semitone from low to high. */
function sustains(low: number, high: number): SustainResult[] {
  return Array.from({ length: high - low + 1 }, (_, i) => sustain(low + i, true));
}

/** Stable notes at both ends, each seen in two runs. */
function twoRunEnds(low: number, high: number): StableNote[] {
  return [note("a", low), note("a", high), note("b", low + 0.1), note("b", high - 0.2)];
}

describe("analyseRange: full range", () => {
  test("full range is [min, max] of supported medians, rounded", () => {
    const r = analyseRange(twoRunEnds(43.2, 66.1), sustains(48, 62));
    expect(r.full).toEqual({ low: 43, high: 66 });
  });

  test("a single-run outlier extreme is ignored", () => {
    const stable = [...twoRunEnds(43, 66), note("c", 75), note("c", 75.3), note("d", 36)];
    expect(analyseRange(stable, []).full).toEqual({ low: 43, high: 66 });
  });

  test("an extreme supported by another run within 1 semitone counts", () => {
    const stable = [...twoRunEnds(43, 66), note("c", 70), note("d", 69.2)];
    expect(analyseRange(stable, []).full).toEqual({ low: 43, high: 70 });
  });

  test("support further than 1 semitone away does not count", () => {
    const stable = [...twoRunEnds(43, 66), note("c", 70), note("d", 68.8)];
    expect(analyseRange(stable, []).full).toEqual({ low: 43, high: 66 });
  });

  test("octave-low answers from two attempts widen the full range", () => {
    const stable = [...twoRunEnds(43, 66), note("sustain-1", 38.1), note("sustain-2", 37.9)];
    const s = [...sustains(48, 62), sustain(50 + 12, false)];
    expect(analyseRange(stable, s).full).toEqual({ low: 38, high: 66 });
  });

  test("no supported notes and no successes: no full range, no comfortable range", () => {
    expect(analyseRange([note("a", 50)], [])).toEqual({
      full: null,
      comfortable: null,
      comfortableSource: null,
    });
    expect(analyseRange([], [])).toEqual({
      full: null,
      comfortable: null,
      comfortableSource: null,
    });
  });
});

describe("analyseRange: comfortable sits inside full (ADR-0003 D7)", () => {
  test("≥ 3 successes with no supported stable notes → full equals comfortable", () => {
    expect(analyseRange([note("a", 50)], sustains(48, 52))).toEqual({
      full: { low: 48, high: 52 },
      comfortable: { low: 48, high: 52 },
      comfortableSource: "sustains",
    });
  });

  test("a success whose stable median rounds below its target still widens full to cover it", () => {
    // Stable notes reach 62 at most; the 63 sustain succeeded 60 cents flat (median 62.4 → 62).
    const flat63: SustainResult = { ...sustain(63, true), stableMidi: 62.4 };
    const stable = [...twoRunEnds(43, 62), note("x", 62.4), note("y", 62.3)];
    const r = analyseRange(stable, [...sustains(48, 62), flat63]);
    expect(r.comfortable).toEqual({ low: 48, high: 63 });
    expect(r.full).toEqual({ low: 43, high: 63 });
  });

  test("full is widened at the low end too", () => {
    const r = analyseRange(twoRunEnds(50, 66), sustains(48, 55));
    expect(r.full).toEqual({ low: 48, high: 66 });
  });

  test("property: comfortable (when present) always sits inside full", async () => {
    const stableArb = fc.array(
      fc.record({
        runId: fc.constantFrom("a", "b", "c", "d", "e"),
        medianMidi: fc.double({ min: 30, max: 85, noNaN: true }),
      }),
      { maxLength: 30 },
    );
    const sustainArb = fc.array(
      fc.record({
        targetMidi: fc.integer({ min: 30, max: 85 }),
        success: fc.boolean(),
        strained: fc.boolean(),
        stableMidi: fc.option(fc.double({ min: 18, max: 86, noNaN: true })),
      }),
      { maxLength: 40 },
    );
    // fast-check 5 returns a promise from assert: without await a failure is only an unhandled rejection.
    await fc.assert(
      fc.property(stableArb, sustainArb, (st, su) => {
        const stable = st.map((x, i) => ({ ...x, startT: i, endT: i + 0.5, sdCents: 10 }));
        const sus = su.map((x, i) => ({
          ...x,
          runId: `s${i}`,
          heldSec: 2,
          sdCents: 10,
          meanRmsDb: -20,
          windowSdCents: 10,
        }));
        const r = analyseRange(stable, sus);
        if (r.comfortable === null) return r.comfortableSource === null;
        return (
          r.full !== null &&
          r.full.low <= r.comfortable.low &&
          r.comfortable.low <= r.comfortable.high &&
          r.comfortable.high <= r.full.high
        );
      }),
      { numRuns: 500 },
    );
  });
});

describe("analyseRange: comfortable range", () => {
  test("comfortable is the widest contiguous span of successful, unstrained sustains", () => {
    const s = [
      ...sustains(48, 52),
      sustain(53, false),
      sustain(53, false),
      ...sustains(54, 62),
      sustain(63, true, true),
    ];
    const r = analyseRange(twoRunEnds(43, 66), s);
    expect(r.comfortable).toEqual({ low: 54, high: 62 });
    expect(r.comfortableSource).toBe("sustains");
  });

  test("a failure then a success on retry counts the semitone", () => {
    const s = [...sustains(48, 50), sustain(51, false), sustain(51, true), ...sustains(52, 53)];
    expect(analyseRange(twoRunEnds(43, 66), s).comfortable).toEqual({ low: 48, high: 53 });
  });

  test("thin sustain data uses the fallback", () => {
    const r = analyseRange(twoRunEnds(48, 60), [
      sustain(50, true),
      sustain(51, true),
      sustain(52, false),
    ]);
    expect(r.full).toEqual({ low: 48, high: 60 });
    expect(r.comfortable).toEqual({ low: 51, high: 57 });
    expect(r.comfortableSource).toBe("fallback");
  });

  test("strained successes do not count towards the 3", () => {
    const s = [sustain(50, true), sustain(51, true), sustain(52, true, true)];
    expect(analyseRange(twoRunEnds(48, 60), s).comfortableSource).toBe("fallback");
  });

  test("full width 6 → comfortable = full", () => {
    const r = analyseRange(twoRunEnds(50, 56), []);
    expect(r.comfortable).toEqual({ low: 50, high: 56 });
    expect(r.comfortableSource).toBe("fallback");
  });

  test("full width 7 is shrunk", () => {
    expect(analyseRange(twoRunEnds(50, 57), []).comfortable).toEqual({ low: 53, high: 54 });
  });

  test("3 successful semitones are enough for sustains", () => {
    const r = analyseRange(twoRunEnds(43, 66), sustains(50, 52));
    expect(r).toMatchObject({ comfortable: { low: 50, high: 52 }, comfortableSource: "sustains" });
  });
});
