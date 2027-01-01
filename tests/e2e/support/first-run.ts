import { expect, type Page } from "@playwright/test";
// Brings the typed `window.__scai` global into scope.
import type {} from "../../../src/debug";

/**
 * Marks the first run as done in a fresh browser context, then opens free practice.
 * `params` adds debug URL flags, e.g. "&singer=baritone".
 */
export async function skipFirstRun(page: Page, params = ""): Promise<void> {
  await page.goto(`/?debug=1${params}`);
  // Wait for the redirect, so it can't land after the move to practice below.
  await expect(page).toHaveURL(/#\/welcome$/);
  await page.waitForFunction(() => window.__scai?.repo);
  await page.evaluate(async () => {
    await window.__scai!.repo!.settings.set("firstRunDoneAt", new Date().toISOString());
    window.location.hash = "#/practice";
  });
}
