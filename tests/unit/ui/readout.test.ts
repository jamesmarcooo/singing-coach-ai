import { describe, expect, test } from "vitest";
import { readoutView } from "../../../src/ui/pitch-line/readout";

describe("readoutView (hold through brief unvoiced gaps)", () => {
  test("listening when nothing voiced has been heard yet", () => {
    expect(readoutView(null, null)).toEqual({ kind: "listening" });
    expect(readoutView(3, null)).toEqual({ kind: "listening" });
  });

  test("shows the reading when the latest frame is the voiced one", () => {
    expect(readoutView(3, { midi: 57.3, t: 3 })).toEqual({
      kind: "reading",
      midi: 57.3,
      dimmed: false,
    });
  });

  test("keeps the last reading unchanged through a gap of up to 300 ms", () => {
    expect(readoutView(3.3, { midi: 57.3, t: 3 })).toEqual({
      kind: "reading",
      midi: 57.3,
      dimmed: false,
    });
  });

  test("dims the last reading between 300 and 500 ms", () => {
    expect(readoutView(3.4, { midi: 57.3, t: 3 })).toEqual({
      kind: "reading",
      midi: 57.3,
      dimmed: true,
    });
  });

  test("shows the listening cue after 500 ms without a voiced frame", () => {
    expect(readoutView(3.5, { midi: 57.3, t: 3 })).toEqual({ kind: "listening" });
    expect(readoutView(9, { midi: 57.3, t: 3 })).toEqual({ kind: "listening" });
  });

  test("a frame time that stepped back slightly still shows the reading", () => {
    expect(readoutView(2.995, { midi: 57.3, t: 3 })).toEqual({
      kind: "reading",
      midi: 57.3,
      dimmed: false,
    });
  });

  // ADR-0002 F-2: if frames stop arriving (mic or context lost), the readout must not freeze
  // on the last note. The third argument is wall-clock seconds since any frame arrived.
  test("shows the listening cue after more than 500 ms of wall clock without any frame", () => {
    expect(readoutView(3, { midi: 57.3, t: 3 }, 0.51)).toEqual({ kind: "listening" });
    expect(readoutView(3, { midi: 57.3, t: 3 }, 5)).toEqual({ kind: "listening" });
  });

  test("frames arriving within 500 ms of wall clock keep the reading", () => {
    expect(readoutView(3, { midi: 57.3, t: 3 }, 0.5)).toEqual({
      kind: "reading",
      midi: 57.3,
      dimmed: false,
    });
    expect(readoutView(3, { midi: 57.3, t: 3 }, 0)).toEqual({
      kind: "reading",
      midi: 57.3,
      dimmed: false,
    });
  });
});
