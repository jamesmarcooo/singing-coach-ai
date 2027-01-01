import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { AudioEngine } from "../../audio/engine";
import { audioEngine } from "../../audio/engine-instance";
import { MicError, StartCancelledError, type MicErrorKind } from "../../audio/types";
import { feedbackZone, type FeedbackZone } from "../../domain/pitch/feedback";
import { noteName } from "../../domain/pitch/notes";
import { en } from "../i18n/en";
import { FrameRing, frameRingCapacity } from "../pitch-line/frame-ring";
import { HISTORY_SEC, PitchLine } from "../pitch-line/PitchLine";
import { readoutView, type LastVoiced } from "../pitch-line/readout";
import { useRepo } from "../RepoProvider";
import { readSavedMic, startEngineWithSavedMic, type SavedMic } from "../start-engine";

const DEFAULT_TARGET = 57; // A3
const TARGET_MIN = 40;
const TARGET_MAX = 76;
const TOLERANCE_CENTS = 50;
/** Sizes the frame ring until the engine reports its real rate (resized on every start). */
const ASSUMED_SAMPLE_RATE = 48000;

/** Zone colours (§3.4): green, amber with an arrow, soft blue. Never red. */
const ZONE_STYLE: Record<FeedbackZone, { color: string; arrow: string }> = {
  on: { color: "var(--zone-on)", arrow: "" },
  "close-high": { color: "var(--zone-close)", arrow: en.arrowDown },
  "close-low": { color: "var(--zone-close)", arrow: en.arrowUp },
  far: { color: "var(--zone-far)", arrow: "" },
};

const MIC_MESSAGE: Record<MicErrorKind, string> = {
  denied: en.micDenied,
  "no-device": en.micMissing,
  unknown: en.micUnknown,
};

type Status = "idle" | "starting" | "running" | "stopping";
type Reading = { note: string; zone: FeedbackZone; dimmed: boolean } | null;

const sameReading = (a: Reading, b: Reading) =>
  a === b ||
  (a !== null && b !== null && a.note === b.note && a.zone === b.zone && a.dimmed === b.dimmed);

export function LivePitch({ engine = audioEngine }: { engine?: AudioEngine }) {
  const repo = useRepo();
  const [ring] = useState(() => new FrameRing(frameRingCapacity(ASSUMED_SAMPLE_RATE, HISTORY_SEC)));
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<MicErrorKind | null>(null);
  const [target, setTarget] = useState(DEFAULT_TARGET);
  const [reading, setReading] = useState<Reading>(null);
  const startedHere = useRef(false);
  const lastVoiced = useRef<LastVoiced | null>(null);
  /** performance.now() when the last frame arrived (ADR-0002 F-2 staleness rule). */
  const lastFrameAt = useRef(0);
  /** The mic check's saved choices, read on mount so Start opens the mic inside the click. */
  const saved = useRef<SavedMic | null>(null);
  const [savedRead, setSavedRead] = useState(false);

  useEffect(() => {
    let live = true;
    void readSavedMic(repo.settings).then((s) => {
      if (!live) return;
      saved.current = s;
      setSavedRead(true);
    });
    return () => {
      live = false;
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

  // Keep the screen in step with the engine, whoever started or stopped it. A loss mid-session
  // (ADR-0002 F-2) arrives with an error: show the micUnknown guidance and enable Start again.
  // While this screen's own Stop is in progress, stop() sets idle when it finishes.
  useEffect(
    () =>
      engine.onState((s) => {
        if (s.running) {
          // The ring holds HISTORY_SEC at the analyser's hop for the real rate (ADR-0002 D9).
          const sampleRate = engine.context?.sampleRate;
          if (sampleRate !== undefined) ring.resize(frameRingCapacity(sampleRate, HISTORY_SEC));
          setStatus((prev) => (prev === "stopping" ? prev : "running"));
          return;
        }
        startedHere.current = false;
        if (s.error) setError(s.error.kind);
        setStatus((prev) => (prev === "stopping" ? prev : "idle"));
      }),
    [engine, ring],
  );

  // Readout, sampled once per animation frame. It holds the last reading through brief
  // unvoiced gaps and shows the listening cue only after a longer silence.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const sinceFrameSec = (performance.now() - lastFrameAt.current) / 1000;
      const view = readoutView(ring.latest()?.t ?? null, lastVoiced.current, sinceFrameSec);
      const next: Reading =
        view.kind === "reading"
          ? {
              note: noteName(view.midi),
              zone: feedbackZone((view.midi - target) * 100, TOLERANCE_CENTS, true),
              dimmed: view.dimmed,
            }
          : null;
      setReading((prev) => (sameReading(prev, next) ? prev : next));
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [ring, target]);

  // Stop the engine on unmount if this screen started it.
  useEffect(
    () => () => {
      if (startedHere.current) {
        startedHere.current = false;
        engine.stop().catch(() => {});
      }
    },
    [engine],
  );

  async function start() {
    setError(null);
    ring.clear();
    lastVoiced.current = null;
    lastFrameAt.current = 0;
    setReading(null);
    setStatus("starting");
    startedHere.current = true;
    try {
      await startEngineWithSavedMic(engine, saved.current ?? {});
      setStatus("running");
    } catch (err) {
      // A Stop press overtook this start; stop() owns the state from here.
      if (err instanceof StartCancelledError) return;
      startedHere.current = false;
      setError(err instanceof MicError ? err.kind : "unknown");
      setStatus("idle");
    }
  }

  async function stop() {
    setStatus("stopping");
    startedHere.current = false;
    try {
      await engine.stop();
    } catch {
      // Teardown problems don't block pressing Start again.
    }
    setStatus("idle");
  }

  const active = status === "starting" || status === "running";
  const zoneStyle = reading ? ZONE_STYLE[reading.zone] : null;
  const zoneCss: CSSProperties | undefined = zoneStyle
    ? { color: zoneStyle.color, fontWeight: 600 }
    : undefined;

  return (
    <section>
      <div>
        <span id="target-label">{en.targetLabel}</span>{" "}
        <button
          type="button"
          aria-label={en.lowerTarget}
          disabled={target <= TARGET_MIN}
          onClick={() => setTarget((m) => Math.max(TARGET_MIN, m - 1))}
        >
          {en.minusSign}
        </button>{" "}
        <output data-testid="target" aria-labelledby="target-label">
          {noteName(target)}
        </output>{" "}
        <button
          type="button"
          aria-label={en.raiseTarget}
          disabled={target >= TARGET_MAX}
          onClick={() => setTarget((m) => Math.min(TARGET_MAX, m + 1))}
        >
          {en.plusSign}
        </button>
      </div>

      <PitchLine ring={ring} targetMidi={target} />

      <div data-testid="readout">
        {status === "running" && reading && zoneStyle ? (
          <div style={reading.dimmed ? { opacity: 0.6 } : undefined}>
            <strong>{reading.note}</strong>
            <p data-zone={reading.zone} style={zoneCss}>
              {zoneStyle.arrow && <span aria-hidden="true">{zoneStyle.arrow} </span>}
              {en.zone[reading.zone]}
            </p>
          </div>
        ) : status === "idle" ? (
          <p>{en.prompt}</p>
        ) : (
          <p>{en.noReading}</p>
        )}
      </div>

      {error && <p role="alert">{MIC_MESSAGE[error]}</p>}

      <button
        type="button"
        disabled={status === "stopping" || (!active && !savedRead)}
        onClick={() => void (active ? stop() : start())}
      >
        {active ? en.stop : en.start}
      </button>
    </section>
  );
}
