export const en = {
  appTitle: "Singing Coach",
  dbSpike: {
    title: "Storage spike",
    crossOriginIsolated: (value: boolean) => `crossOriginIsolated: ${String(value)}`,
    opening: "Opening your saved data…",
    storageReady: (sqliteVersion: string) =>
      `Storage ready: opfs-sahpool (SQLite ${sqliteVersion})`,
    persistentStorage: (granted: boolean) =>
      `Persistent storage: ${granted ? "granted" : "not granted"}`,
    count: (n: number) => `Count: ${n}`,
    addOne: "Add one",
    exportBackup: "Export backup",
    exported: (bytes: number) => `Exported ${bytes} bytes`,
    lockedElsewhere:
      "Couldn't open your saved data. Is the app open in another tab? Close it and reload.",
    unexpectedError: "Something didn't work there. Reload the page to try again.",
    youtubeTitle: "YouTube player test",
  },
} as const;
