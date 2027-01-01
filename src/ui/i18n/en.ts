import type { FeedbackZone } from "../../domain/pitch/feedback";

/** All learner-facing copy (spec §3.4). The voice-coach agent approves changes. */
export const en = {
  appTitle: "Singing Coach",
  start: "Start",
  stop: "Stop",
  prompt: 'Press Start, then hum or sing a relaxed "ah" somewhere comfortable.',
  zone: {
    on: "Right on!",
    "close-high": "A little high, come down slightly",
    "close-low": "A little low, come up slightly",
    far: "Find it with a slide",
  } satisfies Record<FeedbackZone, string>,
  micDenied:
    "The browser blocked the microphone. Allow mic access in the address bar, then try again. Your voice stays on this device.",
  micMissing:
    "No microphone found. Plug one in (wired earphones with a mic work great), then try again.",
  micUnknown: "Something stopped the microphone. Let's try that again.",
  targetLabel: "Target note",
  lowerTarget: "Lower target",
  raiseTarget: "Raise target",
  pitchLineLabel: "Your pitch over the last 10 seconds",
  /** Symbols shown next to words or aria-labels. */
  minusSign: "−",
  plusSign: "+",
  arrowUp: "↑",
  arrowDown: "↓",
  /** Listening cue while running but no note has been heard for a moment. */
  noReading: 'Listening… hum or sing "ah".',
  micCheckTitle: "Mic check",
  micCheckIntro:
    "Quick check of your mic and your room. This tests the equipment, not your voice. It takes about 10 seconds, and your voice stays on this device.",
  micCheckStart: "Start mic check",
  /** Button: moves from the level step to the quiet measurement. */
  micCheckReady: "Next: 2 seconds of quiet",
  micCheckLevel: "Say hello or hum softly, at your normal speaking volume. Watch the bar move.",
  micCheckQuiet: "Now stay quiet for 2 seconds while we listen to the room…",
  micCheckNoisy:
    "It's a bit noisy here. Earphones and a quieter spot will help, but you can carry on.",
  micCheckGood: "Your mic works and the room is nice and quiet.",
  micCheckHeadphones: "Tip: wired earphones work best, and they let you sing along to songs later.",
  micDeviceLabel: "Microphone",
  micFallbackNotice:
    "Your usual microphone isn't connected, so we're using the default one. You can pick another one above.",
  /** Shown for a mic the browser lists without a name. */
  micDeviceFallback: (n: number) => `Microphone ${n}`,
  /** Label for the level meter (assistive tech). */
  micLevelLabel: "Mic level",
  continue: "Continue",
  tryAgain: "Try again",
  warmupTitle: "Warm-up",
  welcomeTitle: "Let's find your voice",
  /** `*word*` marks emphasis. */
  welcomeBody:
    "We'll find *your* notes, not judge them. This takes about 6 minutes: a quick mic check, a gentle warm-up, then a few short listening and singing games.",
  letsStart: "Let's start",
  homeFreePractice: "Free practice",
  homeSettings: "Settings",
  homeRedoFirstRun: "Redo the welcome steps",
  opening: "Opening your saved data…",
  dbLocked:
    "It looks like your saved progress is open in another tab. Close any other Singing Coach tabs, then reload this one.",
  dbError: "Something stopped your saved progress from opening. Reload to try again.",
  settingsTitle: "Settings",
  exportBackup: "Export backup",
  importBackup: "Import backup",
  lastBackup: (date: string) => `Last backup: ${date}`,
  noBackupYet: "No backup yet",
  importConfirm: "This replaces your current progress with the backup. Continue?",
  backupNotSqlite: "That file isn't a Singing Coach backup. Your current progress is unchanged.",
  backupNewer:
    "That backup is from a newer version of the app. Your current progress is unchanged. Reload the page to get the latest version, then try again.",
  backupCorrupt: "That backup couldn't be read. Your current progress is unchanged.",
  timbreLabel: "Tone to copy",
  timbreSoft: "Soft (voice-like)",
  timbrePure: "Pure (plain beep)",
  settingsFailed: "Something didn't work there. Reload the page to try again.",
  backToHome: "Back to home",
  baselineTitle: "Listen and sing",
  baselineResultTitle: "Your starting point",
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
    importBackup: "Import backup",
    imported: "Backup imported",
    lockedElsewhere:
      "Couldn't open your saved data. Is the app open in another tab? Close it and reload.",
    unexpectedError: "Something didn't work there. Reload the page to try again.",
    youtubeTitle: "YouTube player test",
  },
} as const;
