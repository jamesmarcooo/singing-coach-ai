/**
 * Layout for the M8 piano-keyboard strip (spec §4.1 M8, Week 3 plan Task 8): where each key goes,
 * which range band it is in and, once there is enough data, its heat. Pure. Built in-house.
 */
import type { MidiRange } from "../../domain/range/analyse";
import { noteName } from "../../domain/pitch/notes";
import { hitProb, type NoteStat } from "../../domain/voice-model/model";

export type KeyCell = {
  midi: number;
  x: number;
  width: number;
  black: boolean;
  /** Only on the Cs and the ends of the full range. */
  label: string | null;
  band: "comfortable" | "full" | "none";
  /** The note's hit probability when α + β ≥ 6; null with less evidence. */
  heat: number | null;
};

const LOWEST_MIDI = 36;
const HIGHEST_MIDI = 84;
const NO_RANGE_SPAN: MidiRange = { low: 45, high: 69 };
const MARGIN_SEMITONES = 2;
const HEAT_WEIGHT = 6;
const BLACK_PITCH_CLASSES: ReadonlySet<number> = new Set([1, 3, 6, 8, 10]);
/** A black key's width, in white-key widths. */
const BLACK_WIDTH = 0.6;

const pitchClass = (midi: number) => ((midi % 12) + 12) % 12;
const clamp = (midi: number) => Math.min(HIGHEST_MIDI, Math.max(LOWEST_MIDI, midi));
const inRange = (midi: number, r: MidiRange | null) =>
  r !== null && midi >= r.low && midi <= r.high;

/** The keys to draw: the full range ± 2 semitones, within 36–84; 45–69 when there's no range. */
export function visibleSpan(full: MidiRange | null): MidiRange {
  if (full === null) return NO_RANGE_SPAN;
  return { low: clamp(full.low - MARGIN_SEMITONES), high: clamp(full.high + MARGIN_SEMITONES) };
}

/** One cell per semitone from `low` to `high`, left to right, fitted into `width`. */
export function keyboardLayout(opts: {
  low: number;
  high: number;
  width: number;
  full: MidiRange | null;
  comfortable: MidiRange | null;
  stats?: ReadonlyMap<number, NoteStat>;
}): KeyCell[] {
  const { low, high, width, full, comfortable, stats } = opts;

  // Positions in white-key widths first: a black key straddles the line between its neighbours.
  const keys: { midi: number; black: boolean; left: number; span: number }[] = [];
  let whites = 0;
  for (let midi = low; midi <= high; midi++) {
    const black = BLACK_PITCH_CLASSES.has(pitchClass(midi));
    const span = black ? BLACK_WIDTH : 1;
    keys.push({ midi, black, left: black ? whites - span / 2 : whites, span });
    if (!black) whites++;
  }
  const start = Math.min(...keys.map((k) => k.left));
  const unit = width / (Math.max(...keys.map((k) => k.left + k.span)) - start);

  return keys.map(({ midi, black, left, span }) => {
    const stat = stats?.get(midi);
    const labelled = pitchClass(midi) === 0 || midi === full?.low || midi === full?.high;
    return {
      midi,
      x: (left - start) * unit,
      width: span * unit,
      black,
      label: labelled ? noteName(midi) : null,
      band: inRange(midi, comfortable) ? "comfortable" : inRange(midi, full) ? "full" : "none",
      heat: stat !== undefined && stat.alpha + stat.beta >= HEAT_WEIGHT ? hitProb(stat) : null,
    };
  });
}
