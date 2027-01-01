/**
 * The range test's flow (journey J2, Week 3 plan Task 7): the states the screen moves through and
 * the pure pieces it needs (the H2 gate, timings, the speaking note, the attempt rows). The
 * screen (`screens/RangeTest.tsx`) does the I/O.
 */
import type { NewAttempt, NewNoteEvent } from "../db/repo";
import type { EngineFrame } from "../domain/pitch/engine";
import type { ProtocolStep } from "../domain/range/protocol";
import type { SustainResult } from "../domain/range/stable";

export type SustainStep = Extract<ProtocolStep, { phase: "up" | "down" }>;

export type RangeFlowState =
  | { step: "locked" }
  | { step: "intro" }
  | { step: "speak" }
  /** `breathe`: the breath before the siren's window opens (voice-coach E12). */
  | { step: "siren"; index: 0 | 1 | 2 | 3; breathe: boolean }
  /** `stage`: the reference tone is playing ("listen"), or the window to hold is open ("hold"). */
  | { step: "sustain"; protocol: SustainStep; stage: "listen" | "hold" }
  | { step: "cooldown" }
  | { step: "saving" }
  | { step: "error"; reason: "mic" | "db" };

/** H2: the range test opens only if a warm-up ended at most this long ago. */
export const WARMUP_FRESH_MS = 30 * 60_000;
/**
 * A warm-up end this far in the future still counts (the stored end is the card's start plus its
 * measured length, so it can land a moment after "now"). Further ahead it doesn't, so a wrong clock
 * can't keep the test open.
 */
const FUTURE_SLACK_MS = 60_000;

/** "locked" unless the warm-up ended ≤ 30 min ago (H2). */
export function initialRangeState(lastWarmupEndIso: string | null, nowIso: string): RangeFlowState {
  if (lastWarmupEndIso === null) return { step: "locked" };
  const age = Date.parse(nowIso) - Date.parse(lastWarmupEndIso);
  if (!Number.isFinite(age) || age > WARMUP_FRESH_MS || age < -FUTURE_SLACK_MS) {
    return { step: "locked" };
  }
  return { step: "intro" };
}

export type RangeTimings = {
  speakSec: number;
  /** A breath before each siren: its card shows with "Take a breath…" (voice-coach E12). */
  sirenLeadSec: number;
  sirenSec: number;
  /** The window to hold each sustain. */
  windowSec: number;
  /** The reference tone before each sustain. */
  toneMs: number;
};

const TIMINGS: RangeTimings = {
  speakSec: 5,
  sirenLeadSec: 1.5,
  sirenSec: 6,
  windowSec: 3.5,
  toneMs: 1000,
};
/**
 * `?debug=1&fast=1` (e2e): shorter captures. The tone keeps its length and the window still has
 * room for the 1.5 s hold after the onset; a siren keeps its 0.5 s holds at each end.
 */
const FAST_TIMINGS: RangeTimings = {
  speakSec: 2,
  sirenLeadSec: 0.3,
  sirenSec: 3,
  windowSec: 2.5,
  toneMs: 1000,
};

export function rangeTimings(fast: boolean): RangeTimings {
  return fast ? FAST_TIMINGS : TIMINGS;
}

export const SIREN_COUNT = 4;
/** Sirens 0 and 1 go up, 2 and 3 come down. */
export const sirenGoesUp = (index: number): boolean => index < 2;

/**
 * "That's enough" during siren `index`: the upward sirens give way to the downward ones, and the
 * downward ones to the sustains.
 */
export function afterEnough(index: number): 2 | "sustains" {
  return sirenGoesUp(index) ? 2 : "sustains";
}

/** Taps on "That's enough" this soon after the last one are part of the same press. */
const ENOUGH_GUARD_MS = 500;

/**
 * Whether a tap on "That's enough" counts. Each accepted tap ends a phase and the next is ready at
 * once, so without this a double tap would end two.
 */
export function acceptsEnough(lastAcceptedMs: number | null, nowMs: number): boolean {
  return lastAcceptedMs === null || nowMs - lastAcceptedMs >= ENOUGH_GUARD_MS;
}

const SPEAK_LOW = 40;
const SPEAK_HIGH = 60;
const DEFAULT_SPEAKING_MIDI = 50;
/** Less voiced time than this in the speaking probe is "too little voice". */
const MIN_SPEAK_VOICED_SEC = 0.5;

const clampSpeaking = (midi: number) => Math.min(SPEAK_HIGH, Math.max(SPEAK_LOW, Math.round(midi)));

/**
 * The speaking note from the probe: the rounded median voiced MIDI, clamped to 40–60. With too
 * little voice, the profile's speaking note (kept whole and in 40–60), else 50.
 */
