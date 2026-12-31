/**
 * Mic → AudioWorklet (PitchAnalyzer) → main thread → PitchEngine → listeners.
 * The worklet node is never connected to the speakers.
 */
import { createPitchEngine, type EngineFrame } from "../domain/pitch/engine";
import type { PitchFrame } from "./pitch-core";
import { MicError, toMicError } from "./types";
import processorUrl from "./worklet/pitch-processor.ts?worker&url";

export interface AudioEngine {
  /** Opens the mic. Call from a user gesture. */
  start(opts?: { deviceId?: string }): Promise<void>;
  /** Analyses any node instead of the mic (tests and the latency probe). */
  startWithSource(make: (ctx: AudioContext) => AudioNode): Promise<void>;
  stop(): Promise<void>;
  /** Returns an unsubscribe function. */
  onFrame(cb: (f: EngineFrame) => void): () => void;
  readonly context: AudioContext | null;
  readonly running: boolean;
}

type Session = {
  ctx: AudioContext;
  node: AudioWorkletNode | null;
  source: AudioNode | null;
  stream: MediaStream | null;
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
  s.source?.disconnect();
  if (s.node) {
    s.node.port.onmessage = null;
    s.node.disconnect();
  }
  s.stream?.getTracks().forEach((track) => track.stop());
  if (s.ctx.state !== "closed") await s.ctx.close();
}

export function createAudioEngine(): AudioEngine {
  const pitch = createPitchEngine();
  const listeners = new Set<(f: EngineFrame) => void>();
  let session: Session | null = null;
  let running = false;
  let starting: Promise<void> | null = null;

  function onMessage(e: MessageEvent<PitchFrame>): void {
    const frame = pitch.push(e.data);
    for (const cb of listeners) cb(frame);
  }

  async function boot(
    connectSource: (s: Session) => Promise<AudioNode> | AudioNode,
  ): Promise<void> {
    // Created synchronously, inside the caller's user gesture, at the device's native rate.
    const ctx = new AudioContext({ latencyHint: "interactive" });
    const s: Session = { ctx, node: null, source: null, stream: null };
    session = s;
    try {
      const resumed = ctx.resume();
      const loaded = ctx.audioWorklet.addModule(processorUrl);
      // Awaited below; these stop a rejection from going unhandled if the source fails first.
      resumed.catch(() => {});
      loaded.catch(() => {});
      s.source = await connectSource(s);
      await loaded;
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
      running = true;
    } catch (err) {
      session = null;
      await teardown(s).catch(() => {});
      throw err;
    }
  }

  function begin(connectSource: (s: Session) => Promise<AudioNode> | AudioNode): Promise<void> {
    if (starting) return starting;
    if (running) return Promise.resolve();
    starting = boot(connectSource).finally(() => {
      starting = null;
    });
    return starting;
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

    async stop() {
      if (starting) await starting.catch(() => {});
      const s = session;
      session = null;
      running = false;
      pitch.reset();
      if (s) await teardown(s);
    },

    onFrame(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },

    get context() {
      return session?.ctx ?? null;
    },

    get running() {
      return running;
    },
  };
}
