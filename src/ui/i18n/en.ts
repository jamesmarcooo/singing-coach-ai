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
} as const;
