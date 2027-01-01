import { useCallback, useSyncExternalStore } from "react";
import type { AudioEngine } from "../audio/engine";

/**
 * Whether the engine is running, kept in step with it. Unlike state set from onState, this also
 * catches a stop that happened between this screen's render and its subscription (e.g. the screen
 * being left stops the mic while the next one mounts).
 */
export function useEngineRunning(engine: Pick<AudioEngine, "onState" | "running">): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => engine.onState(() => onChange()),
    [engine],
  );
  return useSyncExternalStore(subscribe, () => engine.running);
}
