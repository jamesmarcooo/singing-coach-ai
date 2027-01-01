import { expect, test, type Page } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { seedRange } from "./support/range";
// Brings the typed `window.__scai` global into scope.
import type {} from "../../src/debug";

// Each test gets a fresh browser context (fresh OPFS), so every visit starts as a first visit.

const ROUTES = [
  "#/",
  "#/welcome",
  "#/practice",
  "#/settings",
  "#/mic-check",
  "#/warmup",
  "#/baseline",
  "#/baseline/result",
  "#/range",
  "#/range/result",
  "#/spike/db",
] as const;

/** The welcome body without the markers that the screen renders as emphasis. */
const welcomeBody = en.welcomeBody.replaceAll("*", "");

const heading = (page: Page, name: string) => page.getByRole("heading", { name, exact: true });

/** A fresh visit, redirected to the welcome screen, with the debug repo ready. */
async function openWelcome(page: Page) {
  await page.goto("/?debug=1");
  await expect(page).toHaveURL(/#\/welcome$/);
  await page.waitForFunction(() => window.__scai?.repo);
}

const markFirstRunDone = (page: Page) =>
  page.evaluate(() => window.__scai!.repo!.settings.set("firstRunDoneAt", "2026-12-31T10:00:00Z"));

test("fresh visit goes to welcome", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/#\/welcome$/);
  await expect(heading(page, en.welcomeTitle)).toBeVisible();
  await expect(page.getByText(welcomeBody)).toBeVisible();

  await page.getByRole("button", { name: en.letsStart }).click();
  await expect(page).toHaveURL(/#\/mic-check$/);
  await expect(heading(page, en.micCheckTitle)).toBeVisible();
});

test("practice also redirects before the first run", async ({ page }) => {
  await page.goto("/#/practice");
  await expect(page).toHaveURL(/#\/welcome$/);
  await expect(page.getByRole("button", { name: en.start, exact: true })).toHaveCount(0);
});

test("the range test and its result redirect before the first run", async ({ page }) => {
  for (const hash of ["#/range", "#/range/result"]) {
    await page.goto(`/${hash}`);
    await expect(page).toHaveURL(/#\/welcome$/);
    await expect(heading(page, en.rangeTitle)).toHaveCount(0);
  }
});

test("the redirect leaves no history entry to bounce back from", async ({ page }) => {
  await page.goto("/#/settings");
  await expect(heading(page, en.settingsTitle)).toBeVisible();
  await page.evaluate(() => {
    window.location.hash = "#/";
  });
  await expect(page).toHaveURL(/#\/welcome$/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/settings$/);
});

test("home after first run", async ({ page }) => {
  await openWelcome(page);
  await markFirstRunDone(page);
  await page.goto("/#/");
  await page.reload();

  const freePractice = page.getByRole("link", { name: en.homeFreePractice });
  await expect(freePractice).toBeVisible();
  await expect(page.getByRole("link", { name: en.homeSettings })).toBeVisible();
  await expect(page.getByRole("link", { name: en.homeRedoFirstRun })).toBeVisible();
  await expect(page).toHaveURL(/#\/$/);

  await page.getByRole("link", { name: en.homeSettings }).click();
  await expect(heading(page, en.settingsTitle)).toBeVisible();
  await page.goBack();
  await page.getByRole("link", { name: en.homeRedoFirstRun }).click();
  await expect(heading(page, en.welcomeTitle)).toBeVisible();
  await page.goBack();
  await freePractice.click();
  await expect(page).toHaveURL(/#\/practice$/);
  await expect(page.getByRole("button", { name: en.start, exact: true })).toBeVisible();
});

test("second tab of the app shows locked message", async ({ page, context }) => {
  await openWelcome(page);
  await markFirstRunDone(page);

  const second = await context.newPage();
  await second.goto("/");
  await expect(second.getByText(en.dbLocked)).toBeVisible({ timeout: 7000 });
  await expect(second.getByRole("button")).toHaveCount(0);
  expect(await redElements(second)).toEqual([]);
  await second.close();

  // The first tab's data is intact, and it can still write without a reload.
  expect(await page.evaluate(() => window.__scai!.repo!.settings.get("firstRunDoneAt"))).toBe(
    "2026-12-31T10:00:00Z",
  );
  const written = await page.evaluate(async () => {
    const { settings } = window.__scai!.repo!;
    await settings.set("timbre", "pure");
    return settings.get("timbre");
  });
  expect(written).toBe("pure");
  await page.getByRole("button", { name: en.letsStart }).click();
  await expect(heading(page, en.micCheckTitle)).toBeVisible();
});

/**
 * Elements whose text or background colour (for SVG also fill or stroke) looks red: R > 180 with
 * G < 100 and B < 100.
 */
function redElements(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("*")].flatMap((el) => {
      const style = getComputedStyle(el);
      const values = [style.color, style.backgroundColor];
      if (el instanceof SVGElement) {
        values.push(...[style.fill, style.stroke].filter((v) => v !== "none"));
      }
      return values.flatMap((value) => {
        const m = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(value);
        if (!m) return [`${el.tagName}: unparsed colour ${value}`];
        if (m[4] === "0") return [];
        const red = Number(m[1]) > 180 && Number(m[2]) < 100 && Number(m[3]) < 100;
        return red ? [`${el.tagName}: ${value}`] : [];
      });
    }),
  );
}

test("no red", async ({ page }) => {
  // The spike page embeds a player; the colour check only covers our own document.
  await page.route(/youtube/, (route) => route.abort());
  await openWelcome(page);
  const arrived: Record<(typeof ROUTES)[number], () => Promise<void>> = {
    "#/": () => expect(page.getByRole("link", { name: en.homeSettings })).toBeVisible(),
    "#/welcome": () => expect(heading(page, en.welcomeTitle)).toBeVisible(),
    "#/practice": () =>
      expect(page.getByRole("button", { name: en.start, exact: true })).toBeVisible(),
    "#/settings": () => expect(heading(page, en.settingsTitle)).toBeVisible(),
    "#/mic-check": () => expect(heading(page, en.micCheckTitle)).toBeVisible(),
    "#/warmup": () => expect(heading(page, en.warmupTitle)).toBeVisible(),
    "#/baseline": () => expect(heading(page, en.baselineTitle)).toBeVisible(),
    "#/baseline/result": () => expect(heading(page, en.baselineResultTitle)).toBeVisible(),
    "#/range": () => expect(heading(page, en.rangeTitle)).toBeVisible(),
    // With a saved range, so the keyboard strip's SVG colours are checked too.
    "#/range/result": () => expect(page.locator(".keyboard-strip")).toBeVisible(),
    "#/spike/db": () => expect(page.getByText(en.dbSpike.exportBackup)).toBeVisible(),
  };
  // Home and practice need the first run to be done.
  await markFirstRunDone(page);
  await seedRange(page);

  for (const route of ROUTES) {
    await page.evaluate((hash) => {
      window.location.hash = hash;
    }, route);
    await arrived[route]();
    expect(await redElements(page), route).toEqual([]);
  }
});
