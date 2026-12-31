/**
 * Mic → AudioWorklet (PitchAnalyzer) → main thread → PitchEngine → listeners.
 * The worklet node is never connected to the speakers.
 */
import { createPitchEngine, type EngineFrame } from "../domain/pitch/engine";
import { createMuteWindows } from "./mute-windows";
import type { PitchFrame } from "./pitch-core";
import { MicError, StartCancelledError, toMicError } from "./types";
import processorUrl from "./worklet/pitch-processor.ts?worker&url";

/**
 * Engine state for subscribers. `running: false` with an `error` means the engine stopped on its
 * own because the mic or the audio context was lost mid-session (ADR-0002 F-2).
 */
export type EngineState = { running: boolean; error?: MicError };

export interface AudioEngine {
  /** Opens the mic. Call from a user gesture. */
  start(opts?: { deviceId?: string }): Promise<void>;
  /** Analyses any node instead of the mic (tests and the latency probe). */
  startWithSource(make: (ctx: AudioContext) => AudioNode): Promise<void>;
  stop(): Promise<void>;
  /** Returns an unsubscribe function. */
  onFrame(cb: (f: EngineFrame) => void): () => void;
  /**
   * State changes: `{ running: true }` once a start completes; `{ running: false }` on every
   * stop(); `{ running: false, error }` (a MicError "unknown") when, while running, the mic track
   * ends or the context goes suspended/interrupted/closed without the engine causing it. The
   * engine has already stopped itself when that last one arrives. Returns an unsubscribe.
   */
  onState(cb: (s: EngineState) => void): () => void;
  /**
   * Sets the voicing gate's noise floor (dBFS); kept across stop/start. The floor applied is
   * capped at NOISE_FLOOR_CAP_DB (see appliedNoiseFloor), so a noisy room can't deafen the gate.
   */
  setNoiseFloor(db: number): void;
  /**
   * Median raw rms (dBFS) of every frame, voiced or not, emitted over the next `ms` of context
   * time (default 2000; spec M1). Does not change the floor. Rejects with a RangeError unless ms
   * is a finite number > 0, and with an Error if the engine is not running or stops before the
   * window ends. Digital silence reads as −120, never −Infinity. Frames inside a mute window are
   * still measured (raw rms), so don't measure while a tone plays.
   */
  measureNoiseFloor(ms?: number): Promise<number>;
  /**
   * Frames with emittedAt in [fromCtxTime, toCtxTime] (context seconds, inclusive) are emitted
   * unvoiced (midi null) and skip the PitchEngine, which is reset at the first muted frame of each
   * window (spec §3.2 M4). Each AudioContext has its own clock, so a window only applies to the
   * session running when it was added: the call is ignored unless the engine is running, and
   * windows are forgotten on stop and at every start.
   */
  muteBetween(fromCtxTime: number, toCtxTime: number): void;
  /**
   * A promise that settles (never rejects) once the start or stop in flight has finished, or null
   * when none is. Lets callers that need the running context (e.g. ToneGenerator) wait for it.
   */
  pending(): Promise<void> | null;
  readonly context: AudioContext | null;
  /** The mic stream while the engine runs on the mic; null otherwise. */
  readonly stream: MediaStream | null;
  readonly running: boolean;
}

type Session = {
  ctx: AudioContext;
  node: AudioWorkletNode | null;
  source: AudioNode | null;
  stream: MediaStream | null;
  /** Removes the loss listeners (set once the session is running). */
  unwatch: (() => void) | null;
};

/** Spec M1/§10.1: raw mic signal, mono. */
function micConstraints(deviceId?: string): MediaStreamConstraints {
  return {
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 1,
      ...(deviceId !== undefined ? { deviceId: { exact: deviceId } } : {}),
    },
  };
}

async function openMic(deviceId?: string): Promise<MediaStream> {
  // mediaDevices is missing outside a secure context.
  if (!navigator.mediaDevices?.getUserMedia) throw new MicError("unknown");
  try {
    return await navigator.mediaDevices.getUserMedia(micConstraints(deviceId));
  } catch (err) {
    throw toMicError(err);
  }
}

async function teardown(s: Session): Promise<void> {
  s.unwatch?.();
  s.unwatch = null;
  s.source?.disconnect();
  if (s.node) {
    s.node.port.onmessage = null;
    s.node.disconnect();
  }
  s.stream?.getTracks().forEach((track) => track.stop());
  if (s.ctx.state !== "closed") await s.ctx.close();
}

const noop = () => {};

/** Floor reported for digital silence; matches the analyser's own minimum (pitch-core MIN_DB). */
const SILENCE_DB = -120;
const DEFAULT_NOISE_WINDOW_MS = 2000;

