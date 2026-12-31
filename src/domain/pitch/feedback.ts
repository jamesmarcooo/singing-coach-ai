import { foldCents } from "./notes";

export type FeedbackZone = "on" | "close-high" | "close-low" | "far";

/**
 * Classifies a pitch offset (cents from target) for learner feedback.
 * With octaveFold, the offset is first folded into [-600, 600) so that
 * a note one octave away counts as on target.
 * - on: |c| <= tol
 * - close-high / close-low: tol < |c| <= 2*tol (sign decides)
 * - far: otherwise
 */
export function feedbackZone(cents: number, tolCents: number, octaveFold: boolean): FeedbackZone {
  const c = octaveFold ? foldCents(cents) : cents;
  const magnitude = Math.abs(c);
  if (magnitude <= tolCents) return "on";
  if (magnitude <= 2 * tolCents) return c > 0 ? "close-high" : "close-low";
  return "far";
}
