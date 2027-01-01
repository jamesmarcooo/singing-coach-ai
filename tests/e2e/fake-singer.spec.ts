import { expect, test, type Page } from "@playwright/test";
import { en } from "../../src/i18n/en";
import type { SingCue } from "../../src/debug/fake-singer";
import { skipFirstRun } from "./support/first-run";
// Brings the typed `window.__scai` global into scope.
import type {} from "../../src/debug";

/** Opens the app with a fake singer, counting (and refusing) any attempt to open the mic. */
async function open(page: Page, singer: string): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { micOpens: number };
    w.micOpens = 0;
    navigator.mediaDevices.getUserMedia = () => {
      w.micOpens++;
      return Promise.reject(new DOMException("", "NotAllowedError"));
    };
  });
  await skipFirstRun(page, `&singer=${singer}`);
}

const micOpens = (page: Page) =>
  page.evaluate(() => (window as unknown as { micOpens: number }).micOpens);

type Sample = { at: number; midi: number | null };

/** Cues the singer on a running engine; `at` is seconds of audio clock since the cue. */
function listen(page: Page, cue: SingCue, seconds: number): Promise<Sample[]> {
  return page.evaluate(
    async ({ cue, seconds }) => {
      const { engine, singer } = window.__scai!;
      await engine.start();
      const ctx = engine.context!;
      const samples: Sample[] = [];
      const t0 = ctx.currentTime;
      const off = engine.onFrame((f) => {
        samples.push({ at: f.emittedAt - t0, midi: f.voiced ? f.midi : null });
      });
      singer!.cue(cue);
      while (ctx.currentTime < t0 + seconds) await new Promise((r) => setTimeout(r, 20));
      off();
      return samples;
    },
    { cue, seconds },
  );
}

/** The samples in [from, to] seconds after the cue. */
function between(samples: Sample[], from: number, to: number) {
  const window = samples.filter((s) => s.at >= from && s.at <= to);
  const midis = window.flatMap((s) => (s.midi === null ? [] : [s.midi])).sort((a, b) => a - b);
  return {
    frames: window.length,
    voiced: window.length ? midis.length / window.length : 0,
    median: midis.length ? midis[midis.length >> 1]! : NaN,
    min: midis[0] ?? NaN,
    max: midis.at(-1) ?? NaN,
  };
}

function expectNote(samples: Sample[], from: number, to: number, midi: number) {
  const w = between(samples, from, to);
  expect(w.frames).toBeGreaterThan(20);
  expect(w.voiced).toBeGreaterThanOrEqual(0.9);
  expect(Math.abs(w.median - midi), `median ${w.median}, want ${midi}`).toBeLessThanOrEqual(0.2);
}

function expectSilent(samples: Sample[], from: number, to: number) {
  const w = between(samples, from, to);
  expect(w.frames).toBeGreaterThan(20);
  expect(w.voiced).toBe(0);
}

test("sustains: held inside comfortable, short inside full, an octave low outside", async ({
  page,
}) => {
  await open(page, "baritone");

  const comfortable = await listen(page, { kind: "sustain", targetMidi: 55, seconds: 2 }, 2.6);
  expectNote(comfortable, 0.2, 1.9, 55);
  expectSilent(comfortable, 2.2, 2.6);

  // 64 is inside full (43–66) but above comfortable (48–62): one second, then nothing.
  const short = await listen(page, { kind: "sustain", targetMidi: 64, seconds: 2 }, 2);
  expectNote(short, 0.2, 0.9, 64);
  expectSilent(short, 1.25, 2);

  // 70 is outside full: the singer answers an octave below.
  const low = await listen(page, { kind: "sustain", targetMidi: 70, seconds: 2 }, 2);
  expectNote(low, 0.2, 1.9, 58);

  // Neither 80 nor 68 is inside full.
  const none = await listen(page, { kind: "sustain", targetMidi: 80, seconds: 1 }, 1);
  expectSilent(none, 0.2, 1);
});

test("speaking, sirens and rest", async ({ page }) => {
  await open(page, "baritone");

  const speech = between(await listen(page, { kind: "speak" }, 2), 0.2, 2);
  expect(speech.voiced).toBeGreaterThanOrEqual(0.9);
  expect(Math.abs(speech.median - 50)).toBeLessThanOrEqual(0.5);
  expect(speech.min).toBeGreaterThanOrEqual(48.2);
  expect(speech.min).toBeLessThanOrEqual(49);
  expect(speech.max).toBeGreaterThanOrEqual(51);
  expect(speech.max).toBeLessThanOrEqual(51.8);

  // 3 s: 0.5 s at the start, a 2 s glide, 0.5 s at the end; full is 43–66.
  const up = await listen(page, { kind: "siren", up: true, seconds: 3 }, 3.5);
  expectNote(up, 0.15, 0.45, 43);
  expectNote(up, 2.65, 2.95, 66);
  // Linear in semitones, so halfway through the glide is halfway between.
  expect(Math.abs(between(up, 1.45, 1.6).median - 54.5)).toBeLessThanOrEqual(1.5);
  expectSilent(up, 3.15, 3.5);

  const down = await listen(page, { kind: "siren", up: false, seconds: 3 }, 3);
  expectNote(down, 0.15, 0.45, 66);
  expectNote(down, 2.65, 2.95, 43);

  expectSilent(await listen(page, { kind: "rest" }, 1), 0.2, 1);
});

test("the silent singer makes no sound", async ({ page }) => {
  await open(page, "silent");
  expectSilent(await listen(page, { kind: "speak" }, 1), 0.2, 1);
  expectSilent(await listen(page, { kind: "sustain", targetMidi: 55, seconds: 1 }, 1), 0.2, 1);
});

test("a screen's Start uses the singer, not the mic", async ({ page }) => {
  await open(page, "baritone");
  await page.getByRole("button", { name: en.start }).click();
  await page.waitForFunction(() => window.__scai!.engine.running);
  await page.evaluate(() =>
    window.__scai!.singer!.cue({ kind: "sustain", targetMidi: 57, seconds: 5 }),
  );
  await expect(page.getByTestId("readout")).toContainText("A3", { timeout: 3000 });
  expect(await page.evaluate(() => window.__scai!.engine.stream)).toBeNull();
  expect(await micOpens(page)).toBe(0);
});

test("the mic check does not open the mic either", async ({ page }) => {
  await open(page, "baritone");
  await page.evaluate(() => (window.location.hash = "#/mic-check"));
  await page.getByRole("button", { name: en.micCheckStart }).click();
  await expect(page.getByRole("meter")).toBeVisible();
  expect(await micOpens(page)).toBe(0);
});
