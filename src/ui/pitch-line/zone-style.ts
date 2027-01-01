import type { FeedbackZone } from "../../domain/pitch/feedback";
import { en } from "../../i18n/en";

/** Zone colours (§3.4): green, amber with an arrow, soft blue. Never red. */
export const ZONE_STYLE: Record<FeedbackZone, { color: string; arrow: string }> = {
  on: { color: "var(--zone-on)", arrow: "" },
  "close-high": { color: "var(--zone-close)", arrow: en.arrowDown },
  "close-low": { color: "var(--zone-close)", arrow: en.arrowUp },
  far: { color: "var(--zone-far)", arrow: "" },
};
