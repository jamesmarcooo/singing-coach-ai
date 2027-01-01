import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { skipFirstRun } from "./support/first-run";
import { chromiumLaunchOptions } from "./support/launch";
// Brings the typed `window.__scai` global into scope.
import type {} from "../../src/debug";

const TONE_WAV = fileURLToPath(new URL("../fixtures/generated/tone-224hz.wav", import.meta.url));

test.use({
  launchOptions: chromiumLaunchOptions([
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${TONE_WAV}`,
  ]),
});

const startButton = (page: Page) => page.getByRole("button", { name: en.start });
const zone = (page: Page) => page.locator("[data-zone]");

/** Fails for a red-looking colour: R > 180 with G < 100 and B < 100. */
function isRed(cssColor: string): boolean {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(cssColor);
  if (!m) throw new Error(`Unparsed colour: ${cssColor}`);
  const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return r > 180 && g < 100 && b < 100;
}

test("live line follows the voice", async ({ page }) => {
  await skipFirstRun(page);
  await expect(page.getByText(en.prompt)).toBeVisible();
  await startButton(page).click();

  // tone-224hz is MIDI 57.31: A3, +31 cents.
  await expect(page.getByTestId("readout")).toContainText("A3", { timeout: 3000 });
  await expect(zone(page)).toHaveAttribute("data-zone", "on", { timeout: 3000 });
  await expect(zone(page)).toContainText(en.zone.on);

  await page.getByRole("button", { name: en.raiseTarget }).click(); // A#3: −69 cents
  await expect(page.getByTestId("target")).toContainText("A#3");
  await expect(zone(page)).toHaveAttribute("data-zone", "close-low");
  await expect(zone(page)).toContainText(en.zone["close-low"]);

  await page.getByRole("button", { name: en.lowerTarget }).click();
  await page.getByRole("button", { name: en.lowerTarget }).click(); // G#3: +131 cents
  await expect(page.getByTestId("target")).toContainText("G#3");
  await expect(zone(page)).toHaveAttribute("data-zone", "far");
  await expect(zone(page)).toContainText(en.zone.far);

  // Count only pixels in the pitch line's colour (#334155, opaque). The target lane and
  // its centre line are translucent grey, so they don't count.
  const line = await page.locator("canvas").evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const { width, height } = canvas;
    const data = canvas.getContext("2d")!.getImageData(0, 0, width, height).data;
    const near = (v: number, want: number) => Math.abs(v - want) <= 12;
    let count = 0;
    let ySum = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (
        near(data[i]!, 51) &&
        near(data[i + 1]!, 65) &&
        near(data[i + 2]!, 85) &&
        data[i + 3]! >= 220
      ) {
        count++;
        ySum += Math.floor(i / 4 / width);
      }
    }
    return { count, meanY: count ? ySum / count / height : null };
  });
  test.info().annotations.push({ type: "pitch-line", description: JSON.stringify(line) });
  expect(line.count).toBeGreaterThan(0);
  // Target is G#3 (56); the view is 49–63, so MIDI 57.31 sits at y = 1 − 8.31/14 ≈ 0.406.
  expect(line.meanY).not.toBeNull();
  expect(Math.abs(line.meanY! - (1 - (57.31 - 49) / 14))).toBeLessThanOrEqual(0.05);

  await page.getByRole("button", { name: en.stop }).click();
  await expect(startButton(page)).toBeEnabled();
});

test("the target lane is drawn in the singer's octave", async ({ page }) => {
  await skipFirstRun(page);
  const lower = page.getByRole("button", { name: en.lowerTarget });
  for (let i = 0; i < 12; i++) await lower.click(); // 57 → 45 (A2)
  await expect(page.getByTestId("target")).toContainText("A2");
  await startButton(page).click();
  await expect(page.getByTestId("readout")).toContainText("A3", { timeout: 3000 });
  await page.waitForTimeout(1200); // A full second of voice for the lane's median.

  /** Rows (canvas px) of the lane, found by its fill colour, and the voice line's mean y. */
  const readCanvas = () =>
    page.locator("canvas").evaluate((el) => {
      const canvas = el as HTMLCanvasElement;
      const { width, height } = canvas;
      const data = canvas.getContext("2d")!.getImageData(0, 0, width, height).data;
      const near = (i: number, r: number, g: number, b: number) =>
        Math.abs(data[i]! - r) <= 12 &&
        Math.abs(data[i + 1]! - g) <= 12 &&
        Math.abs(data[i + 2]! - b) <= 12;
      let top = height;
      let bottom = 0;
      let count = 0;
      let ySum = 0;
      for (let i = 0; i < data.length; i += 4) {
        const row = Math.floor(i / 4 / width);
        const alpha = data[i + 3]!;
        // The lane fill is rgba(100, 116, 139, 0.18): alpha 46 of 255.
        if (alpha >= 40 && alpha <= 52 && near(i, 100, 116, 139)) {
          top = Math.min(top, row);
          bottom = Math.max(bottom, row + 1);
        }
        // The voice line is opaque #334155.
        if (alpha >= 220 && near(i, 51, 65, 85)) {
          count++;
          ySum += row + 0.5;
        }
      }
      return {
        height,
        band: bottom > top ? { top, bottom } : null,
        line: count ? ySum / count : null,
      };
    });

  const y = await readCanvas();
  test.info().annotations.push({ type: "lane", description: JSON.stringify(y) });
  expect(y.band).not.toBeNull();
  expect(y.line).not.toBeNull();
  // The tone is MIDI 57.31, not 57, so the band is checked against A3's y and the line need only
  // lie inside it. The view is 50–64 (the lane ±7), which puts MIDI 57 at half height.
  expect(Math.abs((y.band!.top + y.band!.bottom) / 2 - y.height / 2)).toBeLessThanOrEqual(2);
  expect(y.line!).toBeGreaterThanOrEqual(y.band!.top);
  expect(y.line!).toBeLessThanOrEqual(y.band!.bottom);
  // ±50 cents is one semitone of the view's 14.
  expect(Math.abs(y.band!.bottom - y.band!.top - y.height / 14)).toBeLessThanOrEqual(2);

  // A silent mic (the engine keeps running), as at a breath: the band stays where it was.
  await page.evaluate(() => {
    window.__scai!.engine.stream!.getAudioTracks()[0]!.enabled = false;
  });
  await expect(page.getByText(en.noReading)).toBeVisible({ timeout: 3000 });
  await page.waitForTimeout(1500); // Longer than the lane's 1 s window.
  expect((await readCanvas()).band).toEqual(y.band);
});

test("target note is clamped to MIDI 40–76", async ({ page }) => {
  await skipFirstRun(page);
  const lower = page.getByRole("button", { name: en.lowerTarget });
  const raise = page.getByRole("button", { name: en.raiseTarget });
  await expect(page.getByTestId("target")).toContainText("A3");
  for (let i = 0; i < 17; i++) await lower.click(); // 57 → 40 (E2)
  await expect(page.getByTestId("target")).toContainText("E2");
  await expect(lower).toBeDisabled();
  for (let i = 0; i < 36; i++) await raise.click(); // 40 → 76 (E5)
  await expect(page.getByTestId("target")).toContainText("E5");
  await expect(raise).toBeDisabled();
  await expect(page.getByText(en.targetLabel)).toBeVisible();
});

test.describe("mic errors show guidance", () => {
  for (const [name, message] of [
    ["NotAllowedError", en.micDenied],
    ["NotFoundError", en.micMissing],
  ] as const) {
    test(`${name} → guidance, Start enabled again`, async ({ page }) => {
      await page.addInitScript((errorName) => {
        navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("", errorName));
      }, name);
      await skipFirstRun(page);
      await startButton(page).click();
      await expect(page.getByText(message)).toBeVisible();
      await expect(startButton(page)).toBeEnabled();
      await expect(zone(page)).toHaveCount(0);
    });
  }

  test("a non-mic failure (worklet load) → micUnknown, Start enabled again", async ({ page }) => {
    await page.addInitScript(() => {
      AudioWorklet.prototype.addModule = () => Promise.reject(new Error("addModule failed"));
    });
    await skipFirstRun(page);
    await startButton(page).click();
    await expect(page.getByText(en.micUnknown)).toBeVisible();
    await expect(startButton(page)).toBeEnabled();
  });
});

test("Stop during a pending permission prompt re-enables Start at once", async ({ page }) => {
  await page.addInitScript(() => {
    // A permission prompt the learner never answers.
    navigator.mediaDevices.getUserMedia = () => new Promise<MediaStream>(() => {});
  });
  await skipFirstRun(page);
  await startButton(page).click();
  await page.getByRole("button", { name: en.stop }).click();
  await expect(startButton(page)).toBeEnabled({ timeout: 1000 });
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("no red in feedback", async ({ page }) => {
  await skipFirstRun(page);
  await startButton(page).click();
  const lower = page.getByRole("button", { name: en.lowerTarget });
  const raise = page.getByRole("button", { name: en.raiseTarget });

  // With the 224 Hz tone: A3 → on, A#3 → close-low, G#3 → far. Close-high shares close-low's style.
  const seen: Record<string, string> = {};
  const steps: [string, (() => Promise<void>) | null][] = [
    ["on", null],
    ["close-low", () => raise.click()],
    [
      "far",
      async () => {
        await lower.click();
        await lower.click();
      },
    ],
  ];
  for (const [expected, act] of steps) {
    if (act) await act();
    await expect(zone(page)).toHaveAttribute("data-zone", expected, { timeout: 3000 });
    seen[expected] = await zone(page).evaluate((el) => getComputedStyle(el).color);
  }

  test.info().annotations.push({ type: "colours", description: JSON.stringify(seen) });
  for (const [z, colour] of Object.entries(seen)) {
    expect(isRed(colour), `${z} colour ${colour}`).toBe(false);
  }
  // Each zone looks different.
  expect(new Set(Object.values(seen)).size).toBe(3);
});

// ADR-0002 F-2: losing the mic or the audio context mid-session stops the engine and shows the
// existing micUnknown guidance, with Start enabled again.
test.describe("mid-session loss", () => {
  for (const how of ["track-ended", "context-suspended", "context-closed"] as const) {
    test(`${how} → micUnknown, Start enabled again`, async ({ page }) => {
      await skipFirstRun(page);
      await startButton(page).click();
      await expect(page.getByTestId("readout")).toContainText("A3", { timeout: 3000 });

      await page.evaluate(async (kind) => {
        const engine = window.__scai!.engine;
        if (kind === "track-ended") {
          const track = engine.stream!.getAudioTracks()[0]!;
          // What the browser does when the device goes away: the track stops and fires ended.
          track.stop();
          track.dispatchEvent(new Event("ended"));
        } else if (kind === "context-suspended") {
          await engine.context!.suspend();
        } else {
          await engine.context!.close();
        }
      }, how);

      await expect(page.getByText(en.micUnknown)).toBeVisible({ timeout: 2000 });
      await expect(startButton(page)).toBeEnabled();
      await expect(zone(page)).toHaveCount(0);
      expect(await page.evaluate(() => window.__scai!.engine.running)).toBe(false);

      // Start works again afterwards.
      await startButton(page).click();
      await expect(page.getByTestId("readout")).toContainText("A3", { timeout: 3000 });
      await expect(page.getByRole("alert")).toHaveCount(0);
    });
  }

  test("an engine stop from outside the screen returns the UI to idle", async ({ page }) => {
    await skipFirstRun(page);
    await startButton(page).click();
    await expect(page.getByTestId("readout")).toContainText("A3", { timeout: 3000 });
    await page.evaluate(() => window.__scai!.engine.stop());
    await expect(startButton(page)).toBeEnabled();
    await expect(page.getByText(en.prompt)).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
  });
});

test.describe("saved mic settings (I3)", () => {
  /** Saves a mic choice, then remounts practice so it reads the saved value. */
  async function saveAndRemount(page: Page, micDeviceId: string) {
    await page.evaluate(async (id) => {
      await window.__scai!.repo!.settings.set("micDeviceId", id);
      window.location.hash = "#/settings";
    }, micDeviceId);
    await expect(page.getByRole("heading", { name: en.settingsTitle })).toBeVisible();
    await page.evaluate(() => (window.location.hash = "#/practice"));
  }

  test("practice opens the mic saved by the mic check", async ({ page }) => {
    await skipFirstRun(page);
    const ids = await page.evaluate(async () =>
      (await navigator.mediaDevices.enumerateDevices())
        .filter((d) => d.kind === "audioinput")
        .map((d) => d.deviceId),
    );
    // Chromium's fake device list has more than one input; save one that isn't the first.
    expect(ids.length).toBeGreaterThan(1);
    const saved = ids.at(-1)!;
    await saveAndRemount(page, saved);
    await startButton(page).click();
    await expect(page.getByTestId("readout")).toContainText("A3", { timeout: 3000 });
    const used = await page.evaluate(
      () => window.__scai!.engine.stream!.getAudioTracks()[0]!.getSettings().deviceId,
    );
    expect(used).toBe(saved);
  });

  test("a saved mic that has gone falls back to the default mic", async ({ page }) => {
    await skipFirstRun(page);
    await saveAndRemount(page, "unplugged-device-id");
    await startButton(page).click();
    await expect(page.getByTestId("readout")).toContainText("A3", { timeout: 3000 });
    await expect(page.getByRole("alert")).toHaveCount(0);
    // The learner is told, with a way to the mic check.
    await expect(page.getByText(en.micFallbackNotice)).toBeVisible();
    await expect(page.getByRole("link", { name: en.micFallbackLink })).toHaveAttribute(
      "href",
      "#/mic-check",
    );
  });

  test("the saved mic shows no fallback notice", async ({ page }) => {
    await skipFirstRun(page);
    await startButton(page).click();
    await expect(page.getByTestId("readout")).toContainText("A3", { timeout: 3000 });
    await expect(page.getByText(en.micFallbackNotice)).toHaveCount(0);
  });
});
