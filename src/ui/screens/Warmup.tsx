import { useCallback, useEffect, useRef, useState } from "react";
import type { AudioEngine } from "../../audio/engine";
import { audioEngine } from "../../audio/engine-instance";
import { MicError, StartCancelledError, type MicErrorKind } from "../../audio/types";
import { isFastMode } from "../../debug";
import type { WarmupId } from "../../domain/exercises/types";
import { WARMUPS, warmupComplete } from "../../domain/exercises/warmups";
import { en } from "../../i18n/en";
import { MicFallbackNotice, useMicFellBack } from "../mic-fallback";
import { navigate } from "../navigate";
import { FrameRing, frameRingCapacity } from "../pitch-line/frame-ring";
import { HISTORY_SEC, PitchLine } from "../pitch-line/PitchLine";
import { useEngineRunning } from "../engine-running";
import { useRepo } from "../RepoProvider";
import { useSession } from "../session";
import { createSessionOwnership } from "../session-ownership";
import { readSavedMic, startEngineWithSavedMic, type SavedMic } from "../start-engine";

/**
 * Where the first-run flow goes next; the engine and the session carry on there (Week 2 plan
 * Task 9). The range test's warm-up (`#/warmup/range`) goes to `#/range` instead.
 */
const NEXT_ROUTE: `#/${string}` = "#/baseline";
/** Sizes the frame ring until the engine reports its real rate (resized on every start). */
const ASSUMED_SAMPLE_RATE = 48000;
/** How often the countdown is updated. */
const TICK_MS = 200;
/** `?debug=1&fast=1`: every card lasts 1 s (e2e). */
const FAST_CARD_SEC = 1;

const MIC_MESSAGE: Record<MicErrorKind, string> = {
  denied: en.micDenied,
  "no-device": en.micMissing,
  unknown: en.micUnknown,
};

/** Splits "Title: instruction" copy; copy without ": " is all instruction. */
function splitCard(text: string): { title: string | null; instruction: string } {
  const at = text.indexOf(": ");
  return at < 0
    ? { title: null, instruction: text }
    : { title: text.slice(0, at), instruction: text.slice(at + 2) };
}

/**
 * M5 warm-up: one card per W1–W4 with a countdown and, for most cards, the live pitch line. A card
 * is completed when its countdown runs out; completing W1, W2 and W4 marks the session's warm-up
 * as done (H2). "Skip warm-up" asks once (H1). Nothing here is scored.
 */
