/** Debug hooks, enabled only by `?debug=1` (used by the e2e tests). */
import type { AudioEngine } from "./audio/engine";

export type ScaiDebug = { engine: AudioEngine };

declare global {
  interface Window {
    __scai?: ScaiDebug;
  }
}

export function isDebugMode(search: string = window.location.search): boolean {
  return new URLSearchParams(search).get("debug") === "1";
}
