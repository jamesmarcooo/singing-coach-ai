import { describe, expect, test } from "vitest";
import {
  guessVoiceType,
  VOICE_BAND_CENTRES,
  voiceTypeFor,
} from "../../../src/domain/range/voice-type";

describe("guessVoiceType", () => {
  test("band centres", () => {
    expect(VOICE_BAND_CENTRES).toEqual({ bass: 52, baritone: 57, tenor: 60 });
  });

  test("48–62 → likely baritone", () => {
    expect(guessVoiceType({ low: 48, high: 62 })).toEqual({
      kind: "likely",
      type: "baritone",
      distances: { bass: 3, baritone: 2, tenor: 5 },
    });
  });

  test("52–67 → likely tenor", () => {
    expect(guessVoiceType({ low: 52, high: 67 })).toMatchObject({ kind: "likely", type: "tenor" });
  });

  test("47–62 → between bass and baritone", () => {
    expect(guessVoiceType({ low: 47, high: 62 })).toEqual({
      kind: "between",
      types: ["bass", "baritone"],
      distances: { bass: 2.5, baritone: 2.5, tenor: 5.5 },
    });
  });

  test("nearest first in 'between'", () => {
    // midpoint 58: baritone 1, tenor 2 → 1.0 apart → likely; midpoint 58.5: baritone 1.5, tenor 1.5.
    expect(guessVoiceType({ low: 51, high: 65 })).toMatchObject({
      kind: "likely",
      type: "baritone",
    });
    expect(guessVoiceType({ low: 52, high: 65 })).toMatchObject({
      kind: "between",
      types: ["baritone", "tenor"],
    });
    // midpoint 59: tenor 1, baritone 2 → 1.0 apart → likely tenor.
    expect(guessVoiceType({ low: 52, high: 66 })).toMatchObject({ kind: "likely", type: "tenor" });
  });

  test("45–58 → likely bass", () => {
    expect(guessVoiceType({ low: 45, high: 58 })).toMatchObject({ kind: "likely", type: "bass" });
  });

  test("narrow range claims no voice type", () => {
    expect(guessVoiceType({ low: 55, high: 59 })).toMatchObject({ kind: "none" });
    expect(guessVoiceType({ low: 55, high: 60 }).kind).not.toBe("none");
  });

  test("no comfortable range → none, no distances", () => {
    expect(guessVoiceType(null)).toEqual({ kind: "none", distances: null });
  });
});

describe("voiceTypeFor", () => {
  const comfortable = { low: 48, high: 62 };
  const full = { low: 43, high: 66 };

  test("a comfortable range from sustains gets the guess for it", () => {
    expect(voiceTypeFor({ full, comfortable, comfortableSource: "sustains" })).toEqual(
      guessVoiceType(comfortable),
    );
  });

  test("thin data (the fallback rule) claims no voice type", () => {
    expect(voiceTypeFor({ full, comfortable, comfortableSource: "fallback" })).toEqual({
      kind: "none",
      distances: null,
    });
  });

  test("no range at all claims no voice type", () => {
    expect(voiceTypeFor({ full: null, comfortable: null, comfortableSource: null })).toEqual({
      kind: "none",
      distances: null,
    });
  });
});
