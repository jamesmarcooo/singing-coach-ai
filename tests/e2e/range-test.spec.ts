import { expect, test, type Page } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { skipFirstRun } from "./support/first-run";
// Brings the typed `window.__scai` global into scope.
import type {} from "../../src/debug";

// Week 3 plan Task 7 (journey J2). `fast=1`: speak 2 s, each siren 3 s, each hold window 2.5 s;
// the reference tones keep their 1000 ms. The fake singer stands in for the mic (Task 6).
// Screenshots for the voice-coach review go to test-results/range/.

const SHOTS = "test-results/range";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

function sql(page: Page, query: string, params: unknown[] = []) {
  return page.evaluate(({ q, p }) => window.__scai!.sql!(q, p), { q: query, p: params });
}

/** Opens the app with a fake singer and `fast=1`, the first run marked done. */
async function open(page: Page, singer: string, fast = true): Promise<void> {
  await skipFirstRun(page, `${fast ? "&fast=1" : ""}&singer=${singer}`);
  await page.waitForFunction(() => window.__scai?.sql);
}

/** Stores a warm-up that ended a minute ago (H2), in its own ended session. */
async function seedWarmup(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const repo = window.__scai!.repo!;
    const id = await repo.sessions.start("L0");
    await repo.attempts.add({
      sessionId: id,
      kind: "exercise",
      exerciseId: "W1",
      startedAt: new Date(Date.now() - 120_000).toISOString(),
      durationMs: 60_000,
    });
    await repo.sessions.markWarmupDone(id);
    await repo.sessions.end(id);
  });
}

async function openRangeTest(page: Page, singer: string, fast = true): Promise<void> {
  await open(page, singer, fast);
  await seedWarmup(page);
  await page.evaluate(() => (window.location.hash = "#/range"));
  await expect(page.getByText(en.rangeIntro)).toBeVisible();
}

const sustain = (page: Page) => page.getByTestId("sustain");

