import { useCallback, useEffect, useRef, useState } from "react";
import type { AudioEngine } from "../../audio/engine";
import { audioEngine } from "../../audio/engine-instance";
import type { Timbre, ToneGenerator } from "../../audio/tone";
import { toneGenerator } from "../../audio/tone-instance";
import { MicError, StartCancelledError, type MicErrorKind } from "../../audio/types";
import type { Level } from "../../db/repo";
import { isFastMode } from "../../debug";
import type { SingCue } from "../../debug/fake-singer";
import type { EngineFrame } from "../../domain/pitch/engine";
import { analyseRange } from "../../domain/range/analyse";
import { createRangeProtocol } from "../../domain/range/protocol";
import {
  judgeSustain,
  stableNotes,
  type StableNote,
  type SustainResult,
} from "../../domain/range/stable";
import { strainContextFor, strainFlag } from "../../domain/range/strain";
import { voiceTypeFor } from "../../domain/range/voice-type";
import { en } from "../../i18n/en";
import { Cancelled, collectFrames, createRun, MicLost } from "../capture";
import { CoolDown } from "../cool-down";
import { useEngineRunning } from "../engine-running";
import { MicFallbackNotice, useMicFellBack } from "../mic-fallback";
import { navigate } from "../navigate";
import { FrameRing, frameRingCapacity } from "../pitch-line/frame-ring";
import { HISTORY_SEC, PitchLine } from "../pitch-line/PitchLine";
import {
  acceptsEnough,
  afterEnough,
  easeOffAfter,
  initialRangeState,
  rangeTimings,
  SIREN_COUNT,
  sirenGoesUp,
  speakingMidiFrom,
  saveAttempts,
  sustainRecord,
  type RangeFlowState,
  type SustainRecord,
} from "../range-flow";
import { useRepo } from "../RepoProvider";
import { useSession } from "../session";
import { readSavedMic, startEngineWithSavedMic, type SavedMic } from "../start-engine";

const ROUTE = "#/range";
const RESULT_ROUTE = "#/range/result";
const WARMUP_ROUTE = "#/warmup/range";
/** Sizes the frame ring until the engine reports its real rate (resized on every start). */
const ASSUMED_SAMPLE_RATE = 48000;
/** Frames are collected this far past a window's end (the last frame's analysis lags). */
const COLLECT_TAIL_SEC = 0.025;
/** Wall-clock slack before a capture ends without its last frame (frames stopped arriving). */
const BACKSTOP_SLACK_MS = 1000;
/** Resolved by "That's enough". */
const ENOUGH = Symbol("enough");
/** A wait that ended without "That's enough". */
const READY = Symbol("ready");

const MIC_MESSAGE: Record<MicErrorKind, string> = {
  denied: en.micDenied,
  "no-device": en.micMissing,
  unknown: en.micUnknown,
};

/** Cues the debug fake singer, if there is one (`?debug=1&singer=…`); a no-op otherwise. */
const cue = (c: SingCue) => window.__scai?.singer?.cue(c);

const noop = () => {};

type Prefs = { mic: SavedMic; timbre: Timbre; level: Level; profileSpeakingMidi: number | null };

/** What the singing part gathered, once it is over: everything the save needs. */
type Sung = {
  speakingMidi: number;
  stable: readonly StableNote[];
  sustains: readonly SustainResult[];
  records: readonly SustainRecord[];
};

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const inWindow = (frames: readonly EngineFrame[], from: number, sec: number) =>
  frames.filter((f) => f.t >= from && f.t <= from + sec);

/**
 * M7 guided range test (journey J2, spec §6.2, Week 3 plan Task 7): locked unless a warm-up ended
 * in the last 30 minutes (H2), then a speaking probe, four sirens and stepped held notes that stop
 * on two misses, the strain proxy (H5) or "That's enough" (H3). Then the result is saved in one
 * transaction and the session ended, the W4 cool-down is offered (H6, skippable) and the result
 * screen opens. Leaving or reloading before the save writes nothing; leaving during the cool-down
 * keeps the result. Nothing rewards loudness (H9).
 *
 * Arriving from the range warm-up, the engine and the session are handed over: this screen then
 * owns both, so leaving turns the mic off and ends the session (Week 2 Rulings 3 and 7).
 */
