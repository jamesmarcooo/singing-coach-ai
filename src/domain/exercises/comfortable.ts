/** The learner's comfortable root note, from a hummed capture. Pure. */
import type { EngineFrame } from "../pitch/engine";
import { EPSILON, frameHopSec } from "./match";

/** A2–A3: the register reference tones are played in. */
const MIN_ROOT_MIDI = 45;
const MAX_ROOT_MIDI = 57;

/** Rounded median voiced MIDI, clamped to 45–57; null if voiced time < minVoicedSec. */
export function comfortableRoot(
  frames: readonly EngineFrame[],
  opts: { minVoicedSec?: number } = {},
): number | null {
  const { minVoicedSec = 1 } = opts;
  const midis: number[] = [];
  for (const f of frames) if (f.voiced && f.midi !== null) midis.push(f.midi);
  if (midis.length === 0 || midis.length * frameHopSec(frames) < minVoicedSec - EPSILON) {
    return null;
  }
  midis.sort((a, b) => a - b);
  const mid = midis.length >> 1;
  const median = midis.length % 2 ? midis[mid]! : (midis[mid - 1]! + midis[mid]!) / 2;
  return Math.min(MAX_ROOT_MIDI, Math.max(MIN_ROOT_MIDI, Math.round(median)));
}
