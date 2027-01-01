import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { en } from "../../src/ui/i18n/en";
import { chromiumLaunchOptions } from "./support/launch";
// Brings the typed `window.__scai` global into scope.
import type {} from "../../src/debug";

// Plan Task 10: journey J1 (spec §2.3) from a genuinely fresh browser, with no skipFirstRun.
// `fast=1` shortens the timed steps; `seed=1` fixes the listening check's random choices.
// The J1 test saves a screenshot of each step under test-results/j1/ for the voice-coach review.

const TONE_WAV = fileURLToPath(new URL("../fixtures/generated/tone-224hz.wav", import.meta.url));
const APP = "/?debug=1&fast=1&seed=1";
/** Staircase limit (plan Global Constraints, E1). */
const MAX_TRIALS = 30;

test.use({
  launchOptions: chromiumLaunchOptions([
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${TONE_WAV}`,
  ]),
});

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const cardTitle = (key: keyof typeof en.warmups) => en.warmups[key].split(": ")[0]!;

type Shoot = (name: string) => Promise<void>;
const noShots: Shoot = async () => {};

/** Saves ordered full-page screenshots (`01-welcome.png`, …) into `<outputDir>/j1/`. */
function screenshotter(page: Page): Shoot {
  const dir = join(test.info().project.outputDir, "j1");
  mkdirSync(dir, { recursive: true });
  let n = 0;
  return async (name) => {
    n++;
    await page.screenshot({
      path: join(dir, `${String(n).padStart(2, "0")}-${name}.png`),
      fullPage: true,
    });
  };
}

/** Collects uncaught page errors; `expect(errors).toEqual([])` at the end fails on any. */
function watchPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  return errors;
}

function sql(page: Page, query: string) {
  return page.evaluate((q) => window.__scai!.sql!(q), query);
}

async function openApp(page: Page) {
  await page.goto(APP);
  await page.waitForFunction(() => window.__scai?.sql && window.__scai.repo);
}

/** Answers "First was higher" to every listening trial until the result screen. */
async function answerUntilResult(page: Page, shoot: Shoot): Promise<void> {
  for (let clicks = 0; ; clicks++) {
    expect(clicks).toBeLessThanOrEqual(MAX_TRIALS);
    const state = await page
      .waitForFunction(
        (label) => {
          if (window.location.hash === "#/baseline/result") return "done";
          const ready = [...document.querySelectorAll("button")].some(
            (b) => b.textContent === label && !b.disabled,
          );
          return ready ? "ready" : null;
        },
        en.pairFirst,
        { timeout: 15_000 },
      )
      .then((h) => h.jsonValue());
    if (state === "done") return;
    if (clicks === 0) await shoot("listening-check");
    await button(page, en.pairFirst).click();
  }
}

/** Welcome → mic check → full warm-up → baseline → result → practice, from the Welcome screen. */
async function walkFirstRun(page: Page, shoot: Shoot = noShots) {
  await expect(page).toHaveURL(/#\/welcome$/);
  await expect(page.getByRole("heading", { name: en.welcomeTitle })).toBeVisible();
  await shoot("welcome");
  await button(page, en.letsStart).click();

  // Mic check. tone-224hz is loud for a "quiet" room, so it shows the noisy-room tip;
  // passing means Continue goes on.
  await expect(page).toHaveURL(/#\/mic-check$/);
  await expect(page.getByText(en.micCheckIntro)).toBeVisible();
  await shoot("mic-check");
  await button(page, en.micCheckStart).click();
  await expect(page.getByText(en.micCheckLevel)).toBeVisible({ timeout: 3000 });
  await shoot("mic-check-level");
  await button(page, en.micCheckReady).click();
  await expect(page.getByText(en.micCheckNoisy)).toBeVisible({ timeout: 10_000 });
  await expect(button(page, en.continue)).toBeEnabled();
  await shoot("mic-check-result");
  await button(page, en.continue).click();

  // Warm-up: every card, the optional W3 included.
  await expect(page).toHaveURL(/#\/warmup$/);
  await expect(page.getByText(en.warmupIntro)).toBeVisible();
  await shoot("warmup-intro");
  await button(page, en.start).click();
  for (const key of ["W1", "W2", "W3", "W4"] as const) {
    await expect(page.getByRole("heading", { name: cardTitle(key) })).toBeVisible();
    await shoot(`warmup-${key}`);
    await expect(button(page, en.warmupNext)).toBeEnabled({ timeout: 5000 });
    await button(page, en.warmupNext).click();
  }
  await expect(page.getByText(en.warmupDone)).toBeVisible();
  await shoot("warmup-done");
  await button(page, en.continue).click();

  // Baseline: the mic carries on from the warm-up, and the intro waits for a Start tap.
  await expect(page).toHaveURL(/#\/baseline$/);
  await expect(page.getByText(en.baselineIntro)).toBeVisible();
  await shoot("baseline-intro");
  await button(page, en.start).click();
  await expect(page.getByText(en.baselineIntro)).toHaveCount(0);
  await expect(page.getByText(en.baselineHum)).toBeVisible();
  await shoot("baseline-hum");
  await expect(page.getByText(en.baselineListen)).toBeVisible({ timeout: 10_000 });
  await shoot("baseline-listen");
  await expect(page.getByText(en.baselineYourTurn)).toBeVisible({ timeout: 5000 });
  await shoot("baseline-your-turn");
  // The listening game is introduced before the first pair plays.
  await expect(page.getByText(en.pairIntro)).toBeVisible({ timeout: 30_000 });
  await shoot("listening-intro");
  await button(page, en.start).click();
  await expect(page.getByText(en.pairPrompt)).toBeVisible();
  await expect(page.getByRole("progressbar", { name: en.pairProgressLabel })).toBeVisible();
  await answerUntilResult(page, shoot);

  // Result, with the Advanced disclosure closed.
  await expect(page.getByRole("heading", { name: en.resultHeadline })).toBeVisible();
  await expect(page.getByText(en.advanced, { exact: true })).toBeVisible();
  await expect(page.locator("details")).not.toHaveAttribute("open");
  await shoot("result");
  await button(page, en.goToPractice).click();

  await expect(page).toHaveURL(/#\/practice$/);
  await expect(page.getByTestId("target")).toBeVisible();
  await expect(page.getByText(en.prompt)).toBeVisible();
  await shoot("practice");
}

test("first run end to end", async ({ page }) => {
  test.setTimeout(180_000);
  const errors = watchPageErrors(page);
  const shoot = screenshotter(page);
  await openApp(page);
  await walkFirstRun(page, shoot);

  const sessions = await sql(page, "SELECT warmup_done, ended_at FROM session");
  expect(sessions).toHaveLength(1);
  expect(sessions[0]!.warmup_done).toBe(1);
  expect(sessions[0]!.ended_at).not.toBeNull();
  expect(await sql(page, "SELECT id FROM baseline")).toHaveLength(1);

  // Reloading the app root lands on Home now, not Welcome.
  await openApp(page);
  await expect(page.getByRole("link", { name: en.homeFreePractice })).toBeVisible();
  await expect(page).not.toHaveURL(/#\/welcome$/);
  await shoot("home-after-reload");
  expect(errors).toEqual([]);
});

// Review Focus 1: a reload mid-baseline leaves an unfinished session that never counts.
test("reload mid-baseline restarts cleanly", async ({ page }) => {
  test.setTimeout(240_000);
  const errors = watchPageErrors(page);
  await openApp(page);
  await expect(page).toHaveURL(/#\/welcome$/);
  await page.evaluate(() => (window.location.hash = "#/warmup"));
  await button(page, en.start).click();
  await button(page, en.warmupSkip).click();
  await button(page, en.warmupSkipAnyway).click();
  await expect(page).toHaveURL(/#\/baseline$/);
  await expect(page.getByText(en.baselineIntro)).toBeVisible();
  await button(page, en.start).click();
  // Pinned to tone 3: its heading and the listen step together, while the tone plays.
  await page.waitForFunction(
    ({ heading, listen }) => {
      const h3 = [...document.querySelectorAll("h3")].some((h) => h.textContent === heading);
      return h3 && document.body.innerText.includes(listen);
    },
    { heading: en.baselineNoteOf(3, 5), listen: en.baselineListen },
    { timeout: 30_000, polling: 50 },
  );
  await page.reload();
  await page.waitForFunction(() => window.__scai?.sql && window.__scai.repo);
  // The reloaded screen renders (the baseline's ready step), not a blank page.
  await expect(page.getByRole("heading", { name: en.baselineTitle })).toBeVisible();
  // Tones 1 and 2 were scored in the half-written session; tone 3 was not.
  expect(
    await sql(
      page,
      "SELECT a.session_id, s.ended_at FROM attempt a JOIN session s ON s.id = a.session_id WHERE a.kind = 'baseline'",
    ),
  ).toEqual([
    { session_id: expect.anything(), ended_at: null },
    { session_id: expect.anything(), ended_at: null },
  ]);

  await openApp(page);
  await expect(page).toHaveURL(/#\/welcome$/);
  await expect(page.getByRole("heading", { name: en.welcomeTitle })).toBeVisible();
  expect(
    await page.evaluate(() => window.__scai!.repo!.settings.get("firstRunDoneAt")),
  ).toBeUndefined();
  expect(await page.evaluate(() => window.__scai!.repo!.baselines.latestCompleted())).toBeNull();
  expect(await sql(page, "SELECT id FROM baseline")).toEqual([]);
  // The half-written session is still there, unfinished, and harms nothing.
  expect(await sql(page, "SELECT ended_at FROM session")).toEqual([{ ended_at: null }]);

  await walkFirstRun(page);
  const baselines = await sql(
    page,
    "SELECT s.ended_at FROM baseline b JOIN session s ON s.id = b.session_id",
  );
  expect(baselines).toHaveLength(1);
  expect(baselines[0]!.ended_at).not.toBeNull();
  expect(
    await page.evaluate(() => window.__scai!.repo!.baselines.latestCompleted()),
  ).not.toBeNull();
  await openApp(page);
  await expect(page.getByRole("link", { name: en.homeFreePractice })).toBeVisible();
  expect(errors).toEqual([]);
});
