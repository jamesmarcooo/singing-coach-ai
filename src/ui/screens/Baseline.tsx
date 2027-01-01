import { useCallback, useEffect, useRef, useState } from "react";
import type { AudioEngine } from "../../audio/engine";
import { audioEngine } from "../../audio/engine-instance";
import type { Timbre, ToneGenerator } from "../../audio/tone";
import { toneGenerator } from "../../audio/tone-instance";
import { MicError, StartCancelledError, type MicErrorKind } from "../../audio/types";
import { debugSeed, isFastMode } from "../../debug";
import {
  FALLBACK_ROOT_MIDI,
  HUM_RETRIES,
  MATCH_OFFSETS,
  MATCH_TOL_CENTS,
} from "../../domain/exercises/baseline";
import { comfortableRoot } from "../../domain/exercises/comfortable";
import { scoreMatch, type MatchResult } from "../../domain/exercises/match";
import { createStaircase } from "../../domain/exercises/staircase";
import type { EngineFrame } from "../../domain/pitch/engine";
import { mulberry32 } from "../../domain/random";
import { en } from "../../i18n/en";
import { MicFallbackNotice, useMicFellBack } from "../mic-fallback";
import { navigate } from "../navigate";
import { FrameRing, frameRingCapacity } from "../pitch-line/frame-ring";
import { HISTORY_SEC, PitchLine } from "../pitch-line/PitchLine";
import { readoutView, type LastVoiced } from "../pitch-line/readout";
import { useEngineRunning } from "../engine-running";
import { useRepo } from "../RepoProvider";
import { useSession } from "../session";
import { readSavedMic, startEngineWithSavedMic, type SavedMic } from "../start-engine";

const ROUTE = "#/baseline";
const RESULT_ROUTE = "#/baseline/result";
/** Sizes the frame ring until the engine reports its real rate (resized on every start). */
const ASSUMED_SAMPLE_RATE = 48000;
const HUM_SEC = 3;
const WINDOW_SEC = 4;
/** `?debug=1&fast=1`: the hum capture and each listening window last 1.5 s (e2e). */
const FAST_SEC = 1.5;
const MATCH_TONE_MS = 1000;
/** Frames are collected this far past a window's end (the last frame's analysis lags). */
const COLLECT_TAIL_SEC = 0.025;
/** Wall-clock slack before a capture ends without its last frame (frames stopped arriving). */
const BACKSTOP_SLACK_MS = 1000;

const MIC_MESSAGE: Record<MicErrorKind, string> = {
  denied: en.micDenied,
  "no-device": en.micMissing,
  unknown: en.micUnknown,
};

type Step =
  | { kind: "ready" }
  | { kind: "hum"; again: boolean }
  | { kind: "listen"; index: number; target: number }
  | { kind: "turn"; index: number; target: number }
  | { kind: "pairIntro" }
  /** `progress` in [0, 1]: how far along the listening game is (never goes back). */
  | { kind: "pair"; playing: boolean; progress: number };

/** Neutral progress bar (§3.4: no numbers shown, never red): blue fill on a grey track. */
function ProgressBar({ value, label }: { value: number; label: string }) {
  const percent = Math.round(value * 100);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className="progress"
    >
      <div className="progress-fill" style={{ width: `${percent}%` }} />
    </div>
  );
}

/** The flow was left (unmount, engine stopped): stop quietly. */
class Cancelled extends Error {}
/** A tone played off the engine's clock: the mic is gone, so the flow can't score. */
class MicLost extends Error {}

type Run = {
  readonly cancelled: boolean;
  /** Rejects with Cancelled once the run is aborted. */
  guard<T>(p: Promise<T>): Promise<T>;
  /** Called on abort (e.g. to unsubscribe a frame listener). */
  onAbort(fn: () => void): void;
  abort(): void;
};

function createRun(): Run {
  let cancelled = false;
  let reject: (e: Error) => void = () => {};
  const aborted = new Promise<never>((_, r) => (reject = r));
  aborted.catch(() => {});
  const disposers: (() => void)[] = [];
  return {
    get cancelled() {
      return cancelled;
    },
    guard: (p) => Promise.race([p, aborted]),
    onAbort: (fn) => void disposers.push(fn),
    abort() {
      if (cancelled) return;
      cancelled = true;
      for (const fn of disposers) fn();
      reject(new Cancelled());
    },
  };
}