export function speakingMidiFrom(
  frames: readonly EngineFrame[],
  profileSpeakingMidi: number | null,
): number {
  const voiced = frames.flatMap((f) => (f.voiced && f.midi !== null ? [f.midi] : []));
  const hopSec = frames.length > 1 ? (frames.at(-1)!.t - frames[0]!.t) / (frames.length - 1) : 0;
  if (voiced.length * hopSec >= MIN_SPEAK_VOICED_SEC) {
    voiced.sort((a, b) => a - b);
    return clampSpeaking(voiced[(voiced.length - 1) >> 1]!);
  }
  return profileSpeakingMidi !== null && Number.isFinite(profileSpeakingMidi)
    ? clampSpeaking(profileSpeakingMidi)
    : DEFAULT_SPEAKING_MIDI;
}

/**
 * The ease-off message a sustain's result calls for: a strained result ends its phase (H5), so the
 * learner hears that the high (or low) notes are done for today. Null otherwise.
 */
export function easeOffAfter(
  step: SustainStep,
  result: Pick<SustainResult, "strained">,
): "high" | "low" | null {
  if (!result.strained) return null;
  return step.phase === "up" ? "high" : "low";
}

/**
 * A sustain attempt's row, the note event it would give the voice model (null if silent), and the
 * target and strain flag `saveAttempts` needs.
 */
export type SustainRecord = {
  attempt: NewAttempt;
  note: NewNoteEvent | null;
  targetMidi: number;
  strained: boolean;
};

/**
 * One sustain attempt as stored: a `kind: "range"` attempt, scored 1 for a success and 0
 * otherwise, with a candidate note event for the voice model. A silent attempt (under 0.3 s of
 * voice after the onset: no window σ) has none, since silence says nothing about the note
 * (voice-coach E15); its row still counts. Cents are kept only for a success, so an answer an
 * octave away never shifts the voice model's bias. `saveAttempts` picks which candidates are kept.
 */
export function sustainRecord(input: {
  sessionId: number;
  phase: "up" | "down";
  attempt: 1 | 2;
  startedAt: string;
  durationMs: number;
  toneMs: number;
  windowSec: number;
  result: SustainResult;
}): SustainRecord {
  const { result } = input;
  const score = result.success ? 1 : 0;
  const cents =
    result.success && result.stableMidi !== null
      ? (result.stableMidi - result.targetMidi) * 100
      : null;
  const sd = result.success ? result.sdCents : null;
  const voiced = result.windowSdCents !== null;
  return {
    targetMidi: result.targetMidi,
    strained: result.strained,
    attempt: {
      sessionId: input.sessionId,
      kind: "range",
      exerciseId: "RANGE",
      startedAt: input.startedAt,
      durationMs: input.durationMs,
      hitRate: score,
      ...(sd !== null ? { stabilitySdCents: sd } : {}),
      params: {
        targetMidi: result.targetMidi,
        phase: input.phase,
        attempt: input.attempt,
        heldSec: result.heldSec,
        stableMidi: result.stableMidi,
        strained: result.strained,
      },
    },
    note: voiced
      ? {
          targetMidi: result.targetMidi,
          startMs: input.toneMs,
          durMs: Math.round(input.windowSec * 1000),
          score,
          ...(cents !== null ? { meanCents: cents } : {}),
          ...(sd !== null ? { sdCents: sd } : {}),
        }
      : null,
  };
}

/**
 * The attempts to save: every row, in order, with at most one note event per semitone per test,
 * on the last voiced attempt at that note (voice-coach E16). The retry is a second chance, not a
 * second sample, so a hit after a slow start counts once as a hit and two misses once as a miss.
 *
 * A note with any strain-flagged attempt gets no event at all (voice-coach ruling on qa M-6): a
 * flagged hit would raise the learned top and the stretch ceiling, which is the strain proxy
 * pushing (H5, hard rule 5); and the proxy errs towards false alarms, so it isn't a miss either.
 */
export function saveAttempts(
  records: readonly SustainRecord[],
): { attempt: NewAttempt; notes: NewNoteEvent[] }[] {
  const strained = new Set(records.filter((r) => r.strained).map((r) => r.targetMidi));
  const lastVoiced = new Map<number, number>();
  records.forEach((r, i) => {
    if (r.note !== null && !strained.has(r.targetMidi)) lastVoiced.set(r.targetMidi, i);
  });
  return records.map((r, i) => ({
    attempt: r.attempt,
    notes: r.note !== null && lastVoiced.get(r.targetMidi) === i ? [r.note] : [],
  }));
}
