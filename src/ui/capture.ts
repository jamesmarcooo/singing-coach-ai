// Cancellable capture steps for the guided flows (baseline, range test): a Run that a leave or a
// mic loss aborts, and a frame collector on the engine's clock.
import type { AudioEngine } from "../audio/engine";
import type { EngineFrame } from "../domain/pitch/engine";

/** The flow was left (unmount, engine stopped): stop quietly. */
export class Cancelled extends Error {}
/** A tone played off the engine's clock: the mic is gone, so the flow can't score. */
export class MicLost extends Error {}

export type Run = {
  readonly cancelled: boolean;
  /** Rejects with Cancelled once the run is aborted. */
  guard<T>(p: Promise<T>): Promise<T>;
  /** Called on abort (e.g. to unsubscribe a frame listener). */
  onAbort(fn: () => void): void;
  abort(): void;
};

export function createRun(): Run {
  let cancelled = false;
  let reject: (e: Error) => void = () => {};
  const aborted = new Promise<never>((_, r) => (reject = r));
  aborted.catch(() => {});
  const disposers: (() => void)[] = [];
  return {
    get cancelled() {
      return cancelled;
    },
    guard: (p) => Promise.race([p, aborted]),
    onAbort: (fn) => void disposers.push(fn),
    abort() {
      if (cancelled) return;
      cancelled = true;
      for (const fn of disposers) fn();
      reject(new Cancelled());
    },
  };
}

/**
 * Collects every engine frame, voiced or not, in emitted order from now on. `until(t)` resolves
 * once a frame at or after context time t arrives, or after `backstopMs` if frames stop coming.
 */
export function collectFrames(engine: AudioEngine, run: Run) {
  const frames: EngineFrame[] = [];
  let endT = Infinity;
  let reached: (() => void) | null = null;
  const off = engine.onFrame((f) => {
    frames.push(f);
    if (f.t >= endT) reached?.();
  });
  run.onAbort(off);
  return {
    /** Unsubscribes now: for a capture that won't be awaited (e.g. the step was abandoned). */
    stop(): void {
      off();
    },
    until(t: number, backstopMs: number): Promise<EngineFrame[]> {
      endT = t;
      return run.guard(
        new Promise<EngineFrame[]>((resolve) => {
          const finish = () => {
            clearTimeout(timer);
            reached = null;
            off();
            resolve(frames);
          };
          const timer = setTimeout(finish, backstopMs);
          reached = finish;
          const last = frames.at(-1);
          if (last && last.t >= t) finish();
        }),
      );
    },
  };
}