/**
 * Collects every engine frame, voiced or not, in emitted order from now on. `until(t)` resolves
 * once a frame at or after context time t arrives, or after `backstopMs` if frames stop coming.
 */
function collectFrames(engine: AudioEngine, run: Run) {
  const frames: EngineFrame[] = [];
  let endT = Infinity;
  let reached: (() => void) | null = null;
  const off = engine.onFrame((f) => {
    frames.push(f);
    if (f.t >= endT) reached?.();
  });
  run.onAbort(off);
  return {
    until(t: number, backstopMs: number): Promise<EngineFrame[]> {
      endT = t;
      return run.guard(
        new Promise<EngineFrame[]>((resolve) => {
          const finish = () => {
            clearTimeout(timer);
            reached = null;
            off();
            resolve(frames);
          };
          const timer = setTimeout(finish, backstopMs);
          reached = finish;
          const last = frames.at(-1);
          if (last && last.t >= t) finish();
        }),
      );
    },
  };
}

/** Whether a voice is heard (dimmed through a short gap). No zone: the baseline is a screening. */
type Reading = { dimmed: boolean } | null;

/**
 * M6 first-run baseline (spec §3.2 P1 ×5 at L0, then E1): hum a comfortable note, sing back five
 * tones around it, then the higher/lower listening check. Saves the baseline, ends the session and
 * marks the first run done, then shows the result. Nothing rewards loudness (H9).
 */
