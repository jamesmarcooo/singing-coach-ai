import type { FeedbackZone } from "../domain/pitch/feedback";

/** All learner-facing copy (spec §3.4). The voice-coach agent approves changes. */
export const en = {
  appTitle: "Singing Coach",
  start: "Start",
  stop: "Stop",
  prompt:
    'Press Start, then hum or sing a relaxed "ah". Slide gently up or down until it says "Right on!"',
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
  micFallbackNotice: "Your usual microphone isn't connected, so we're using the default one.",
  /** After micFallbackNotice on the mic check, which has the mic picker above it. */
  micFallbackPickAbove: "You can pick another one above.",
  /** After micFallbackNotice on other screens: a link to the mic check. */
  micFallbackLink: "Pick another one in the mic check.",
  /** Shown for a mic the browser lists without a name. */
  micDeviceFallback: (n: number) => `Microphone ${n}`,
  /** Label for the level meter (assistive tech). */
  micLevelLabel: "Mic level",
  continue: "Continue",
  tryAgain: "Try again",
  warmupTitle: "Warm-up",
  /** Shown under warmupTitle, above the first card. */
  warmupIntro:
    "About 3 minutes of easy sounds to wake up your voice. Keep it quiet and comfortable. Nothing here is scored: the line just shows what your voice is doing.",
  /** Each card: the part before the first ": " is shown as its title, the rest as the instruction. */
  warmups: {
    W1: "Lip trills: Let your lips flutter as you blow ('brrr') and slide gently up and down, staying in the easy middle of your voice. If your lips won't flutter, a buzzy 'vvv' works just as well.",
    W2: "Humming glides: With your lips closed, hum 'mm' up three notes and back down, like do-mi-sol-mi-do. Start on any comfortable note.",
    W3: "Straw slides (optional): Hum through a straw and slide gently up and down. No straw? Skip this one.",
    W4: "Yawn-sigh: Begin a lazy yawn, then let a soft 'haaa' float down from a comfortable high note to a low one. Repeat a few times.",
  },
  /** Card header: where this card sits in the warm-up (wording from voice-coach). */
  warmupCardOf: (i: number, n: number) => `${i} of ${n}`,
  warmupSkip: "Skip warm-up",
  /** H1: asked once when the learner skips the warm-up. */
  warmupSkipConfirm: "Voices like a warm-up. Skip anyway?",
  /** Buttons answering warmupSkipConfirm. */
  warmupSkipAnyway: "Skip anyway",
  warmupKeepGoing: "Keep warming up",
  warmupNext: "Next",
  warmupSkipOne: "Skip this one",
  warmupDone:
    "Nice work. Your voice is warmed up and ready. Next: two short listening and singing games.",
  /** The card's countdown, as minutes:seconds. */
  warmupTimeLeft: (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`,
  welcomeTitle: "Let's find your voice",
  /** `*word*` marks emphasis. */
  welcomeBody:
    "We'll find *your* notes, not judge them. This takes about 6 minutes: a quick mic check, a gentle warm-up, then two short listening and singing games.",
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
  /** Ready step, above baselineHum: frames the games before Start (developer to render). */
  baselineIntro:
    "Two short games: I play a note and you sing it back, then you tell me which of two notes is higher. It isn't a test. It just shows us where you're starting.",
  baselineHum: "First, hum any comfortable note, nice and easy, for about 3 seconds.",
  baselineHumAgain: "Let's try that once more: a relaxed, steady hum on any note.",
  baselineListen: "Listen to this note…",
  baselineYourTurn:
    "Your turn: hum or sing it back. It's fine to slide around until it feels like the same note.",
  /** "Your turn" readout while a voice is heard (neutral: no zone words in the baseline). */
  baselineHearing: "Hearing you…",
  /** Progress through the pitch-match tones. */
  baselineNoteOf: (i: number, n: number) => `Note ${i} of ${n}`,
  /** Shown once, above pairPrompt, before the first pair plays (developer to render). */
  pairIntro:
    "Second game: you'll hear two notes, one after the other. Tap the one that sounded higher. Some pairs are very close on purpose, so guessing is part of it.",
  /** Aria-label for the neutral progress bar of the listening game (developer to render). */
  pairProgressLabel: "Listening game progress",
  pairPrompt: "Which note was higher? If you're not sure, go with your first feeling.",
  pairFirst: "First was higher",
  pairSecond: "Second was higher",
  resultHeadline: "Here's where you're starting",
  matchSummary: (h: number, n: number) =>
    h === 0
      ? `You went through all ${n} notes. None landed on target yet, and that's normal at the very start.`
      : h === n
        ? `You matched all ${n} notes.`
        : `You matched ${h} of ${n} notes.`,
  /** Follows matchSummary, by hits: 0–1, 2–3, 4–5. */
  matchEncourage: {
    low: "Matching notes is a skill you learn, not a gift you're born with. We'll build it step by step, starting with sliding into each note until it clicks.",
    mid: "Good start: your voice is already finding notes. Sliding gently into each one will help you catch more.",
    high: "Your ear and voice are already working together. Next, we'll help those notes land sooner.",
  },
  thresholdQuarter:
    "You can hear pitch differences as small as a quarter of the gap between two neighbouring piano keys. That's the hard part, and you have it.",
  thresholdHalf:
    "You can hear pitch differences as small as half the gap between two neighbouring piano keys. That's the hard part, and you have it.",
  thresholdStep:
    "You can hear the difference between two neighbouring piano keys. That's the building block of every melody, and it sharpens quickly with practice.",
  thresholdMore:
    "You finished both games, so now we know exactly where to start. Notes that sit very close together are the trickiest to tell apart, and ears sharpen with practice.",
  advanced: "Advanced details",
  /** Advanced only: the listening-check threshold, in cents. */
  advancedThreshold: (cents: number) =>
    `Smallest difference you heard: ${cents} cents (neighbouring piano keys are 100 cents apart)`,
  /** Advanced only: the mean distance from the target over the notes you sang; null if none. */
  advancedMeanCents: (cents: number | null) =>
    cents === null
      ? "Average distance from the notes: not measured this time"
      : `Average distance from the notes: ${cents} cents`,
  coolDown: "Cool down (30 seconds)",
  coolDownDone: "Nice and easy. Your voice is ready to rest.",
  goToPractice: "Go to practice",
  /** The result screen opened before any baseline was saved. */
  resultNone: "Your starting point shows up here once you've done the listening and singing games.",
  /** Range test (journey J2, Week 3 plan Task 7; wording from voice-coach). */
  rangeTitle: "Find your range",
  /** H2: shown instead of the test when no warm-up ended in the last 30 minutes. */
  rangeLocked:
    "Your voice likes a warm-up first. It takes about 3 minutes, then we'll find your range.",
  rangeWarmUpFirst: "Warm up first",
  rangeIntro:
    "We'll find the notes that feel easy for you today: a little speaking, some gentle slides, then some held notes. There's nothing to get right here; every sound helps us learn your voice. About 5 minutes, and your voice stays on this device.",
  /** H3: on the intro and next to "That's enough" during sirens and held notes. */
  rangeEffort: "Stop when it starts to feel like effort.",
  rangeSpeak: "Count slowly from 1 to 5 out loud, in your normal speaking voice.",
  rangeSirenUp: "Slide up on 'oo' like a siren: start low and go only as high as feels easy.",
  rangeSirenDown:
    "Now slide down on 'oo': start comfortably high and float down as low as feels easy.",
  /** Shown with the siren card for a moment before each siren's window opens. */
  rangeBreathe: "Take a breath…",
  rangeSustainListen: "Listen to this note…",
  /** Replaces rangeSustainListen on the retry at the same note. */
  rangeSustainAgain: "Here's that note once more…",
  rangeSustainHold: "Now sing it on 'oo' and hold it gently.",
  /** Shown above the held-note line throughout the downward notes. */
  rangeSustainLower: "Now some lower notes.",
  /** H3: always visible during sirens and held notes. */
  rangeEnough: "That's enough",
  /** H5: the upward (or downward) held notes ended because the strain proxy fired. */
  rangeEaseOff: "Let's ease off the high notes for today.",
  rangeEaseOffLow: "Let's leave the low notes there for today.",
  rangeSaving: "Working out your range…",
  /** H6: after the result is saved, before the result screen. */
  rangeCooldown:
    "Nice work, that's the singing done. A 30-second cool-down helps your voice settle.",
  rangeSkipCooldown: "Skip to your range",
  /** Shown with the cool-down: goes on to the result whenever the learner likes. */
  rangeSeeRange: "See your range",
  /** Range result and the Home entry (Week 3 plan Task 8). */
  rangeResultTitle: "Your range today",
  /** For a result from an earlier day (E11). */
  rangeResultTitlePast: "Your latest range",
  rangeComfortableLine: (a: string, b: string) =>
    a === b
      ? `Your comfortable notes today: around ${a}.`
      : `Your comfortable notes today: ${a} to ${b}.`,
  /** The fallback comfortable range is our estimate, not measured held notes. */
  rangeComfortableEstimate: (a: string, b: string) =>
    a === b
      ? `A first guess at your comfortable notes: around ${a}.`
      : `A first guess at your comfortable notes: ${a} to ${b}.`,
  rangeFullLine: (a: string, b: string) => `The notes you reached: ${a} to ${b}.`,
  voiceLikely: (type: string) => `Your comfortable notes fit a ${type} voice best.`,
  voiceBetween: (a: string, b: string) =>
    `Your comfortable notes fit somewhere between a ${a} and a ${b} voice.`,
  voiceNone: "We'll be able to guess your voice type after a bit more singing.",
  voiceTypeNames: { bass: "bass", baritone: "baritone", tenor: "tenor" },
  /** With a full range but too few held notes. */
  rangeNeedMore:
    "Your singing gave us a first picture of your range. Next time, hold each note a little longer and we'll fine-tune it.",
  /** With no range at all. */
  rangeNoneYet:
    "We didn't hear enough singing to map your range this time. That's common, and it's no problem. Next time, sit close to the mic and sing each note gently, at your easy speaking volume.",
  rangeSnapshot: "Your range grows with training. This is today's snapshot.",
  rangeSnapshotFrom: (date: string) =>
    `Your range grows with training. This snapshot is from ${date}.`,
  rangeUsedFor:
    "We'll use this to pick exercises and songs that fit your voice. It's saved only on this device.",
  /** H7 (spec §3.5): on the range result. */
  rangeH7:
    "If singing hurts, stop. Hoarseness that lasts more than 2 weeks is worth checking with a doctor (ENT).",
  /** Aria-label of the keyboard strip. */
  rangeStripLabel: "Piano keyboard strip",
  /** Under the strip: the solid keys and the light keys. */
  rangeLegendComfortable: "Comfortable",
  /** The solid keys of a fallback range (E15). */
  rangeLegendComfortableEstimate: "Comfortable (first guess)",
  rangeLegendFull: "Also reached",
  /** Advanced only. */
  rangeMidiFull: (low: number, high: number) => `Full range in MIDI numbers: ${low} to ${high}`,
  rangeMidiComfortable: (low: number, high: number) =>
    `Comfortable range in MIDI numbers: ${low} to ${high}`,
  homeFindRange: "Find your range (about 5 minutes)",
  homeComfortableLine: (a: string, b: string) =>
    a === b
      ? `Your comfortable notes from your last range check: around ${a}.`
      : `Your comfortable notes from your last range check: ${a} to ${b}.`,
  homeSeeRange: "See my range",
  homeRedoRange: "Check my range again",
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
