/**
 * H5 strain proxy (spec §3.5). Pure. A laptop mic can't detect strain, so this is a conservative
 * proxy that only ever ends a phase of the range test; it never pushes the learner further.
 */
import type { ProtocolStep } from "./protocol";
import type { SustainResult } from "./stable";

/** "The top 3 semitones": the extreme itself and the 2 inside it. */
const NEAR_EXTREME_SEMITONES = 2;
const LOUDER_DB = 6;
const UNSTEADY_SD_CENTS = 40;
const MAX_CONSECUTIVE_FAILS = 3;

export type StrainContext = {
  phase: "up" | "down";
  /** The highest target reached so far going up (the lowest going down), this one included. */
  phaseExtremeMidi: number;
  /** Null until there is an earlier sustain to compare with. */
  sessionMedianRmsDb: number | null;
  /** Failed attempts in a row at this note, this one included. */
  consecutiveFailsAtNote: number;
};

/**
 * The session median for `sessionMedianRmsDb`: pass the sustains before the one being judged, from
 * both phases (never the sirens). Silent ones are skipped; null when none is left.
 */
export function medianRmsDb(previous: readonly SustainResult[]): number | null {
  const levels = previous.flatMap((r) => (r.meanRmsDb === null ? [] : [r.meanRmsDb]));
  if (levels.length === 0) return null;
  levels.sort((a, b) => a - b);
  const mid = levels.length >> 1;
  return levels.length % 2 === 1 ? levels[mid]! : (levels[mid - 1]! + levels[mid]!) / 2;
}

/**
 * The StrainContext for judging `result`, the outcome of `step`. `previous` is the sustains
 * recorded before it (the protocol's `results`). Targets only move outwards within a phase, so
 * the step's target is the extreme so far; a success resets the fail count, a fail counts as the
 * step's attempt number.
 */
export function strainContextFor(
  step: Extract<ProtocolStep, { phase: "up" | "down" }>,
  result: Pick<SustainResult, "success">,
  previous: readonly SustainResult[],
): StrainContext {
  return {
    phase: step.phase,
    phaseExtremeMidi: step.targetMidi,
    sessionMedianRmsDb: medianRmsDb(previous),
    consecutiveFailsAtNote: result.success ? 0 : step.attempt,
  };
}

/**
 * True when, within the 3 semitones at the extreme reached so far, the note is louder than the
 * session median by ≥ 6 dB while the whole window's σ is above 40 cents, or it has now failed ≥ 3 times in a row.
 * (The protocol ends a phase after 2 fails, so the last rule is a backstop.)
 */
export function strainFlag(result: Omit<SustainResult, "strained">, ctx: StrainContext): boolean {
  if (Math.abs(result.targetMidi - ctx.phaseExtremeMidi) > NEAR_EXTREME_SEMITONES) return false;
  if (ctx.consecutiveFailsAtNote >= MAX_CONSECUTIVE_FAILS) return true;
  const { meanRmsDb, windowSdCents } = result;
  if (ctx.sessionMedianRmsDb === null || meanRmsDb === null || windowSdCents === null) return false;
  return meanRmsDb >= ctx.sessionMedianRmsDb + LOUDER_DB && windowSdCents > UNSTEADY_SD_CENTS;
}
