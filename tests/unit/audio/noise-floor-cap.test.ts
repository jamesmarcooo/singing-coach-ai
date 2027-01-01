import { describe, expect, it, vi } from "vitest";

const setNoiseFloor = vi.fn();
vi.mock("../../../src/domain/pitch/engine", () => ({
  createPitchEngine: () => ({ push: vi.fn(), reset: vi.fn(), setNoiseFloor }),
}));

const { createAudioEngine, NOISE_FLOOR_CAP_DB, appliedNoiseFloor } =
  await import("../../../src/audio/engine");

describe("noise floor cap (I1)", () => {
  it("is −60 dBFS, so the voicing gate is never above −48 dBFS", () => {
    expect(NOISE_FLOOR_CAP_DB).toBe(-60);
  });

  it("clamps a floor above the cap and keeps one below it", () => {
    expect(appliedNoiseFloor(-20)).toBe(-60);
    expect(appliedNoiseFloor(-60)).toBe(-60);
    expect(appliedNoiseFloor(-75)).toBe(-75);
    expect(appliedNoiseFloor(-120)).toBe(-120);
  });

  it("applies the capped floor in the engine's setNoiseFloor", () => {
    const engine = createAudioEngine();
    setNoiseFloor.mockClear();
    engine.setNoiseFloor(-20);
    expect(setNoiseFloor).toHaveBeenLastCalledWith(-60);
    engine.setNoiseFloor(-90);
    expect(setNoiseFloor).toHaveBeenLastCalledWith(-90);
  });
});
