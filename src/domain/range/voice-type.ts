/**
 * Likely voice type from the comfortable range (spec §6.2 with the Week 3 deviation, ADR-0003).
 * Pure. Male bands only for the MVP (spec §2.1). Used for labels and reference-tone octaves only,
 * never to gate content.
 *
 * Rule: the comfortable range's midpoint m = (low + high) / 2 and its distance to each band centre.
 * "likely X" when the nearest centre is at least 1.0 semitone closer than the second nearest,
 * otherwise "between X and Y" (the two nearest, nearest first; ties keep bass, baritone, tenor
 * order). No type when the comfortable range is narrower than 5 semitones.
 */
import type { MidiRange, RangeAnalysis } from "./analyse";

export type VoiceTypeId = "bass" | "baritone" | "tenor";

export type VoiceTypeGuess =
  | { kind: "likely"; type: VoiceTypeId }
  | { kind: "between"; types: [VoiceTypeId, VoiceTypeId] }
  | { kind: "none" };

/** Bass E2–E4 (40–64), baritone A2–A4 (45–69), tenor C3–C5 (48–72). */
export const VOICE_BAND_CENTRES: Record<VoiceTypeId, number> = {
  bass: 52,
  baritone: 57,
  tenor: 60,
};

const ORDER: readonly VoiceTypeId[] = ["bass", "baritone", "tenor"];
const MIN_WIDTH = 5;
const LIKELY_MARGIN = 1;

export function guessVoiceType(
  comfortable: MidiRange | null,
): VoiceTypeGuess & { distances: Record<VoiceTypeId, number> | null } {
  if (comfortable === null) return { kind: "none", distances: null };
  const m = (comfortable.low + comfortable.high) / 2;
  const distances: Record<VoiceTypeId, number> = {
    bass: Math.abs(m - VOICE_BAND_CENTRES.bass),
    baritone: Math.abs(m - VOICE_BAND_CENTRES.baritone),
    tenor: Math.abs(m - VOICE_BAND_CENTRES.tenor),
  };
  if (comfortable.high - comfortable.low < MIN_WIDTH) return { kind: "none", distances };
  const [first, second] = [...ORDER].sort((a, b) => distances[a] - distances[b]) as [
    VoiceTypeId,
    VoiceTypeId,
    VoiceTypeId,
  ];
  if (distances[second] - distances[first] >= LIKELY_MARGIN) {
    return { kind: "likely", type: first, distances };
  }
  return { kind: "between", types: [first, second], distances };
}

/**
 * The voice type to claim from a range test. Only a comfortable range measured from sustains
 * supports one: with thin data the fallback comfortable-range rule applies and no voice type is
 * claimed (Week 3 plan, Task 3).
 */
export function voiceTypeFor(
  analysis: RangeAnalysis,
): VoiceTypeGuess & { distances: Record<VoiceTypeId, number> | null } {
  if (analysis.comfortableSource !== "sustains") return { kind: "none", distances: null };
  return guessVoiceType(analysis.comfortable);
}