export function Warmup({
  engine = audioEngine,
  next: nextRoute = NEXT_ROUTE,
}: {
  engine?: AudioEngine;
  /** Where to go when the warm-up is done or skipped. */
  next?: `#/${string}`;
}) {
  const repo = useRepo();
  const { sessionId, begin, finish } = useSession();
  const [fast] = useState(() => isFastMode());
  const [ring] = useState(() => new FrameRing(frameRingCapacity(ASSUMED_SAMPLE_RATE, HISTORY_SEC)));
  const engineRunning = useEngineRunning(engine);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<MicErrorKind | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  /** Opening the session or marking the warm-up done failed: stop under the "reload" alert. */
  const [dbFailed, setDbFailed] = useState(false);
  const fellBack = useMicFellBack(engine);
  const [index, setIndex] = useState(0);
  const [completed, setCompleted] = useState<ReadonlySet<WarmupId>>(() => new Set());
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [confirmingSkip, setConfirmingSkip] = useState(false);
  const [finished, setFinished] = useState(false);
  /** H1: the last card was left with the warm-up incomplete; the skip question is showing. */
  const [endConfirm, setEndConfirm] = useState(false);
  const [savedRead, setSavedRead] = useState(false);
  const saved = useRef<SavedMic | null>(null);
  const startedHere = useRef(false);
  /** The session this screen began (possibly still opening), the only one its leave may end. */
  const [ownership] = useState(createSessionOwnership);
  /** Time the current card has run, in ms, and when it first started. */
  const elapsedMs = useRef(0);
  const cardStartedAt = useRef<string | null>(null);
  const saves = useRef<Promise<unknown>[]>([]);
  /** A card's attempt row failed to save, so H2 wouldn't count this warm-up. */
  const cardSaveFailed = useRef(false);

  const def = WARMUPS[index];
  const durationMs = def ? (fast ? FAST_CARD_SEC : def.durationSec) * 1000 : 0;
  const cardDone = def !== undefined && completed.has(def.id);
  /** The countdown runs only while the mic is live and the session is open. */
  const live = engineRunning && sessionId !== null && !finished && !endConfirm && !dbFailed;

  useEffect(() => {
    let active = true;
    void readSavedMic(repo.settings).then((s) => {
      if (!active) return;
      saved.current = s;
      setSavedRead(true);
    });
    return () => {
      active = false;
    };
  }, [repo]);

  useEffect(() => engine.onFrame((f) => ring.push(f)), [engine, ring]);

  // A loss mid-card (ADR-0002 F-2) pauses the countdown and shows the guidance with Start.
  useEffect(
    () =>
      engine.onState((s) => {
        if (s.running) {
          const sampleRate = engine.context?.sampleRate;
          if (sampleRate !== undefined) ring.resize(frameRingCapacity(sampleRate, HISTORY_SEC));
          return;
        }
        startedHere.current = false;
        if (s.error) setError(s.error.kind);
      }),
    [engine, ring],
  );

  // Once the mic is live, open the session (or join the one already open). A failed open is
  // retried once before the "reload" alert, since H2 relies on this session.
  useEffect(() => {
    if (!engineRunning || sessionId !== null || finished || dbFailed) return;
    let active = true;
    // Not begun if the screen was left (or the mic lost) while the profile was being read.
    const open = async (): Promise<number | null> => {
      const level = (await repo.profile.get())?.level ?? "L0";
      return active ? begin(level) : null;
    };
    const beginning = open().catch(open);
    ownership.track(beginning);
    beginning.catch(() => {
      if (active) setDbFailed(true);
    });
    return () => {
      active = false;
    };
  }, [engineRunning, sessionId, finished, dbFailed, repo, begin, ownership]);

  // Under the "reload" alert, nothing more happens here: stop the mic this screen opened and end
  // the session it began (best effort).
  useEffect(() => {
    if (!dbFailed) return;
    if (startedHere.current) {
      startedHere.current = false;
      engine.stop().catch(() => {});
    }
    ownership.release(finish);
  }, [dbFailed, engine, finish, ownership]);

  // Leaving for anywhere but the next route stops the mic this screen opened and ends the session
  // it began. A session begun elsewhere (or a dev StrictMode remount) is left alone.
  useEffect(
    () => () => {
      if (window.location.hash === nextRoute) return;
      if (startedHere.current) {
        startedHere.current = false;
        engine.stop().catch(() => {});
      }
      // Waits for a begin still in flight, so a session opened as the screen is left still ends.
      ownership.release(finish);
    },
    [engine, finish, ownership, nextRoute],
  );

  const completeCard = useCallback(() => {
    if (!def || sessionId === null) return;
    setCompleted((prev) => new Set(prev).add(def.id));
    const save = repo.attempts
      .add({
        sessionId,
        kind: "exercise",
        exerciseId: def.id,
        startedAt: cardStartedAt.current ?? new Date().toISOString(),
        durationMs: Math.round(elapsedMs.current),
      })
      .catch(() => {
        cardSaveFailed.current = true;
        setSaveFailed(true);
      });
    saves.current.push(save);
  }, [def, sessionId, repo]);

  // The countdown: measures real time between ticks, so a throttled timer stays accurate.
  useEffect(() => {
    if (!live || cardDone || !def) return;
    cardStartedAt.current ??= new Date().toISOString();
    let last = performance.now();
    const tick = () => {
      const now = performance.now();
      elapsedMs.current += now - last;
      last = now;
      const left = Math.max(0, durationMs - elapsedMs.current);
      setSecondsLeft(Math.ceil(left / 1000));
      if (left <= 0) {
        clearInterval(timer);
        completeCard();
      }
    };
    const timer = setInterval(tick, TICK_MS);
    // A pause (mic lost) keeps the time up to the last tick.
    return () => clearInterval(timer);
  }, [live, cardDone, def, durationMs, completeCard]);

  async function start() {
    setError(null);
    setStarting(true);
    if (!engine.running) startedHere.current = true;
    try {
      await startEngineWithSavedMic(engine, saved.current ?? {});
    } catch (err) {
      if (err instanceof StartCancelledError) return;
      startedHere.current = false;
      setError(err instanceof MicError ? err.kind : "unknown");
    } finally {
      setStarting(false);
    }
  }

  function showCard(i: number) {
    elapsedMs.current = 0;
    cardStartedAt.current = null;
    setSecondsLeft(null);
    setIndex(i);
  }

  async function advance() {
    const next = index + 1;
    if (next < WARMUPS.length) {
      showCard(next);
      return;
    }
    if (!warmupComplete(WARMUPS, completed)) {
      // H1: skipping the required cards one by one asks the same question as "Skip warm-up".
      setEndConfirm(true);
      return;
    }
    setFinished(true);
    await Promise.allSettled(saves.current);
    // A missing W-card row means lastWarmupDoneAt() wouldn't count this warm-up, so saying "done"
    // would be untrue: treat it like a failed mark (and don't mark it).
    if (cardSaveFailed.current) {
      setDbFailed(true);
      return;
    }
    if (sessionId === null) {
      navigate(nextRoute);
      return;
    }
    try {
      await repo.sessions.markWarmupDone(sessionId);
    } catch {
      // Not recorded, so "warm-up done" would be untrue (H2 would still lock the range test).
      setDbFailed(true);
      return;
    }
    setIndex(next);
  }

  function skipWarmup() {
    setConfirmingSkip(false);
    setEndConfirm(false);
    navigate(nextRoute);
  }

  function keepWarmingUp() {
    setConfirmingSkip(false);
    if (!endConfirm) return;
    setEndConfirm(false);
    // Back to the first required card not done yet, its countdown from the start.
    const first = WARMUPS.findIndex((w) => !w.optional && !completed.has(w.id));
    showCard(first < 0 ? 0 : first);
  }

  if (dbFailed) {
    return (
      <section>
        <h2>{en.warmupTitle}</h2>
        <p role="alert">{en.dbError}</p>
      </section>
    );
  }

  const card = def ? splitCard(en.warmups[def.titleKey]) : null;
  const shownSeconds = secondsLeft ?? Math.ceil(durationMs / 1000);

  return (
    <section>
      <h2>{en.warmupTitle}</h2>
      {!(finished && !def) && <p>{en.warmupIntro}</p>}

      {card && def ? (
        <div className="card">
          <p className="step-count">{en.warmupCardOf(index + 1, WARMUPS.length)}</p>
          {card.title && <h3>{card.title}</h3>}
          <p>{card.instruction}</p>
          <p
            data-testid="countdown"
            aria-live="off"
            style={{ fontSize: "1.5rem", fontWeight: 600 }}
          >
            {en.warmupTimeLeft(cardDone ? 0 : shownSeconds)}
          </p>
          {def.showPitchLine && <PitchLine ring={ring} targetMidi={null} />}
          {engineRunning ? (
            <div className="actions">
              <button
                type="button"
                disabled={!cardDone || finished || endConfirm}
                onClick={() => void advance()}
              >
                {en.warmupNext}
              </button>
              {!cardDone && (
                <button
                  type="button"
                  className="secondary"
                  disabled={finished || endConfirm}
                  onClick={() => void advance()}
                >
                  {en.warmupSkipOne}
                </button>
              )}
            </div>
          ) : (
            <button type="button" disabled={starting || !savedRead} onClick={() => void start()}>
              {error ? en.tryAgain : en.start}
            </button>
          )}
        </div>
      ) : (
        finished && (
          <div className="card">
            <p>{en.warmupDone}</p>
            <button type="button" onClick={() => navigate(nextRoute)}>
              {en.continue}
            </button>
          </div>
        )
      )}

      {engineRunning && <MicFallbackNotice fellBack={fellBack} />}
      {error && <p role="alert">{MIC_MESSAGE[error]}</p>}
      {saveFailed && <p role="alert">{en.settingsFailed}</p>}

      {!(finished && !def) &&
        (confirmingSkip || endConfirm ? (
          <div className="card">
            <p>{en.warmupSkipConfirm}</p>
            <div className="actions">
              <button type="button" onClick={skipWarmup}>
                {en.warmupSkipAnyway}
              </button>
              <button type="button" className="secondary" onClick={keepWarmingUp}>
                {en.warmupKeepGoing}
              </button>
            </div>
          </div>
        ) : (
          <p>
            <button type="button" className="secondary" onClick={() => setConfirmingSkip(true)}>
              {en.warmupSkip}
            </button>
          </p>
        ))}
    </section>
  );
}
