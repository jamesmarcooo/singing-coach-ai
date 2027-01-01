import { useSyncExternalStore, type JSX } from "react";
import type { AudioEngine } from "../audio/engine";
import { en } from "../i18n/en";
import { useEngineRunning } from "./engine-running";
import { isOnFallbackMic, onFallbackChange } from "./start-engine";

/** Whether the engine is running on the default mic in place of the saved one, kept in step. */
export function useMicFellBack(
  engine: Pick<AudioEngine, "onState" | "running" | "stream">,
): boolean {
  const running = useEngineRunning(engine);
  const onFallback = useSyncExternalStore(onFallbackChange, () => isOnFallbackMic(engine));
  return running && onFallback;
}

/**
 * Shown while the engine runs on the default mic because the saved one has gone (Week 2
 * follow-up): the saved noise floor may belong to the other mic, so it points to the mic check.
 */
export function MicFallbackNotice({
  fellBack,
  showLink = true,
}: {
  fellBack: boolean;
  /** False once leaving would cost the learner work in progress (e.g. mid-baseline). */
  showLink?: boolean;
}): JSX.Element | null {
  if (!fellBack) return null;
  return showLink ? (
    <p>
      {en.micFallbackNotice} <a href="#/mic-check">{en.micFallbackLink}</a>
    </p>
  ) : (
    <p>{en.micFallbackNotice}</p>
  );
}
