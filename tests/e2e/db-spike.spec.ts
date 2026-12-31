import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { en } from "../../src/ui/i18n/en";

// Each test gets a fresh browser context (fresh OPFS), so tests do not depend on order.
// The second-tab test adds its own rows before opening the second tab.

async function openReady(page: Page) {
  await page.goto("/#/spike/db");
  await expect(page.getByText("crossOriginIsolated: false")).toBeVisible();
  await expect(page.getByText("Storage ready: opfs-sahpool")).toBeVisible();
  await expect(page.getByText(/^Count: \d+$/)).toBeVisible();
}

async function addTwo(page: Page) {
  await expect(page.getByText("Count: 0", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add one" }).click();
  await expect(page.getByText("Count: 1", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add one" }).click();
  await expect(page.getByText("Count: 2", { exact: true })).toBeVisible();
}

test("storage works without cross-origin isolation next to a YouTube iframe", async ({ page }) => {
  await openReady(page);
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(false);
  await expect(page.getByText(/^Persistent storage: (granted|not granted)$/)).toBeVisible();

  await addTwo(page);

  await page.reload();
  await expect(page.getByText("Storage ready: opfs-sahpool")).toBeVisible();
  await expect(page.getByText("Count: 2", { exact: true })).toBeVisible();

  const src = await page.getByTitle("YouTube player test").getAttribute("src");
  expect(src?.startsWith("https://www.youtube-nocookie.com/embed/")).toBe(true);
});

test("export produces a SQLite file", async ({ page }) => {
  await openReady(page);

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export backup" }).click();
  const download = await downloadPromise;

  expect(download.suggestedFilename()).toBe("singing-coach-backup.sqlite");
  await expect(page.getByText(/^Exported \d+ bytes$/)).toBeVisible();

  const bytes = await readFile(await download.path());
  expect(bytes.subarray(0, 16).toString("latin1")).toBe("SQLite format 3\u0000");
});

test("second tab reports locked storage", async ({ page, context }) => {
  await openReady(page);
  await addTwo(page);

  const second = await context.newPage();
  await second.goto("/#/spike/db");
  // The app-wide RepoProvider refuses the tab before the spike page renders.
  await expect(second.getByText(en.dbLocked)).toBeVisible({ timeout: 7000 });

  // Re-read storage from scratch: the second tab's failed open must not have wiped anything,
  // and the first tab must still be able to write.
  await second.close();
  await page.reload();
  await expect(page.getByText("Storage ready: opfs-sahpool")).toBeVisible();
  await expect(page.getByText("Count: 2", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add one" }).click();
  await expect(page.getByText("Count: 3", { exact: true })).toBeVisible();
});

test("import restores a backup", async ({ page }) => {
  await openReady(page);
  await addTwo(page);

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export backup" }).click();
  const backup = await (await downloadPromise).path();

  await page.getByRole("button", { name: "Add one" }).click();
  await expect(page.getByText("Count: 3", { exact: true })).toBeVisible();

  await page.getByLabel("Import backup").setInputFiles(backup);
  await expect(page.getByText("Backup imported")).toBeVisible();

  await page.reload();
  await expect(page.getByText("Storage ready: opfs-sahpool")).toBeVisible();
  await expect(page.getByText("Count: 2", { exact: true })).toBeVisible();
});
