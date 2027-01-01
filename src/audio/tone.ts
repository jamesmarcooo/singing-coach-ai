/**
 * Reference tones (spec §3.2 M4, §3.5): played in the learner's octave at gain 0.25, with a
 * 10 ms attack and release (at most half the tone). While the engine runs, tones play on its
 * AudioContext and the mic is muted from tone start to tone end + 80 ms; a tone requested while the
 * engine is starting waits for that start. Otherwise a private context is created on first use and
 * closed again once the last tone on it has ended. All timing is on the context clock.
 */
import { midiToHz } from "../domain/pitch/notes";
import type { AudioEngine } from "./engine";

export type Timbre = "soft" | "pure";
/** Context seconds. muteUntil = endAt + 0.08. */
export type ToneSchedule = { startAt: number; endAt: number; muteUntil: number };

/**
 * A tone as played: its schedule plus whether the mic was muted for it. `muted: true` means it
 * played on the engine's running AudioContext and its mute window was registered there, so its
 * times are on the same clock as EngineFrame.t / emittedAt (e.g. scoreMatch's windowStart =
 * endAt). `muted: false` means it played on a private context whose clock is unrelated to any
 * engine frames.
 */
export type PlayedTone = ToneSchedule & { muted: boolean };
/** The two tones of playPair, in order. Both share one context, so `muted` is the same for both. */
export type PlayedPair = { first: PlayedTone; second: PlayedTone };

export interface ToneGenerator {
  /**
   * Resolves at the tone's endAt (context clock) with the schedule it played. Rejects
   * (RangeError) unless ms is finite > 0.
   */
  play(midi: number, ms: number, timbre?: Timbre): Promise<PlayedTone>;
  /**
   * Two tones with a gap between them; resolves at the second tone's endAt with both schedules.
   * Rejects (RangeError) unless toneMs is finite > 0 and gapMs is finite ≥ 0.
   */
  playPair(
    a: number,
    b: number,
    opts?: { toneMs?: number; gapMs?: number; timbre?: Timbre },
  ): Promise<PlayedPair>;
}

const DEFAULT_LEAD_SEC = 0.05;
const MUTE_TAIL_SEC = 0.08;
const PEAK_GAIN = 0.25;
const RAMP_SEC = 0.01;
const SOFT_LOWPASS_HZ = 2500;
const SOFT_TRIANGLE_MIX = 0.7;
const SOFT_SAWTOOTH_MIX = 0.3;
const DEFAULT_PAIR_TONE_MS = 600;
const DEFAULT_PAIR_GAP_MS = 400;
/** Backstop if a context stops running mid-tone and onended never fires. */
const SAFETY_MARGIN_MS = 500;

export function toneSchedule(now: number, ms: number, leadSec = DEFAULT_LEAD_SEC): ToneSchedule {
  const startAt = now + leadSec;
  const endAt = startAt + ms / 1000;
  return { startAt, endAt, muteUntil: endAt + MUTE_TAIL_SEC };
}

/** Builds and schedules one tone; resolves when it has stopped, after its nodes are released. */
function scheduleTone(
  ctx: AudioContext,
  midi: number,
  timbre: Timbre,
  startAt: number,
  endAt: number,
): Promise<void> {
  const hz = midiToHz(midi);
  const envelope = ctx.createGain();
  const g = envelope.gain;
  // A tone shorter than two ramps gets a triangle envelope rather than overlapping ramps.
  const ramp = Math.min(RAMP_SEC, (endAt - startAt) / 2);
  g.setValueAtTime(0, startAt);
  g.linearRampToValueAtTime(PEAK_GAIN, startAt + ramp);
  g.setValueAtTime(PEAK_GAIN, endAt - ramp);
  g.linearRampToValueAtTime(0, endAt);
  envelope.connect(ctx.destination);

  const nodes: AudioNode[] = [envelope];
  const oscillators: OscillatorNode[] = [];
  const addOsc = (type: OscillatorType, into: AudioNode, mix?: number) => {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = hz;
    if (mix === undefined) {
      osc.connect(into);
    } else {
      const level = ctx.createGain();
      level.gain.value = mix;
      osc.connect(level);
      level.connect(into);
      nodes.push(level);
    }
    oscillators.push(osc);
    nodes.push(osc);
  };

  if (timbre === "pure") {
    addOsc("sine", envelope);
  } else {
    const lowpass = ctx.createBiquadFilter();
    lowpass.type = "lowpass";
    lowpass.frequency.value = SOFT_LOWPASS_HZ;
    lowpass.connect(envelope);
    nodes.push(lowpass);
    addOsc("triangle", lowpass, SOFT_TRIANGLE_MIX);
    addOsc("sawtooth", lowpass, SOFT_SAWTOOTH_MIX);
  }

  return new Promise<void>((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(safety);
      ctx.removeEventListener("statechange", onState);
      for (const osc of oscillators) osc.onended = null;
      for (const n of nodes) n.disconnect();
      resolve();
    };
    const onState = () => {
      if (ctx.state === "closed") finish();
    };
    ctx.addEventListener("statechange", onState);
    const safety = setTimeout(
      finish,
      Math.max(0, endAt - ctx.currentTime) * 1000 + SAFETY_MARGIN_MS,
    );
    // The release ends at endAt, so stopping there cuts nothing audible.
    oscillators[0]!.onended = finish;
    for (const osc of oscillators) {
      osc.start(startAt);
      osc.stop(endAt);
    }
  });
}

