/** Edge cases for scoreMatch that reflect how the engine really emits frames (ADR-0002). */
import { describe, expect, it } from "vitest";
import { scoreMatch } from "../../../src/domain/exercises/match";
import { mulberry32 } from "../../../src/domain/random";
import type { EngineFrame } from "../../../src/domain/pitch/engine";
import { frames, HOP, n, segments } from "./frames";

const TARGET = 50;
const SR = 48000;

describe("scoreMatch edge cases", () => {
  it("is not broken by t stepping back 256 samples on entering low mode, or forward on exit", () => {
    const sung = frames(TARGET, n(0.7)).map((f, i) => {
      const shift = i >= 60 && i < 160 ? -256 / SR : 0;
      return { ...f, t: f.t + shift };
    });
    const result = scoreMatch(sung, TARGET, { windowStart: 0 });
    expect(result.hit).toBe(true);
    expect(result.timeToHitSec).toBe(0);
  });

  it("times a hit from tone end when the first 80 ms are muted (unvoiced)", () => {
    const sung = segments([null, n(0.08)], [TARGET, n(0.6)]);
    const result = scoreMatch(sung, TARGET, { windowStart: 0 });
    expect(result.hit).toBe(true);
    expect(result.timeToHitSec).toBeCloseTo(n(0.08) * HOP, 9);
  });

  it("does not hit when the qualifying run would end after the 4 s window", () => {
    // Sung from 3.7 s to 4.5 s: only 0.3 s of it lies inside the window.
    const sung = segments([null, n(3.7)], [TARGET, n(0.8)]);
    expect(scoreMatch(sung, TARGET, { windowStart: 0 }).hit).toBe(false);
  });

  it("silence with noisy unvoiced frames is always a gentle miss (seeded)", () => {
    const miss = { hit: false, timeToHitSec: null, meanAbsCents: null, voicedSec: 0 };
    for (let seed = 1; seed <= 50; seed++) {
      const gen = mulberry32(seed);
      const noisy: EngineFrame[] = frames(null, n(4)).map((f) => ({
        ...f,
        clarity: gen() * 0.8,
        rms: -60 + gen() * 20,
      }));
      expect(scoreMatch(noisy, 45 + Math.floor(gen() * 13), { windowStart: 0 })).toEqual(miss);
    }
  });

  it("ignores anything outside the window, and keeps its outputs bounded (seeded)", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const gen = mulberry32(seed);
      const windowStart = 1 + gen() * 2;
      const all: EngineFrame[] = [];
      let midi: number | null = null;
      for (let i = 0; i < n(8); i++) {
        if (gen() < 0.02) midi = gen() < 0.3 ? null : TARGET + (gen() - 0.5) * 30;
        all.push(...frames(midi, 1, i));
      }
      const inside = all.filter((f) => f.t >= windowStart && f.t <= windowStart + 4);
      const full = scoreMatch(all, TARGET, { windowStart });
      const trimmed = scoreMatch(inside, TARGET, { windowStart });
      expect(full).toEqual(trimmed);
      expect(full.voicedSec).toBeLessThanOrEqual(4 + HOP);
      expect(full.hit).toBe(full.timeToHitSec !== null);
      if (full.timeToHitSec !== null) {
        expect(full.timeToHitSec).toBeGreaterThanOrEqual(0);
        expect(full.timeToHitSec).toBeLessThanOrEqual(3.5 + 1e-9);
      }
      if (full.meanAbsCents !== null) expect(full.meanAbsCents).toBeLessThanOrEqual(600);
    }
  });
});
