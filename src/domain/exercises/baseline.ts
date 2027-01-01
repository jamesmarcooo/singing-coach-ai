/** The first-run pitch-match baseline (spec §3.2 P1 at level L0). Data only. */

/** The five targets, in semitones from the comfortable root, in the order they are played. */
export const MATCH_OFFSETS: readonly number[] = [0, 2, -3, 4, -1];
/** L0 tolerance, octave-folded. */
export const MATCH_TOL_CENTS = 100;
/** The root when no comfortable note was heard: D3. */
export const FALLBACK_ROOT_MIDI = 50;
/** Hum captures after the first that may come back empty before the fallback is used. */
export const HUM_RETRIES = 2;