/**
 * Highest noise floor the engine applies (dBFS), so the voicing gate (floor + 12 dB) is never above
 * −48 dBFS. Without it a noisy room (floor ≈ −20) would put the gate near −8 dBFS and normal
 * singing would read as unvoiced, breaking H9. Callers still keep the raw measured value (saved
 * setting, the mic check's noisy-room warning). Provisional: to be checked against the owner's
 * real-room recording (ADR-0002 D13).
 */
export const NOISE_FLOOR_CAP_DB = -60;

/** The floor the engine actually applies for a measured one: min(measured, NOISE_FLOOR_CAP_DB). */
export function appliedNoiseFloor(db: number): number {
  return Math.min(db, NOISE_FLOOR_CAP_DB);
}

/** One measureNoiseFloor() in progress. */
type Measurement = {
  startAt: number;
  endAt: number;
  values: number[];
  resolve: (db: number) => void;
  reject: (err: Error) => void;
};

function medianDb(values: number[]): number {
  if (values.length === 0) return SILENCE_DB;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const m = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return Number.isFinite(m) && m > SILENCE_DB ? m : SILENCE_DB;
}

export function createAudioEngine(): AudioEngine {
  const pitch = createPitchEngine();
  const listeners = new Set<(f: EngineFrame) => void>();
  const stateListeners = new Set<(s: EngineState) => void>();
  const mutes = createMuteWindows();
  const measurements = new Set<Measurement>();
  let session: Session | null = null;
  let running = false;
  let starting: Promise<void> | null = null;
  let stopping: Promise<void> | null = null;
  /** Bumped by every stop(); a start whose generation is stale cancels itself. */
  let generation = 0;

  function measure(f: PitchFrame): void {
    for (const m of measurements) {
      if (f.emittedAt < m.startAt) continue;
      if (f.emittedAt <= m.endAt) m.values.push(f.rms);
      if (f.emittedAt >= m.endAt) {
        measurements.delete(m);
        m.resolve(medianDb(m.values));
      }
    }
  }

  function onMessage(e: MessageEvent<PitchFrame>): void {
    const raw = e.data;
    if (measurements.size > 0) measure(raw);
    const mute = mutes.size > 0 ? mutes.check(raw.emittedAt) : "pass";
    let frame: EngineFrame;
    if (mute === "pass") {
      frame = pitch.push(raw);
    } else {
      // The tone's own sound (and its tail) must not reach the pitch history.
      if (mute === "first") pitch.reset();
      frame = {
        t: raw.t,
        emittedAt: raw.emittedAt,
        voiced: false,
        midi: null,
        clarity: raw.clarity,
        rms: raw.rms,
      };
    }
    for (const cb of listeners) cb(frame);
  }

  function rejectMeasurements(): void {
    for (const m of measurements) m.reject(new Error("Noise floor: the engine stopped"));
    measurements.clear();
  }

  function emit(state: EngineState): void {
    for (const cb of stateListeners) cb(state);
  }

  /**
   * ADR-0002 F-2: while `s` runs, a mic track that ends or a context that leaves "running"
   * (suspended, interrupted, closed) means the session is lost. stop() and teardown remove
   * these listeners first, and `running` is cleared synchronously by stop(), so the engine's own
   * changes never count as a loss.
   */
  function watchForLoss(s: Session): void {
    const lost = () => {
      if (session !== s || !running) return;
      void stopEngine(new MicError("unknown")).catch(noop);
    };
    const onStateChange = () => {
      // "interrupted" (Safari) isn't in every lib's AudioContextState, so compare as a string.
      const state: string = s.ctx.state;
      if (state === "suspended" || state === "interrupted" || state === "closed") lost();
    };
    const tracks = s.stream?.getTracks() ?? [];
    for (const track of tracks) track.addEventListener("ended", lost);
    s.ctx.addEventListener("statechange", onStateChange);
    s.unwatch = () => {
      for (const track of tracks) track.removeEventListener("ended", lost);
      s.ctx.removeEventListener("statechange", onStateChange);
    };
  }

  async function boot(
    gen: number,
    connectSource: (s: Session) => Promise<AudioNode> | AudioNode,
  ): Promise<void> {
    const ensureCurrent = () => {
      if (gen !== generation) throw new StartCancelledError();
    };
    // Created synchronously, inside the caller's user gesture, at the device's native rate.
    const ctx = new AudioContext({ latencyHint: "interactive" });
    const s: Session = { ctx, node: null, source: null, stream: null, unwatch: null };
    session = s;
    try {
      const resumed = ctx.resume();
      const loaded = ctx.audioWorklet.addModule(processorUrl);
      // Awaited below; these stop a rejection from going unhandled if the source fails first.
      resumed.catch(() => {});
      loaded.catch(() => {});
      s.source = await connectSource(s);
      ensureCurrent();
      await loaded;
      ensureCurrent();
      const node = new AudioWorkletNode(ctx, "pitch-processor", {
        numberOfInputs: 1,
        numberOfOutputs: 0,
        channelCount: 1,
        channelCountMode: "explicit",
        channelInterpretation: "speakers",
      });
      s.node = node;
      node.port.onmessage = onMessage;
      s.source.connect(node);
      await resumed;
      ensureCurrent();
      mutes.clear();
      running = true;
      watchForLoss(s);
      // The context may have been lost while starting; then this start fails like any other.
      if (ctx.state !== "running") throw new MicError("unknown");
      emit({ running: true });
    } catch (err) {
      if (session === s) {
        session = null;
        running = false;
      }
      await teardown(s).catch(() => {});
      throw gen !== generation ? new StartCancelledError() : err;
    }
  }

  function stopEngine(error?: MicError): Promise<void> {
    // Cancel any in-flight start; a start() after this call waits for this stop.
    generation++;
    running = false;
    mutes.clear();
    rejectMeasurements();
    // Detach the loss listeners now: the teardown below closes the context on purpose.
    if (session?.unwatch) {
      session.unwatch();
      session.unwatch = null;
    }
    const inFlight = starting;
    starting = null;
    const previousStop = stopping;
    const p = (async () => {
      if (previousStop) await previousStop.catch(noop);
      if (session && !session.node) {
        // The start is still waiting (e.g. on a permission prompt). Don't wait for it:
        // its generation is stale, so it tears its own session down when it wakes.
        session = null;
      } else if (inFlight) {
        await inFlight.catch(noop);
      }
      const s = session;
      session = null;
      pitch.reset();
      if (s) await teardown(s);
    })();
    stopping = p;
    // Subscribers hear about the stop at once, before the teardown finishes.
    emit(error ? { running: false, error } : { running: false });
    p.then(
      () => {
        if (stopping === p) stopping = null;
      },
      () => {
        if (stopping === p) stopping = null;
      },
    );
    return p;
  }

  function begin(connectSource: (s: Session) => Promise<AudioNode> | AudioNode): Promise<void> {
    if (starting) return starting;
    if (running) return Promise.resolve();
    const gen = generation;
    const pendingStop = stopping;
    // With no pending stop, boot() runs synchronously here (keeps the user gesture).
    const p = pendingStop
      ? pendingStop.catch(noop).then(() => {
          if (gen !== generation) throw new StartCancelledError();
          return boot(gen, connectSource);
        })
      : boot(gen, connectSource);
    starting = p;
    p.then(
      () => {
        if (starting === p) starting = null;
      },
      () => {
        if (starting === p) starting = null;
      },
    );
    return p;
  }

  return {
    start(opts) {
      return begin(async (s) => {
        s.stream = await openMic(opts?.deviceId);
        return s.ctx.createMediaStreamSource(s.stream);
      });
    },

    startWithSource(make) {
      return begin((s) => make(s.ctx));
    },

    stop() {
      return stopEngine();
    },

    onFrame(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },

    onState(cb) {
      stateListeners.add(cb);
      return () => {
        stateListeners.delete(cb);
      };
    },

    setNoiseFloor(db) {
      pitch.setNoiseFloor(appliedNoiseFloor(db));
    },

    measureNoiseFloor(ms = DEFAULT_NOISE_WINDOW_MS) {
      if (!(Number.isFinite(ms) && ms > 0)) {
        return Promise.reject(new RangeError(`Noise floor: window must be > 0 ms, got ${ms}`));
      }
      const ctx = session?.ctx;
      if (!running || !ctx) {
        return Promise.reject(new Error("Noise floor: the engine is not running"));
      }
      return new Promise<number>((resolve, reject) => {
        const startAt = ctx.currentTime;
        measurements.add({ startAt, endAt: startAt + ms / 1000, values: [], resolve, reject });
      });
    },

    muteBetween(fromCtxTime, toCtxTime) {
      if (running) mutes.add(fromCtxTime, toCtxTime);
    },

    pending() {
      const p = starting ?? stopping;
      return p ? p.then(noop, noop) : null;
    },

    get context() {
      return session?.ctx ?? null;
    },

    get stream() {
      return running ? (session?.stream ?? null) : null;
    },

    get running() {
      return running;
    },
  };
}
