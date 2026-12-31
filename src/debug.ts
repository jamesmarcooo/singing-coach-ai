/** Debug hooks, enabled only by `?debug=1` (used by the e2e tests). */
import type { AudioEngine } from "./audio/engine";
import type { LatencyReport } from "./audio/latency-probe";
import type { ToneGenerator } from "./audio/tone";
import type { MicSettingsStore } from "./ui/mic-settings";
import type { Repo } from "./db/repo";

export type ScaiDebug = {
  engine: AudioEngine;
  measureLatency: () => Promise<LatencyReport>;
  tone: ToneGenerator;
  /** The mic check's settings store (in memory until the Repo lands, Tasks 8–10). */
  settings: MicSettingsStore;
  /** Set once the database has opened. */
  repo?: Repo;
};

declare global {
  interface Window {
    __scai?: ScaiDebug;
  }
}

export function isDebugMode(search: string = window.location.search): boolean {
  return new URLSearchParams(search).get("debug") === "1";
}
