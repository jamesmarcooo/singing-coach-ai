import { useCallback, useEffect, useRef, useState } from "react";
import type { AudioEngine } from "../../audio/engine";
import { audioEngine } from "../../audio/engine-instance";
import { MicError, StartCancelledError, type MicErrorKind } from "../../audio/types";
import { en } from "../../i18n/en";
import { levelPercent } from "../level-meter";
import type { Repo } from "../../db/repo";

/** Spec M1: noise floor window and the noisy-room threshold. */
const QUIET_MS = 2000;
const NOISY_ABOVE_DB = -45;
/** Pause after "Now stay quiet…" appears, so the click and the voice's tail aren't measured. */
const QUIET_LEAD_MS = 300;

/** Meter colour: neutral blue (§3.4, never red). */
const LEVEL_COLOUR = "#2f6db5";

const MIC_MESSAGE: Record<MicErrorKind, string> = {
  denied: en.micDenied,
  "no-device": en.micMissing,
  unknown: en.micUnknown,
};

/** idle → starting → level (say something; the learner presses Next) → quiet (measuring) → done. */
type Phase = "idle" | "starting" | "level" | "quiet" | "done";
type Device = { id: string; label: string };

async function listInputs(): Promise<Device[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all
    .filter((d) => d.kind === "audioinput")
    .map((d, i) => ({ id: d.deviceId, label: d.label || en.micDeviceFallback(i + 1) }));
}

function currentDeviceId(engine: AudioEngine): string | undefined {
  return engine.stream?.getAudioTracks()[0]?.getSettings().deviceId;
}