const noop = () => {};

function invalid(what: string, value: number): Promise<never> {
  return Promise.reject(new RangeError(`Tone: invalid ${what}: ${value}`));
}

export function createToneGenerator(engine: AudioEngine): ToneGenerator {
  let privateCtx: AudioContext | null = null;
  /** Tones requested on privateCtx that have not finished yet. */
  let privateActive = 0;

  /**
   * Runs `schedule` on the engine's context while it runs (with mic muting). If a start or stop
   * is in flight, waits for it first, so a tone never plays unmuted on a private context while
   * the engine is about to analyse the mic. Otherwise uses the private context, created
   * synchronously (inside the caller's user gesture when there is no wait) and closed when idle.
   */
  function withContext<T>(schedule: (ctx: AudioContext, mute: boolean) => Promise<T>): Promise<T> {
    const engineCtx = engine.running ? engine.context : null;
    if (engineCtx) return schedule(engineCtx, true);
    const inFlight = engine.pending();
    if (inFlight) return inFlight.then(() => withContext(schedule));

    if (!privateCtx || privateCtx.state === "closed") {
      privateCtx = new AudioContext({ latencyHint: "interactive" });
      privateActive = 0;
    }
    const ctx = privateCtx;
    privateActive++;
    const run =
      ctx.state === "running"
        ? schedule(ctx, false)
        : ctx.resume().then(() => schedule(ctx, false));
    return run.finally(() => {
      if (privateCtx !== ctx) return;
      privateActive--;
      if (privateActive === 0) {
        privateCtx = null;
        void ctx.close().catch(noop);
      }
    });
  }

  return {
    play(midi, ms, timbre = "soft") {
      if (!Number.isFinite(midi)) return invalid("midi", midi);
      if (!(Number.isFinite(ms) && ms > 0)) return invalid("tone length (ms)", ms);
      return withContext(async (ctx, muted) => {
        const s = toneSchedule(ctx.currentTime, ms);
        if (muted) engine.muteBetween(s.startAt, s.muteUntil);
        await scheduleTone(ctx, midi, timbre, s.startAt, s.endAt);
        return { ...s, muted };
      });
    },

    playPair(a, b, opts = {}) {
      const { toneMs = DEFAULT_PAIR_TONE_MS, gapMs = DEFAULT_PAIR_GAP_MS, timbre = "soft" } = opts;
      if (!Number.isFinite(a)) return invalid("midi", a);
      if (!Number.isFinite(b)) return invalid("midi", b);
      if (!(Number.isFinite(toneMs) && toneMs > 0)) return invalid("tone length (ms)", toneMs);
      if (!(Number.isFinite(gapMs) && gapMs >= 0)) return invalid("gap (ms)", gapMs);
      return withContext(async (ctx, muted) => {
        const first = toneSchedule(ctx.currentTime, toneMs);
        const second = toneSchedule(first.endAt, toneMs, gapMs / 1000);
        if (muted) {
          engine.muteBetween(first.startAt, first.muteUntil);
          engine.muteBetween(second.startAt, second.muteUntil);
        }
        await Promise.all([
          scheduleTone(ctx, a, timbre, first.startAt, first.endAt),
          scheduleTone(ctx, b, timbre, second.startAt, second.endAt),
        ]);
        return { first: { ...first, muted }, second: { ...second, muted } };
      });
    },
  };
}
