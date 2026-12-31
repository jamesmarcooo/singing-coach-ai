/** What the live readout shows, so brief unvoiced gaps don't make it flicker. Pure. */

/** Through gaps up to this long, the last reading stays as it is. */
export const HOLD_SEC = 0.3;
/** After this long without a voiced frame, the listening cue replaces the reading. */
export const LISTEN_AFTER_SEC = 0.5;

export type LastVoiced = { midi: number; t: number };
export type ReadoutView =
  { kind: "listening" } | { kind: "reading"; midi: number; dimmed: boolean };

/**
 * @param latestT time of the newest frame (voiced or not), in the frames' clock
 * @param last the newest voiced frame, or null if none since Start
 */
export function readoutView(latestT: number | null, last: LastVoiced | null): ReadoutView {
  if (last === null) return { kind: "listening" };
  const gap = latestT === null ? 0 : latestT - last.t;
  if (gap >= LISTEN_AFTER_SEC) return { kind: "listening" };
  return { kind: "reading", midi: last.midi, dimmed: gap > HOLD_SEC };
}