export function MicCheck({
  settings,
  engine = audioEngine,
}: {
  settings: Pick<Repo["settings"], "get" | "set">;
  engine?: AudioEngine;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<MicErrorKind | null>(null);
  const [floorDb, setFloorDb] = useState<number | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [deviceId, setDeviceId] = useState("");
  /** The saved mic was missing, so the default one is in use (the saved id is kept). */
  const [fellBack, setFellBack] = useState(false);
  /** Bumped by every new run, a loss and unmount; a stale run stops at its next await. */
  const run = useRef(0);
  const phaseRef = useRef<Phase>("idle");
  /** The saved device id, read on mount so Start can open the mic inside the click. */
  const savedId = useRef<string | undefined>(undefined);
  /** Start waits for that read (a few ms), so a quick click can't miss the saved mic. */
  const [savedRead, setSavedRead] = useState(false);
  /** True while this screen stops the engine to switch devices (not a loss). */
  const switching = useRef(false);
  const startedHere = useRef(false);
  const leadTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latestRms = useRef(-Infinity);
  const bar = useRef<HTMLDivElement>(null);
  const meter = useRef<HTMLDivElement>(null);

  function go(next: Phase) {
    phaseRef.current = next;
    setPhase(next);
  }

  const refreshDevices = useCallback(async () => {
    try {
      const list = await listInputs();
      setDevices(list);
      const id = currentDeviceId(engine);
      if (id !== undefined) setDeviceId(id);
    } catch {
      // The picker is a convenience; the check works without it.
    }
  }, [engine]);

  useEffect(() => {
    let live = true;
    settings.get("micDeviceId").then(
      (id) => {
        if (!live) return;
        savedId.current = id;
        setSavedRead(true);
      },
      () => {
        // Nothing saved can be read: Start opens the default mic.
        if (live) setSavedRead(true);
      },
    );
    return () => {
      live = false;
    };
  }, [settings]);

  // Keep only the latest rms; the meter samples it once per animation frame.
  useEffect(
    () =>
      engine.onFrame((f) => {
        latestRms.current = f.rms;
      }),
    [engine],
  );

  useEffect(() => {
    let raf = 0;
    let shown = -1;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const p = Math.round(levelPercent(engine.running ? latestRms.current : -Infinity));
      if (p === shown) return;
      shown = p;
      if (bar.current) bar.current.style.width = `${p}%`;
      meter.current?.setAttribute("aria-valuenow", String(p));
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [engine]);

  // A loss mid-check (ADR-0002 F-2) arrives with an error: show the guidance and "Try again".
  // After the result, the result and Continue stay; the guidance shows beside them.
  useEffect(
    () =>
      engine.onState((s) => {
        if (s.running || switching.current) return;
        startedHere.current = false;
        run.current++;
        clearTimeout(leadTimer.current);
        latestRms.current = -Infinity;
        if (s.error) setError(s.error.kind);
        if (phaseRef.current !== "done") go("idle");
      }),
    [engine],
  );

  useEffect(() => {
    const md = navigator.mediaDevices;
    if (!md?.addEventListener) return;
    const onChange = () => {
      if (engine.running) void refreshDevices();
    };
    md.addEventListener("devicechange", onChange);
    return () => md.removeEventListener("devicechange", onChange);
  }, [engine, refreshDevices]);

  // Stop the mic when leaving the screen.
  useEffect(
    () => () => {
      run.current++;
      clearTimeout(leadTimer.current);
      if (startedHere.current) {
        startedHere.current = false;
        engine.stop().catch(() => {});
      }
    },
    [engine],
  );

  /**
   * Opens the mic and moves to the level step. engine.start() is called synchronously, so a
   * call from a click handler opens the mic inside the user gesture. `fallback` allows the
   * default mic when `id` (the saved one) has gone; an explicit choice never falls back.
   */
  async function openAndListen(id: string | undefined, fallback: boolean): Promise<boolean> {
    const me = ++run.current;
    setError(null);
    setFloorDb(null);
    setFellBack(false);
    go("starting");
    // Someone else's running session isn't this screen's to stop on unmount.
    const owns = !engine.running;
    if (owns) startedHere.current = true;
    let usedFallback = false;
    try {
      try {
        await engine.start(id ? { deviceId: id } : undefined);
      } catch (err) {
        if (!(fallback && id && err instanceof MicError && err.kind === "no-device")) throw err;
        if (me !== run.current) return false;
        usedFallback = true;
        await engine.start();
      }
    } catch (err) {
      if (me !== run.current || err instanceof StartCancelledError) return false;
      startedHere.current = false;
      setError(err instanceof MicError ? err.kind : "unknown");
      go("idle");
      return false;
    }
    if (me !== run.current) return false;
    setFellBack(usedFallback);
    go("level");
    void refreshDevices();
    return true;
  }

  async function measureQuiet(): Promise<void> {
    const me = run.current;
    go("quiet");
    await new Promise<void>((res) => {
      leadTimer.current = setTimeout(res, QUIET_LEAD_MS);
    });
    if (me !== run.current) return;
    let db: number;
    try {
      db = await engine.measureNoiseFloor(QUIET_MS);
    } catch {
      // The engine stopped mid-window; onState shows the guidance.
      return;
    }
    if (me !== run.current) return;
    // The engine caps the floor it applies (NOISE_FLOOR_CAP_DB); the raw value drives the noisy
    // warning and is what gets saved.
    engine.setNoiseFloor(db);
    setFloorDb(db);
    go("done");
    try {
      await settings.set("noiseFloorDb", db);
    } catch {
      // Not saved this time; the floor still applies for this session.
    }
  }

  async function chooseDevice(id: string): Promise<void> {
    setDeviceId(id);
    run.current++;
    // stop() reports its state change synchronously; the flag keeps it from counting as a loss.
    switching.current = true;
    const stopped = engine.stop().catch(() => {});
    switching.current = false;
    startedHere.current = false;
    // start() waits for the stop in flight.
    const opened = await openAndListen(id, false);
    await stopped;
    if (!opened) return;
    savedId.current = id;
    setFellBack(false);
    try {
      await settings.set("micDeviceId", id);
    } catch {
      // Not saved this time; the mic still works for this check.
    }
  }

  const live = phase === "level" || phase === "quiet" || phase === "done";
  const noisy = floorDb !== null && floorDb > NOISY_ABOVE_DB;
  const lostAfterResult = phase === "done" && error !== null;

  return (
    <section>
      <h2>{en.micCheckTitle}</h2>

      {phase === "idle" && <p>{en.micCheckIntro}</p>}

      {live && (
        <>
          <div>
            <label htmlFor="mic-device">{en.micDeviceLabel}</label>{" "}
            <select
              id="mic-device"
              value={deviceId}
              disabled={devices.length === 0}
              onChange={(e) => void chooseDevice(e.target.value)}
            >
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>
          <div
            ref={meter}
            role="meter"
            aria-label={en.micLevelLabel}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={0}
            style={{
              height: 16,
              maxWidth: 320,
              margin: "12px 0",
              background: "#e2e8f0",
              borderRadius: 8,
              overflow: "hidden",
            }}
          >
            <div
              ref={bar}
              data-testid="level-bar"
              style={{ height: "100%", width: "0%", background: LEVEL_COLOUR }}
            />
          </div>
        </>
      )}

      {phase === "level" && (
        <>
          {fellBack && (
            <p>
              {en.micFallbackNotice} {en.micFallbackPickAbove}
            </p>
          )}
          <p>{en.micCheckLevel}</p>
          <button type="button" onClick={() => void measureQuiet()}>
            {en.micCheckReady}
          </button>
        </>
      )}
      {phase === "quiet" && <p>{en.micCheckQuiet}</p>}
      {phase === "done" && (
        <>
          <p data-testid="room-result">{noisy ? en.micCheckNoisy : en.micCheckGood}</p>
          <p>{en.micCheckHeadphones}</p>
          <button
            type="button"
            onClick={() => {
              window.location.hash = "#/warmup";
            }}
          >
            {en.continue}
          </button>
        </>
      )}

      {lostAfterResult ? (
        <>
          <p>{MIC_MESSAGE[error]}</p>
          <button type="button" onClick={() => void openAndListen(savedId.current, true)}>
            {en.tryAgain}
          </button>
        </>
      ) : (
        error && <p role="alert">{MIC_MESSAGE[error]}</p>
      )}

      {(phase === "idle" || phase === "starting") && (
        <button
          type="button"
          disabled={phase === "starting" || !savedRead}
          onClick={() => void openAndListen(savedId.current, true)}
        >
          {error ? en.tryAgain : en.micCheckStart}
        </button>
      )}
    </section>
  );
}
