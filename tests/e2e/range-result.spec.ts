import { expect, test, type Locator, type Page } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { noteName } from "../../src/domain/pitch/notes";
import { button, open, openRangeTest, seedRange, sql } from "./support/range";
// Brings the typed `window.__scai` global into scope.
import type {} from "../../src/debug";

// Week 3 plan Task 8 (M8): the range result, the keyboard strip and the Home entry.
// Screenshots for the voice-coach review go to test-results/range-result/.

const SHOTS = "test-results/range-result";

const keys = (page: Page, band: string) => page.locator(`[data-midi][data-band="${band}"]`);
const midis = async (locator: Locator) =>
  (await locator.evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-midi"))))).sort(
    (a, b) => a - b,
  );
const span = (low: number, high: number) =>
  Array.from({ length: high - low + 1 }, (_, i) => low + i);
const fill = (locator: Locator) => locator.first().evaluate((e) => getComputedStyle(e).fill);

/** Taps through to the result once the singing is over. */
async function skipToResult(page: Page): Promise<void> {
  await expect(page.getByText(en.rangeCooldown)).toBeVisible({ timeout: 150_000 });
  await button(page, en.rangeSkipCooldown).click();
  await expect(page).toHaveURL(/#\/range\/result$/, { timeout: 10_000 });
}

test("result after the baritone test", async ({ page }) => {
  test.setTimeout(180_000);
  await openRangeTest(page, "baritone");
  await button(page, en.start).click();
  await skipToResult(page);
  await expect(page.getByRole("heading", { name: en.rangeResultTitle })).toBeVisible();

  const [r] = await sql(
    page,
    "SELECT full_low_midi, full_high_midi, comf_low_midi, comf_high_midi FROM range_result",
  );
  const [fullLow, fullHigh, low, high] = [
    Number(r!.full_low_midi),
    Number(r!.full_high_midi),
    Number(r!.comf_low_midi),
    Number(r!.comf_high_midi),
  ];
  expect(Math.abs(low - 48)).toBeLessThanOrEqual(1);
  expect(Math.abs(high - 62)).toBeLessThanOrEqual(1);

  await expect(
    page.getByText(en.rangeComfortableLine(noteName(low), noteName(high))),
  ).toBeVisible();
  await expect(page.getByText(en.voiceLikely(en.voiceTypeNames.baritone))).toBeVisible();
  await expect(page.getByText(en.rangeSnapshot)).toBeVisible();
  await expect(page.getByText(en.rangeH7)).toBeVisible();
  await expect(page.getByText(en.rangeUsedFor)).toBeVisible();
  await expect(page.getByText(en.rangeNeedMore)).toHaveCount(0);

  // The strip: solid comfortable keys, light ones beyond them up to the full range.
  await expect(page.getByRole("img", { name: en.rangeStripLabel })).toBeVisible();
  expect(await midis(keys(page, "comfortable"))).toEqual(span(low, high));
  expect(await midis(keys(page, "full"))).toEqual(
    span(fullLow, fullHigh).filter((m) => m < low || m > high),
  );
  expect(await midis(page.locator("[data-midi]"))).toEqual(span(fullLow - 2, fullHigh + 2));
  expect(await fill(keys(page, "comfortable"))).toBe("rgb(47, 109, 181)");
  expect(await fill(keys(page, "full"))).toBe("rgb(188, 214, 242)");
  await expect(page.getByText(en.rangeLegendComfortable, { exact: true })).toBeVisible();
  await expect(page.getByText(en.rangeLegendFull, { exact: true })).toBeVisible();

  // Advanced: closed until asked, with the full range and MIDI numbers.
  const fullLine = page.getByText(en.rangeFullLine(noteName(fullLow), noteName(fullHigh)));
  await expect(fullLine).toBeHidden();
  await page.screenshot({ path: `${SHOTS}/01-result-baritone.png`, fullPage: true });
  await page.getByText(en.advanced, { exact: true }).click();
  await expect(fullLine).toBeVisible();
  await expect(page.getByText(en.rangeMidiFull(fullLow, fullHigh))).toBeVisible();
  await expect(page.getByText(en.rangeMidiComfortable(low, high))).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/02-result-advanced.png`, fullPage: true });

  await expect(button(page, en.goToPractice)).toBeVisible();
  await page.getByRole("link", { name: en.backToHome }).click();
  await expect(page.getByText(en.homeComfortableLine(noteName(low), noteName(high)))).toBeVisible();
});

test("thin data: no keyboard, no voice type, an invitation to try again", async ({ page }) => {
  test.setTimeout(90_000);
  await openRangeTest(page, "silent");
  await button(page, en.start).click();
  await skipToResult(page);

  await expect(page.getByText(en.rangeNoneYet)).toBeVisible();
  await expect(page.getByRole("heading", { name: en.rangeTitle })).toBeVisible();
  await expect(page.getByText(en.rangeH7)).toBeVisible();
  // Nothing range-shaped, and nothing claims a range there isn't (voice-coach E8).
  await expect(page.locator(".keyboard-strip")).toHaveCount(0);
  for (const text of [en.voiceNone, en.rangeSnapshot, en.rangeNeedMore, en.rangeUsedFor]) {
    await expect(page.getByText(text)).toHaveCount(0);
  }
  await expect(page.getByText(en.advanced, { exact: true })).toHaveCount(0);
  await expect(button(page, en.goToPractice)).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/03-result-silent.png`, fullPage: true });

  // Home offers the test again rather than an empty result (E13).
  await page.getByRole("link", { name: en.backToHome }).click();
  await expect(page.getByRole("link", { name: en.homeFindRange })).toBeVisible();
  await expect(page.getByRole("link", { name: en.homeSeeRange })).toHaveCount(0);

  await page.evaluate(() => (window.location.hash = "#/range/result"));
  await page.getByRole("link", { name: en.homeRedoRange }).click();
  await expect(page).toHaveURL(/#\/range$/);
});

