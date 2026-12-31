/**
 * AudioWorklet processor: runs the shared PitchAnalyzer on the mic and posts each frame to the
 * main thread. Hot path (spec §10.5): `process()` allocates nothing itself. The frame callback
 * is bound once, and the message object is preallocated and refilled (postMessage clones it).
 */
import { PitchAnalyzer, type PitchFrame } from "../pitch-core";

/** What the main thread receives on the node's port; field-for-field a PitchFrame. */
type PitchMessage = PitchFrame;

class PitchProcessor extends AudioWorkletProcessor {
  readonly #analyzer = new PitchAnalyzer({ sampleRate });
  readonly #message: PitchMessage = { t: 0, emittedAt: 0, hz: 0, clarity: 0, rms: 0 };
  readonly #onFrame: (f: Readonly<PitchFrame>) => void;

  constructor() {
    super();
    this.#onFrame = this.#post.bind(this);
  }

  #post(f: Readonly<PitchFrame>): void {
    // The analyser reuses its frame objects: copy the fields out.
    const m = this.#message;
    m.t = f.t;
    m.emittedAt = f.emittedAt;
    m.hz = f.hz;
    m.clarity = f.clarity;
    m.rms = f.rms;
    this.port.postMessage(m);
  }

  process(inputs: Float32Array[][]): boolean {
    // No input channel while the source is disconnected; keep the processor alive anyway.
    const channel = inputs[0]?.[0];
    if (channel !== undefined) this.#analyzer.process(channel, currentTime, this.#onFrame);
    return true;
  }
}

registerProcessor("pitch-processor", PitchProcessor);
