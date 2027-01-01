// The warm-up cards (spec §3.2 W1–W4) are data; this validates them and says when a warm-up counts.
import { z } from "zod";
import type { WarmupDef, WarmupId } from "./types";
import raw from "./warmups.json";

const WARMUP_IDS = ["W1", "W2", "W3", "W4"] as const satisfies readonly WarmupId[];
// Every id has copy in en.warmups, so an id is also a valid titleKey.
const TITLE_KEYS = WARMUP_IDS satisfies readonly WarmupDef["titleKey"][];

const warmupSchema = z.strictObject({
  id: z.enum(WARMUP_IDS),
  titleKey: z.enum(TITLE_KEYS),
  durationSec: z.number().int().positive(),
  showPitchLine: z.boolean(),
  optional: z.boolean().optional(),
});

const warmupsSchema = z
  .array(warmupSchema)
  .min(1)
  .refine((list) => new Set(list.map((w) => w.id)).size === list.length, "duplicate warm-up id");

/** Throws a ZodError unless `data` is a list of valid, distinct warm-up cards. */
export function parseWarmups(data: unknown): WarmupDef[] {
  return warmupsSchema.parse(data);
}

/** The warm-up cards in the order they are shown. */
export const WARMUPS: readonly WarmupDef[] = parseWarmups(raw);

/** H2: a warm-up counts as done once every card that isn't optional was completed. */
export function warmupComplete(
  defs: readonly WarmupDef[],
  completed: ReadonlySet<WarmupId>,
): boolean {
  return defs.every((w) => w.optional || completed.has(w.id));
}