test("locked without a recent warm-up", async ({ page }) => {
  await open(page, "baritone");
  await page.evaluate(() => (window.location.hash = "#/range"));
  await expect(page.getByText(en.rangeLocked)).toBeVisible();
  await expect(page.getByText(en.rangeIntro)).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/01-locked.png`, fullPage: true });

  await button(page, en.rangeWarmUpFirst).click();
  await expect(page).toHaveURL(/#\/warmup\/range$/);
  await button(page, en.start).click();
  for (const key of ["W1", "W2", "W3", "W4"] as const) {
    await expect(
      page.getByRole("heading", { name: en.warmups[key].split(": ")[0]! }),
    ).toBeVisible();
    // W3 is optional.
    if (key === "W3") {
      await button(page, en.warmupSkipOne).click();
      continue;
    }
    await expect(button(page, en.warmupNext)).toBeEnabled({ timeout: 5000 });
    await button(page, en.warmupNext).click();
  }
  await button(page, en.continue).click();

  // Back on the range test at the intro, with the warm-up's mic and session handed over.
  await expect(page).toHaveURL(/#\/range$/);
  await expect(page.getByText(en.rangeIntro)).toBeVisible();
  await expect(page.getByText(en.rangeEffort)).toBeVisible();
  expect(await page.evaluate(() => window.__scai!.engine.running)).toBe(true);
  expect(await sql(page, "SELECT ended_at FROM session")).toEqual([{ ended_at: null }]);
  await page.screenshot({ path: `${SHOTS}/02-intro.png`, fullPage: true });
});

test("baritone singer completes the test", async ({ page }) => {
  test.setTimeout(180_000);
  await openRangeTest(page, "baritone");
  await button(page, en.start).click();

  await expect(page.getByText(en.rangeSpeak)).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/03-speak.png`, fullPage: true });
  await expect(page.getByText(en.rangeSirenUp)).toBeVisible({ timeout: 5000 });
  await expect(button(page, en.rangeEnough)).toBeVisible();
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `${SHOTS}/05-siren-up.png`, fullPage: true });
  await expect(page.getByText(en.rangeSirenDown)).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `${SHOTS}/06-siren-down.png`, fullPage: true });

  await expect(page.getByText(en.rangeSustainListen)).toBeVisible({ timeout: 10_000 });
  await page.screenshot({ path: `${SHOTS}/07-sustain-listen.png`, fullPage: true });
  await expect(page.getByText(en.rangeSustainHold)).toBeVisible({ timeout: 5000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/07b-sustain-hold.png`, fullPage: true });
  // No step counter or progress bar during the held notes (voice-coach ruling).
  await expect(page.getByRole("progressbar")).toHaveCount(0);

  await expect(page.getByText(en.rangeSustainLower)).toBeVisible({ timeout: 120_000 });
  await page.screenshot({ path: `${SHOTS}/08-sustain-lower.png`, fullPage: true });

  await expect(page.getByText(en.rangeCooldown)).toBeVisible({ timeout: 60_000 });
  // Saved before the cool-down is offered (ruling R1): the result and the ended session are
  // already stored, and the mic is off.
  expect(await sql(page, "SELECT COUNT(*) AS n FROM range_result")).toEqual([{ n: 1 }]);
  expect(await sql(page, "SELECT COUNT(*) AS n FROM session WHERE ended_at IS NULL")).toEqual([
    { n: 0 },
  ]);
  expect(await page.evaluate(() => window.__scai!.engine.running)).toBe(false);
  await page.screenshot({ path: `${SHOTS}/09-cooldown-offer.png`, fullPage: true });
  await button(page, en.coolDown).click();
  await expect(page.getByText(en.coolDownDone)).toBeVisible({ timeout: 5000 });
  await expect(button(page, en.rangeSkipCooldown)).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/10-cooldown-done.png`, fullPage: true });
  await button(page, en.rangeSeeRange).click();

  await expect(page).toHaveURL(/#\/range\/result$/, { timeout: 10_000 });
  const rows = await sql(
    page,
    `SELECT full_low_midi, full_high_midi, comf_low_midi, comf_high_midi, voice_type,
            voice_type_confidence, comfortable_source, session_id FROM range_result`,
  );
  expect(rows).toHaveLength(1);
  const r = rows[0]!;
  expect(Math.abs(Number(r.full_low_midi) - 43)).toBeLessThanOrEqual(1);
  expect(Math.abs(Number(r.full_high_midi) - 66)).toBeLessThanOrEqual(1);
  expect(Math.abs(Number(r.comf_low_midi) - 48)).toBeLessThanOrEqual(1);
  expect(Math.abs(Number(r.comf_high_midi) - 62)).toBeLessThanOrEqual(1);
  expect([r.voice_type, r.voice_type_confidence, r.comfortable_source]).toEqual([
    "baritone",
    "likely",
    "sustains",
  ]);

  // The sung notes have voice-model rows; every note event belongs to a range attempt.
  const stats = (await sql(page, "SELECT midi FROM note_stats ORDER BY midi")).map((s) =>
    Number(s.midi),
  );
  for (let m = 48; m <= 62; m++) expect(stats).toContain(m);
  const events = await sql(
    page,
    `SELECT a.kind, a.exercise_id FROM note_event e JOIN attempt a ON a.id = e.attempt_id`,
  );
  expect(events.length).toBeGreaterThanOrEqual(15);
  for (const e of events) expect([e.kind, e.exercise_id]).toEqual(["range", "RANGE"]);
  // At most one voice-model event per semitone (voice-coach E16), though 63 and 47 had retries.
  const perNote = await sql(
    page,
    "SELECT COUNT(*) AS n, COUNT(DISTINCT target_midi) AS notes FROM note_event",
  );
  expect(perNote[0]!.n).toBe(perNote[0]!.notes);
  const attempts = await sql(page, "SELECT COUNT(*) AS n FROM attempt WHERE kind = 'range'");
  expect(Number(attempts[0]!.n)).toBeGreaterThan(Number(perNote[0]!.n));
  expect(await sql(page, "SELECT speaking_midi FROM profile")).toEqual([{ speaking_midi: 50 }]);

  // The range test's own session is ended, and the mic is off.
  const session = await sql(page, "SELECT ended_at FROM session WHERE id = ?", [r.session_id]);
  expect(session[0]!.ended_at).not.toBeNull();
  expect(await page.evaluate(() => window.__scai!.engine.running)).toBe(false);
});

