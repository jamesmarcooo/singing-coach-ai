/** Debug hooks, enabled only by `?debug=1` (used by the e2e tests). */
import type { AudioEngine } from "./audio/engine";
import type { LatencyReport } from "./audio/latency-probe";
import type { ToneGenerator } from "./audio/tone";

export type ScaiDebug = {
  engine: AudioEngine;
  measureLatency: () => Promise<LatencyReport>;
  tone: ToneGenerator;
};

declare global {
  interface Window {
    __scai?: ScaiDebug;
  }
}

export function isDebugMode(search: string = window.location.search): boolean {
  return new URLSearchParams(search).get("debug") === "1";
}
