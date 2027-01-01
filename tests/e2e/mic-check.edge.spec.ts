import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { en } from "../../src/ui/i18n/en";
import { chromiumLaunchOptions } from "./support/launch";
// Brings the typed `window.__scai` global into scope.
import type {} from "../../src/debug";

/** QA edge cases for the mic check (Task 6) not covered by mic-check.spec.ts. */

const wav = (name: string) =>
  fileURLToPath(new URL(`../fixtures/generated/${name}`, import.meta.url));

test.use({
  launchOptions: chromiumLaunchOptions([
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${wav("silence.wav")}`,
  ]),
});

const CHECK_TIMEOUT = 10_000;
const startButton = (page: Page) => page.getByRole("button", { name: en.micCheckStart });

/** From the level step: the learner presses "Next" to start the quiet measurement. */
async function toQuietStep(page: Page) {
  await expect(page.getByText(en.micCheckLevel)).toBeVisible({ timeout: 3000 });
  await page.getByRole("button", { name: en.micCheckReady }).click();
  await expect(page.getByText(en.micCheckQuiet)).toBeVisible();
}

/** Counts getUserMedia calls in `window.__gumCalls`, optionally failing with a DOMException name. */
async function wrapGetUserMedia(page: Page, failWith?: string) {
  await page.addInitScript((name) => {
    const w = window as unknown as { __gumCalls: number };
    w.__gumCalls = 0;
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (c) => {
      w.__gumCalls++;
      return name ? Promise.reject(new DOMException("", name)) : real(c);
    };
  }, failWith);
}
const gumCalls = (page: Page) =>
  page.evaluate(() => (window as unknown as { __gumCalls: number }).__gumCalls);

test("a saved mic that has gone falls back to the default mic", async ({ page }) => {
  await page.goto("/?debug=1#/mic-check");
  await page.waitForFunction(() => window.__scai?.repo);
  await page.evaluate(() =>
    window.__scai!.repo!.settings.set("micDeviceId", "unplugged-device-id"),
  );
  // The screen reads the saved id on mount (so Start can open the mic inside the click): remount.
  await page.evaluate(() => (window.location.hash = "#/warmup"));
  await page.evaluate(() => (window.location.hash = "#/mic-check"));
  await startButton(page).click();

  await expect(page.getByText(en.micCheckLevel)).toBeVisible({ timeout: 3000 });
  await expect(page.getByText(en.micMissing)).toHaveCount(0);
  await expect(page.getByText(en.micFallbackNotice)).toBeVisible();
  expect(await page.evaluate(() => window.__scai!.engine.running)).toBe(true);
  // The saved choice is kept until the learner picks another mic.
  expect(await page.evaluate(() => window.__scai!.repo!.settings.get("micDeviceId"))).toBe(
    "unplugged-device-id",
  );
  await toQuietStep(page);
  await expect(page.getByText(en.micCheckGood)).toBeVisible({ timeout: CHECK_TIMEOUT });
});

test("no mic at all shows micMissing, and Try again asks for the mic again", async ({ page }) => {
  await wrapGetUserMedia(page, "NotFoundError");
  await page.goto("/#/mic-check");
  await startButton(page).click();
  await expect(page.getByText(en.micMissing)).toBeVisible();
  const before = await gumCalls(page);
  expect(before).toBeGreaterThanOrEqual(1);

  await page.getByRole("button", { name: en.tryAgain }).click();
  await expect.poll(() => gumCalls(page)).toBeGreaterThan(before);
  await expect(page.getByText(en.micMissing)).toBeVisible();
  await expect(page.getByRole("button", { name: en.tryAgain })).toBeEnabled();
});

test("Try again after denied asks for the mic again", async ({ page }) => {
  await wrapGetUserMedia(page, "NotAllowedError");
  await page.goto("/#/mic-check");
  await startButton(page).click();
  await expect(page.getByText(en.micDenied)).toBeVisible();
  await page.getByRole("button", { name: en.tryAgain }).click();
  await expect.poll(() => gumCalls(page)).toBe(2);
  await expect(page.getByText(en.micDenied)).toBeVisible();
});

test("pressing Start twice opens the mic once and the check completes", async ({ page }) => {
  await wrapGetUserMedia(page);
  await page.goto("/?debug=1#/mic-check");
  await page.waitForFunction(() => window.__scai?.repo);
  await startButton(page).dblclick();
  await toQuietStep(page);
  await expect(page.getByText(en.micCheckGood)).toBeVisible({ timeout: CHECK_TIMEOUT });
  expect(await gumCalls(page)).toBe(1);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("leaving during the quiet step stops the mic and saves nothing", async ({ page }) => {
  await page.goto("/?debug=1#/mic-check");
  await page.waitForFunction(() => window.__scai?.repo);
  await startButton(page).click();
  await toQuietStep(page);

  await page.evaluate(() => (window.location.hash = "#/warmup"));
  await expect.poll(() => page.evaluate(() => window.__scai!.engine.running)).toBe(false);
  // Wait past the end of the 2 s window: the stale run must not save or restart anything.
  await page.waitForTimeout(2500);
  expect(
    await page.evaluate(() => window.__scai!.repo!.settings.get("noiseFloorDb")),
  ).toBeUndefined();
  expect(await page.evaluate(() => window.__scai!.engine.running)).toBe(false);

  // Coming back starts fresh.
  await page.evaluate(() => (window.location.hash = "#/mic-check"));
  await expect(startButton(page)).toBeEnabled();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("leaving during the level step does not start the quiet step later", async ({ page }) => {
  await page.goto("/?debug=1#/mic-check");
  await page.waitForFunction(() => window.__scai?.repo);
  await startButton(page).click();
  await expect(page.getByText(en.micCheckLevel)).toBeVisible({ timeout: 3000 });
  await page.evaluate(() => (window.location.hash = "#/warmup"));
  await expect.poll(() => page.evaluate(() => window.__scai!.engine.running)).toBe(false);
  // Long past when a quiet step could have started and ended.
  await page.waitForTimeout(5500);
  expect(
    await page.evaluate(() => window.__scai!.repo!.settings.get("noiseFloorDb")),
  ).toBeUndefined();
});
