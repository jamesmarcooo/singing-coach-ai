import { expect, test } from "@playwright/test";
import { skipFirstRun } from "./support/first-run";
// Brings the typed `window.__scai` global into scope.
import type {} from "../../src/debug";

// No fake mic: the engine analyses its own oscillator via startWithSource.

/**
 * Spec §3.2 M4 / plan Task 5: PitchEngine.reset() at the first muted frame. Muted frames skip the
 * PitchEngine, so without the reset its jump guard would still hold the pre-tone note when frames
 * resume, and a learner who changed pitch during the tone would first see the stale note.
 */
test("mute resets the pitch history: no stale pre-tone note after the window", async ({ page }) => {
  await skipFirstRun(page);
  const r = await page.evaluate(async () => {
    const { engine, tone } = window.__scai!;
    const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
    let osc: OscillatorNode | undefined;
    await engine.startWithSource((ctx) => {
      osc = ctx.createOscillator();
      osc.frequency.value = 220; // MIDI 57
      const g = ctx.createGain();
      g.gain.value = 0.1;
      osc.connect(g);
      osc.start();
      return g;
    });
    const frames: { emittedAt: number; voiced: boolean; midi: number | null }[] = [];
    const off = engine.onFrame((f) =>
      frames.push({ emittedAt: f.emittedAt, voiced: f.voiced, midi: f.midi }),
    );
    const deadline = performance.now() + 3000;
    while (!frames.some((f) => f.voiced) && performance.now() < deadline) await sleep(20);
    const voicedBefore = frames.filter((f) => f.voiced).map((f) => f.midi!);

    const ctx = engine.context!;
    const now = ctx.currentTime;
    const played = tone.play(45, 600, "pure");
    // The "learner" moves 7 semitones up mid-tone (330 Hz ≈ MIDI 64): a non-octave jump > 3.
    osc!.frequency.setValueAtTime(330, now + 0.35);
    const { muteUntil } = await played;
    await sleep(400);
    off();
    osc!.stop();
    await engine.stop();

    const after = frames.filter((f) => f.emittedAt > muteUntil + 0.005 && f.voiced);
    return {
      beforeMedian: voicedBefore[Math.floor(voicedBefore.length / 2)] ?? null,
      afterCount: after.length,
      afterMin: after.length ? Math.min(...after.map((f) => f.midi!)) : null,
    };
  });
  test.info().annotations.push({ type: "reset", description: JSON.stringify(r) });

  expect(r.beforeMedian).not.toBeNull();
  expect(Math.abs(r.beforeMedian! - 57)).toBeLessThan(0.5);
  expect(r.afterCount).toBeGreaterThan(20);
  // Every voiced frame after the window shows the new pitch, never the stale 57.
  expect(Math.abs(r.afterMin! - 64.02)).toBeLessThan(0.5);
});

test("measureNoiseFloor rejects when the engine stops mid-window", async ({ page }) => {
  await skipFirstRun(page);
  const outcome = await page.evaluate(async () => {
    const { engine } = window.__scai!;
    await engine.startWithSource((ctx) => {
      const osc = ctx.createOscillator();
      osc.start();
      return osc;
    });
    const p = engine.measureNoiseFloor(2000).then(
      () => "resolved",
      () => "rejected",
    );
    await new Promise((res) => setTimeout(res, 100));
    await engine.stop();
    return p;
  });
  expect(outcome).toBe("rejected");
});