test("home shows the range", async ({ page }) => {
  await open(page, "silent");

  // Before any result: the invitation.
  await page.evaluate(() => (window.location.hash = "#/"));
  await expect(page.getByRole("link", { name: en.homeFindRange })).toHaveAttribute(
    "href",
    "#/range",
  );
  await expect(page.getByRole("link", { name: en.homeSeeRange })).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/04-home-no-result.png`, fullPage: true });

  // With no result, the result screen offers the test instead.
  await page.evaluate(() => (window.location.hash = "#/range/result"));
  await expect(page.getByRole("link", { name: en.homeFindRange })).toBeVisible();

  await seedRange(page, { voiceType: { kind: "between", types: ["baritone", "bass"] } });
  await page.evaluate(() => (window.location.hash = "#/"));
  await expect(page.getByText(en.homeComfortableLine("C3", "D4"))).toBeVisible();
  await expect(page.getByRole("link", { name: en.homeFindRange })).toHaveCount(0);
  await expect(page.getByRole("link", { name: en.homeRedoRange })).toHaveAttribute(
    "href",
    "#/range",
  );
  await page.screenshot({ path: `${SHOTS}/05-home-with-result.png`, fullPage: true });

  await page.getByRole("link", { name: en.homeSeeRange }).click();
  await expect(page).toHaveURL(/#\/range\/result$/);
  await expect(page.getByText(en.rangeComfortableLine("C3", "D4"))).toBeVisible();
  await expect(
    page.getByText(en.voiceBetween(en.voiceTypeNames.baritone, en.voiceTypeNames.bass)),
  ).toBeVisible();
});

test("a fallback range is shown as a first guess", async ({ page }) => {
  await open(page, "silent");
  // Too few held notes: the comfortable range is the full range shrunk by 3 at each end.
  await seedRange(page, { comfortableSource: "fallback", comfortable: { low: 46, high: 63 } });

  await page.evaluate(() => (window.location.hash = "#/range/result"));
  const guess = en.rangeComfortableEstimate("A#2", "D#4");
  await expect(page.getByRole("heading", { name: en.rangeResultTitle })).toBeVisible();
  await expect(page.getByText(guess)).toBeVisible();
  await expect(page.getByText(en.rangeNeedMore)).toBeVisible();
  await expect(page.getByText(en.voiceNone)).toBeVisible();
  // The solid keys are an estimate too, and the legend says so (voice-coach E15).
  await expect(page.locator(".keyboard-strip figcaption > span").first()).toHaveText(
    en.rangeLegendComfortableEstimate,
  );
  await expect(page.getByText(en.rangeComfortableLine("A#2", "D#4"))).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/06-result-fallback.png`, fullPage: true });

  // A phone-width screen, to check the note labels.
  await page.setViewportSize({ width: 360, height: 760 });
  await page.screenshot({ path: `${SHOTS}/07-result-narrow.png`, fullPage: true });

  await page.evaluate(() => (window.location.hash = "#/"));
  await expect(page.getByText(guess)).toBeVisible();
});

test("a result from an earlier day doesn't say today", async ({ page }) => {
  await open(page, "silent");
  const nowIso = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
  await seedRange(page, { nowIso });
  const date = await page.evaluate(
    (iso) =>
      new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(new Date(iso)),
    nowIso,
  );

  await page.evaluate(() => (window.location.hash = "#/range/result"));
  await expect(page.getByRole("heading", { name: en.rangeResultTitlePast })).toBeVisible();
  await expect(page.getByText(en.homeComfortableLine("C3", "D4"))).toBeVisible();
  await expect(page.getByText(en.rangeSnapshotFrom(date))).toBeVisible();
  await expect(page.getByText(en.rangeSnapshot)).toHaveCount(0);
  await expect(page.getByText(en.rangeComfortableLine("C3", "D4"))).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/08-result-earlier-day.png`, fullPage: true });
});
