import { describe, expect, test } from "vitest";
import { strainFlag } from "../../../src/domain/range/strain";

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
    sdCents: 45,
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
    expect(strainFlag(result({ sdCents: 20 }), ctx())).toBe(false);
  });

  test("unsteady but only 5 dB louder does not fire", () => {
    expect(strainFlag(result({ meanRmsDb: MEDIAN_DB + 5 }), ctx())).toBe(false);
  });

  test("the thresholds: 6 dB counts, σ 40 does not", () => {
    expect(strainFlag(result({ meanRmsDb: MEDIAN_DB + 6 }), ctx())).toBe(true);
    expect(strainFlag(result({ sdCents: 40 }), ctx())).toBe(false);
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
    const quiet = result({ meanRmsDb: null, sdCents: null, stableMidi: null });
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
