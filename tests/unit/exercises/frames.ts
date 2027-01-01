/** Synthetic EngineFrames at the engine's hop (128 samples at 48 kHz). */
import type { EngineFrame } from "../../../src/domain/pitch/engine";

export const HOP = 128 / 48000;

/** `count` frames starting at frame index `from`; midi null = unvoiced. */
export function frames(midi: number | null, count: number, from = 0, hop = HOP): EngineFrame[] {
  return Array.from({ length: count }, (_, i) => {
    const t = (from + i) * hop;
    return {
      t,
      emittedAt: t + 0.0107,
      voiced: midi !== null,
      midi,
      clarity: midi === null ? 0 : 0.95,
      rms: -20,
    };
  });
}

/** Consecutive segments as [midi, frameCount] pairs. */
export function segments(...parts: [number | null, number][]): EngineFrame[] {
  const out: EngineFrame[] = [];
  for (const [midi, count] of parts) out.push(...frames(midi, count, out.length));
  return out;
}

/** Frames needed to cover `sec`. */
export const n = (sec: number): number => Math.round(sec / HOP);
