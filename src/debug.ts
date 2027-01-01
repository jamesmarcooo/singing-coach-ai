/** Debug hooks, enabled only by `?debug=1` (used by the e2e tests). */
import type { AudioEngine } from "./audio/engine";
import type { LatencyReport } from "./audio/latency-probe";
import type { ToneGenerator } from "./audio/tone";
import type { Repo } from "./db/repo";
import type { FakeSinger, FakeSingerSpec } from "./debug/fake-singer";

export type ScaiDebug = {
  engine: AudioEngine;
  measureLatency: () => Promise<LatencyReport>;
  tone: ToneGenerator;
  /** Set with `?singer=…`. Screens cue it at each step (`window.__scai?.singer?.cue(…)`). */
  singer?: FakeSinger;
  /** Set once the database has opened. */
  repo?: Repo;
  /** Set with `repo`. Raw SQL for e2e assertions on stored rows; app code uses `repo`. */
  sql?: (query: string, params?: readonly unknown[]) => Promise<Record<string, unknown>[]>;
};

declare global {
  interface Window {
    __scai?: ScaiDebug;
  }
}

export function isDebugMode(search: string = window.location.search): boolean {
  return new URLSearchParams(search).get("debug") === "1";
}

/** `?debug=1&fast=1`: screens shorten their timed steps (e2e only; each screen says how). */
export function isFastMode(search: string = window.location.search): boolean {
  return isDebugMode(search) && new URLSearchParams(search).get("fast") === "1";
}

/** The whole-number seed from `?debug=1&seed=<n>`, or null (then random choices use Math.random). */
export function debugSeed(search: string = window.location.search): number | null {
  if (!isDebugMode(search)) return null;
  const raw = new URLSearchParams(search).get("seed");
  return raw !== null && /^-?\d+$/.test(raw) ? Number(raw) : null;
}

const FAKE_SINGERS: ReadonlyMap<string, FakeSingerSpec> = new Map<string, FakeSingerSpec>([
  [
    "baritone",
    { comfortable: { low: 48, high: 62 }, full: { low: 43, high: 66 }, speakingMidi: 50 },
  ],
  ["tenor", { comfortable: { low: 52, high: 67 }, full: { low: 48, high: 70 }, speakingMidi: 55 }],
  ["silent", "silent"],
]);

/** `?debug=1&singer=baritone|tenor|silent`: the fake singer that replaces the mic, or null. */
export function isFakeSinger(search: string = window.location.search): FakeSingerSpec | null {
  if (!isDebugMode(search)) return null;
  return FAKE_SINGERS.get(new URLSearchParams(search).get("singer") ?? "") ?? null;
}
