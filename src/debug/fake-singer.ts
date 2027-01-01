/**
 * A deterministic test singer for the range-test e2e flows (debug only, `?debug=1&singer=…`):
 * sawtooth → 2 kHz low-pass → gain, fed to the engine in place of the mic. Screens cue it at each
 * step. Every cue is scheduled on the AudioContext's clock, so it doesn't depend on timers.
 *
 * Installing it replaces `engine.start` with `engine.startWithSource`, so no start path can open
 * the mic. Nothing here runs unless `installFakeSinger` is called (src/main.tsx).
 */
import type { AudioEngine } from "../audio/engine";
import type { MidiRange } from "../domain/range/analyse";
import { midiToHz } from "../domain/pitch/notes";

export type FakeSingerSpec =
  { comfortable: MidiRange; full: MidiRange; speakingMidi: number } | "silent";

export type SingCue =
  | { kind: "speak" }
  | { kind: "siren"; up: boolean; seconds: number }
  | { kind: "sustain"; targetMidi: number; seconds: number }
  | { kind: "rest" };

export interface FakeSinger {
  /** Replaces whatever the singer is doing. Ignored unless the engine is on the singer. */
  cue(c: SingCue): void;
}

const LOWPASS_HZ = 2000;
const LEVEL = 0.3;
const SPEAK_WANDER_CENTS = 150;
const SPEAK_WANDER_HZ = 3;
const SIREN_HOLD_SEC = 0.5;
/** How long a note inside full but outside comfortable lasts. */
const SHORT_HOLD_SEC = 1;

type Voice = {
  ctx: AudioContext;
  pitch: AudioParam;
  level: AudioParam;
  wander: AudioParam;
};

function createVoice(ctx: AudioContext): { voice: Voice; output: AudioNode } {
  const osc = ctx.createOscillator();
  osc.type = "sawtooth";
  const lowpass = ctx.createBiquadFilter();
  lowpass.type = "lowpass";
  lowpass.frequency.value = LOWPASS_HZ;
  const gain = ctx.createGain();
  gain.gain.value = 0;
  osc.connect(lowpass).connect(gain);

  const lfo = ctx.createOscillator();
  lfo.frequency.value = SPEAK_WANDER_HZ;
  const depth = ctx.createGain();
  depth.gain.value = 0;
  lfo.connect(depth).connect(osc.detune);

  osc.start();
  lfo.start();
  return {
    voice: { ctx, pitch: osc.frequency, level: gain.gain, wander: depth.gain },
    output: gain,
  };
}

const inside = (r: MidiRange, midi: number) => midi >= r.low && midi <= r.high;

/** The note sung for a sustain target, and for how long; null for silence. */
function answer(
  spec: Exclude<FakeSingerSpec, "silent">,
  targetMidi: number,
  seconds: number,
): { midi: number; seconds: number } | null {
  if (inside(spec.comfortable, targetMidi)) return { midi: targetMidi, seconds };
  if (inside(spec.full, targetMidi)) {
    return { midi: targetMidi, seconds: Math.min(SHORT_HOLD_SEC, seconds) };
  }
  const octaveLow = targetMidi - 12;
  return inside(spec.full, octaveLow) ? { midi: octaveLow, seconds } : null;
}

function schedule(voice: Voice, spec: FakeSingerSpec, cue: SingCue): void {
  const { pitch, level, wander } = voice;
  const now = voice.ctx.currentTime;
  for (const p of [pitch, level, wander]) p.cancelScheduledValues(now);
  level.setValueAtTime(0, now);
  wander.setValueAtTime(0, now);
  if (spec === "silent" || cue.kind === "rest") return;

  /** Sounds from now; `seconds` omitted means until the next cue. */
  const sing = (midi: number, seconds?: number) => {
    pitch.setValueAtTime(midiToHz(midi), now);
    level.setValueAtTime(LEVEL, now);
    if (seconds !== undefined) level.setValueAtTime(0, now + seconds);
  };

  switch (cue.kind) {
    case "speak":
      sing(spec.speakingMidi);
      wander.setValueAtTime(SPEAK_WANDER_CENTS, now);
      break;
    case "siren": {
      const from = cue.up ? spec.full.low : spec.full.high;
      const to = cue.up ? spec.full.high : spec.full.low;
      sing(from, cue.seconds);
      pitch.setValueAtTime(midiToHz(from), now + SIREN_HOLD_SEC);
      // Exponential in Hz is linear in semitones.
      pitch.exponentialRampToValueAtTime(midiToHz(to), now + cue.seconds - SIREN_HOLD_SEC);
      break;
    }
    case "sustain": {
      const note = answer(spec, cue.targetMidi, cue.seconds);
      if (note) sing(note.midi, note.seconds);
      break;
    }
  }
}

/** Call before anything starts the engine. */
export function installFakeSinger(engine: AudioEngine, spec: FakeSingerSpec): FakeSinger {
  // Each start has its own AudioContext, so each builds its own voice.
  let voice: Voice | null = null;
  engine.start = () =>
    engine.startWithSource((ctx) => {
      const built = createVoice(ctx);
      voice = built.voice;
      return built.output;
    });

  return {
    cue(c) {
      if (voice && voice.ctx === engine.context) schedule(voice, spec, c);
    },
  };
}
