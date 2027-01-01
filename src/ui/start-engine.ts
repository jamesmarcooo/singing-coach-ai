// Starts the shared engine for a session with the mic check's saved choices (Week 2 I3).
import type { AudioEngine } from "../audio/engine";
import { MicError } from "../audio/types";
import type { Repo, Settings } from "../db/repo";

export type SavedMic = Pick<Settings, "micDeviceId" | "noiseFloorDb">;

/**
 * Reads the saved mic and noise floor. Screens call this on mount, so a Start click can open the
 * mic without waiting on storage. A read that fails counts as nothing saved.
 */
export async function readSavedMic(settings: Pick<Repo["settings"], "get">): Promise<SavedMic> {
  const [micDeviceId, noiseFloorDb] = await Promise.all([
    settings.get("micDeviceId").catch(() => undefined),
    settings.get("noiseFloorDb").catch(() => undefined),
  ]);
  return {
    ...(micDeviceId !== undefined ? { micDeviceId } : {}),
    ...(noiseFloorDb !== undefined ? { noiseFloorDb } : {}),
  };
}

/**
 * Applies the saved noise floor (the engine caps it, ADR-0002 D13) and opens the saved mic. If
 * that mic has gone, opens the default one instead (`fellBack: true`), as the mic check does.
 * engine.start() is called synchronously, so a call from a click handler stays inside the user
 * gesture. Rejections are the engine's own (MicError, StartCancelledError).
 */
export async function startEngineWithSavedMic(
  engine: Pick<AudioEngine, "start" | "setNoiseFloor">,
  saved: SavedMic,
): Promise<{ fellBack: boolean }> {
  // The engine keeps the floor across stop/start, so setting it first covers the first frames.
  if (saved.noiseFloorDb !== undefined) engine.setNoiseFloor(saved.noiseFloorDb);
  const id = saved.micDeviceId;
  try {
    await engine.start(id !== undefined ? { deviceId: id } : undefined);
    return { fellBack: false };
  } catch (err) {
    if (!(id !== undefined && err instanceof MicError && err.kind === "no-device")) throw err;
  }
  await engine.start();
  return { fellBack: true };
}
