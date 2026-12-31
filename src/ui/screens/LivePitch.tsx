import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { AudioEngine } from "../../audio/engine";
import { audioEngine } from "../../audio/engine-instance";
import { MicError, StartCancelledError, type MicErrorKind } from "../../audio/types";
import { feedbackZone, type FeedbackZone } from "../../domain/pitch/feedback";
import { noteName } from "../../domain/pitch/notes";
import { en } from "../i18n/en";
import { FrameRing } from "../pitch-line/frame-ring";
import { PitchLine } from "../pitch-line/PitchLine";

const DEFAULT_TARGET = 57; // A3
const TARGET_MIN = 40;
const TARGET_MAX = 76;
const TOLERANCE_CENTS = 50;
/** 10 s of 256-sample hops at up to ~100 kHz. */
const RING_CAPACITY = 4096;

/** Zone colours (§3.4): green, amber with an arrow, soft blue. Never red. */
const ZONE_STYLE: Record<FeedbackZone, { color: string; arrow: string }> = {
  on: { color: "#1e7b34", arrow: "" },
  "close-high": { color: "#a86200", arrow: en.arrowDown },
  "close-low": { color: "#a86200", arrow: en.arrowUp },
  far: { color: "#3a78c9", arrow: "" },
};

const MIC_MESSAGE: Record<MicErrorKind, string> = {
  denied: en.micDenied,
  "no-device": en.micMissing,
  unknown: en.micUnknown,
};

type Status = "idle" | "starting" | "running" | "stopping";
type Reading = { note: string; zone: FeedbackZone } | null;

const sameReading = (a: Reading, b: Reading) =>
  a === b || (a !== null && b !== null && a.note === b.note && a.zone === b.zone);

export function LivePitch({ engine = audioEngine }: { engine?: AudioEngine }) {
  const [ring] = useState(() => new FrameRing(RING_CAPACITY));
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<MicErrorKind | null>(null);
  const [target, setTarget] = useState(DEFAULT_TARGET);
  const [reading, setReading] = useState<Reading>(null);
  const startedHere = useRef(false);

  useEffect(() => engine.onFrame((f) => ring.push(f)), [engine, ring]);

  // Readout follows the latest frame, sampled once per animation frame.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const f = ring.latest();
      const next: Reading =
        f && f.voiced && f.midi !== null
          ? {
              note: noteName(f.midi),
              zone: feedbackZone((f.midi - target) * 100, TOLERANCE_CENTS, true),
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
    setReading(null);
    setStatus("starting");
    startedHere.current = true;
    try {
      await engine.start();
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
          <>
            <strong>{reading.note}</strong>
            <p data-zone={reading.zone} style={zoneCss}>
              {zoneStyle.arrow && <span aria-hidden="true">{zoneStyle.arrow} </span>}
              {en.zone[reading.zone]}
            </p>
          </>
        ) : status === "idle" ? (
          <p>{en.prompt}</p>
        ) : (
          <p aria-hidden="true">{en.noReading}</p>
        )}
      </div>

      {error && <p role="alert">{MIC_MESSAGE[error]}</p>}

      <button
        type="button"
        disabled={status === "stopping"}
        onClick={() => void (active ? stop() : start())}
      >
        {active ? en.stop : en.start}
      </button>
    </section>
  );
}
