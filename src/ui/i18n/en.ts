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
    "The browser blocked the microphone. Allow mic access in the address bar, then press Start again. Your voice stays on this device.",
  micMissing:
    "No microphone found. Plug one in (wired earphones with a mic work great), then press Start.",
  micUnknown: "Something stopped the microphone. Press Start to try again.",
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
  micCheckStart: "Start mic check",
  micCheckLevel: "Say something: the bar should move.",
  micCheckQuiet: "Now stay quiet for 2 seconds…",
  micCheckNoisy:
    "It's a bit noisy here. Headphones and a quieter spot will help, but you can carry on.",
  micCheckGood: "Sounds good.",
  micCheckHeadphones: "Tip: wired earphones work best, and you'll need them for songs later.",
  micDeviceLabel: "Microphone",
  /** Shown for a mic the browser lists without a name. */
  micDeviceFallback: (n: number) => `Microphone ${n}`,
  /** Label for the level meter (assistive tech). */
  micLevelLabel: "Mic level",
  continue: "Continue",
  tryAgain: "Try again",
  warmupTitle: "Warm-up",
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
