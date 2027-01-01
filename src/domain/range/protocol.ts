/**
 * Stepping protocol for the range test's sustains, with the H3 stops (spec §3.5, §6.2). Pure.
 *
 * Up first, one semitone at a time from speakingMidi itself (at most +maxUp), then down from
 * speakingMidi − 1 (at most −maxDown). A failed attempt is retried once. A phase ends on the
 * second fail at a note, on a strained result (H5; the caller computes it with `strainFlag`),
 * when the learner says "That's enough", or after the note at the step limit.
 *
 * Caller contract: each attempt is its own run, so give every attempt's SustainResult (and its
 * stable notes) a unique runId, retries included; the full-range support rule in `analyseRange`
 * needs evidence from different runs.
 */
import type { SustainResult } from "./stable";

const DEFAULT_MAX_UP = 18;
const DEFAULT_MAX_DOWN = 15;

export type EndReason = "two-fails" | "strain" | "learner-stop" | "limit";

export type ProtocolStep =
  | { phase: "up" | "down"; targetMidi: number; attempt: 1 | 2 }
  /** endedBy: the up phase's reason, then the down phase's. */
  | { phase: "done"; endedBy: EndReason[] };

export interface RangeProtocol {
  current(): ProtocolStep;
  /**
   * Takes the result of the current step and advances. Ignored once done, and when the result is for
   * another target (a window that was still finishing after "That's enough").
   */
  record(result: SustainResult): void;
  /** Ends the current phase. Ignored once done. */
  learnerStop(): void;
  /** Every recorded result, in order. */
  readonly results: readonly SustainResult[];
}

export function createRangeProtocol(opts: {
  speakingMidi: number;
  maxUp?: number;
  maxDown?: number;
}): RangeProtocol {
  const { speakingMidi, maxUp = DEFAULT_MAX_UP, maxDown = DEFAULT_MAX_DOWN } = opts;
  if (!Number.isInteger(speakingMidi)) {
    throw new RangeError(`speakingMidi must be a whole MIDI note, got ${speakingMidi}`);
  }
  for (const [name, value] of [
    ["maxUp", maxUp],
    ["maxDown", maxDown],
  ] as const) {
    if (!Number.isInteger(value) || value < 0) {
      throw new RangeError(`${name} must be a whole number ≥ 0, got ${value}`);
    }
  }
  const results: SustainResult[] = [];
  const endedBy: EndReason[] = [];
  let phase: "up" | "down" | "done" = "up";
  let targetMidi = speakingMidi;
  let attempt: 1 | 2 = 1;

  const endPhase = (reason: EndReason) => {
    endedBy.push(reason);
    if (phase === "up") {
      phase = "down";
      targetMidi = speakingMidi - 1;
      attempt = 1;
    } else {
      phase = "done";
    }
  };

  const nextNote = () => {
    const atLimit =
      phase === "up" ? targetMidi >= speakingMidi + maxUp : targetMidi <= speakingMidi - maxDown;
    if (atLimit) {
      endPhase("limit");
      return;
    }
    targetMidi += phase === "up" ? 1 : -1;
    attempt = 1;
  };

  return {
    current: () =>
      phase === "done" ? { phase, endedBy: [...endedBy] } : { phase, targetMidi, attempt },
    record(result) {
      if (phase === "done" || result.targetMidi !== targetMidi) return;
      results.push(result);
      if (result.strained) endPhase("strain");
      else if (result.success) nextNote();
      else if (attempt === 1) attempt = 2;
      else endPhase("two-fails");
    },
    learnerStop() {
      if (phase !== "done") endPhase("learner-stop");
    },
    results,
  };
}
