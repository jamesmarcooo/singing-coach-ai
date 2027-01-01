import { fileURLToPath } from "node:url";
import { chromium, expect, test, type Page } from "@playwright/test";
import { matchSummary } from "../../src/domain/exercises/baseline-copy";
import { en } from "../../src/i18n/en";
import { chromiumLaunchOptions } from "./support/launch";
// Brings the typed `window.__scai` global into scope.
import type {} from "../../src/debug";

// Plan Task 9 (M6). `fast=1` shortens the hum capture and each listening window to 1.5 s; the
// reference tones keep their length. `seed=1` fixes the listening check's random choices.

const wav = (name: string) =>
  fileURLToPath(new URL(`../fixtures/generated/${name}`, import.meta.url));

const fakeMic = (file: string) =>
  chromiumLaunchOptions([
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${wav(file)}`,
  ]);

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
/** Fails for a red-looking colour: R > 180 with G < 100 and B < 100. */
function isRed(cssColor: string): boolean {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(cssColor);
  if (!m) throw new Error(`Unparsed colour: ${cssColor}`);
  const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return r > 180 && g < 100 && b < 100;
}
const THRESHOLD_WORDS = [
  en.thresholdQuarter,
  en.thresholdHalf,
  en.thresholdStep,
  en.thresholdMore,
] as const;
/** Staircase limit (plan Global Constraints, E1). */
const MAX_TRIALS = 30;

async function openBaseline(page: Page) {
  await page.goto("/?debug=1&fast=1&seed=1#/baseline");
  await page.waitForFunction(() => window.__scai?.sql && window.__scai.repo);
}

/** Records whether any live-feedback zone word ever appears on the page (voice-coach ruling). */
async function watchForZoneWords(page: Page) {
  await page.evaluate((words) => {
    const w = window as unknown as { __zoneSeen: string[] };
    w.__zoneSeen = [];
    const check = () => {
      const text = document.body.innerText;
      for (const word of words) if (text.includes(word)) w.__zoneSeen.push(word);
    };
    new MutationObserver(check).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    check();
  }, Object.values(en.zone));
}

const zoneWordsSeen = (page: Page) =>
  page.evaluate(() => (window as unknown as { __zoneSeen: string[] }).__zoneSeen);

function sql(page: Page, query: string) {
  return page.evaluate((q) => window.__scai!.sql!(q), query);
}

/** Answers "First was higher" to every listening trial until the result screen; returns the count. */
async function answerFirstUntilResult(page: Page): Promise<number> {
  let clicks = 0;
  for (;;) {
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
    if (state === "done") return clicks;
    await button(page, en.pairFirst).click();
    clicks++;
    expect(clicks).toBeLessThanOrEqual(MAX_TRIALS);
  }
}

/** Answers "First was higher" until the (patched) save is called. */
async function answerFirstUntilSaveFails(page: Page): Promise<void> {
  for (let clicks = 0; ; clicks++) {
    expect(clicks).toBeLessThanOrEqual(MAX_TRIALS);
    const state = await page
      .waitForFunction(
        (label) => {
          if ((window as unknown as { __saveCalled: boolean }).__saveCalled) return "saving";
          const ready = [...document.querySelectorAll("button")].some(
            (b) => b.textContent === label && !b.disabled,
          );
          return ready ? "ready" : null;
        },
        en.pairFirst,
        { timeout: 15_000 },
      )
      .then((h) => h.jsonValue());
    if (state === "saving") return;
    await button(page, en.pairFirst).click();
  }
}

/** Waits for the listening game's intro, then taps Start to hear the first pair. */
async function beginPairs(page: Page, timeout = 30_000) {
  await expect(page.getByText(en.pairIntro)).toBeVisible({ timeout });
  await button(page, en.start).click();
}

async function baselineAttempts(page: Page) {
  const rows = await sql(
    page,
    "SELECT a.kind, a.exercise_id, a.hit_rate, a.params, n.target_midi, n.score " +
      "FROM attempt a JOIN note_event n ON n.attempt_id = a.id WHERE a.kind = 'baseline' ORDER BY a.id",
  );
  return rows.map((r) => ({
    exerciseId: r.exercise_id,
    hitRate: r.hit_rate,
    params: JSON.parse(String(r.params)) as { targetMidi: number; tolCents: number },
    noteTarget: r.target_midi,
    noteScore: r.score,
  }));
}

test.use({ launchOptions: fakeMic("tone-224hz.wav") });

test.describe("with a constant A3 voice (224 Hz)", () => {
  test("baseline with a constant A3 voice", async ({ page }) => {
    test.setTimeout(120_000);
    await openBaseline(page);
    await watchForZoneWords(page);
    // The ready step frames the games before Start.
    await expect(page.getByText(en.baselineIntro)).toBeVisible();
    await button(page, en.start).click();
    await expect(page.getByText(en.baselineHum)).toBeVisible();
    await expect(page.getByText(en.baselineIntro)).toHaveCount(0);
    await expect(page.getByText(en.baselineYourTurn)).toBeVisible({ timeout: 10_000 });
    // A neutral readout while the voice is heard: no zone words, arrows or zone colour.
    const readout = page.getByTestId("readout");
    await expect(readout).toHaveText(en.baselineHearing, { timeout: 3000 });
    await expect(readout.locator("[data-zone]")).toHaveCount(0);

    // The listening game is introduced first, and nothing plays until the learner taps Start.
    await expect(page.getByText(en.pairIntro)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(en.pairPrompt)).toHaveCount(0);
    await expect(button(page, en.pairFirst)).toHaveCount(0);
    await page.waitForTimeout(2500);
    await expect(page.getByText(en.pairIntro)).toBeVisible();
    await button(page, en.start).click();
    await expect(page.getByText(en.pairIntro)).toHaveCount(0);
    await expect(page.getByText(en.pairPrompt)).toBeVisible();
    // A neutral progress bar (no numbers, never red) that starts empty and only moves forward.
    const progress = page.getByRole("progressbar", { name: en.pairProgressLabel });
    await expect(progress).toHaveAttribute("aria-valuenow", "0");
    await expect(button(page, en.pairFirst)).toBeEnabled({ timeout: 10_000 });
    const fill = await progress
      .locator("div")
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(isRed(fill)).toBe(false);
    await button(page, en.pairFirst).click();
    await expect(progress).not.toHaveAttribute("aria-valuenow", "0");
    const after = Number(await progress.getAttribute("aria-valuenow"));
    expect(after).toBeGreaterThan(0);
    expect(after).toBeLessThan(100);
    const trials = 1 + (await answerFirstUntilResult(page));
    expect(await zoneWordsSeen(page)).toEqual([]);
    expect(trials).toBeGreaterThan(0);
    expect(trials).toBeLessThanOrEqual(MAX_TRIALS);

    await expect(page.getByRole("heading", { name: en.resultHeadline })).toBeVisible();
    await expect(page.getByText(matchSummary(1, 5))).toBeVisible();
    const shown = await Promise.all(
      THRESHOLD_WORDS.map((w) => page.getByText(w, { exact: true }).count()),
    );
    expect(shown.reduce((a, b) => a + b, 0)).toBe(1);

    // Hum capture → root 57 (A3); targets root + [0, +2, −3, +4, −1]; only 57 is within ±100
    // cents of 224 Hz once folded.
    expect(await sql(page, "SELECT speaking_midi FROM profile")).toEqual([{ speaking_midi: 57 }]);
    const attempts = await baselineAttempts(page);
    expect(attempts.map((a) => a.params)).toEqual(
      [57, 59, 54, 61, 56].map((targetMidi) => ({ targetMidi, tolCents: 100 })),
    );
    expect(attempts.map((a) => a.noteTarget)).toEqual([57, 59, 54, 61, 56]);
    expect(attempts.map((a) => a.hitRate)).toEqual([1, 0, 0, 0, 0]);
    expect(attempts.map((a) => a.noteScore)).toEqual([1, 0, 0, 0, 0]);
    expect(new Set(attempts.map((a) => a.exerciseId))).toEqual(new Set(["P1"]));

    const baselines = await sql(
      page,
      "SELECT match_hit_rate, match_mean_abs_cents, discrimination_threshold_cents FROM baseline",
    );
    expect(baselines).toHaveLength(1);
    expect(baselines[0]!.match_hit_rate).toBeCloseTo(0.2, 9);
    expect(Number(baselines[0]!.match_mean_abs_cents)).toBeGreaterThan(0);
    const threshold = Number(baselines[0]!.discrimination_threshold_cents);
    expect(threshold).toBeGreaterThanOrEqual(10);
    expect(threshold).toBeLessThanOrEqual(400);

    expect(await page.evaluate(() => window.__scai!.repo!.settings.get("firstRunDoneAt"))).toEqual(
      expect.any(String),
    );
    const latest = await page.evaluate(() => window.__scai!.repo!.baselines.latestCompleted());
    expect(latest?.matchHitRate).toBeCloseTo(0.2, 9);
    // The session is over and the result screen doesn't need the mic.
    expect(await sql(page, "SELECT COUNT(*) AS n FROM session WHERE ended_at IS NULL")).toEqual([
      { n: 0 },
    ]);
    await expect.poll(() => page.evaluate(() => window.__scai!.engine.running)).toBe(false);
  });

  test("continues the warm-up's session and mic; the intro waits for one Start tap", async ({
    page,
  }) => {
    await page.goto("/?debug=1&fast=1&seed=1#/warmup");
    await page.waitForFunction(() => window.__scai?.sql && window.__scai.repo);
    await button(page, en.start).click();
    await expect(button(page, en.warmupNext)).toBeVisible();
    await expect.poll(async () => (await sql(page, "SELECT id FROM session")).length).toBe(1);
    await button(page, en.warmupSkip).click();
    await button(page, en.warmupSkipAnyway).click();
    await expect(page).toHaveURL(/#\/baseline$/);

    // Review I-1: the intro shows, and nothing is captured while he reads it (the fast hum
    // capture is 1.5 s, so it would have moved on by now).
    await expect(page.getByText(en.baselineIntro)).toBeVisible();
    expect(await page.evaluate(() => window.__scai!.engine.running)).toBe(true);
    await page.waitForTimeout(2500);
    await expect(page.getByText(en.baselineIntro)).toBeVisible();
    await expect(page.getByText(en.baselineHumAgain)).toHaveCount(0);
    await expect(page.getByText(en.baselineListen)).toHaveCount(0);
    expect(await sql(page, "SELECT id FROM attempt WHERE kind = 'baseline'")).toEqual([]);
    expect(await sql(page, "SELECT speaking_midi FROM profile")).not.toContainEqual({
      speaking_midi: expect.any(Number),
    });

    await button(page, en.start).click();
    await expect(page.getByText(en.baselineIntro)).toHaveCount(0);
    await expect(page.getByText(en.baselineHum)).toBeVisible();
    await expect(page.getByText(en.baselineYourTurn)).toBeVisible({ timeout: 10_000 });
    await expect(button(page, en.start)).toHaveCount(0);
    // Still one session: the baseline's attempts go into the warm-up's.
    await expect.poll(async () => (await sql(page, "SELECT id FROM attempt")).length).toBe(1);
    expect(await sql(page, "SELECT COUNT(DISTINCT session_id) AS n FROM attempt")).toEqual([
      { n: 1 },
    ]);
    expect(await sql(page, "SELECT id FROM session")).toHaveLength(1);
  });

  test("leaving mid-flow stops the mic and ends the session without a baseline", async ({
    page,
  }) => {
    await openBaseline(page);
    await button(page, en.start).click();
    await expect(page.getByText(en.baselineYourTurn)).toBeVisible({ timeout: 10_000 });
    await page.evaluate(() => (window.location.hash = "#/settings"));
    await expect(page.getByRole("heading", { name: en.settingsTitle })).toBeVisible();

    await expect.poll(() => page.evaluate(() => window.__scai!.engine.running)).toBe(false);
    await expect
      .poll(async () => (await sql(page, "SELECT ended_at FROM session"))[0]?.ended_at)
      .not.toBeNull();
    expect(await sql(page, "SELECT id FROM baseline")).toEqual([]);
    expect(await page.evaluate(() => window.__scai!.repo!.baselines.latestCompleted())).toBeNull();
    expect(
      await page.evaluate(() => window.__scai!.repo!.settings.get("firstRunDoneAt")),
    ).toBeUndefined();
    // Nothing from the abandoned flow lands after the leave.
    const attempts = (await sql(page, "SELECT id FROM attempt")).length;
    await page.waitForTimeout(3000);
    expect(await sql(page, "SELECT id FROM attempt")).toHaveLength(attempts);
    expect(await sql(page, "SELECT id FROM session")).toHaveLength(1);
  });

  test("a mic loss shows guidance, and Try again starts over from the hum", async ({ page }) => {
    await openBaseline(page);
    await button(page, en.start).click();
    await expect(page.getByText(en.baselineYourTurn)).toBeVisible({ timeout: 10_000 });
    await page.evaluate(() => {
      const track = window.__scai!.engine.stream!.getAudioTracks()[0]!;
      track.stop();
      track.dispatchEvent(new Event("ended"));
    });
    await expect(page.getByText(en.micUnknown)).toBeVisible({ timeout: 3000 });
    await expect(page.getByText(en.baselineYourTurn)).toHaveCount(0);

    await button(page, en.tryAgain).click();
    await expect(page.getByText(en.baselineHum)).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByText(en.baselineYourTurn)).toBeVisible({ timeout: 10_000 });
    // The same session carries on.
    expect(await sql(page, "SELECT ended_at FROM session")).toEqual([{ ended_at: null }]);
  });
});

test.describe("the listening game runs without the mic", () => {
  test("no voiced time during the listening game", async ({ page }) => {
    test.setTimeout(120_000);
    await openBaseline(page);
    await button(page, en.start).click();
    await expect(page.getByText(en.pairIntro)).toBeVisible({ timeout: 30_000 });
    // The mic is off before the intro, and what was sung has been written.
    expect(await page.evaluate(() => window.__scai!.engine.running)).toBe(false);
    const voiced = async () =>
      Number((await sql(page, "SELECT voiced_seconds FROM session"))[0]?.voiced_seconds);
    const before = await voiced();
    expect(before).toBeGreaterThan(0.5);
    // Longer than a voiced-time flush (5 s): talking over the intro would be written by now.
    await page.waitForTimeout(6000);
    expect(await voiced()).toBe(before);
    // No Start or Try again for the mic while the game runs.
    await button(page, en.start).click();
    await expect(button(page, en.tryAgain)).toHaveCount(0);
    await answerFirstUntilResult(page);
    await expect(page.getByRole("heading", { name: en.resultHeadline })).toBeVisible();
    expect(await voiced()).toBe(before);
    expect(await sql(page, "SELECT id FROM baseline")).toHaveLength(1);
  });
});

test("fallback notice in the baseline", async ({ page }) => {
  await openBaseline(page);
  await page.evaluate(async () => {
    await window.__scai!.repo!.settings.set("micDeviceId", "no-such-mic");
    window.location.hash = "#/settings";
  });
  await expect(page.getByRole("heading", { name: en.settingsTitle })).toBeVisible();
  await page.evaluate(() => (window.location.hash = "#/baseline"));
  await button(page, en.start).click();
  await expect(page.getByText(en.baselineHum)).toBeVisible();
  await expect(page.getByText(en.micFallbackNotice)).toBeVisible();
  // Singing has started: the notice alone, with no link away from the test in progress.
  await expect(page.getByRole("link", { name: en.micFallbackLink })).toHaveCount(0);
});

test("fallback link in the baseline only before the singing starts", async ({ page }) => {
  await page.goto("/?debug=1&fast=1&seed=1#/warmup");
  await page.waitForFunction(() => window.__scai?.sql && window.__scai.repo);
  await page.evaluate(async () => {
    await window.__scai!.repo!.settings.set("micDeviceId", "no-such-mic");
    window.location.hash = "#/settings";
  });
  await expect(page.getByRole("heading", { name: en.settingsTitle })).toBeVisible();
  await page.evaluate(() => (window.location.hash = "#/warmup"));
  await button(page, en.start).click();
  await expect(button(page, en.warmupNext)).toBeVisible();
  await button(page, en.warmupSkip).click();
  await button(page, en.warmupSkipAnyway).click();
  await expect(page).toHaveURL(/#\/baseline$/);
  // The mic carried over from the warm-up; the intro is still showing.
  await expect(page.getByText(en.baselineIntro)).toBeVisible();
  await expect(page.getByText(en.micFallbackNotice)).toBeVisible();
  await expect(page.getByRole("link", { name: en.micFallbackLink })).toHaveAttribute(
    "href",
    "#/mic-check",
  );
  await button(page, en.start).click();
  await expect(page.getByText(en.baselineHum)).toBeVisible();
  await expect(page.getByText(en.micFallbackNotice)).toBeVisible();
  await expect(page.getByRole("link", { name: en.micFallbackLink })).toHaveCount(0);
});

test.describe("a failed write turns the mic off", () => {
  test("opening the session fails", async ({ page }) => {
    await openBaseline(page);
    await page.evaluate(() => {
      window.__scai!.repo!.sessions.start = () => Promise.reject(new Error("disk full"));
    });
    await button(page, en.start).click();
    await expect(page.getByText(en.settingsFailed)).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__scai!.engine.running)).toBe(false);
    await expect(button(page, en.start)).toHaveCount(0);
    expect(await sql(page, "SELECT id FROM session")).toEqual([]);
  });

  test("a failed write with a hung session end still stops the mic", async ({ page }) => {
    await openBaseline(page);
    await page.evaluate(() => {
      const repo = window.__scai!.repo!;
      repo.attempts.add = () => Promise.reject(new Error("disk full"));
      // The DB stops answering: ending the session never completes.
      repo.sessions.addVoicedSeconds = () => new Promise(() => {});
      repo.sessions.end = () => new Promise(() => {});
    });
    await button(page, en.start).click();
    await expect(page.getByText(en.settingsFailed)).toBeVisible({ timeout: 15_000 });
    await expect
      .poll(() => page.evaluate(() => window.__scai!.engine.running), { timeout: 3000 })
      .toBe(false);
  });
});

/** Makes the next baselines.save reject, after `delayMs`; sets window.__saveCalled when called. */
async function failNextSave(page: Page, delayMs: number) {
  await page.evaluate((ms) => {
    const w = window as unknown as { __saveCalled: boolean };
    w.__saveCalled = false;
    const baselines = window.__scai!.repo!.baselines;
    baselines.save = () => {
      w.__saveCalled = true;
      return new Promise((_, reject) => setTimeout(() => reject(new Error("disk full")), ms));
    };
  }, delayMs);
}

test.describe("a failed save", () => {
  test("stops the flow, the mic and the session, and doesn't start over", async ({ page }) => {
    test.setTimeout(120_000);
    await openBaseline(page);
    await failNextSave(page, 0);
    await button(page, en.start).click();
    await beginPairs(page);
    await answerFirstUntilSaveFails(page);

    await expect(page.getByText(en.settingsFailed)).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__scai!.engine.running)).toBe(false);
    await expect
      .poll(async () => (await sql(page, "SELECT ended_at FROM session"))[0]?.ended_at)
      .not.toBeNull();
    // Not re-armed under the alert: no new hum step, no Start, no new session or attempts.
    const attempts = (await sql(page, "SELECT id FROM attempt")).length;
    await page.waitForTimeout(3000);
    await expect(page.getByText(en.baselineHum)).toHaveCount(0);
    await expect(button(page, en.start)).toHaveCount(0);
    await expect(button(page, en.tryAgain)).toHaveCount(0);
    expect(await sql(page, "SELECT id FROM attempt")).toHaveLength(attempts);
    expect(await sql(page, "SELECT id FROM session")).toHaveLength(1);
    expect(await sql(page, "SELECT id FROM baseline")).toEqual([]);
    expect(
      await page.evaluate(() => window.__scai!.repo!.settings.get("firstRunDoneAt")),
    ).toBeUndefined();
    await expect(page).toHaveURL(/#\/baseline$/);
  });

  test("leaving while it is in flight still turns the mic off", async ({ page }) => {
    test.setTimeout(120_000);
    await openBaseline(page);
    await failNextSave(page, 1500);
    await button(page, en.start).click();
    await beginPairs(page);
    await answerFirstUntilSaveFails(page);
    await page.evaluate(() => (window.location.hash = "#/settings"));
    await expect(page.getByRole("heading", { name: en.settingsTitle })).toBeVisible();

    await expect
      .poll(() => page.evaluate(() => window.__scai!.engine.running), { timeout: 5000 })
      .toBe(false);
    await expect
      .poll(async () => (await sql(page, "SELECT ended_at FROM session"))[0]?.ended_at)
      .not.toBeNull();
    await expect(page).toHaveURL(/#\/settings$/);
  });
});

// launchOptions can't change inside one file's worker, so this test opens its own browser.
test("silence during matching moves on", async ({ baseURL }) => {
  test.setTimeout(120_000);
  const browser = await chromium.launch(fakeMic("silence.wav"));
  try {
    const context = await browser.newContext({ baseURL, permissions: ["microphone"] });
    const page = await context.newPage();
    await openBaseline(page);
    await button(page, en.start).click();
    await expect(page.getByText(en.baselineHum)).toBeVisible();
    await expect(page.getByText(en.baselineHumAgain)).toBeVisible({ timeout: 10_000 });

    await beginPairs(page, 40_000);
    // Two retries, then the fallback root, MIDI 50 (D3).
    expect(await sql(page, "SELECT speaking_midi FROM profile")).toEqual([{ speaking_midi: 50 }]);
    await answerFirstUntilResult(page);

    await expect(page.getByText(matchSummary(0, 5))).toBeVisible();
    const attempts = await baselineAttempts(page);
    expect(attempts.map((a) => a.params.targetMidi)).toEqual([50, 52, 47, 54, 49]);
    expect(attempts.map((a) => a.hitRate)).toEqual([0, 0, 0, 0, 0]);
    expect(await sql(page, "SELECT match_hit_rate, match_mean_abs_cents FROM baseline")).toEqual([
      { match_hit_rate: 0, match_mean_abs_cents: null },
    ]);
  } finally {
    await browser.close();
  }
});

test.describe("result screen", () => {
  test("result screen: cents only under Advanced, cool-down records nothing", async ({ page }) => {
    await page.goto("/?debug=1&fast=1#/settings");
    await page.waitForFunction(() => window.__scai?.sql && window.__scai.repo);
    await page.evaluate(async () => {
      const repo = window.__scai!.repo!;
      const id = await repo.sessions.start("L0");
      await repo.baselines.save({
        sessionId: id,
        matchHitRate: 0.6,
        matchMeanAbsCents: 42.4,
        discriminationThresholdCents: 37.6,
      });
      await repo.sessions.end(id);
      // The baseline marks the first run done; without it "Go to practice" would be sent to the
      // welcome screen (this failed on main too).
      await repo.settings.set("firstRunDoneAt", new Date().toISOString());
      window.location.hash = "#/baseline/result";
    });

    await expect(page.getByRole("heading", { name: en.resultHeadline })).toBeVisible();
    await expect(page.getByText(matchSummary(3, 5))).toBeVisible();
    await expect(page.getByText(en.thresholdHalf)).toBeVisible();
    // "Go to practice" leads; the optional cool-down comes after it.
    const labels = await page.locator("main button").allTextContents();
    expect(labels.indexOf(en.goToPractice)).toBeGreaterThanOrEqual(0);
    expect(labels.indexOf(en.goToPractice)).toBeLessThan(labels.indexOf(en.coolDown));
    // Ear first (J1): the listening result comes before the match summary.
    const main = await page.locator("main").innerText();
    expect(main.indexOf(en.thresholdHalf)).toBeGreaterThanOrEqual(0);
    expect(main.indexOf(en.thresholdHalf)).toBeLessThan(main.indexOf(matchSummary(3, 5)));
    // Cents appear only inside the (closed) Advanced disclosure.
    const advancedThreshold = page.getByText(en.advancedThreshold(38));
    await expect(advancedThreshold).toBeHidden();
    const visibleText = await page.locator("main").innerText();
    expect(visibleText).not.toMatch(/cent/i);
    await page.getByText(en.advanced, { exact: true }).click();
    await expect(advancedThreshold).toBeVisible();
    await expect(page.getByText(en.advancedMeanCents(42))).toBeVisible();

    const before = await sql(
      page,
      "SELECT (SELECT COUNT(*) FROM session) AS s, (SELECT COUNT(*) FROM attempt) AS a",
    );
    await button(page, en.coolDown).click();
    await expect(page.getByText(en.warmups.W4.split(": ")[1]!)).toBeVisible();
    await expect(page.getByText(en.coolDownDone)).toBeVisible({ timeout: 5000 });
    expect(
      await sql(
        page,
        "SELECT (SELECT COUNT(*) FROM session) AS s, (SELECT COUNT(*) FROM attempt) AS a",
      ),
    ).toEqual(before);
    expect(await page.evaluate(() => window.__scai!.engine.running)).toBe(false);

    await button(page, en.goToPractice).click();
    await expect(page).toHaveURL(/#\/practice$/);
  });

  test("result screen with no baseline points back home", async ({ page }) => {
    await page.goto("/?debug=1#/baseline/result");
    await expect(page.getByText(en.resultNone)).toBeVisible();
    await expect(page.getByText(en.resultHeadline)).toHaveCount(0);
    await page.getByRole("link", { name: en.backToHome }).click();
    await expect(page).toHaveURL(/#\/(welcome)?$/);
  });
});
