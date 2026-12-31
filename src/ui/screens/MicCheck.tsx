import { useCallback, useEffect, useRef, useState } from "react";
import type { AudioEngine } from "../../audio/engine";
import { audioEngine } from "../../audio/engine-instance";
import { MicError, StartCancelledError, type MicErrorKind } from "../../audio/types";
import { en } from "../i18n/en";
import { levelPercent } from "../level-meter";
import type { MicSettingsStore } from "../mic-settings";

/** Spec M1: noise floor window and the noisy-room threshold. */
const QUIET_MS = 2000;
const NOISY_ABOVE_DB = -45;
/** How long the "say something" step shows before the quiet step starts on its own. */
const LEVEL_STEP_MS = 3000;

/** Meter colour: neutral blue (§3.4, never red). */
const LEVEL_COLOUR = "#2f6db5";

const MIC_MESSAGE: Record<MicErrorKind, string> = {
  denied: en.micDenied,
  "no-device": en.micMissing,
  unknown: en.micUnknown,
};

/** idle → starting → level (say something) → quiet (measuring) → done. */
type Phase = "idle" | "starting" | "level" | "quiet" | "done";
type Device = { id: string; label: string };

const sleep = (ms: number) => new Promise<void>((res) => setTimeout(res, ms));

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
  settings: MicSettingsStore;
  engine?: AudioEngine;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<MicErrorKind | null>(null);
  const [floorDb, setFloorDb] = useState<number | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [deviceId, setDeviceId] = useState("");
  /** Bumped by every new run, a loss and unmount; a stale run stops at its next await. */
  const run = useRef(0);
  /** True while this screen stops the engine to switch devices (not a loss). */
  const switching = useRef(false);
  const startedHere = useRef(false);
  const latestRms = useRef(-Infinity);
  const bar = useRef<HTMLDivElement>(null);
  const meter = useRef<HTMLDivElement>(null);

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
  useEffect(
    () =>
      engine.onState((s) => {
        if (s.running || switching.current) return;
        startedHere.current = false;
        run.current++;
        latestRms.current = -Infinity;
        if (s.error) setError(s.error.kind);
        setPhase((prev) => (prev === "done" && !s.error ? prev : "idle"));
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
      if (startedHere.current) {
        startedHere.current = false;
        engine.stop().catch(() => {});
      }
    },
    [engine],
  );

  /** Opens the mic, falling back to the default device if the saved one has gone. */
  async function openMic(id: string | undefined): Promise<void> {
    try {
      await engine.start(id ? { deviceId: id } : undefined);
    } catch (err) {
      if (id && err instanceof MicError && err.kind === "no-device") {
        await engine.start();
        return;
      }
      throw err;
    }
  }

  /** The whole check from the mic opening; `id` undefined uses the saved device. */
  async function runCheck(id?: string): Promise<void> {
    const me = ++run.current;
    setError(null);
    setFloorDb(null);
    setPhase("starting");
    try {
      const chosen = id ?? (await settings.get("micDeviceId"));
      if (me !== run.current) return;
      startedHere.current = true;
      await openMic(chosen);
    } catch (err) {
      if (me !== run.current || err instanceof StartCancelledError) return;
      startedHere.current = false;
      setError(err instanceof MicError ? err.kind : "unknown");
      setPhase("idle");
      return;
    }
    if (me !== run.current) return;
    setPhase("level");
    void refreshDevices();

    await sleep(LEVEL_STEP_MS);
    if (me !== run.current) return;
    setPhase("quiet");
    let db: number;
    try {
      db = await engine.measureNoiseFloor(QUIET_MS);
    } catch {
      // The engine stopped mid-window; onState shows the guidance.
      return;
    }
    if (me !== run.current) return;
    engine.setNoiseFloor(db);
    setFloorDb(db);
    setPhase("done");
    try {
      await settings.set("noiseFloorDb", db);
    } catch {
      // Not saved this time; the floor still applies for this session.
    }
  }

  async function chooseDevice(id: string): Promise<void> {
    setDeviceId(id);
    run.current++;
    switching.current = true;
    try {
      await engine.stop();
    } catch {
      // Teardown problems don't block opening the new device.
    } finally {
      switching.current = false;
    }
    startedHere.current = false;
    void settings.set("micDeviceId", id).catch(() => {});
    await runCheck(id);
  }

  const live = phase === "level" || phase === "quiet" || phase === "done";
  const noisy = floorDb !== null && floorDb > NOISY_ABOVE_DB;

  return (
    <section>
      <h2>{en.micCheckTitle}</h2>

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

      {phase === "level" && <p>{en.micCheckLevel}</p>}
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

      {error && <p role="alert">{MIC_MESSAGE[error]}</p>}

      {(phase === "idle" || phase === "starting") && (
        <button type="button" disabled={phase === "starting"} onClick={() => void runCheck()}>
          {error ? en.tryAgain : en.micCheckStart}
        </button>
      )}
    </section>
  );
}
