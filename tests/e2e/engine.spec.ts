import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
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

test("engine emits voiced A3 frames from the mic", async ({ page }) => {
  await page.goto("/?debug=1");
  await page.getByTestId("debug-start").click();

  const result = await page.evaluate(async () => {
    const engine = window.__scai!.engine;
    // Wait until start() has finished wiring the graph.
    const deadline = performance.now() + 5000;
    while (!engine.running && performance.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    const midis: number[] = [];
    let frames = 0;
    const off = engine.onFrame((f) => {
      frames++;
      if (f.voiced && f.midi !== null) midis.push(f.midi);
    });
    await new Promise((r) => setTimeout(r, 1500));
    off();
    midis.sort((a, b) => a - b);
    return {
      frames,
      voiced: midis.length,
      median: midis.length ? midis[midis.length >> 1]! : null,
      state: engine.context?.state ?? null,
      sampleRate: engine.context?.sampleRate ?? null,
    };
  });
  test.info().annotations.push({ type: "engine", description: JSON.stringify(result) });

  expect(result.frames).toBeGreaterThanOrEqual(100);
  expect(result.voiced / result.frames).toBeGreaterThanOrEqual(0.5);
  expect(result.median).not.toBeNull();
  expect(Math.abs(result.median! - 57.31)).toBeLessThanOrEqual(0.15);
  expect(result.state).toBe("running");
});

test("engine stops cleanly and starts again", async ({ page }) => {
  await page.goto("/?debug=1");

  const result = await page.evaluate(async () => {
    const engine = window.__scai!.engine;
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    await engine.stop(); // safe when not running

    await Promise.all([engine.start(), engine.start()]); // double start is guarded
    const first = engine.context!;
    await engine.stop();
    const afterStop = { running: engine.running, context: engine.context, state: first.state };

    await engine.start();
    let frames = 0;
    const off = engine.onFrame(() => frames++);
    await sleep(500);
    off();
    const second = engine.context!;
    const restarted = {
      running: engine.running,
      state: second.state,
      newContext: second !== first,
      frames,
    };
    await engine.stop();
    return { afterStop, restarted };
  });

  expect(result.afterStop).toEqual({ running: false, context: null, state: "closed" });
  expect(result.restarted.running).toBe(true);
  expect(result.restarted.state).toBe("running");
  expect(result.restarted.newContext).toBe(true);
  expect(result.restarted.frames).toBeGreaterThan(0);
});
