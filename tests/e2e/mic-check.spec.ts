import { fileURLToPath } from "node:url";
import { chromium, expect, test, type Page } from "@playwright/test";
import { en } from "../../src/ui/i18n/en";
import { chromiumLaunchOptions } from "./support/launch";
// Brings the typed `window.__scai` global into scope.
import type {} from "../../src/debug";

const wav = (name: string) =>
  fileURLToPath(new URL(`../fixtures/generated/${name}`, import.meta.url));

const fakeMic = (file: string) =>
  chromiumLaunchOptions([
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${wav(file)}`,
  ]);

test.use({ launchOptions: fakeMic("silence.wav") });

const startButton = (page: Page) => page.getByRole("button", { name: en.micCheckStart });
const continueButton = (page: Page) => page.getByRole("button", { name: en.continue });
const readyButton = (page: Page) => page.getByRole("button", { name: en.micCheckReady });
/** Lead-in plus the 2 s quiet measurement, with slack for a loaded machine. */
const CHECK_TIMEOUT = 10_000;

/** From the level step: the learner presses "Next" to start the quiet measurement. */
async function toQuietStep(page: Page) {
  await expect(page.getByText(en.micCheckLevel)).toBeVisible({ timeout: 3000 });
  await readyButton(page).click();
  await expect(page.getByText(en.micCheckQuiet)).toBeVisible();
}

test("quiet room passes", async ({ page }) => {
  await page.goto("/?debug=1#/mic-check");
  await page.waitForFunction(() => window.__scai?.repo);
  await expect(page.getByRole("heading", { name: en.micCheckTitle })).toBeVisible();
  await expect(page.getByText(en.micCheckIntro)).toBeVisible();
  await startButton(page).click();

  await expect(page.getByText(en.micCheckLevel)).toBeVisible({ timeout: 3000 });
  await expect(page.getByText(en.micCheckIntro)).toHaveCount(0);
  await expect(page.getByRole("meter", { name: en.micLevelLabel })).toBeVisible();
  await expect(page.getByLabel(en.micDeviceLabel)).toBeVisible();
  await expect(page.getByText(en.micFallbackNotice)).toHaveCount(0);
  // The level step waits for the learner: no quiet step until "Next" is pressed.
  await page.waitForTimeout(3500);
  await expect(page.getByText(en.micCheckQuiet)).toHaveCount(0);
  await toQuietStep(page);

  await expect(page.getByText(en.micCheckGood)).toBeVisible({ timeout: CHECK_TIMEOUT });
  await expect(page.getByText(en.micCheckNoisy)).toHaveCount(0);
  await expect(page.getByText(en.micCheckHeadphones)).toBeVisible();

  const floor = await page.evaluate(() => window.__scai!.repo!.settings.get("noiseFloorDb"));
  test.info().annotations.push({ type: "floor", description: String(floor) });
  expect(floor).toBeDefined();
  expect(floor!).toBeLessThanOrEqual(-100);

  await continueButton(page).click();
  await expect(page).toHaveURL(/#\/warmup$/);
  await expect(page.getByRole("heading", { name: en.warmupTitle })).toBeVisible();
  // Leaving the screen stops the mic.
  await expect.poll(() => page.evaluate(() => window.__scai!.engine.running)).toBe(false);
});

// launchOptions can't change inside one file's worker, so this test opens its own browser.
test("noisy room warns but continues", async ({ baseURL }) => {
  const browser = await chromium.launch(fakeMic("tone-224hz.wav"));
  try {
    const context = await browser.newContext({ baseURL, permissions: ["microphone"] });
    const page = await context.newPage();
    await page.goto("/?debug=1#/mic-check");
    await page.waitForFunction(() => window.__scai?.repo);
    await startButton(page).click();
    await toQuietStep(page);

    await expect(page.getByText(en.micCheckNoisy)).toBeVisible({ timeout: CHECK_TIMEOUT });
    await expect(page.getByText(en.micCheckGood)).toHaveCount(0);
    await expect(continueButton(page)).toBeEnabled();

    const floor = await page.evaluate(() => window.__scai!.repo!.settings.get("noiseFloorDb"));
    expect(floor!).toBeGreaterThan(-45);

    // The raw floor is saved, but the engine applies at most −60 dBFS (gate ≤ −48 dBFS): the same
    // normal-level tone (≈ −20 dBFS) must still be voiced after the noisy check (H9).
    const voiced = await page.evaluate(
      () =>
        new Promise<{ voiced: number; total: number }>((resolve) => {
          const engine = window.__scai!.engine;
          let voiced = 0;
          let total = 0;
          const off = engine.onFrame((f) => {
            total++;
            if (f.voiced) voiced++;
          });
          setTimeout(() => {
            off();
            resolve({ voiced, total });
          }, 500);
        }),
    );
    expect(voiced.total).toBeGreaterThan(50);
    expect(voiced.voiced / voiced.total, JSON.stringify(voiced)).toBeGreaterThan(0.9);

    // The meter moves with the tone (rms ≈ −20 dBFS → ~78 %); no red anywhere on it.
    const meter = page.getByRole("meter", { name: en.micLevelLabel });
    await expect
      .poll(async () => Number(await meter.getAttribute("aria-valuenow")))
      .toBeGreaterThan(50);
    const colour = await page
      .getByTestId("level-bar")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(colour)!;
    const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
    expect(r > 180 && g < 100 && b < 100, `level colour ${colour}`).toBe(false);

    await continueButton(page).click();
    await expect(page).toHaveURL(/#\/warmup$/);
  } finally {
    await browser.close();
  }
});

test("mic loss during check shows guidance", async ({ page }) => {
  await page.goto("/?debug=1#/mic-check");
  await page.waitForFunction(() => window.__scai?.repo);
  await startButton(page).click();
  await expect(page.getByText(en.micCheckLevel)).toBeVisible({ timeout: 3000 });
  await expect.poll(() => page.evaluate(() => window.__scai!.engine.running)).toBe(true);

  await page.evaluate(() => {
    const track = window.__scai!.engine.stream!.getAudioTracks()[0]!;
    // What the browser does when the device goes away: the track stops and fires ended.
    track.stop();
    track.dispatchEvent(new Event("ended"));
  });

  await expect(page.getByText(en.micUnknown)).toBeVisible({ timeout: 2000 });
  const tryAgain = page.getByRole("button", { name: en.tryAgain });
  await expect(tryAgain).toBeEnabled();
  await expect(page.getByText(en.micCheckLevel)).toHaveCount(0);

  // "Try again" restarts the whole check, and it completes.
  await tryAgain.click();
  await expect(page.getByText(en.micCheckLevel)).toBeVisible({ timeout: 3000 });
  await expect(page.getByRole("alert")).toHaveCount(0);
  await toQuietStep(page);
  await expect(page.getByText(en.micCheckGood)).toBeVisible({ timeout: CHECK_TIMEOUT });
});

test("mic loss during the quiet step shows guidance", async ({ page }) => {
  await page.goto("/?debug=1#/mic-check");
  await page.waitForFunction(() => window.__scai?.repo);
  await startButton(page).click();
  await toQuietStep(page);
  await page.evaluate(() => window.__scai!.engine.context!.close());
  await expect(page.getByText(en.micUnknown)).toBeVisible({ timeout: 2000 });
  await expect(page.getByRole("button", { name: en.tryAgain })).toBeEnabled();
  await expect(page.getByText(en.micCheckGood)).toHaveCount(0);
  expect(
    await page.evaluate(() => window.__scai!.repo!.settings.get("noiseFloorDb")),
  ).toBeUndefined();
});

test("denied shows guidance", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException("", "NotAllowedError"));
  });
  await page.goto("/#/mic-check");
  await startButton(page).click();
  await expect(page.getByText(en.micDenied)).toBeVisible();
  await expect(page.getByRole("button", { name: en.tryAgain })).toBeEnabled();
  await expect(page.getByText(en.micCheckLevel)).toHaveCount(0);
});

test("device choice is saved and used next time", async ({ page }) => {
  await page.goto("/?debug=1#/mic-check");
  await page.waitForFunction(() => window.__scai?.repo);
  await startButton(page).click();
  const select = page.getByLabel(en.micDeviceLabel);
  await expect(select).toBeVisible({ timeout: 3000 });
  await expect.poll(() => select.locator("option").count()).toBeGreaterThan(0);

  const values = await select
    .locator("option")
    .evaluateAll((opts) => opts.map((o) => (o as HTMLOptionElement).value));
  // Chromium's fake device list has more than one input; pick one that isn't selected.
  expect(values.length).toBeGreaterThan(1);
  const current = await select.inputValue();
  const other = values.find((v) => v !== current)!;
  await select.selectOption(other);

  await expect
    .poll(() => page.evaluate(() => window.__scai!.repo!.settings.get("micDeviceId")))
    .toBe(other);
  await expect.poll(() => page.evaluate(() => window.__scai!.engine.running)).toBe(true);
  const used = await page.evaluate(
    () => window.__scai!.engine.stream!.getAudioTracks()[0]!.getSettings().deviceId,
  );
  expect(used).toBe(other);
  // The check still finishes on the new device.
  await toQuietStep(page);
  await expect(page.getByText(en.micCheckGood)).toBeVisible({ timeout: CHECK_TIMEOUT });

  // Leave and come back: the next check opens the saved device.
  await page.evaluate(() => (window.location.hash = "#/warmup"));
  await expect.poll(() => page.evaluate(() => window.__scai!.engine.running)).toBe(false);
  await page.evaluate(() => (window.location.hash = "#/mic-check"));
  await startButton(page).click();
  await expect.poll(() => page.evaluate(() => window.__scai!.engine.running)).toBe(true);
  expect(
    await page.evaluate(
      () => window.__scai!.engine.stream!.getAudioTracks()[0]!.getSettings().deviceId,
    ),
  ).toBe(other);
  await expect(select).toHaveValue(other);
});

test("a mic loss after the result keeps the result and Continue", async ({ page }) => {
  await page.goto("/?debug=1#/mic-check");
  await page.waitForFunction(() => window.__scai?.repo);
  await startButton(page).click();
  await toQuietStep(page);
  await expect(page.getByText(en.micCheckGood)).toBeVisible({ timeout: CHECK_TIMEOUT });

  await page.evaluate(() => window.__scai!.engine.context!.close());
  await expect(page.getByText(en.micUnknown)).toBeVisible({ timeout: 2000 });
  // Unobtrusive: the result stays, and the guidance is not an alert.
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByText(en.micCheckGood)).toBeVisible();
  await expect(page.getByRole("button", { name: en.tryAgain })).toBeEnabled();
  await continueButton(page).click();
  await expect(page).toHaveURL(/#\/warmup$/);
});

test("Start opens the mic inside the click", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __gum: number; __gumAtClickEnd: number[] };
    w.__gum = 0;
    w.__gumAtClickEnd = [];
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (c) => {
      w.__gum++;
      return real(c);
    };
    // Window bubble listeners run after React's root listener, still inside the same click.
    window.addEventListener("click", () => w.__gumAtClickEnd.push(w.__gum));
  });
  await page.goto("/?debug=1#/mic-check");
  await page.waitForFunction(() => window.__scai?.repo);
  await page.evaluate(async () => {
    const settings = window.__scai!.repo!.settings;
    await settings.set("micDeviceId", "some-saved-id");
    // A slow store, like the worker-backed Repo: reading it must not delay opening the mic.
    const get = settings.get.bind(settings);
    settings.get = (key) => new Promise((res) => setTimeout(() => res(get(key)), 100));
  });
  // Remount so the screen reads the saved id before the click (as after a reload).
  await page.evaluate(() => (window.location.hash = "#/warmup"));
  await page.evaluate(() => (window.location.hash = "#/mic-check"));
  await page.waitForTimeout(300);
  await startButton(page).click();
  await expect(page.getByText(en.micCheckLevel)).toBeVisible({ timeout: 3000 });
  const atClickEnd = await page.evaluate(
    () => (window as unknown as { __gumAtClickEnd: number[] }).__gumAtClickEnd,
  );
  expect(atClickEnd[0]).toBe(1);
});

test("a device that fails to open is not saved", async ({ page }) => {
  await page.goto("/?debug=1#/mic-check");
  await page.waitForFunction(() => window.__scai?.repo);
  await startButton(page).click();
  const select = page.getByLabel(en.micDeviceLabel);
  await expect(select).toBeVisible({ timeout: 3000 });
  await expect.poll(() => select.locator("option").count()).toBeGreaterThan(1);
  const current = await select.inputValue();
  const values = await select
    .locator("option")
    .evaluateAll((opts) => opts.map((o) => (o as HTMLOptionElement).value));
  const other = values.find((v) => v !== current)!;

  // That device is busy: opening it fails with a non-"missing" error.
  await page.evaluate((bad) => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (c) => {
      const audio = c?.audio as MediaTrackConstraints | undefined;
      const want = (audio?.deviceId as ConstrainDOMStringParameters | undefined)?.exact;
      return want === bad ? Promise.reject(new DOMException("", "NotReadableError")) : real(c);
    };
  }, other);
  await select.selectOption(other);

  await expect(page.getByText(en.micUnknown)).toBeVisible({ timeout: 3000 });
  expect(
    await page.evaluate(() => window.__scai!.repo!.settings.get("micDeviceId")),
  ).toBeUndefined();
});
