import type { en } from "../../ui/i18n/en";

export type WarmupId = "W1" | "W2" | "W3" | "W4";

/** One warm-up card (spec §3.2 W1–W4, M5). The data lives in warmups.json. */
export type WarmupDef = {
  id: WarmupId;
  /** The card's copy in `en.warmups`. */
  titleKey: keyof typeof en.warmups;
  durationSec: number;
  showPitchLine: boolean;
  /** Not needed for the warm-up to count as done (W3). */
  optional?: boolean;
};