export function Baseline({
  engine = audioEngine,
  tone = toneGenerator,
}: {
  engine?: AudioEngine;
  tone?: ToneGenerator;
}) {
  const repo = useRepo();
  const { sessionId, begin, finish, flush } = useSession();
  const [fast] = useState(() => isFastMode());
  const [ring] = useState(() => new FrameRing(frameRingCapacity(ASSUMED_SAMPLE_RATE, HISTORY_SEC)));
  const engineRunning = useEngineRunning(engine);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<MicErrorKind | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [step, setStep] = useState<Step>({ kind: "ready" });
  const [reading, setReading] = useState<Reading>(null);
  const [prefs, setPrefs] = useState<{ mic: SavedMic; timbre: Timbre } | null>(null);
  const fellBack = useMicFellBack(engine);
  /**
   * The singing part's results, once it is over. The listening game then runs with the mic off,
   * so talking over it isn't counted as voiced time (Week 2 follow-up).
   */
  const [sung, setSung] = useState<{ root: number; results: readonly MatchResult[] } | null>(null);
  /** Set once the save has begun: from then on the save, not the leave cleanup, ends things. */
  const savingRef = useRef(false);
  const answer = useRef<((saidFirstHigher: boolean) => void) | null>(null);
  /**
   * The learner has tapped Start on the intro. With the mic already live (from the warm-up) the
   * intro has its own Start; otherwise the Start that opens the mic is that tap. The hum capture
   * never starts while he is still reading (review I-1).
   */
  const [introDone, setIntroDone] = useState(false);
  /** Resolves the listening game's intro (the learner tapped Start). */
  const proceed = useRef<(() => void) | null>(null);
  const lastVoiced = useRef<LastVoiced | null>(null);
  const lastFrameAt = useRef(0);

  const humSec = fast ? FAST_SEC : HUM_SEC;
  const windowSec = fast ? FAST_SEC : WINDOW_SEC;

  useEffect(() => {
    let active = true;
    void Promise.all([
      readSavedMic(repo.settings),
      repo.settings.get("timbre").catch(() => undefined),
    ]).then(([mic, timbre]) => {
      if (active) setPrefs({ mic, timbre: timbre ?? "soft" });
    });
    return () => {
      active = false;
    };
  }, [repo]);

  useEffect(
    () =>
      engine.onFrame((f) => {
        lastFrameAt.current = performance.now();
        ring.push(f);
        if (f.voiced && f.midi !== null) lastVoiced.current = { midi: f.midi, t: f.t };
      }),
    [engine, ring],
  );

  // A loss (ADR-0002 F-2) stops the flow; the guidance shows with "Try again".
  useEffect(
    () =>
      engine.onState((s) => {
        if (s.running) {
          const sampleRate = engine.context?.sampleRate;
          if (sampleRate !== undefined) ring.resize(frameRingCapacity(sampleRate, HISTORY_SEC));
          return;
        }
        if (s.error) setError(s.error.kind);
      }),
    [engine, ring],
  );

  // Once the mic is live, join the warm-up's session or open one.
  useEffect(() => {
    if (!engineRunning || sessionId !== null || saving || saveFailed) return;
    let active = true;
    repo.profile
      .get()
      // Not begun if the screen was left (or the mic lost) while the profile was being read.
      .then((p) => (active ? begin(p?.level ?? "L0") : null))
      .catch(() => {
        if (!active) return;
        setSaveFailed(true);
        // No session to work in: don't leave the mic on under the alert.
        engine.stop().catch(() => {});
      });
    return () => {
      active = false;
    };
  }, [engineRunning, sessionId, saving, saveFailed, repo, begin, engine]);

  // Leaving before the save stops the mic and ends the session without a baseline, so it never
  // counts. A dev StrictMode remount keeps the route and is left alone.
  useEffect(
    () => () => {
      if (window.location.hash === ROUTE || savingRef.current) return;
      engine.stop().catch(() => {});
      finish().catch(() => {});
    },
    [engine, finish],
  );

  // A neutral readout under the pitch line while the learner sings back: "hearing you" or the
  // listening cue. No zone words or colours in the baseline (voice-coach ruling): live coaching
  // would steer the screening, and the result screen gives one framed summary instead.
  const turnTarget = step.kind === "turn" ? step.target : null;
  useEffect(() => {
    if (turnTarget === null) return;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const sinceFrameSec = (performance.now() - lastFrameAt.current) / 1000;
      const view = readoutView(ring.latest()?.t ?? null, lastVoiced.current, sinceFrameSec);
      const next: Reading = view.kind === "reading" ? { dimmed: view.dimmed } : null;
      setReading((prev) =>
        prev === next || (prev !== null && next !== null && prev.dimmed === next.dimmed)
          ? prev
          : next,
      );
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      setReading(null);
    };
  }, [ring, turnTarget]);

  /**
   * A write failed: stop for good under the "reload" alert (never re-arm the flow), and turn off
   * the mic and end the session, best effort. The session ends without a baseline, so it never
   * counts.
   */
  const halt = useCallback(
    async (sid: number) => {
      setSaveFailed(true);
      // The mic first, so a hung DB write can't keep it on.
      const stopped = engine.stop().catch(() => {});
      await finish(sid).catch(() => {});
      await stopped;
    },
    [finish, engine],
  );

  const save = useCallback(
    async (sid: number, results: readonly MatchResult[], thresholdCents: number) => {
      savingRef.current = true;
      setSaving(true);
      const hits = results.filter((r) => r.hit).length;
      const voiced = results.flatMap((r) => (r.meanAbsCents === null ? [] : [r.meanAbsCents]));
      try {
        await repo.baselines.save({
          sessionId: sid,
          matchHitRate: hits / results.length,
          matchMeanAbsCents:
            voiced.length === 0 ? null : voiced.reduce((a, b) => a + b, 0) / voiced.length,
          discriminationThresholdCents: thresholdCents,
        });
        await finish(sid);
        await repo.settings.set("firstRunDoneAt", new Date().toISOString());
      } catch {
        // Also covers leaving while the save was in flight: the leave cleanup skipped, so the
        // mic is turned off here.
        await halt(sid);
        return;
      }
      // The result screen doesn't need the mic.
      await engine.stop().catch(() => {});
      if (window.location.hash === ROUTE) navigate(RESULT_ROUTE);
    },
    [repo, finish, engine, halt],
  );

  // The singing part: runs while the mic is live and the session is open; a mic loss or leaving
  // aborts it, and "Try again" starts it over from the hum.
  useEffect(() => {
    if (!engineRunning || !introDone || sessionId === null || prefs === null) return;
    if (saving || saveFailed || sung !== null) return;
    const run = createRun();
    const sid = sessionId;
    const { timbre } = prefs;

    async function captureRoot(): Promise<number> {
      for (let attempt = 0; attempt <= HUM_RETRIES; attempt++) {
        setStep({ kind: "hum", again: attempt > 0 });
        const from = engine.context?.currentTime;
        if (from === undefined) throw new MicLost();
        const frames = await collectFrames(engine, run).until(
          from + humSec,
          humSec * 1000 + BACKSTOP_SLACK_MS,
        );
        const root = comfortableRoot(frames);
        if (root !== null) return root;
      }
      return FALLBACK_ROOT_MIDI;
    }

    async function matchTone(index: number, target: number): Promise<MatchResult> {
      setStep({ kind: "listen", index, target });
      const startedAt = new Date().toISOString();
      const t0 = performance.now();
      const frames = collectFrames(engine, run);
      const played = await run.guard(tone.play(target, MATCH_TONE_MS, timbre));
      // Only a muted tone is on the frames' clock (Task 5, PlayedTone).
      if (!played.muted) throw new MicLost();
      // The readout starts from silence each turn, not from the last voice heard.
      lastVoiced.current = null;
      setStep({ kind: "turn", index, target });
      const windowStart = played.endAt;
      const collected = await frames.until(
        windowStart + windowSec + COLLECT_TAIL_SEC,
        windowSec * 1000 + BACKSTOP_SLACK_MS,
      );
      const result = scoreMatch(collected, target, {
        windowStart,
        windowSec,
        tolCents: MATCH_TOL_CENTS,
      });
      // note_event times are ms from the tone's start (the attempt starts as the tone is requested,
      // ~50 ms lead): the window opens when the tone ends, so startMs is the tone's length.
      const startMs = Math.round((played.endAt - played.startAt) * 1000);
      await run.guard(
        repo.attempts.add(
          {
            sessionId: sid,
            kind: "baseline",
            exerciseId: "P1",
            startedAt,
            durationMs: Math.round(performance.now() - t0),
            hitRate: result.hit ? 1 : 0,
            ...(result.meanAbsCents !== null ? { meanAbsCents: result.meanAbsCents } : {}),
            params: { targetMidi: target, tolCents: MATCH_TOL_CENTS },
          },
          [
            {
              targetMidi: target,
              startMs,
              durMs: Math.round(windowSec * 1000),
              score: result.hit ? 1 : 0,
              ...(result.timeToHitSec !== null
                ? { onsetMs: startMs + Math.round(result.timeToHitSec * 1000) }
                : {}),
            },
          ],
        ),
      );
      return result;
    }

    void (async () => {
      try {
        const root = await captureRoot();
        await run.guard(repo.profile.upsert({ speakingMidi: root }));
        const results: MatchResult[] = [];
        for (const [i, offset] of MATCH_OFFSETS.entries()) {
          results.push(await matchTone(i, root + offset));
        }
        if (run.cancelled) return;
        setSung({ root, results });
      } catch (err) {
        if (err instanceof Cancelled || run.cancelled) return;
        setStep({ kind: "ready" });
        if (err instanceof MicLost) {
          setError("unknown");
          engine.stop().catch(() => {});
        } else {
          await halt(sid);
        }
      }
    })();

    return () => {
      run.abort();
      setStep({ kind: "ready" });
    };
  }, [
    engineRunning,
    introDone,
    sessionId,
    prefs,
    saving,
    saveFailed,
    engine,
    tone,
    repo,
    humSec,
    windowSec,
    sung,
    halt,
  ]);

  // The listening game (E1), after the singing: the mic is turned off first and the voiced time
  // so far written, then the game runs on tones alone. Nothing after it needs the mic. A leave
  // aborts it (the leave cleanup ends the session); a failed write halts.
  useEffect(() => {
    if (sung === null || sessionId === null || prefs === null || saving || saveFailed) return;
    const run = createRun();
    const sid = sessionId;
    const { timbre } = prefs;
    const { root, results } = sung;

    async function listeningCheck(): Promise<number> {
      const staircase = createStaircase({
        rootMidi: root,
        rng: mulberry32(debugSeed() ?? Date.now()),
      });
      // The intro stays up until the learner taps Start, so he knows what to listen for.
      setStep({ kind: "pairIntro" });
      await run.guard(
        new Promise<void>((resolve) => {
          proceed.current = resolve;
        }),
      );
      proceed.current = null;
      while (!staircase.done) {
        const trial = staircase.next();
        const higher = trial.baseMidi + trial.deltaCents / 100;
        const [a, b] = trial.higherFirst ? [higher, trial.baseMidi] : [trial.baseMidi, higher];
        const progress = staircase.progress;
        setStep({ kind: "pair", playing: true, progress });
        await run.guard(tone.playPair(a, b, { timbre }));
        setStep({ kind: "pair", playing: false, progress });
        const said = await run.guard(
          new Promise<boolean>((resolve) => {
            answer.current = resolve;
          }),
        );
        answer.current = null;
        staircase.answer(said);
      }
      return staircase.thresholdCents();
    }

    void (async () => {
      try {
        await run.guard(engine.stop().catch(() => {}));
        await run.guard(flush());
        const threshold = await listeningCheck();
        if (run.cancelled) return;
        await save(sid, results, threshold);
      } catch (err) {
        if (err instanceof Cancelled || run.cancelled) return;
        await halt(sid);
      }
    })();

    return () => {
      run.abort();
      answer.current = null;
      proceed.current = null;
      setStep({ kind: "ready" });
    };
  }, [sung, sessionId, prefs, saving, saveFailed, engine, tone, flush, save, halt]);

  async function start() {
    setIntroDone(true);
    setError(null);
    setStarting(true);
    try {
      await startEngineWithSavedMic(engine, prefs?.mic ?? {});
    } catch (err) {
      if (err instanceof StartCancelledError) return;
      setError(err instanceof MicError ? err.kind : "unknown");
    } finally {
      setStarting(false);
    }
  }

  function reply(saidFirstHigher: boolean) {
    const resolve = answer.current;
    if (!resolve) return;
    answer.current = null;
    setStep((s) => (s.kind === "pair" ? { ...s, playing: true } : s));
    resolve(saidFirstHigher);
  }

  function beginPairs() {
    const resolve = proceed.current;
    if (!resolve) return;
    proceed.current = null;
    resolve();
  }

  /** Not saving, not halted, and the singing part not over (the mic is off for the game). */
  const idle = !saving && !saveFailed && sung === null;
  const showLine = step.kind === "hum" || step.kind === "listen" || step.kind === "turn";

  return (
    <section>
      <h2>{en.baselineTitle}</h2>
      <div className="card">
        {step.kind === "ready" && idle && <p>{en.baselineIntro}</p>}
        {((step.kind === "ready" && idle) || step.kind === "hum") && (
          <p>{step.kind === "hum" && step.again ? en.baselineHumAgain : en.baselineHum}</p>
        )}
        {(step.kind === "listen" || step.kind === "turn") && (
          <>
            <h3>{en.baselineNoteOf(step.index + 1, MATCH_OFFSETS.length)}</h3>
            <p>{step.kind === "listen" ? en.baselineListen : en.baselineYourTurn}</p>
          </>
        )}
        {showLine && <PitchLine ring={ring} targetMidi={turnTarget} />}
        {step.kind === "turn" && (
          <div data-testid="readout">
            {reading ? (
              <p style={reading.dimmed ? { opacity: 0.6 } : undefined}>{en.baselineHearing}</p>
            ) : (
              <p>{en.noReading}</p>
            )}
          </div>
        )}
        {step.kind === "pairIntro" && (
          <>
            <p>{en.pairIntro}</p>
            <button type="button" onClick={beginPairs}>
              {en.start}
            </button>
          </>
        )}
        {step.kind === "pair" && (
          <>
            <ProgressBar value={step.progress} label={en.pairProgressLabel} />
            <p>{en.pairPrompt}</p>
            <div className="actions">
              <button type="button" disabled={step.playing} onClick={() => reply(true)}>
                {en.pairFirst}
              </button>
              <button type="button" disabled={step.playing} onClick={() => reply(false)}>
                {en.pairSecond}
              </button>
            </div>
          </>
        )}
        {engineRunning && !introDone && step.kind === "ready" && idle && (
          <button type="button" onClick={() => setIntroDone(true)}>
            {en.start}
          </button>
        )}
        {!engineRunning && idle && (
          <button type="button" disabled={starting || prefs === null} onClick={() => void start()}>
            {error ? en.tryAgain : en.start}
          </button>
        )}
      </div>

      {/* The link only before the singing starts: leaving later means redoing the stretch. */}
      {engineRunning && <MicFallbackNotice fellBack={fellBack} showLink={!introDone} />}
      {error && <p role="alert">{MIC_MESSAGE[error]}</p>}
      {saveFailed && <p role="alert">{en.settingsFailed}</p>}
    </section>
  );
}
