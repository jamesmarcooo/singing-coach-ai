/**
 * Mic → AudioWorklet (PitchAnalyzer) → main thread → PitchEngine → listeners.
 * The worklet node is never connected to the speakers.
 */
import { createPitchEngine, type EngineFrame } from "../domain/pitch/engine";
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

export function createAudioEngine(): AudioEngine {
  const pitch = createPitchEngine();
  const listeners = new Set<(f: EngineFrame) => void>();
  const stateListeners = new Set<(s: EngineState) => void>();
  let session: Session | null = null;
  let running = false;
  let starting: Promise<void> | null = null;
  let stopping: Promise<void> | null = null;
  /** Bumped by every stop(); a start whose generation is stale cancels itself. */
  let generation = 0;

  function onMessage(e: MessageEvent<PitchFrame>): void {
    const frame = pitch.push(e.data);
    for (const cb of listeners) cb(frame);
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
