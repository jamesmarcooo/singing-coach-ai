import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { chromiumLaunchOptions } from "./support/launch";
// Brings the typed `window.__scai` global into scope.
import type {} from "../../src/debug";

// Plan Task 8 (M5). `fast=1` shortens every card to 1 s.

const TONE_WAV = fileURLToPath(new URL("../fixtures/generated/tone-224hz.wav", import.meta.url));

test.use({
  launchOptions: chromiumLaunchOptions([
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${TONE_WAV}`,
  ]),
});

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const nextButton = (page: Page) => button(page, en.warmupNext);

async function openWarmup(page: Page) {
  await page.goto("/?debug=1&fast=1#/warmup");
  await page.waitForFunction(() => window.__scai?.sql && window.__scai.repo);
}

function sql(page: Page, query: string) {
  return page.evaluate((q) => window.__scai!.sql!(q), query);
}

/** The card's text: the title (before ": ") is shown as a heading. */
const cardTitle = (key: keyof typeof en.warmups) => en.warmups[key].split(": ")[0]!;

test("completing warm-up records it", async ({ page }) => {
  await openWarmup(page);
  await button(page, en.start).click();

  for (const key of ["W1", "W2", "W3", "W4"] as const) {
    await expect(page.getByRole("heading", { name: cardTitle(key) })).toBeVisible();
    if (key === "W3") {
      // W3 is optional: skipping it still completes the warm-up.
      await button(page, en.warmupSkipOne).click();
      continue;
    }
    await expect(nextButton(page)).toBeEnabled({ timeout: 5000 });
    await nextButton(page).click();
  }

  await expect(page.getByText(en.warmupDone)).toBeVisible();
  await button(page, en.continue).click();
  await expect(page).toHaveURL(/#\/baseline$/);

  expect(
    await page.evaluate(() => window.__scai!.repo!.sessions.lastWarmupDoneAt()),
  ).not.toBeNull();
  const attempts = await sql(
    page,
    "SELECT kind, exercise_id, duration_ms, session_id FROM attempt ORDER BY id",
  );
  expect(attempts.map((a) => [a.kind, a.exercise_id])).toEqual([
    ["exercise", "W1"],
    ["exercise", "W2"],
    ["exercise", "W4"],
  ]);
  for (const a of attempts) {
    // Each card ran for its (fast) 1 s.
    expect(Number(a.duration_ms)).toBeGreaterThanOrEqual(1000);
    expect(Number(a.duration_ms)).toBeLessThan(5000);
  }
  // One session, still open: the baseline carries on with it and the engine keeps running.
  const sessions = await sql(page, "SELECT id, warmup_done, ended_at FROM session");
  expect(sessions).toEqual([{ id: attempts[0]!.session_id, warmup_done: 1, ended_at: null }]);
  expect(await page.evaluate(() => window.__scai!.engine.running)).toBe(true);
});

test("each card shows its place in the warm-up", async ({ page }) => {
  await openWarmup(page);
  const total = Object.keys(en.warmups).length;
  await expect(page.getByText(en.warmupCardOf(1, total), { exact: true })).toBeVisible();
  await button(page, en.start).click();
  for (const [i, key] of (["W1", "W2", "W3", "W4"] as const).entries()) {
    await expect(page.getByRole("heading", { name: cardTitle(key) })).toBeVisible();
    await expect(page.getByText(en.warmupCardOf(i + 1, total), { exact: true })).toBeVisible();
    await button(page, en.warmupSkipOne).click();
  }
});

test("skip asks once", async ({ page }) => {
  await openWarmup(page);
  await button(page, en.warmupSkip).click();
  await expect(page.getByText(en.warmupSkipConfirm)).toBeVisible();

  // "Keep warming up" puts the card back.
  await button(page, en.warmupKeepGoing).click();
  await expect(page.getByText(en.warmupSkipConfirm)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/warmup$/);

  await button(page, en.warmupSkip).click();
  await button(page, en.warmupSkipAnyway).click();
  await expect(page).toHaveURL(/#\/baseline$/);
  expect(await page.evaluate(() => window.__scai!.repo!.sessions.lastWarmupDoneAt())).toBeNull();
  expect(await sql(page, "SELECT id FROM attempt")).toEqual([]);
});

test("skipping a started warm-up keeps its session open and records no warm-up", async ({
  page,
}) => {
  await openWarmup(page);
  await button(page, en.start).click();
  await expect(nextButton(page)).toBeEnabled({ timeout: 5000 });
  await button(page, en.warmupSkip).click();
  await button(page, en.warmupSkipAnyway).click();
  await expect(page).toHaveURL(/#\/baseline$/);
  expect(await page.evaluate(() => window.__scai!.repo!.sessions.lastWarmupDoneAt())).toBeNull();
  // W1 was completed before the skip, so its attempt is kept.
  expect(await sql(page, "SELECT exercise_id FROM attempt")).toEqual([{ exercise_id: "W1" }]);
  expect(await sql(page, "SELECT warmup_done, ended_at FROM session")).toEqual([
    { warmup_done: 0, ended_at: null },
  ]);
});

test("skipping every card does not count as a warm-up", async ({ page }) => {
  await openWarmup(page);
  await button(page, en.start).click();
  for (const key of ["W1", "W2", "W3", "W4"] as const) {
    await expect(page.getByRole("heading", { name: cardTitle(key) })).toBeVisible();
    await button(page, en.warmupSkipOne).click();
  }
  // H1: leaving the last card with the warm-up incomplete asks, like "Skip warm-up".
  await expect(page.getByText(en.warmupSkipConfirm)).toBeVisible();
  await expect(page).toHaveURL(/#\/warmup$/);
  await button(page, en.warmupSkipAnyway).click();
  await expect(page).toHaveURL(/#\/baseline$/);
  await expect(page.getByText(en.warmupDone)).toHaveCount(0);
  expect(await page.evaluate(() => window.__scai!.repo!.sessions.lastWarmupDoneAt())).toBeNull();
  expect(await sql(page, "SELECT id FROM attempt")).toEqual([]);
});

test("keep warming up returns to the first required card not done", async ({ page }) => {
  await openWarmup(page);
  await button(page, en.start).click();
  // Complete W1; skip W2, W3 and W4.
  await expect(nextButton(page)).toBeEnabled({ timeout: 5000 });
  await nextButton(page).click();
  for (const key of ["W2", "W3", "W4"] as const) {
    await expect(page.getByRole("heading", { name: cardTitle(key) })).toBeVisible();
    await button(page, en.warmupSkipOne).click();
  }
  await expect(page.getByText(en.warmupSkipConfirm)).toBeVisible();
  await button(page, en.warmupKeepGoing).click();
  await expect(page.getByText(en.warmupSkipConfirm)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: cardTitle("W2") })).toBeVisible();

  // Finishing W2 and W4 now completes the warm-up (W3 stays optional).
  await expect(nextButton(page)).toBeEnabled({ timeout: 5000 });
  await nextButton(page).click();
  await button(page, en.warmupSkipOne).click(); // W3
  await expect(page.getByRole("heading", { name: cardTitle("W4") })).toBeVisible();
  await expect(nextButton(page)).toBeEnabled({ timeout: 5000 });
  await nextButton(page).click();
  await expect(page.getByText(en.warmupDone)).toBeVisible();
  expect(
    await page.evaluate(() => window.__scai!.repo!.sessions.lastWarmupDoneAt()),
  ).not.toBeNull();
  expect(await sql(page, "SELECT exercise_id FROM attempt ORDER BY id")).toEqual([
    { exercise_id: "W1" },
    { exercise_id: "W2" },
    { exercise_id: "W4" },
  ]);
});

test("a finished card offers only Next; the intro shows under the title", async ({ page }) => {
  await openWarmup(page);
  await expect(page.getByText(en.warmupIntro)).toBeVisible();
  await button(page, en.start).click();
  await expect(button(page, en.warmupSkipOne)).toBeVisible();
  await expect(nextButton(page)).toBeEnabled({ timeout: 5000 });
  await expect(button(page, en.warmupSkipOne)).toHaveCount(0);
});

test("voiced time accumulates", async ({ page }) => {
  await openWarmup(page);
  await button(page, en.start).click();
  await expect(nextButton(page)).toBeEnabled({ timeout: 5000 });
  await nextButton(page).click();
  await expect(page.getByRole("heading", { name: cardTitle("W2") })).toBeVisible();
  // Written every 5 s while the session runs.
  await expect
    .poll(
      async () =>
        Number((await sql(page, "SELECT voiced_seconds FROM session"))[0]?.voiced_seconds),
      { timeout: 10_000 },
    )
    .toBeGreaterThan(0.5);
});

test("warm-up opens the mic saved by the mic check", async ({ page }) => {
  await openWarmup(page);
  const ids = await page.evaluate(async () =>
    (await navigator.mediaDevices.enumerateDevices())
      .filter((d) => d.kind === "audioinput")
      .map((d) => d.deviceId),
  );
  expect(ids.length).toBeGreaterThan(1);
  const saved = ids.at(-1)!;
  await page.evaluate(async (id) => {
    await window.__scai!.repo!.settings.set("micDeviceId", id);
    window.location.hash = "#/settings";
  }, saved);
  await expect(page.getByRole("heading", { name: en.settingsTitle })).toBeVisible();
  await page.evaluate(() => (window.location.hash = "#/warmup"));
  await button(page, en.start).click();
  await expect(nextButton(page)).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__scai!.engine.running)).toBe(true);
  const used = await page.evaluate(
    () => window.__scai!.engine.stream!.getAudioTracks()[0]!.getSettings().deviceId,
  );
  expect(used).toBe(saved);
});

test("leaving the warm-up for another screen stops the mic and ends the session", async ({
  page,
}) => {
  await openWarmup(page);
  await button(page, en.start).click();
  await expect(nextButton(page)).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__scai!.engine.running)).toBe(true);
  await page.evaluate(() => (window.location.hash = "#/settings"));
  await expect.poll(() => page.evaluate(() => window.__scai!.engine.running)).toBe(false);
  await expect
    .poll(async () => (await sql(page, "SELECT ended_at FROM session"))[0]?.ended_at)
    .not.toBeNull();
});

// Task 9 ruling: leaving the baseline before its save (here, back to the warm-up) stops the mic
// and ends the session, so the warm-up starts over with Start and no session is left open.
test("returning from the baseline to the warm-up ends that session and asks for Start", async ({
  page,
}) => {
  await openWarmup(page);
  await button(page, en.start).click();
  await expect(nextButton(page)).toBeVisible();
  await button(page, en.warmupSkip).click();
  await button(page, en.warmupSkipAnyway).click();
  await expect(page).toHaveURL(/#\/baseline$/);
  // Wait for the baseline to render, so the way back really leaves it.
  await expect(page.getByRole("heading", { name: en.baselineTitle })).toBeVisible();
  await page.evaluate(() => (window.location.hash = "#/warmup"));
  await expect(page.getByRole("heading", { name: en.warmupTitle })).toBeVisible();
  await expect(button(page, en.start)).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__scai!.engine.running)).toBe(false);
  await expect
    .poll(async () => (await sql(page, "SELECT ended_at FROM session"))[0]?.ended_at)
    .not.toBeNull();
  // The warm-up didn't open a session of its own on a mic that was being stopped.
  await page.waitForTimeout(500);
  expect(await sql(page, "SELECT id FROM session")).toHaveLength(1);
});

// Week 3 Task 1: the range test's warm-up path. It comes back to the range test, done or skipped.
// The range test comes after the first run, so it is marked done (else "#/range", not built until
// Task 7, would fall back to Home and its first-run redirect).
async function openRangeWarmup(page: Page) {
  await page.goto("/?debug=1&fast=1#/warmup/range");
  await page.waitForFunction(() => window.__scai?.sql && window.__scai.repo);
  await page.evaluate(() =>
    window.__scai!.repo!.settings.set("firstRunDoneAt", new Date().toISOString()),
  );
}

test("warm-up then range route", async ({ page }) => {
  await openRangeWarmup(page);
  await button(page, en.start).click();
  for (const key of ["W1", "W2", "W3", "W4"] as const) {
    await expect(page.getByRole("heading", { name: cardTitle(key) })).toBeVisible();
    if (key === "W3") {
      await button(page, en.warmupSkipOne).click();
      continue;
    }
    await expect(nextButton(page)).toBeEnabled({ timeout: 5000 });
    await nextButton(page).click();
  }
  await expect(page.getByText(en.warmupDone)).toBeVisible();
  await button(page, en.continue).click();
  await expect(page).toHaveURL(/#\/range$/);
  expect(
    await page.evaluate(() => window.__scai!.repo!.sessions.lastWarmupDoneAt()),
  ).not.toBeNull();
});

test("skipping the range test's warm-up goes to the range route", async ({ page }) => {
  await openRangeWarmup(page);
  await button(page, en.warmupSkip).click();
  await button(page, en.warmupSkipAnyway).click();
  await expect(page).toHaveURL(/#\/range$/);
});

test("voiced time has an upper bound", async ({ page }) => {
  await openWarmup(page);
  const startedAt = await page.evaluate(() => performance.now());
  await button(page, en.start).click();
  await expect(nextButton(page)).toBeEnabled({ timeout: 5000 });
  // Leaving ends the session, which writes the voiced time counted so far.
  const leftAt = await page.evaluate(() => {
    window.location.hash = "#/settings";
    return performance.now();
  });
  await expect
    .poll(async () => (await sql(page, "SELECT ended_at FROM session"))[0]?.ended_at)
    .not.toBeNull();
  const [row] = await sql(page, "SELECT voiced_seconds FROM session");
  const voiced = Number(row?.voiced_seconds);
  const wallSec = (leftAt - startedAt) / 1000;
  // The fake mic's constant tone is voiced throughout, so nearly all of it counts, but never more.
  expect(voiced).toBeGreaterThan(0.5);
  expect(voiced).toBeLessThanOrEqual(wallSec + 0.5);
});

test("fallback notice", async ({ page }) => {
  await openWarmup(page);
  await page.evaluate(async () => {
    await window.__scai!.repo!.settings.set("micDeviceId", "no-such-mic");
    window.location.hash = "#/settings";
  });
  await expect(page.getByRole("heading", { name: en.settingsTitle })).toBeVisible();
  await page.evaluate(() => (window.location.hash = "#/warmup"));
  await expect(page.getByText(en.micFallbackNotice)).toHaveCount(0);
  await button(page, en.start).click();
  await expect(nextButton(page)).toBeVisible();
  await expect(page.getByText(en.micFallbackNotice)).toBeVisible();
  await expect(page.getByRole("link", { name: en.micFallbackLink })).toHaveAttribute(
    "href",
    "#/mic-check",
  );
});

test("the saved mic shows no fallback notice", async ({ page }) => {
  await openWarmup(page);
  await button(page, en.start).click();
  await expect(nextButton(page)).toBeEnabled({ timeout: 5000 });
  await expect(page.getByText(en.micFallbackNotice)).toHaveCount(0);
});

test("a failed session start is retried once", async ({ page }) => {
  await openWarmup(page);
  await page.evaluate(() => {
    const sessions = window.__scai!.repo!.sessions;
    const start = sessions.start.bind(sessions);
    let calls = 0;
    sessions.start = (...args) =>
      ++calls === 1 ? Promise.reject(new Error("busy")) : start(...args);
  });
  await button(page, en.start).click();
  await expect(nextButton(page)).toBeEnabled({ timeout: 5000 });
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(await sql(page, "SELECT id FROM session")).toHaveLength(1);
});

test("a session start that fails twice shows the storage message", async ({ page }) => {
  await openWarmup(page);
  await page.evaluate(() => {
    const w = window as unknown as { __startCalls: number };
    w.__startCalls = 0;
    window.__scai!.repo!.sessions.start = () => {
      w.__startCalls++;
      return Promise.reject(new Error("disk full"));
    };
  });
  await button(page, en.start).click();
  await expect(page.getByText(en.dbError)).toBeVisible();
  expect(await sql(page, "SELECT id FROM session")).toEqual([]);
  // Tried once more, then given up; the mic this screen opened is off under the alert.
  expect(
    await page.evaluate(() => (window as unknown as { __startCalls: number }).__startCalls),
  ).toBe(2);
  await expect.poll(() => page.evaluate(() => window.__scai!.engine.running)).toBe(false);
});

test("a failed card save doesn't say the warm-up is done", async ({ page }) => {
  await openWarmup(page);
  await page.evaluate(() => {
    const attempts = window.__scai!.repo!.attempts;
    const add = attempts.add.bind(attempts);
    let calls = 0;
    attempts.add = (...args) =>
      ++calls === 1 ? Promise.reject(new Error("disk full")) : add(...args);
  });
  await button(page, en.start).click();
  for (const key of ["W1", "W2", "W3", "W4"] as const) {
    await expect(page.getByRole("heading", { name: cardTitle(key) })).toBeVisible();
    if (key === "W3") {
      await button(page, en.warmupSkipOne).click();
      continue;
    }
    await expect(nextButton(page)).toBeEnabled({ timeout: 5000 });
    await nextButton(page).click();
  }
  // W1's row is missing, so H2 wouldn't count this warm-up: no "done".
  await expect(page.getByText(en.dbError)).toBeVisible();
  await expect(page.getByText(en.warmupDone)).toHaveCount(0);
  expect(await page.evaluate(() => window.__scai!.repo!.sessions.lastWarmupDoneAt())).toBeNull();
  expect(await sql(page, "SELECT warmup_done FROM session")).toEqual([{ warmup_done: 0 }]);
});

test("a failed warm-up mark doesn't say the warm-up is done", async ({ page }) => {
  await openWarmup(page);
  await page.evaluate(() => {
    window.__scai!.repo!.sessions.markWarmupDone = () => Promise.reject(new Error("disk full"));
  });
  await button(page, en.start).click();
  for (const key of ["W1", "W2", "W3", "W4"] as const) {
    await expect(page.getByRole("heading", { name: cardTitle(key) })).toBeVisible();
    if (key === "W3") {
      await button(page, en.warmupSkipOne).click();
      continue;
    }
    await expect(nextButton(page)).toBeEnabled({ timeout: 5000 });
    await nextButton(page).click();
  }
  await expect(page.getByText(en.dbError)).toBeVisible();
  await expect(page.getByText(en.warmupDone)).toHaveCount(0);
  expect(await page.evaluate(() => window.__scai!.repo!.sessions.lastWarmupDoneAt())).toBeNull();
});
