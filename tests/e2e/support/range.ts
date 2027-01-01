import { expect, type Page } from "@playwright/test";
import { en } from "../../../src/i18n/en";
import { skipFirstRun } from "./first-run";
import type { VoiceTypeGuess } from "../../../src/domain/range/voice-type";
// Brings the typed `window.__scai` global into scope.
import type {} from "../../../src/debug";

// Shared by the range test and range result specs (Week 3 plan Tasks 7 and 8).

export const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

export function sql(page: Page, query: string, params: unknown[] = []) {
  return page.evaluate(({ q, p }) => window.__scai!.sql!(q, p), { q: query, p: params });
}

/** Opens the app with a fake singer and `fast=1`, the first run marked done. */
export async function open(page: Page, singer: string, fast = true): Promise<void> {
  await skipFirstRun(page, `${fast ? "&fast=1" : ""}&singer=${singer}`);
  await page.waitForFunction(() => window.__scai?.sql);
}

/** Stores a warm-up that ended a minute ago (H2), in its own ended session. */
export async function seedWarmup(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const repo = window.__scai!.repo!;
    const id = await repo.sessions.start("L0");
    await repo.attempts.add({
      sessionId: id,
      kind: "exercise",
      exerciseId: "W1",
      startedAt: new Date(Date.now() - 120_000).toISOString(),
      durationMs: 60_000,
    });
    await repo.sessions.markWarmupDone(id);
    await repo.sessions.end(id);
  });
}

export async function openRangeTest(page: Page, singer: string, fast = true): Promise<void> {
  await open(page, singer, fast);
  await seedWarmup(page);
  await page.evaluate(() => (window.location.hash = "#/range"));
  await expect(page.getByText(en.rangeIntro)).toBeVisible();
}

/** Saves a range result (43–66, comfortable 48–62 unless told otherwise) in an ended session. */
export async function seedRange(
  page: Page,
  patch: {
    comfortable?: { low: number; high: number };
    comfortableSource?: "sustains" | "fallback";
    voiceType?: VoiceTypeGuess;
    nowIso?: string;
  } = {},
): Promise<void> {
  await page.evaluate(async (p) => {
    const repo = window.__scai!.repo!;
    const sessionId = await repo.sessions.start("L0");
    await repo.range.saveCompleted({
      sessionId,
      analysis: {
        full: { low: 43, high: 66 },
        comfortable: p.comfortable ?? { low: 48, high: 62 },
        comfortableSource: p.comfortableSource ?? "sustains",
      },
      voiceType: p.voiceType ?? { kind: "none" },
      speakingMidi: 50,
      attempts: [],
      ...(p.nowIso !== undefined ? { nowIso: p.nowIso } : {}),
    });
    await repo.sessions.end(sessionId);
  }, patch);
}
