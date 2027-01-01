/** Debug hooks, enabled only by `?debug=1` (used by the e2e tests). */
import type { AudioEngine } from "./audio/engine";
import type { LatencyReport } from "./audio/latency-probe";
import type { ToneGenerator } from "./audio/tone";
import type { Repo } from "./db/repo";

export type ScaiDebug = {
  engine: AudioEngine;
  measureLatency: () => Promise<LatencyReport>;
  tone: ToneGenerator;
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
