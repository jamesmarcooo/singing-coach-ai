/**
 * The two settings the mic check reads and writes, narrowed from `Repo["settings"]` (plan Task 2)
 * so this screen can ship before the data track. A full `Repo["settings"]` is assignable to
 * `MicSettingsStore`; Tasks 8–10 replace `appMicSettings` with `useRepo().settings`.
 */
export type MicSettings = { micDeviceId?: string; noiseFloorDb?: number };

export interface MicSettingsStore {
  get<K extends keyof MicSettings>(key: K): Promise<MicSettings[K] | undefined>;
  set<K extends keyof MicSettings>(key: K, value: MicSettings[K]): Promise<void>;
}

/** In-memory store: lasts until the page reloads. */
export function createMemoryMicSettings(): MicSettingsStore {
  const values: MicSettings = {};
  return {
    get(key) {
      return Promise.resolve(values[key]);
    },
    set(key, value) {
      values[key] = value;
      return Promise.resolve();
    },
  };
}

/** The app's one store until the Repo lands (Tasks 8–10). Shared with the debug hook. */
export const appMicSettings: MicSettingsStore = createMemoryMicSettings();