export function RangeTest({
  engine = audioEngine,
  tone = toneGenerator,
}: {
  engine?: AudioEngine;
  tone?: ToneGenerator;
}) {
  const repo = useRepo();
  const { sessionId, begin, finish } = useSession();
  const [timings] = useState(() => rangeTimings(isFastMode()));
  const [ring] = useState(() => new FrameRing(frameRingCapacity(ASSUMED_SAMPLE_RATE, HISTORY_SEC)));
  const engineRunning = useEngineRunning(engine);
  const fellBack = useMicFellBack(engine);
  /** Null while the H2 check is reading the last warm-up. */
  const [state, setState] = useState<RangeFlowState | null>(null);
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  /** The learner tapped Start on the intro (the test never starts while he is reading). */
  const [started, setStarted] = useState(false);
  const [starting, setStarting] = useState(false);
  const [micError, setMicError] = useState<MicErrorKind | null>(null);
  const [easeOff, setEaseOff] = useState<{ high: boolean; low: boolean }>({
    high: false,
    low: false,
  });
  const [sung, setSung] = useState<Sung | null>(null);
  const [coolingDown, setCoolingDown] = useState(false);
  /** The result was saved but its session wouldn't end: shown as a storage problem (en.dbError). */
  const [endFailed, setEndFailed] = useState(false);
  /** Set once the save has begun: from then on the save, not the leave cleanup, ends things. */
  const savingRef = useRef(false);
  /** Resolves the current siren or held note's wait for "That's enough". */
  const enough = useRef<(() => void) | null>(null);
  /** When "That's enough" last counted (`performance.now()`), to ignore a double tap. */
  const enoughAt = useRef<number | null>(null);
  /** When the last warm-up ended, as read on mount; Start checks H2 again with it. */
  const lastWarmupEnd = useRef<string | null>(null);

  const failed = state?.step === "error" && state.reason === "db";

  // H2 gate, and the saved mic, timbre and profile.
  useEffect(() => {
    let active = true;
    void (async () => {
      const prefsRead = Promise.all([
        readSavedMic(repo.settings),
        repo.settings.get("timbre").catch(() => undefined),
        repo.profile.get().catch(() => null),
      ]);
      try {
        const lastEnd = await repo.sessions.lastWarmupDoneAt();
        const [mic, timbre, profile] = await prefsRead;
        if (!active) return;
        lastWarmupEnd.current = lastEnd;
        setPrefs({
          mic,
          timbre: timbre ?? "soft",
          level: profile?.level ?? "L0",
          profileSpeakingMidi: profile?.speakingMidi ?? null,
        });
        setState(initialRangeState(lastEnd, new Date().toISOString()));
      } catch {
        if (active) setState({ step: "error", reason: "db" });
      }
    })();
    return () => {
      active = false;
    };
  }, [repo]);

  useEffect(() => engine.onFrame((f) => ring.push(f)), [engine, ring]);

  // A mic loss (ADR-0002 F-2) mid-test stops it; "Try again" starts over from the speaking probe.
  useEffect(
    () =>
      engine.onState((s) => {
        if (s.running) {
          const sampleRate = engine.context?.sampleRate;
          if (sampleRate !== undefined) ring.resize(frameRingCapacity(sampleRate, HISTORY_SEC));
          return;
        }
        if (!s.error) return;
        setMicError(s.error.kind);
        setState((prev) =>
          prev !== null && ["speak", "siren", "sustain"].includes(prev.step)
            ? { step: "error", reason: "mic" }
            : prev,
        );
      }),
    [engine, ring],
  );

  // Locked, or halted on a storage failure: nothing happens here, so turn off a mic handed over
  // by the warm-up and end its session.
  const idleHere = state?.step === "locked" || failed;
  useEffect(() => {
    if (!idleHere) return;
    engine.stop().catch(noop);
    finish().catch(noop);
  }, [idleHere, engine, finish]);

  // Once the mic is live, join the session handed over by the warm-up or open one.
  const mayBegin =
    state !== null && ["intro", "speak", "siren", "sustain", "error"].includes(state.step);
  useEffect(() => {
    if (!engineRunning || sessionId !== null || !mayBegin || failed || prefs === null) return;
    if (sung !== null) return;
    let active = true;
    begin(prefs.level).catch(() => {
      if (active) setState({ step: "error", reason: "db" });
    });
    return () => {
      active = false;
    };
  }, [engineRunning, sessionId, mayBegin, failed, prefs, sung, begin]);

  // Leaving before the save stops the mic and ends the session without a range result, so the
  // test never counts and note_stats is unchanged. A dev StrictMode remount keeps the route.
  useEffect(
    () => () => {
      if (window.location.hash === ROUTE || savingRef.current) return;
      engine.stop().catch(noop);
      finish().catch(noop);
    },
    [engine, finish],
  );

  // The singing part: speaking probe → sirens → held notes. It runs while the mic is live and the
  // session is open; a mic loss or leaving aborts it, and nothing it gathered is kept.
  useEffect(() => {
    if (!engineRunning || !started || sessionId === null || prefs === null) return;
    if (sung !== null || failed) return;
    const run = createRun();
    const sid = sessionId;
    const { timbre, profileSpeakingMidi } = prefs;
    const { speakSec, sirenLeadSec, sirenSec, windowSec, toneMs } = timings;

    const contextTime = () => {
      const t = engine.context?.currentTime;
      if (t === undefined) throw new MicLost();
      return t;
    };
    const waitForEnough = () =>
      new Promise<typeof ENOUGH>((resolve) => {
        enough.current = () => resolve(ENOUGH);
      });

    async function speak(): Promise<number> {
      setState({ step: "speak" });
      const from = contextTime();
      cue({ kind: "speak" });
      const frames = await collectFrames(engine, run).until(
        from + speakSec + COLLECT_TAIL_SEC,
        speakSec * 1000 + BACKSTOP_SLACK_MS,
      );
      cue({ kind: "rest" });
      return speakingMidiFrom(inWindow(frames, from, speakSec), profileSpeakingMidi);
    }

    async function sirens(stable: StableNote[]): Promise<void> {
      let index = 0;
      while (index < SIREN_COUNT) {
        const sirenIndex = index as 0 | 1 | 2 | 3;
        // A breath first (voice-coach E12): the card shows, "That's enough" works as in the siren.
        setState({ step: "siren", index: sirenIndex, breathe: true });
        const lead = await run.guard(
          Promise.race([delay(sirenLeadSec * 1000).then(() => READY), waitForEnough()]),
        );
        enough.current = null;
        if (lead === ENOUGH) {
          const next = afterEnough(index);
          if (next === "sustains") return;
          index = next;
          continue;
        }
        setState({ step: "siren", index: sirenIndex, breathe: false });
        const from = contextTime();
        cue({ kind: "siren", up: sirenGoesUp(index), seconds: sirenSec });
        const frames = collectFrames(engine, run);
        const capture = frames.until(
          from + sirenSec + COLLECT_TAIL_SEC,
          sirenSec * 1000 + BACKSTOP_SLACK_MS,
        );
        capture.catch(noop);
        const got = await run.guard(Promise.race([capture, waitForEnough()]));
        enough.current = null;
        cue({ kind: "rest" });
        if (got === ENOUGH) {
          // The siren in progress is dropped: only closed windows are segmented.
          frames.stop();
          const next = afterEnough(index);
          if (next === "sustains") return;
          index = next;
          continue;
        }
        stable.push(...stableNotes(inWindow(got, from, sirenSec), `siren-${index}`));
        index++;
      }
    }

    async function sustains(speakingMidi: number, stable: StableNote[]) {
      const protocol = createRangeProtocol({ speakingMidi });
      const records: SustainRecord[] = [];
      /** The last reference tone, so a tone cut short by "That's enough" ends before the next. */
      let lastTone: Promise<unknown> = Promise.resolve();
      let attemptNo = 0;
      for (;;) {
        const step = protocol.current();
        if (step.phase === "done") break;
        setState({ step: "sustain", protocol: step, stage: "listen" });
        // A tone cut short by "That's enough" ends before the next plays. The new step is already
        // on screen and "That's enough" still works meanwhile (qa M-1).
        const before = await run.guard(Promise.race([lastTone.then(() => READY), waitForEnough()]));
        enough.current = null;
        if (before === ENOUGH) {
          protocol.learnerStop();
          continue;
        }
        // Unique per attempt, retries included (full-range support needs distinct runs).
        const runId = `sustain-${attemptNo++}-${step.targetMidi}`;
        /** Set by "That's enough": the attempt then stops touching the screen and the singer. */
        let abandoned = false;
        const startedAt = new Date().toISOString();
        const t0 = performance.now();
        const frames = collectFrames(engine, run);
        const attempt = (async () => {
          const playing = tone.play(step.targetMidi, toneMs, timbre);
          lastTone = playing.catch(noop);
          const played = await run.guard(playing);
          // Only a muted tone is on the frames' clock (Week 2 Task 5, PlayedTone).
          if (!played.muted) throw new MicLost();
          if (abandoned) return null;
          setState({ step: "sustain", protocol: step, stage: "hold" });
          cue({ kind: "sustain", targetMidi: step.targetMidi, seconds: windowSec });
          const windowStart = played.endAt;
          const collected = await frames.until(
            windowStart + windowSec + COLLECT_TAIL_SEC,
            windowSec * 1000 + BACKSTOP_SLACK_MS,
          );
          return { collected, windowStart, played };
        })();
        attempt.catch(noop);
        const got = await run.guard(Promise.race([attempt, waitForEnough()]));
        enough.current = null;
        cue({ kind: "rest" });
        if (got === ENOUGH || got === null) {
          // The attempt in progress isn't judged or stored, and its frames aren't kept (qa N-1).
          abandoned = true;
          frames.stop();
          protocol.learnerStop();
          continue;
        }
        // Segmented once, now the window has closed (never per frame).
        const held = inWindow(got.collected, got.windowStart, windowSec);
        const judged = judgeSustain(held, runId, step.targetMidi, got.windowStart, {
          windowSec,
        });
        const strained = strainFlag(judged, strainContextFor(step, judged, protocol.results));
        const result: SustainResult = { ...judged, strained };
        stable.push(...stableNotes(held, runId));
        records.push(
          sustainRecord({
            sessionId: sid,
            phase: step.phase,
            attempt: step.attempt,
            startedAt,
            durationMs: Math.round(performance.now() - t0),
            toneMs: Math.round((got.played.endAt - got.played.startAt) * 1000),
            windowSec,
            result,
          }),
        );
        const ease = easeOffAfter(step, result);
        if (ease !== null) setEaseOff((prev) => ({ ...prev, [ease]: true }));
        protocol.record(result);
      }
      return { results: protocol.results, records };
    }

    void (async () => {
      try {
        // A fresh run (e.g. after "Try again") starts with no ease-off lines (qa M-2).
        setEaseOff({ high: false, low: false });
        const speakingMidi = await speak();
        const stable: StableNote[] = [];
        await sirens(stable);
        const { results, records } = await sustains(speakingMidi, stable);
        if (run.cancelled) return;
        // The save effect takes it from here.
        setSung({ speakingMidi, stable, sustains: results, records });
      } catch (err) {
        if (err instanceof Cancelled || run.cancelled) return;
        // Nothing in the singing part writes to storage, so what's left is the mic or the audio
        // (MicLost: a tone played off the engine's clock): stop, with "Try again".
        setMicError(err instanceof MicError ? err.kind : "unknown");
        setState({ step: "error", reason: "mic" });
        engine.stop().catch(noop);
      }
    })();

    return () => {
      run.abort();
      enough.current = null;
      cue({ kind: "rest" });
    };
  }, [engineRunning, started, sessionId, prefs, sung, failed, timings, engine, tone]);

  // Once the singing is over: save, end the session, then offer the cool-down (controller ruling
  // R1, as BaselineResult offers W4 after its save). From the save on, leaving keeps the result.
  useEffect(() => {
    if (sung === null || sessionId === null || savingRef.current) return;
    savingRef.current = true;
    const sid = sessionId;
    setState({ step: "saving" });
    void (async () => {
      // The mic first: nothing after the singing needs it, and a hung write can't keep it on.
      await engine.stop().catch(noop);
      try {
        const analysis = analyseRange(sung.stable, sung.sustains);
        await repo.range.saveCompleted({
          sessionId: sid,
          analysis,
          voiceType: voiceTypeFor(analysis),
          speakingMidi: sung.speakingMidi,
          attempts: saveAttempts(sung.records),
          nowIso: new Date().toISOString(),
        });
      } catch {
        setState({ step: "error", reason: "db" });
        await finish(sid).catch(noop);
        return;
      }
      // The range is saved, but `range.latest()` only finds it once its session has ended: retry
      // the end once (the store has already let the session go, so straight to the repo), and
      // if it still fails, say so rather than moving on to a result that can't be found (qa N-2).
      try {
        await finish(sid);
      } catch {
        try {
          await repo.sessions.end(sid);
        } catch {
          setEndFailed(true);
          setState({ step: "error", reason: "db" });
          return;
        }
      }
      setState((prev) => (prev?.step === "saving" ? { step: "cooldown" } : prev));
    })();
  }, [sung, sessionId, repo, finish, engine]);

  const toResult = useCallback(() => {
    if (window.location.hash === ROUTE) navigate(RESULT_ROUTE);
  }, []);

  async function start() {
    setMicError(null);
    // H2 again: the intro may have been open a while (qa M-5).
    if (initialRangeState(lastWarmupEnd.current, new Date().toISOString()).step === "locked") {
      setState({ step: "locked" });
      return;
    }
    setStarted(true);
    if (engine.running) {
      setState({ step: "intro" });
      return;
    }
    setStarting(true);
    try {
      await startEngineWithSavedMic(engine, prefs?.mic ?? {});
      setState((prev) => (prev?.step === "error" ? { step: "intro" } : prev));
    } catch (err) {
      if (err instanceof StartCancelledError) return;
      setMicError(err instanceof MicError ? err.kind : "unknown");
      setState({ step: "error", reason: "mic" });
    } finally {
      setStarting(false);
    }
  }

  function saidEnough() {
    const resolve = enough.current;
    const now = performance.now();
    if (resolve === null || !acceptsEnough(enoughAt.current, now)) return;
    enoughAt.current = now;
    enough.current = null;
    resolve();
  }

  if (state === null) return null;

  const singing = state.step === "siren" || state.step === "sustain";
  const showStart = (state.step === "intro" && !started) || (state.step === "error" && !failed);
  const sustainTarget =
    state.step === "sustain" && state.stage === "hold" ? state.protocol.targetMidi : null;

  return (
    <section>
      <h2>{en.rangeTitle}</h2>
      <div className="card">
        {state.step === "locked" && (
          <>
            <p>{en.rangeLocked}</p>
            <button type="button" onClick={() => navigate(WARMUP_ROUTE)}>
              {en.rangeWarmUpFirst}
            </button>
          </>
        )}
        {state.step === "intro" && (
          <>
            <p>{en.rangeIntro}</p>
            <p>{en.rangeEffort}</p>
          </>
        )}
        {state.step === "speak" && <p>{en.rangeSpeak}</p>}
        {state.step === "siren" && (
          <>
            <p aria-hidden="true" style={{ fontSize: "2rem", margin: 0 }}>
              {sirenGoesUp(state.index) ? "↑" : "↓"}
            </p>
            <p>{sirenGoesUp(state.index) ? en.rangeSirenUp : en.rangeSirenDown}</p>
            {state.breathe && <p data-testid="breathe">{en.rangeBreathe}</p>}
          </>
        )}
        {state.step === "sustain" && (
          <div
            data-testid="sustain"
            data-phase={state.protocol.phase}
            data-target={state.protocol.targetMidi}
          >
            {easeOff.high && state.protocol.phase === "down" && <p>{en.rangeEaseOff}</p>}
            {state.protocol.phase === "down" && <p>{en.rangeSustainLower}</p>}
            <p>
              {state.stage === "hold"
                ? en.rangeSustainHold
                : state.protocol.attempt === 2
                  ? en.rangeSustainAgain
                  : en.rangeSustainListen}
            </p>
          </div>
        )}
        {(state.step === "speak" || singing) && (
          <PitchLine ring={ring} targetMidi={sustainTarget} octaveFold={false} tolCents={100} />
        )}
        {singing && (
          <div className="actions">
            <button type="button" className="secondary" onClick={saidEnough}>
              {en.rangeEnough}
            </button>
            <p>{en.rangeEffort}</p>
          </div>
        )}
        {state.step === "cooldown" && (
          <>
            {/* What went right first (§3.4), then any ease-off (voice-coach E13). */}
            <p>{en.rangeCooldown}</p>
            {easeOff.high && <p>{en.rangeEaseOff}</p>}
            {easeOff.low && <p>{en.rangeEaseOffLow}</p>}
            {!coolingDown && (
              <div className="button-row">
                <button type="button" onClick={() => setCoolingDown(true)}>
                  {en.coolDown}
                </button>
                <button type="button" className="secondary" onClick={toResult}>
                  {en.rangeSkipCooldown}
                </button>
              </div>
            )}
          </>
        )}
        {state.step === "saving" && <p>{en.rangeSaving}</p>}
        {state.step === "error" && state.reason === "mic" && (
          <p role="alert">{MIC_MESSAGE[micError ?? "unknown"]}</p>
        )}
        {failed && <p role="alert">{endFailed ? en.dbError : en.settingsFailed}</p>}
        {showStart && (
          <button type="button" disabled={starting || prefs === null} onClick={() => void start()}>
            {state.step === "error" ? en.tryAgain : en.start}
          </button>
        )}
      </div>

      {state.step === "cooldown" && coolingDown && (
        <>
          <CoolDown />
          <p>
            <button type="button" onClick={toResult}>
              {en.rangeSeeRange}
            </button>
          </p>
        </>
      )}

      {/* The link only before the test starts: leaving later loses the test in progress. */}
      {engineRunning && (
        <MicFallbackNotice fellBack={fellBack} showLink={!started || state.step === "locked"} />
      )}
    </section>
  );
}
