/**
 * Mic mute windows on the audio context clock (spec §3.2 M4): while a reference tone plays, and
 * for 80 ms after it, the engine reports frames as unvoiced. Main-thread only; the worklet is not
 * involved. Expired windows are dropped as frames pass them, so the list stays short.
 */
export type MuteCheck = "pass" | "first" | "muted";

export interface MuteWindows {
  /** Mutes frames with emittedAt in [from, to] (inclusive). A window with to < from is ignored. */
  add(from: number, to: number): void;
  /** "first" for the first muted frame of a window, "muted" for the rest, "pass" otherwise. */
  check(emittedAt: number): MuteCheck;
  clear(): void;
  readonly size: number;
}

type Window = { from: number; to: number; started: boolean };

export function createMuteWindows(): MuteWindows {
  const windows: Window[] = [];

  return {
    add(from, to) {
      if (!(to >= from)) return;
      windows.push({ from, to, started: false });
    },

    check(emittedAt) {
      let result: MuteCheck = "pass";
      // Backwards, so expired windows can be removed in place. No allocation per frame.
      for (let i = windows.length - 1; i >= 0; i--) {
        const w = windows[i]!;
        if (emittedAt > w.to) {
          windows.splice(i, 1);
          continue;
        }
        if (emittedAt < w.from) continue;
        if (!w.started) {
          w.started = true;
          result = "first";
        } else if (result === "pass") {
          result = "muted";
        }
      }
      return result;
    },

    clear() {
      windows.length = 0;
    },

    get size() {
      return windows.length;
    },
  };
}
