import { fileURLToPath } from "node:url";
import { chromium, expect, test } from "@playwright/test";
import { skipFirstRun } from "./support/first-run";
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

test.use({ launchOptions: fakeMic("tone-224hz.wav") });

test.describe("with the 224 Hz tone as mic", () => {
  test("tone mutes the mic", async ({ page }) => {
    await skipFirstRun(page);

    const r = await page.evaluate(async () => {
      const { engine, tone } = window.__scai!;
      const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
      await engine.start();
      const frames: { emittedAt: number; voiced: boolean; midi: number | null }[] = [];
      const off = engine.onFrame((f) =>
        frames.push({ emittedAt: f.emittedAt, voiced: f.voiced, midi: f.midi }),
      );
      // Wait until the mic is heard.
      const deadline = performance.now() + 5000;
      while (!frames.some((f) => f.voiced) && performance.now() < deadline) await sleep(20);
      const voicedBefore = frames.some((f) => f.voiced);

      const ctx = engine.context!;
      // play() resolves with the schedule it used, on the engine's clock.
      const played = await tone.play(45, 600);
      const { startAt, endAt, muteUntil, muted } = played;
      const resolvedAt = ctx.currentTime;
      await sleep(600);
      off();
      await engine.stop();

      const inside = frames.filter((f) => f.emittedAt >= startAt && f.emittedAt <= muteUntil);
      const after = frames.filter((f) => f.emittedAt > muteUntil);
      const firstVoicedAfter = after.find((f) => f.voiced);
      return {
        voicedBefore,
        inside: inside.length,
        insideVoiced: inside.filter((f) => f.voiced || f.midi !== null).length,
        resumeMs: firstVoicedAfter ? (firstVoicedAfter.emittedAt - muteUntil) * 1000 : null,
        resolvedLateMs: (resolvedAt - endAt) * 1000,
        muted,
        toneMs: (endAt - startAt) * 1000,
        tailMs: (muteUntil - endAt) * 1000,
      };
    });
    test.info().annotations.push({ type: "mute", description: JSON.stringify(r) });

    expect(r.voicedBefore).toBe(true);
    expect(r.muted).toBe(true);
    expect(r.toneMs).toBeCloseTo(600, 6);
    expect(r.tailMs).toBeCloseTo(80, 6);
    expect(r.inside).toBeGreaterThan(100);
    expect(r.insideVoiced).toBe(0);
    expect(r.resumeMs).not.toBeNull();
    expect(r.resumeMs!).toBeLessThanOrEqual(300);
    // play() resolves at endAt, not long before or after.
    expect(r.resolvedLateMs).toBeGreaterThanOrEqual(-15);
    expect(r.resolvedLateMs).toBeLessThan(150);
  });

  test("noise floor of the tone is above −45 dBFS", async ({ page }) => {
    await skipFirstRun(page);
    const db = await page.evaluate(async () => {
      const { engine } = window.__scai!;
      await engine.start();
      const v = await engine.measureNoiseFloor(1000);
      await engine.stop();
      return v;
    });
    test.info().annotations.push({ type: "tone floor", description: String(db) });
    expect(db).toBeGreaterThan(-45);
  });

  test("measureNoiseFloor works on a source and leaves the gate alone", async ({ page }) => {
    await skipFirstRun(page);
    const r = await page.evaluate(async () => {
      const { engine } = window.__scai!;
      let osc: OscillatorNode | undefined;
      await engine.startWithSource((ctx) => {
        osc = ctx.createOscillator();
        osc.frequency.value = 220;
        const g = ctx.createGain();
        g.gain.value = 0.1; // sine rms ≈ −23 dBFS
        osc.connect(g);
        osc.start();
        return g;
      });
      const db = await engine.measureNoiseFloor(500);
      // Measuring must not move the floor: the tone is still voiced afterwards.
      let voiced = 0;
      const off = engine.onFrame((f) => {
        if (f.voiced) voiced++;
      });
      await new Promise((res) => setTimeout(res, 300));
      off();
      osc!.stop();
      await engine.stop();
      return { db, voiced };
    });
    expect(Math.abs(r.db - -23)).toBeLessThan(1.5);
    expect(r.voiced).toBeGreaterThan(20);
  });

  test("measureNoiseFloor rejects an invalid window", async ({ page }) => {
    await skipFirstRun(page);
    const outcomes = await page.evaluate(async () => {
      const { engine } = window.__scai!;
      await engine.start();
      const settle = (ms: number) =>
        engine.measureNoiseFloor(ms).then(
          () => "resolved",
          (e: unknown) => `rejected:${(e as Error).name}`,
        );
      const r = [await settle(0), await settle(-10), await settle(Number.NaN)];
      await engine.stop();
      return r;
    });
    expect(outcomes).toEqual(["rejected:RangeError", "rejected:RangeError", "rejected:RangeError"]);
  });

  test("a mute window set while stopped does not carry into the next session", async ({ page }) => {
    await skipFirstRun(page);
    const voiced = await page.evaluate(async () => {
      const { engine } = window.__scai!;
      // The next session's clock starts near 0, so this would mute everything if it were kept.
      engine.muteBetween(0, 1e6);
      let n = 0;
      const off = engine.onFrame((f) => {
        if (f.voiced) n++;
      });
      await engine.start();
      await new Promise((res) => setTimeout(res, 1000));
      off();
      await engine.stop();
      return n;
    });
    expect(voiced).toBeGreaterThan(50);
  });

  test("a tone requested while the engine is starting is still muted", async ({ page }) => {
    await skipFirstRun(page);
    const r = await page.evaluate(async () => {
      const { engine, tone } = window.__scai!;
      const frames: { emittedAt: number; voiced: boolean }[] = [];
      const off = engine.onFrame((f) => frames.push({ emittedAt: f.emittedAt, voiced: f.voiced }));
      const started = engine.start();
      const played = tone.play(45, 600);
      await started;
      const { startAt, muteUntil, muted } = await played;
      await new Promise((res) => setTimeout(res, 500));
      off();
      await engine.stop();
      const inside = frames.filter((f) => f.emittedAt >= startAt && f.emittedAt <= muteUntil);
      return {
        muted,
        inside: inside.length,
        insideVoiced: inside.filter((f) => f.voiced).length,
        voicedAfter: frames.filter((f) => f.emittedAt > muteUntil && f.voiced).length,
      };
    });
    test.info().annotations.push({ type: "starting", description: JSON.stringify(r) });
    expect(r.muted).toBe(true);
    expect(r.inside).toBeGreaterThan(100);
    expect(r.insideVoiced).toBe(0);
    expect(r.voicedAfter).toBeGreaterThan(20);
  });

  test("playPair returns both schedules on the engine's clock, each muted", async ({ page }) => {
    await skipFirstRun(page);
    const r = await page.evaluate(async () => {
      const { engine, tone } = window.__scai!;
      await engine.start();
      const frames: { emittedAt: number; voiced: boolean }[] = [];
      const off = engine.onFrame((f) => frames.push({ emittedAt: f.emittedAt, voiced: f.voiced }));
      const { first, second } = await tone.playPair(45, 47, { toneMs: 300, gapMs: 200 });
      const resolvedAt = engine.context!.currentTime;
      off();
      await engine.stop();
      const voicedIn = (a: number, b: number) =>
        frames.filter((f) => f.emittedAt >= a && f.emittedAt <= b && f.voiced).length;
      return {
        first,
        second,
        firstVoiced: voicedIn(first.startAt, first.muteUntil),
        secondVoiced: voicedIn(second.startAt, second.muteUntil),
        resolvedLateMs: (resolvedAt - second.endAt) * 1000,
      };
    });
    test.info().annotations.push({ type: "pair", description: JSON.stringify(r) });
    expect(r.first.muted).toBe(true);
    expect(r.second.muted).toBe(true);
    expect((r.first.endAt - r.first.startAt) * 1000).toBeCloseTo(300, 6);
    expect((r.second.startAt - r.first.endAt) * 1000).toBeCloseTo(200, 6);
    expect((r.second.endAt - r.second.startAt) * 1000).toBeCloseTo(300, 6);
    expect(r.firstVoiced).toBe(0);
    expect(r.secondVoiced).toBe(0);
    expect(r.resolvedLateMs).toBeGreaterThanOrEqual(-15);
    expect(r.resolvedLateMs).toBeLessThan(150);
  });

  test("measureNoiseFloor rejects while the engine is stopped", async ({ page }) => {
    await skipFirstRun(page);
    const outcome = await page.evaluate(() =>
      window.__scai!.engine.measureNoiseFloor(100).then(
        () => "resolved",
        () => "rejected",
      ),
    );
    expect(outcome).toBe("rejected");
  });
});

// launchOptions can't change inside one file's worker, so this test opens its own browser.
test("noise floor of silence is at most −100 dBFS", async ({ baseURL }) => {
  const browser = await chromium.launch(fakeMic("silence.wav"));
  try {
    const context = await browser.newContext({ baseURL, permissions: ["microphone"] });
    const page = await context.newPage();
    await skipFirstRun(page);
    const db = await page.evaluate(async () => {
      const { engine } = window.__scai!;
      await engine.start();
      const v = await engine.measureNoiseFloor(1000);
      await engine.stop();
      return v;
    });
    test.info().annotations.push({ type: "silence floor", description: String(db) });
    expect(Number.isFinite(db)).toBe(true);
    expect(db).toBeLessThanOrEqual(-100);
  } finally {
    await browser.close();
  }
});