test("learner stop ends a phase", async ({ page }) => {
  test.setTimeout(90_000);
  await openRangeTest(page, "baritone");
  await button(page, en.start).click();

  // "That's enough" during the upward sirens goes to the downward ones, then to the held notes.
  await expect(page.getByText(en.rangeSirenUp)).toBeVisible({ timeout: 5000 });
  await button(page, en.rangeEnough).click();
  await expect(page.getByText(en.rangeSirenDown)).toBeVisible();
  await button(page, en.rangeEnough).click();

  await expect(sustain(page)).toHaveAttribute("data-phase", "up", { timeout: 5000 });
  await expect(sustain(page)).toHaveAttribute("data-target", "50");
  // Tapped while the reference tone plays: the down phase shows at once (qa M-1)...
  await expect(page.getByText(en.rangeSustainListen)).toBeVisible();
  await button(page, en.rangeEnough).click();

  // Down starts one below the speaking note, with a heads-up.
  await expect(sustain(page)).toHaveAttribute("data-phase", "down", { timeout: 500 });
  await expect(sustain(page)).toHaveAttribute("data-target", "49");
  await expect(page.getByText(en.rangeSustainLower)).toBeVisible();
  // ...and a second tap straight away, while the cut tone is still ending, isn't dropped.
  await button(page, en.rangeEnough).click();

  // "That's enough" in the down phase finishes the test, and it is saved before the cool-down.
  await expect(page.getByText(en.rangeCooldown)).toBeVisible({ timeout: 5000 });
  expect(await sql(page, "SELECT COUNT(*) AS n FROM range_result")).toEqual([{ n: 1 }]);
  // The interrupted attempts aren't stored.
  expect(await sql(page, "SELECT COUNT(*) AS n FROM attempt WHERE kind = 'range'")).toEqual([
    { n: 0 },
  ]);

  // Leaving during the cool-down keeps the result (ruling R1).
  await page.evaluate(() => (window.location.hash = "#/"));
  await expect(page.getByText(en.rangeCooldown)).toHaveCount(0);
  expect(await sql(page, "SELECT COUNT(*) AS n FROM range_result")).toEqual([{ n: 1 }]);
  expect(await page.evaluate(() => window.__scai!.engine.running)).toBe(false);
});

