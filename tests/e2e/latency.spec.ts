import { expect, test } from "@playwright/test";
// Brings the typed `window.__scai` global into scope.
import type {} from "../../src/debug";

// No fake mic: the probe analyses its own oscillator. The autoplay flag comes from the config.

test("pipeline latency p95 ≤ 30 ms", async ({ page }) => {
  await page.goto("/?debug=1");

  const r = await page.evaluate(() => window.__scai!.measureLatency());
  // Evidence for ADR-0002: printed so it shows in the CI output.
  console.log(`latency report ${JSON.stringify(r)}`);

  expect(r.trials).toBe(20);
  expect(r.pipelineTrialsMs).toHaveLength(20);
  expect(r.pipelineMs.p95).toBeLessThanOrEqual(30);
  // Sanity floor: the analysis window has to fill with tone first, so less means a broken probe.
  expect(r.pipelineMs.p50).toBeGreaterThan(10);
});
