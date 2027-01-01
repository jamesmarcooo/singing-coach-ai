import { describe, expect, it } from "vitest";
import { isFakeSinger } from "../../../src/debug";

describe("isFakeSinger", () => {
  it("reads the baritone, tenor and silent singers", () => {
    expect(isFakeSinger("?debug=1&singer=baritone")).toEqual({
      comfortable: { low: 48, high: 62 },
      full: { low: 43, high: 66 },
      speakingMidi: 50,
    });
    expect(isFakeSinger("?singer=tenor&debug=1")).toEqual({
      comfortable: { low: 52, high: 67 },
      full: { low: 48, high: 70 },
      speakingMidi: 55,
    });
    expect(isFakeSinger("?debug=1&singer=silent")).toBe("silent");
  });

  it("is null for an unknown or missing singer, and outside debug mode", () => {
    expect(isFakeSinger("?debug=1&singer=soprano")).toBeNull();
    expect(isFakeSinger("?debug=1&singer=toString")).toBeNull();
    expect(isFakeSinger("?debug=1")).toBeNull();
    expect(isFakeSinger("?singer=baritone")).toBeNull();
    expect(isFakeSinger("?debug=0&singer=baritone")).toBeNull();
  });
});
