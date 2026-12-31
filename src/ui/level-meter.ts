/** Level meter scale (spec M1): rms dBFS from −90 (empty) to 0 (full). */
export const LEVEL_MIN_DB = -90;
export const LEVEL_MAX_DB = 0;

/** Maps an rms level in dBFS to a 0–100 bar width, clamped; NaN reads as silence. */
export function levelPercent(db: number): number {
  if (Number.isNaN(db)) return 0;
  const p = ((db - LEVEL_MIN_DB) / (LEVEL_MAX_DB - LEVEL_MIN_DB)) * 100;
  return Math.min(100, Math.max(0, p));
}