test("silent singer still gets a result", async ({ page }) => {
  test.setTimeout(90_000);
  await openRangeTest(page, "silent");
  await button(page, en.start).click();

  await expect(page.getByText(en.rangeCooldown)).toBeVisible({ timeout: 60_000 });
  await button(page, en.rangeSkipCooldown).click();
  await expect(page).toHaveURL(/#\/range\/result$/, { timeout: 10_000 });

  const rows = await sql(
    page,
    `SELECT full_low_midi, full_high_midi, comf_low_midi, comf_high_midi, voice_type,
            voice_type_confidence FROM range_result`,
  );
  expect(rows).toEqual([
    {
      full_low_midi: null,
      full_high_midi: null,
      comf_low_midi: null,
      comf_high_midi: null,
      voice_type: null,
      voice_type_confidence: "none",
    },
  ]);
  // Two quiet tries at the speaking note (50, the default), then two one below: their rows are
  // kept, but silence never reaches the voice model (voice-coach E15).
  const attempts = await sql(
    page,
    "SELECT json_extract(params, '$.targetMidi') AS target, hit_rate FROM attempt WHERE kind = 'range' ORDER BY id",
  );
  expect(attempts).toEqual([
    { target: 50, hit_rate: 0 },
    { target: 50, hit_rate: 0 },
    { target: 49, hit_rate: 0 },
    { target: 49, hit_rate: 0 },
  ]);
  expect(await sql(page, "SELECT COUNT(*) AS n FROM note_event")).toEqual([{ n: 0 }]);
  expect(await sql(page, "SELECT COUNT(*) AS n FROM note_stats")).toEqual([{ n: 0 }]);
});

test("reload mid-test writes nothing", async ({ page }) => {
  test.setTimeout(60_000);
  await openRangeTest(page, "baritone");
  await button(page, en.start).click();
  await expect(page.getByText(en.rangeSustainHold)).toBeVisible({ timeout: 20_000 });

  await page.reload();
  await page.waitForFunction(() => window.__scai?.sql);
  expect(await sql(page, "SELECT COUNT(*) AS n FROM range_result")).toEqual([{ n: 0 }]);
  expect(await sql(page, "SELECT COUNT(*) AS n FROM note_stats")).toEqual([{ n: 0 }]);
  expect(await sql(page, "SELECT COUNT(*) AS n FROM attempt WHERE kind = 'range'")).toEqual([
    { n: 0 },
  ]);
  // The next visit starts fresh.
  await expect(page.getByText(en.rangeIntro)).toBeVisible();
});

test("leaving mid-test turns the mic off and writes nothing", async ({ page }) => {
  test.setTimeout(60_000);
  await openRangeTest(page, "baritone");
  await button(page, en.start).click();
  await expect(page.getByText(en.rangeSirenUp)).toBeVisible({ timeout: 5000 });

  await page.evaluate(() => (window.location.hash = "#/"));
  await page.waitForFunction(() => !window.__scai!.engine.running);
  await expect
    .poll(() => sql(page, "SELECT COUNT(*) AS n FROM session WHERE ended_at IS NULL"))
    .toEqual([{ n: 0 }]);
  expect(await sql(page, "SELECT COUNT(*) AS n FROM range_result")).toEqual([{ n: 0 }]);
  expect(await sql(page, "SELECT COUNT(*) AS n FROM note_stats")).toEqual([{ n: 0 }]);
});

test("a breath comes before each siren", async ({ page }) => {
  // Real timings: the 1.5 s breath is too short to catch in fast mode.
  test.setTimeout(60_000);
  await openRangeTest(page, "baritone", false);
  await button(page, en.start).click();

  const breathe = page.getByTestId("breathe");
  await expect(breathe).toHaveText(en.rangeBreathe, { timeout: 10_000 });
  // The siren card shows with it, and "That's enough" works from the start.
  await expect(page.getByText(en.rangeSirenUp)).toBeVisible();
  await expect(button(page, en.rangeEnough)).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/04-siren-breath.png`, fullPage: true });
  await expect(breathe).toHaveCount(0, { timeout: 3000 });

  // A tap during the breath acts as in the siren: on to the downward sirens.
  await expect(breathe).toBeVisible({ timeout: 10_000 });
  await button(page, en.rangeEnough).click();
  await expect(page.getByText(en.rangeSirenDown)).toBeVisible();
});

test("a session that won't end after the save is retried once, then reported", async ({ page }) => {
  test.setTimeout(60_000);
  await openRangeTest(page, "baritone");
  await page.evaluate(() => {
    const w = window as unknown as { endCalls: number };
    w.endCalls = 0;
    window.__scai!.repo!.sessions.end = () => {
      w.endCalls++;
      return Promise.reject(new Error("disk full"));
    };
  });
  await button(page, en.start).click();
  // The shortest way through: "That's enough" at each phase.
  for (const text of [en.rangeSirenUp, en.rangeSirenDown]) {
    await expect(page.getByText(text)).toBeVisible({ timeout: 5000 });
    await button(page, en.rangeEnough).click();
  }
  await expect(sustain(page)).toHaveAttribute("data-phase", "up", { timeout: 5000 });
  await button(page, en.rangeEnough).click();
  await expect(sustain(page)).toHaveAttribute("data-phase", "down");
  await button(page, en.rangeEnough).click();

  // The result is saved, but its session never ended, so it wouldn't show as the latest range:
  // the learner is told, rather than sent on to a result that can't be found.
  await expect(page.getByText(en.dbError)).toBeVisible({ timeout: 5000 });
  await expect(page.getByText(en.rangeCooldown)).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { endCalls: number }).endCalls)).toBe(2);
  expect(await sql(page, "SELECT COUNT(*) AS n FROM range_result")).toEqual([{ n: 1 }]);
  expect(await page.evaluate(() => window.__scai!.engine.running)).toBe(false);
});
