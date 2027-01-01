import { expect, test, type Locator, type Page } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { noteName } from "../../src/domain/pitch/notes";
import { button, open, openRangeTest, sql } from "./support/range";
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
  await expect(page.getByRole("heading", { name: en.rangeResultTitle })).toBeVisible();
}

test("result after the baritone test", async ({ page }) => {
  test.setTimeout(180_000);
  await openRangeTest(page, "baritone");
  await button(page, en.start).click();
  await skipToResult(page);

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

test("thin data: no bands, no voice type, an invitation to sing more", async ({ page }) => {
  test.setTimeout(90_000);
  await openRangeTest(page, "silent");
  await button(page, en.start).click();
  await skipToResult(page);

  await expect(page.getByText(en.rangeNeedMore)).toBeVisible();
  await expect(page.getByText(en.voiceNone)).toBeVisible();
  await expect(page.getByText(en.rangeSnapshot)).toBeVisible();
  await expect(page.getByText(en.rangeH7)).toBeVisible();
  // Nothing claims a range there isn't.
  await expect(page.getByText(en.rangeComfortableLine("", "").split(":")[0]!)).toHaveCount(0);
  await expect(page.getByText(en.rangeUsedFor)).toHaveCount(0);
  await expect(page.getByText(en.advanced, { exact: true })).toHaveCount(0);
  await expect(page.getByText(en.rangeLegendComfortable, { exact: true })).toHaveCount(0);
  expect(await midis(keys(page, "none"))).toEqual(span(45, 69));
  await expect(page.locator("[data-midi]")).toHaveCount(25);
  await page.screenshot({ path: `${SHOTS}/03-result-silent.png`, fullPage: true });

  await button(page, en.goToPractice).click();
  await expect(page).toHaveURL(/#\/practice$/);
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

  await page.evaluate(async () => {
    const repo = window.__scai!.repo!;
    const sessionId = await repo.sessions.start("L0");
    await repo.range.saveCompleted({
      sessionId,
      analysis: {
        full: { low: 43, high: 66 },
        comfortable: { low: 48, high: 62 },
        comfortableSource: "sustains",
      },
      voiceType: { kind: "between", types: ["baritone", "bass"] },
      speakingMidi: 50,
      attempts: [],
    });
    await repo.sessions.end(sessionId);
    window.location.hash = "#/";
  });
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
